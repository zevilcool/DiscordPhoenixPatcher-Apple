// SPDX-License-Identifier: GPL-3.0-or-later
import Foundation
import CryptoKit

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

guard CommandLine.arguments.count == 3 else { fail("Expected app path and report path") }
let app = URL(fileURLWithPath: CommandLine.arguments[1]).standardizedFileURL
let report = URL(fileURLWithPath: CommandLine.arguments[2])
let expectedHash = "4b9163c7d778e63e56549e892d70b982886a978c10c50ce1d4854ee043297437"

func run(_ executable: String, _ arguments: [String]) throws -> (Int32, String) {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: executable)
    process.arguments = arguments
    let pipe = Pipe()
    process.standardOutput = pipe
    process.standardError = pipe
    try process.run()
    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    return (process.terminationStatus, String(decoding: data, as: UTF8.self))
}

do {
    let plistURL = app.appendingPathComponent("Contents/Info.plist")
    let plist = try PropertyListSerialization.propertyList(from: Data(contentsOf: plistURL), format: nil)
    guard let info = plist as? [String: Any],
          let executable = info["CFBundleExecutable"] as? String,
          !executable.contains("/"), !executable.isEmpty else { fail("Invalid app Info.plist") }
    let binary = app.appendingPathComponent("Contents/MacOS/" + executable)
    let file = try FileHandle(forReadingFrom: binary)
    defer { try? file.close() }
    var hasher = SHA256()
    while let chunk = try file.read(upToCount: 1024 * 1024), !chunk.isEmpty { hasher.update(data: chunk) }
    let hash = hasher.finalize().map { String(format: "%02x", $0) }.joined()
    let signature = try run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app.path])
    let details = try run("/usr/bin/codesign", ["--display", "--verbose=4", app.path])
    let architecture = try run("/usr/bin/lipo", ["-archs", binary.path])
    let bundleMatches = info["CFBundleIdentifier"] as? String == "com.hnc.DiscordDevelopment"
    let versionMatches = info["CFBundleVersion"] as? String == "2.0.102043" ||
        info["CFBundleShortVersionString"] as? String == "2.0.102043"
    let checks: [String: Bool] = [
        "pinnedExecutable": hash == expectedHash,
        "bundleIdentifier": bundleMatches,
        "version": versionMatches,
        "signatureValid": signature.0 == 0,
        "hardenedRuntime": details.0 == 0 && details.1.contains("runtime"),
        "arm64": architecture.0 == 0 && architecture.1.trimmingCharacters(in: .whitespacesAndNewlines) == "arm64"
    ]
    let result: [String: Any] = [
        "schemaVersion": 1,
        "createdAt": ISO8601DateFormatter().string(from: Date()),
        "os": ProcessInfo.processInfo.operatingSystemVersionString,
        "appPath": app.path,
        "sha256": hash,
        "checks": checks,
        "signatureVerification": signature.1,
        "nativeHooksVerified": false,
        "capabilities": [String](),
        "nextGate": "Prove a correctly signed loader on an authorized app copy; identify native send/edit/reply hooks, ownership, threads, draft cancellation and unload behavior."
    ]
    try JSONSerialization.data(withJSONObject: result, options: [.prettyPrinted, .sortedKeys]).write(to: report, options: .atomic)
    if !checks.values.allSatisfy({ $0 }) { fail("Pinned-app checks failed. See " + report.path) }
    print("Pinned ARM64 app and signature verified. No native hooks were installed or tested.")
} catch { fail(error.localizedDescription) }
