// 在 macOS 上运行 swift examples/macos-window-sharing.swift
import AppKit
import CoreGraphics

let clients = [
    ("工具专用微信", "com.tencent.xinWeChat419WechatUse"),
    ("主微信", "com.tencent.xinWeChat"),
]

guard let windows = CGWindowListCopyWindowInfo(
    [.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID
) as? [[String: Any]], !windows.isEmpty else {
    print("系统窗口列表为空。请在 Mac 图形桌面的终端里运行检查。")
    exit(1)
}

for (name, bundleID) in clients {
    let pids = NSRunningApplication.runningApplications(withBundleIdentifier: bundleID)
        .map(\.processIdentifier)
    let visible = windows.filter { window in
        guard let pid = window[kCGWindowOwnerPID as String] as? pid_t else { return false }
        return pids.contains(pid) && window[kCGWindowLayer as String] as? Int == 0
    }
    print("【\(name)】")
    if visible.isEmpty {
        print("当前桌面可见的普通窗口为 0 个。显示目标窗口后可重新检查。")
        continue
    }

    // 同一进程的聊天窗口和设置窗口可以有各自的共享状态。
    var hasRestrictedWindow = false
    for (index, window) in visible.enumerated() {
        var label = "窗口 \(index + 1)"
        if let bounds = window[kCGWindowBounds as String] as? [String: Any],
           let width = bounds["Width"] as? Int, let height = bounds["Height"] as? Int {
            label += "（\(width) × \(height)）"
        }
        let state = window[kCGWindowSharingState as String] as? Int
        switch state {
        case 0:
            print("\(label)  0 · 窗口限制共享")
            hasRestrictedWindow = true
        case 1: print("\(label)  1 · 允许只读共享")
        case 2: print("\(label)  2 · 允许读写共享")
        default: print("\(label)  共享状态未知")
        }
    }

    if hasRestrictedWindow {
        print("""
        若截图异常的窗口显示 0，可尝试重建这份微信的全局配置，部分偏好会重置。
        传输结束后按 ⌘Q 退出\(name)，在访达按 ⇧⌘G 前往
        ~/Library/Containers/\(bundleID)/Data/Documents/xwechat_files/all_users/config/
        将 global_config 和 global_config.crc 一起移到单独的备份文件夹，保留其余文件。
        重开\(name)，在原窗口复测截图。回退方法见 docs/troubleshooting.md。
        """)
    }
}
