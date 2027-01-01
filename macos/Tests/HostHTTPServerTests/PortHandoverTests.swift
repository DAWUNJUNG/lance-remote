import Darwin
import XCTest
@testable import TailRemote

final class PortHandoverTests: XCTestCase {
    /// Upstream's host may be running when ours is opened, and be quit afterwards.
    @MainActor func testWaitsForThePortUntilItsHostIsGone() async throws {
        let other = socket(AF_INET, SOCK_STREAM, 0)
        var address = sockaddr_in()
        address.sin_family = sa_family_t(AF_INET)
        address.sin_addr.s_addr = inet_addr("127.0.0.1")
        var length = socklen_t(MemoryLayout<sockaddr_in>.size)
        withUnsafeMutablePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                XCTAssertEqual(Darwin.bind(other, $0, length), 0)
                XCTAssertEqual(getsockname(other, $0, &length), 0)
            }
        }
        XCTAssertEqual(Darwin.listen(other, 1), 0)

        var refusals = 0
        await TailRemoteCLI.waitForPort(UInt16(bigEndian: address.sin_port), every: .milliseconds(10)) {
            refusals += 1
            if refusals == 3 { close(other) }
        }
        XCTAssertEqual(refusals, 3)
    }

    /// After an update nobody could connect for half a minute.
    @MainActor func testDoesNotWaitForClosedConnectionsOfTheHostBefore() async throws {
        let (before, run) = try await host(on: 0)
        let listening = await before.listeningPort
        let port = try XCTUnwrap(listening)
        let viewer = socket(AF_INET, SOCK_STREAM, 0)
        defer { close(viewer) }
        XCTAssertEqual(call(Darwin.connect, viewer, port), 0)
        let request = "GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n"
        XCTAssertEqual(write(viewer, request, request.utf8.count), request.utf8.count)
        var buffer = [UInt8](repeating: 0, count: 1024)
        while read(viewer, &buffer, buffer.count) > 0 {} // the host closes first, so its side stays in TIME_WAIT
        Darwin.shutdown(viewer, SHUT_RDWR)
        await before.stop()
        run.cancel()
        let plain = socket(AF_INET, SOCK_STREAM, 0)
        defer { close(plain) }
        XCTAssertNotEqual(call(Darwin.bind, plain, port), 0, "nothing is left of the connection, so this shows nothing")

        var refusals = 0
        await TailRemoteCLI.waitForPort(port, every: .milliseconds(500)) { refusals += 1 }
        XCTAssertEqual(refusals, 0)

        let (after, afterRun) = try await host(on: port)
        do {
            _ = try await host(on: port)
            XCTFail("two hosts share the port")
        } catch {}
        await after.stop()
        afterRun.cancel()
    }

    func testOpenConnectionsCannotUseUpTheMac() async throws {
        let (server, run) = try await host(on: 0)
        let listening = await server.listeningPort
        let port = try XCTUnwrap(listening)
        var sockets: [Int32] = []
        defer { sockets.forEach { close($0) } }
        for _ in 0..<(TailHTTPServer.maxConnections + 6) {
            let fd = socket(AF_INET, SOCK_STREAM, 0)
            sockets.append(fd)
            XCTAssertEqual(call(connect, fd, port), 0)
        }
        try await Task.sleep(nanoseconds: 500_000_000)
        var ended = 0
        for fd in sockets {
            var byte: UInt8 = 0
            let count = recv(fd, &byte, 1, MSG_DONTWAIT)
            if count == 0 || (count < 0 && errno == ECONNRESET) { ended += 1 }
        }
        XCTAssertEqual(ended, 6)
        await server.stop()
        run.cancel()
    }

    private func host(on port: UInt16) async throws -> (TailHTTPServer, Task<Void, Error>) {
        let server = TailHTTPServer(host: "127.0.0.1", port: port)
        let run = Task { try await server.run { _ in HostResponse(status: 200, headers: [:]) } }
        try await server.waitUntilListening()
        return (server, run)
    }

    private func call(_ function: (Int32, UnsafePointer<sockaddr>?, socklen_t) -> Int32, _ fd: Int32, _ port: UInt16) -> Int32 {
        var address = sockaddr_in()
        address.sin_family = sa_family_t(AF_INET)
        address.sin_port = port.bigEndian
        address.sin_addr.s_addr = inet_addr("127.0.0.1")
        return withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { function(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) }
        }
    }
}
