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
        let host = socket(AF_INET, SOCK_STREAM, 0), viewer = socket(AF_INET, SOCK_STREAM, 0)
        defer { close(viewer) }
        var address = sockaddr_in()
        address.sin_family = sa_family_t(AF_INET)
        address.sin_addr.s_addr = inet_addr("127.0.0.1")
        var length = socklen_t(MemoryLayout<sockaddr_in>.size)
        withUnsafeMutablePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                XCTAssertEqual(Darwin.bind(host, $0, length), 0)
                XCTAssertEqual(getsockname(host, $0, &length), 0)
                XCTAssertEqual(Darwin.listen(host, 1), 0)
                XCTAssertEqual(Darwin.connect(viewer, $0, length), 0)
            }
        }
        close(Darwin.accept(host, nil, nil)) // the side that closes first keeps the port in TIME_WAIT
        var byte: UInt8 = 0
        XCTAssertEqual(read(viewer, &byte, 1), 0)
        close(host)
        Darwin.shutdown(viewer, SHUT_RDWR)
        try await Task.sleep(for: .milliseconds(50))

        var refusals = 0
        await TailRemoteCLI.waitForPort(UInt16(bigEndian: address.sin_port), every: .milliseconds(500)) { refusals += 1 }
        XCTAssertEqual(refusals, 0)

        let server = TailHTTPServer(host: "127.0.0.1", port: UInt16(bigEndian: address.sin_port), reuse: true)
        let run = Task { try await server.run { _ in HostResponse(status: 200, headers: [:]) } }
        try await server.waitUntilListening()

        let second = TailHTTPServer(host: "127.0.0.1", port: UInt16(bigEndian: address.sin_port), reuse: true)
        let secondRun = Task { try await second.run { _ in HostResponse(status: 200, headers: [:]) } }
        do {
            try await second.waitUntilListening()
            XCTFail("two hosts share the port")
        } catch {}
        secondRun.cancel()
        await server.stop()
        run.cancel()
    }
}
