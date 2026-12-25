import CryptoKit
import Foundation
import Security

/// Credentials (list addresses, TMDB key) and the database key, in one Keychain item.
final class Vault {
    enum Failure: Error { case unavailable(OSStatus), corrupt }

    private struct Contents: Codable {
        var key: Data
        var secrets: String
    }

    /// nil means the Keychain; a file is used only for isolated test runs (--data-dir).
    private let file: URL?
    private var contents: Contents
    let key: SymmetricKey

    private static let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "com.luma.macos",
        kSecAttrAccount as String: "vault",
    ]

    init(testFile: URL?) throws {
        file = testFile
        var data: Data?
        if let testFile {
            data = try? Data(contentsOf: testFile)
        } else {
            var out: AnyObject?
            var q = Self.query
            q[kSecReturnData as String] = true
            let status = SecItemCopyMatching(q as CFDictionary, &out)
            switch status {
            case errSecSuccess: data = out as? Data
            case errSecItemNotFound: data = nil
            default: throw Failure.unavailable(status)
            }
        }
        if let data {
            guard let c = try? JSONDecoder().decode(Contents.self, from: data) else { throw Failure.corrupt }
            contents = c
        } else {
            contents = Contents(key: SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }, secrets: "{}")
        }
        key = SymmetricKey(data: contents.key)
        if data == nil { try save(isNew: true) }
    }

    var secrets: String { contents.secrets }

    func setSecrets(_ json: String) throws {
        guard json != contents.secrets else { return }
        contents.secrets = json
        try save(isNew: false)
    }

    private func save(isNew: Bool) throws {
        let data = try JSONEncoder().encode(contents)
        if let file {
            try data.write(to: file, options: .atomic)
            return
        }
        let status: OSStatus
        if isNew {
            var q = Self.query
            q[kSecValueData as String] = data
            q[kSecAttrLabel as String] = "Luma"
            status = SecItemAdd(q as CFDictionary, nil)
        } else {
            status = SecItemUpdate(Self.query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
        }
        guard status == errSecSuccess else { throw Failure.unavailable(status) }
    }
}
