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
}
