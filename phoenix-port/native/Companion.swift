// SPDX-License-Identifier: GPL-3.0-or-later
import AppKit
import Darwin

final class CompanionDelegate: NSObject, NSApplicationDelegate {
    private var child: Process?
    private var output = Data()
    private var companionURL: URL?
    private var stopping = false
    private var timer: Timer?
    private var waitingForExit = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        let menu = NSMenu()
        let item = NSMenuItem()
        menu.addItem(item)
        let actions = NSMenu()
        actions.addItem(withTitle: "Open Companion", action: #selector(openCompanion), keyEquivalent: "o").target = self
        actions.addItem(.separator())
        actions.addItem(withTitle: "Quit Companion", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        item.submenu = actions
        NSApp.mainMenu = menu
        do {
            let bundle = Bundle.main
            guard let resources = bundle.resourceURL, let executable = bundle.executableURL else {
                throw NSError(domain: "Companion", code: 1, userInfo: [NSLocalizedDescriptionKey: "Invalid app bundle"])
            }
            let support = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                appropriateFor: nil, create: true).appendingPathComponent("Vencord Phoenix", isDirectory: true)
            try FileManager.default.createDirectory(at: support, withIntermediateDirectories: true,
                attributes: [.posixPermissions: 0o700])
            let process = Process()
            process.executableURL = executable.deletingLastPathComponent().appendingPathComponent("node")
            process.arguments = [resources.appendingPathComponent("port/dist/companion.js").path,
                support.appendingPathComponent("settings.json").path]
            process.environment = ["HOME": NSHomeDirectory(), "PATH": "/usr/bin:/bin", "LANG": "en_US.UTF-8"]
            let pipe = Pipe()
            process.standardOutput = pipe
            process.standardError = FileHandle.nullDevice
            pipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
                let data = handle.availableData
                DispatchQueue.main.async { self?.receive(data) }
            }
            process.terminationHandler = { [weak self] _ in
                DispatchQueue.main.async {
                    guard let self = self else { return }
                    self.timer?.invalidate()
                    if self.waitingForExit {
                        NSApp.reply(toApplicationShouldTerminate: true)
                        return
                    }
                    if !self.stopping { self.fail("The companion host stopped. Reopen the app to retry.") }
                }
            }
            child = process
            try process.run()
            timer = Timer.scheduledTimer(withTimeInterval: 10, repeats: false) { [weak self] _ in
                guard let self = self, self.companionURL == nil else { return }
                self.fail("The companion did not start within 10 seconds.")
            }
        } catch { fail(error.localizedDescription) }
    }

    private func receive(_ data: Data) {
        guard !data.isEmpty, companionURL == nil else { return }
        output.append(data)
        if output.count > 8192 { fail("Invalid companion startup response."); return }
        guard let text = String(data: output, encoding: .utf8) else { return }
        for line in text.split(separator: "\n") {
            guard let url = URL(string: String(line)), url.scheme == "http", url.host == "127.0.0.1",
                url.port != nil, url.path == "/", url.query == nil,
                let fragment = url.fragment, fragment.count == 64,
                fragment.allSatisfy({ "0123456789abcdef".contains($0) }) else { continue }
            companionURL = url
            output.removeAll()
            timer?.invalidate()
            openCompanion()
            break
        }
    }

    @objc private func openCompanion() {
        if let url = companionURL { NSWorkspace.shared.open(url) }
    }

    private func fail(_ message: String) {
        stopping = true
        let alert = NSAlert()
        alert.messageText = "Vencord Phoenix Companion"
        alert.informativeText = message
        alert.runModal()
        NSApp.terminate(nil)
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        stopping = true
        timer?.invalidate()
        guard let process = child, process.isRunning else { return .terminateNow }
        waitingForExit = true
        let pid = process.processIdentifier
        process.terminate()
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
            guard let self = self, self.waitingForExit else { return }
            if process.isRunning { kill(pid, SIGKILL) }
            self.waitingForExit = false
            NSApp.reply(toApplicationShouldTerminate: true)
        }
        return .terminateLater
    }
}

let app = NSApplication.shared
let delegate = CompanionDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
