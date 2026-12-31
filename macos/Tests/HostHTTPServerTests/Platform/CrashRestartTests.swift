import Foundation
import XCTest
@testable import TailRemote

final class CrashRestartTests: XCTestCase {
    /// What the watcher opened after the app ended with (`quit`) or without a word.
    private func opened(quit: Bool, updating: Bool = false) throws -> String {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("CrashRestart-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        if updating {
            try FileManager.default.createDirectory(
                at: folder.appendingPathComponent(".LanceVersion-update-\(getpid())"), withIntermediateDirectories: true)
        }
        let opener = folder.appendingPathComponent("open")
        try "#!/bin/sh\necho \"$*\" >\"$(dirname \"$0\")/opened\"\n".write(to: opener, atomically: true, encoding: .utf8)
        try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: opener.path)
        let pipe = try CrashRestart.startWatcher(
            app: folder.appendingPathComponent("Lance Version.app"), opener: opener.path, wait: 0, waitAfterShortRun: 0)
        let log = folder.appendingPathComponent("opened")
        Thread.sleep(forTimeInterval: 0.5)
        XCTAssertFalse(FileManager.default.fileExists(atPath: log.path), "the app still runs")
        if quit { try pipe.write(contentsOf: Data("quit\n".utf8)) }
        try pipe.close()
        for _ in 0..<30 where !FileManager.default.fileExists(atPath: log.path) { Thread.sleep(forTimeInterval: 0.1) }
        return ((try? String(contentsOf: log, encoding: .utf8)) ?? "").replacingOccurrences(of: folder.path, with: "")
    }

    func testStartsTheAppAgainUnlessItWasQuit() throws {
        XCTAssertEqual(try opened(quit: false), "-g /Lance Version.app --args --headless\n")
        XCTAssertEqual(try opened(quit: true), "")
        XCTAssertEqual(try opened(quit: false, updating: true), "", "the update helper starts it")
    }
}
