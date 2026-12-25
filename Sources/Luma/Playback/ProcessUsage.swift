import Foundation

/// CPU and memory of this process. Read only when the performance panel asks.
@MainActor
struct ProcessUsage {
    private var last: (at: Date, cpu: Double)?

    mutating func read() -> [String: Any] {
        var out: [String: Any] = [:]
        var usage = rusage()
        if getrusage(RUSAGE_SELF, &usage) == 0 {
            let seconds = { (t: timeval) in Double(t.tv_sec) + Double(t.tv_usec) / 1e6 }
            let cpu = seconds(usage.ru_utime) + seconds(usage.ru_stime)
            let now = Date()
            // A percentage needs two readings close enough to describe "now".
            if let last, case let dt = now.timeIntervalSince(last.at), dt > 0.3, dt < 5 {
                out["cpu"] = max(0, (cpu - last.cpu) / dt * 100)
            }
            last = (now, cpu)
        }
        var info = task_vm_info_data_t()
        var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<integer_t>.size)
        let status = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
                task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
            }
        }
        if status == KERN_SUCCESS { out["memory"] = Double(info.phys_footprint) }
        return out
    }
}
