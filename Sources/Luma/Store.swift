import CryptoKit
import Foundation
import SQLite3

private let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

/// Local database. Values are AES-GCM encrypted (they contain stream addresses);
/// the FTS5 index holds only names and group titles.
final class Store: @unchecked Sendable {
    struct Failure: Error { let message: String }

    private var db: OpaquePointer?
    private let key: SymmetricKey
    private let queue = DispatchQueue(label: "luma.store", qos: .userInitiated)

    init(file: URL, key: SymmetricKey) throws {
        self.key = key
        guard sqlite3_open(file.path, &db) == SQLITE_OK else { throw Failure(message: "open") }
        try exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA secure_delete=ON;")
        // Migrations: append a step and raise the number. Never rewrite an existing step.
        let steps = [
            """
            CREATE TABLE kv (k TEXT PRIMARY KEY, v BLOB NOT NULL);
            CREATE VIRTUAL TABLE catalog USING fts5(name, grp, id UNINDEXED, scope UNINDEXED, tokenize='unicode61 remove_diacritics 2', prefix='2 3');
            """,
        ]
        let have = Int(try scalar("PRAGMA user_version"))
        guard have <= steps.count else { throw Failure(message: "newer-schema") }
        for (i, sql) in steps.enumerated() where i >= have {
            try exec("BEGIN; \(sql) PRAGMA user_version=\(i + 1); COMMIT;")
        }
    }

    private func exec(_ sql: String) throws {
        guard sqlite3_exec(db, sql, nil, nil, nil) == SQLITE_OK else { throw Failure(message: "sql \(sqlite3_errcode(db))") }
    }

    private func scalar(_ sql: String) throws -> Int64 {
        var st: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &st, nil) == SQLITE_OK else { throw Failure(message: "prepare") }
        defer { sqlite3_finalize(st) }
        return sqlite3_step(st) == SQLITE_ROW ? sqlite3_column_int64(st, 0) : 0
    }

    private func statement(_ sql: String, _ args: [String], _ body: (OpaquePointer) throws -> Void) throws {
        var st: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &st, nil) == SQLITE_OK, let st else { throw Failure(message: "prepare") }
        defer { sqlite3_finalize(st) }
        for (i, a) in args.enumerated() { sqlite3_bind_text(st, Int32(i + 1), a, -1, transient) }
        try body(st)
    }

    func get(_ k: String) throws -> String? {
        try queue.sync {
            var result: String?
            try statement("SELECT v FROM kv WHERE k = ?", [k]) { st in
                guard sqlite3_step(st) == SQLITE_ROW, let p = sqlite3_column_blob(st, 0) else { return }
                let data = Data(bytes: p, count: Int(sqlite3_column_bytes(st, 0)))
                let plain = try AES.GCM.open(AES.GCM.SealedBox(combined: data), using: key, authenticating: Data(k.utf8))
                result = String(decoding: plain, as: UTF8.self)
            }
            return result
        }
    }

    func set(_ k: String, _ value: String) throws {
        try queue.sync {
            let sealed = try AES.GCM.seal(Data(value.utf8), using: key, authenticating: Data(k.utf8)).combined!
            try statement("INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", [k]) { st in
                _ = sealed.withUnsafeBytes { sqlite3_bind_blob(st, 2, $0.baseAddress, Int32($0.count), transient) }
                guard sqlite3_step(st) == SQLITE_DONE else { throw Failure(message: "write") }
            }
        }
    }

    func delete(prefix: String) throws {
        try queue.sync {
            try statement("DELETE FROM kv WHERE substr(k, 1, length(?1)) = ?1", [prefix]) { st in
                guard sqlite3_step(st) == SQLITE_DONE else { throw Failure(message: "delete") }
            }
        }
    }

    func delete(key k: String) throws {
        try queue.sync {
            try statement("DELETE FROM kv WHERE k = ?", [k]) { st in
                guard sqlite3_step(st) == SQLITE_DONE else { throw Failure(message: "delete") }
            }
        }
    }

    func keys(prefix: String) throws -> [String] {
        try queue.sync {
            var out: [String] = []
            try statement("SELECT k FROM kv WHERE substr(k, 1, length(?1)) = ?1", [prefix]) { st in
                while sqlite3_step(st) == SQLITE_ROW { out.append(String(cString: sqlite3_column_text(st, 0))) }
            }
            return out
        }
    }

    /// Replaces every row of a scope. Rows are [id, foldedName, foldedGroup].
    func index(scope: String, rows: [[String]]) throws {
        try queue.sync {
            try exec("BEGIN")
            do {
                try statement("DELETE FROM catalog WHERE scope = ?", [scope]) { _ = sqlite3_step($0) }
                try statement("INSERT INTO catalog (id, name, grp, scope) VALUES (?, ?, ?, ?)", []) { st in
                    for row in rows where row.count == 3 {
                        for (i, v) in (row + [scope]).enumerated() { sqlite3_bind_text(st, Int32(i + 1), v, -1, transient) }
                        guard sqlite3_step(st) == SQLITE_DONE else { throw Failure(message: "index") }
                        sqlite3_reset(st)
                    }
                }
                try exec("COMMIT")
            } catch {
                try? exec("ROLLBACK")
                throw error
            }
        }
    }

    func search(scope: String, query: String, limit: Int) throws -> [String] {
        let words = query.split { !$0.isLetter && !$0.isNumber }.prefix(8)
        guard !words.isEmpty else { return [] }
        let match = words.map { "\"\($0)\"*" }.joined(separator: " ")
        return try queue.sync {
            var out: [String] = []
            try statement("SELECT id FROM catalog WHERE catalog MATCH ? AND scope = ? LIMIT \(max(1, min(limit, 500)))", ["name : (\(match))", scope]) { st in
                while sqlite3_step(st) == SQLITE_ROW { out.append(String(cString: sqlite3_column_text(st, 0))) }
            }
            return out
        }
    }
}
