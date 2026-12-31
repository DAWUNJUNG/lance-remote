import Foundation

/// Starts the app again when it crashed or was killed, because a Mac without a host is out of reach.
/// A small shell waits at a pipe that closes however the app ends; `quit` tells it to leave the app alone.
/// SIGTERM is a quit too: logging out, or somebody who ends the app to replace it by hand.
@MainActor
enum CrashRestart {
    private static var pipe: FileHandle?

    /// Only for an app that macOS started: in a terminal, ending it is up to whoever runs it.
    static func watch() {
        guard getppid() == 1, Bundle.main.bundleURL.pathExtension == "app" else { return }
        do {
            let watcher = try startWatcher(app: Bundle.main.bundleURL)
            pipe = watcher
            quitOnTermination(watcher.fileDescriptor)
        }
        catch { NSLog("Lance Version will not restart after a crash: %@", error.localizedDescription) }
    }

    static func quit() {
        try? pipe?.write(contentsOf: Data("quit\n".utf8))
    }

    private nonisolated(unsafe) static var terminationPipe: Int32 = -1

    /// Only what a signal handler may do: say it, then end as without a handler.
    nonisolated static func quitOnTermination(_ pipe: Int32) {
        terminationPipe = pipe
        signal(SIGTERM) { _ in
            _ = Darwin.write(CrashRestart.terminationPipe, "quit\n", 5)
            signal(SIGTERM, SIG_DFL)
            raise(SIGTERM)
        }
    }

    nonisolated static func startWatcher(
        app: URL, opener: String = "/usr/bin/open", wait: Double = 1, waitAfterShortRun: Double = 30
    ) throws -> FileHandle {
        let script = """
        APP="$1";OPENER="$2";WAIT="$3"
        started=$(/bin/date +%s)
        read -r _ && exit 0
        [ $(($(/bin/date +%s) - started)) -lt 60 ] && WAIT="$4"
        /bin/sleep "$WAIT"
        # During an update its helper starts the version that is to stay.
        for update in "$(/usr/bin/dirname -- "$APP")/.LanceVersion-update-"*; do
        [ -d "$update" ] && /bin/kill -0 "${update##*-}" 2>/dev/null && exit 0
        done
        # LaunchServices can refuse an app that has just ended (error -600).
        for _ in 1 2 3 4 5; do "$OPENER" -g "$APP" --args --headless 2>/dev/null && exit 0; /bin/sleep 1; done
        """
        let input = Pipe()
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/sh")
        process.arguments = ["-c", script, "lance-version-restart", app.path, opener, String(wait), String(waitAfterShortRun)]
        process.standardInput = input
        try process.run()
        return input.fileHandleForWriting
    }
}
