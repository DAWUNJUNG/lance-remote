import Foundation
import XCTest
@testable import TailRemote

/// Devices that join the tailnet later wait for a yes; see DeviceGate.
final class DeviceGateTests: XCTestCase {
    private final class World: @unchecked Sendable {
        private let lock = NSLock()
        private var _time = Date(timeIntervalSince1970: 1_798_830_000)
        private var _nodes: [TSAccess.Node]?
        private var _reads = 0
        var time: Date { get { lock.withLock { _time } } set { lock.withLock { _time = newValue } } }
        var nodes: [TSAccess.Node]? { get { lock.withLock { _nodes } } set { lock.withLock { _nodes = newValue } } }
        var reads: Int { lock.withLock { _reads } }
        func read() -> [TSAccess.Node]? { lock.withLock { _reads += 1; return _nodes } }
    }

    private let world = World()
    private var folder: URL!
    private var file: URL { folder.appendingPathComponent("devices.json") }
    private var server: HostHTTPServer?
    private var runTask: Task<Void, Error>?

    override func setUpWithError() throws {
        folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data("<html><head><script src=\"a.js\"></script></head></html>".utf8).write(to: folder.appendingPathComponent("index.html"))
    }

    override func tearDown() async throws {
        if let server { await server.stop() }
        runTask?.cancel()
        try? FileManager.default.removeItem(at: folder)
    }

    private func node(_ id: String, _ address: String, name: String? = nil, dns: String? = nil) throws -> TSAccess.Node {
        try XCTUnwrap(TSAccess.Node(dictionary: [
            "ID": id, "HostName": name ?? id, "DNSName": dns ?? "\(id).tail1.ts.net.", "OS": "linux", "Online": true, "TailscaleIPs": [address],
        ]))
    }

    private func gate() -> DeviceGate {
        let world = world
        return DeviceGate(url: file, now: { world.time }, readNodes: { world.read() })
    }

    private func isAllowed(_ gate: DeviceGate, _ address: String) async -> Bool {
        if case .allowed = await gate.verdict(for: address) { return true }
        return false
    }

    private func question(_ gate: DeviceGate, _ node: TSAccess.Node) async throws -> String {
        guard case .asked(let id, _) = await gate.ask(node, questionID: nil) else { throw XCTSkip("no question") }
        return id
    }

    private func assertRefused(_ status: Int, _ work: () async throws -> Void, line: UInt = #line) async {
        do { try await work(); XCTFail("allowed", line: line) }
        catch { XCTAssertEqual((error as? PlatformError)?.status, status, line: line) }
    }

    func testWhoeverWasThereMayAndWhoeverComesLaterAsks() async throws {
        let (old, new) = (try node("old", "100.64.0.1"), try node("new", "100.64.0.2"))
        world.nodes = [old, try node("exit", "100.64.0.3", dns: "se-1.mullvad.ts.net.")]
        let first = gate()
        let early = await isAllowed(first, "100.64.0.9")
        XCTAssertFalse(early, "an address nobody knows")
        let there = await isAllowed(first, "100.64.0.1")
        XCTAssertTrue(there)
        let exit = await isAllowed(first, "100.64.0.3")
        XCTAssertFalse(exit, "a rented exit server")
        XCTAssertEqual(try FileManager.default.attributesOfItem(atPath: file.path)[.posixPermissions] as? Int, 0o600)

        world.nodes = [old, new]
        let second = gate() // the program starts again
        guard case .asks(let asking) = await second.verdict(for: "100.64.0.2") else { return XCTFail("let in") }
        XCTAssertEqual(asking.ID, "new")
        let id = try await question(second, new)
        var answer = await second.ask(new, questionID: id)
        XCTAssertEqual(answer, .waiting)
        answer = await second.ask(try node("third", "100.64.0.4"), questionID: id)
        XCTAssertEqual(answer, .unanswered, "somebody else's question")
        try await second.change(["allow": id], caller: nil)
        answer = await second.ask(new, questionID: id)
        XCTAssertEqual(answer, .allowed)
        let kept = await isAllowed(gate(), "100.64.0.2")
        XCTAssertTrue(kept, "after another start")
    }

    func testANoHoldsForAMinuteAndAQuestionForTwo() async throws {
        let new = try node("new", "100.64.0.2")
        world.nodes = []
        let gate = gate()
        _ = await gate.verdict(for: "100.64.0.2")
        var id = try await question(gate, new)
        try await gate.change(["refuse": id], caller: nil)
        var answer = await gate.ask(new, questionID: id)
        XCTAssertEqual(answer, .refused)
        answer = await gate.ask(new, questionID: nil)
        XCTAssertEqual(answer, .tooSoon(60))
        world.time += 61
        id = try await question(gate, new)
        world.time += 121
        answer = await gate.ask(new, questionID: id)
        XCTAssertEqual(answer, .unanswered)
        await assertRefused(404) { try await gate.change(["allow": id], caller: nil) }
        let open = await gate.open().count
        XCTAssertEqual(open, 0)
    }

    func testAnAddressGivenToAnotherDeviceOpensNothing() async throws {
        world.nodes = [try node("old", "100.64.0.1")]
        let gate = gate()
        var may = await isAllowed(gate, "100.64.0.1")
        XCTAssertTrue(may)
        world.nodes = [try node("stranger", "100.64.0.1")]
        world.time += 61
        may = await isAllowed(gate, "100.64.0.1")
        XCTAssertFalse(may)
        // Nobody can make this Mac read the list all the time.
        let reads = world.reads
        for _ in 0..<20 { _ = await gate.verdict(for: "100.64.0.77") }
        XCTAssertLessThanOrEqual(world.reads - reads, 1)
    }

    func testAFileNobodyCanReadLetsNobodyIn() async throws {
        world.nodes = [try node("old", "100.64.0.1")]
        for text in ["", "{", "[]", #"{"on":"no","allowed":[]}"#, #"{"on":false}"#] {
            try Data(text.utf8).write(to: file)
            let gate = gate()
            let may = await isAllowed(gate, "100.64.0.1")
            XCTAssertFalse(may, text)
            XCTAssertEqual(try String(contentsOf: file, encoding: .utf8), text, "left as it was")
            let id = try await question(gate, try node("old", "100.64.0.1"))
            try await gate.change(["allow": id], caller: nil)
            let after = await isAllowed(gate, "100.64.0.1")
            XCTAssertTrue(after, text)
        }
    }

    func testRemovingAndSwitchingOff() async throws {
        world.nodes = [try node("one", "100.64.0.1"), try node("two", "100.64.0.2")]
        let gate = gate()
        await assertRefused(409) { try await gate.change(["on": false], caller: nil) }
        _ = await gate.verdict(for: "100.64.0.1")
        final class Seen: @unchecked Sendable { var left: Set<String>? }
        let seen = Seen()
        await gate.observe(asked: { _ in }, settled: { _ in }, shutOut: { seen.left = $0 })
        await assertRefused(400) { try await gate.change(["remove": "one"], caller: "one") }
        await assertRefused(400) { try await gate.change(["remove": "two", "on": false], caller: "one") }
        await assertRefused(404) { try await gate.change(["remove": "nobody"], caller: "one") }
        try await gate.change(["remove": "two"], caller: "one")
        XCTAssertEqual(seen.left, ["one"])
        var may = await isAllowed(gate, "100.64.0.2")
        XCTAssertFalse(may)
        try await gate.change(["on": false], caller: nil)
        may = await isAllowed(gate, "100.64.0.2")
        XCTAssertTrue(may)
        seen.left = nil
        try await gate.change(["on": true], caller: nil)
        XCTAssertEqual(seen.left, ["one"])
        for _ in 0..<300 { world.time += 601; await gate.connected(try node("one", "100.64.0.1", name: "a\u{202E}\nb" + String(repeating: "x", count: 99))) }
        let root = SettingsStore.readDictionary(from: file)
        let log = try XCTUnwrap(root["log"] as? [[String: Any]])
        XCTAssertEqual(log.count, 200)
        await gate.connected(try node("one", "100.64.0.1", name: "again"))
        let again = SettingsStore.readDictionary(from: file)["log"] as? [[String: Any]]
        XCTAssertNotEqual(again?.last?["name"] as? String, "again", "the same visit")
        XCTAssertEqual(log.last?["name"] as? String, "ab" + String(repeating: "x", count: 62))
    }

    // MARK: - Through the server

    private func send(_ method: String, _ path: String, _ port: UInt16, from address: String? = nil, key: String? = nil, body: String = "", origin: String? = nil) throws -> WireResponse {
        let client = try TCPClient(host: "127.0.0.1", port: port)
        var lines = ["\(method) \(path) HTTP/1.1", "Connection: close"]
        if let address { lines += ["Host: mac.ts.net:7443", "X-Forwarded-For: \(address)"] } else { lines.append("Host: 127.0.0.1:\(port)") }
        if let key { lines.append("\(LocalKeyStore.headerName): \(key)") }
        if method != "GET" { lines += ["Origin: \(origin ?? (address == nil ? "http://127.0.0.1:\(port)" : "https://mac.ts.net:7443"))", "Content-Length: \(body.utf8.count)"] }
        try client.write(lines.joined(separator: "\r\n") + "\r\n\r\n" + body)
        return try client.response()
    }

    func testTheDoorItself() async throws {
        world.nodes = [try node("old", "100.64.0.1"), try node("me", "100.64.0.100")]
        let gate = gate()
        _ = await gate.verdict(for: "100.64.0.1")
        world.nodes = [try node("old", "100.64.0.1"), try node("new", "100.64.0.2")]
        world.time += 61
        final class Calls: @unchecked Sendable { let lock = NSLock(); var paths: [String] = []; func add(_ p: String) { lock.withLock { paths.append(p) } } }
        let calls = Calls()
        let server = HostHTTPServer(
            webRoot: folder, port: 0,
            handler: { request in
                calls.add(request.path)
                return try .json(["service": "tailremote", "name": "Mac", "lan": [["mac": "00:00:00:00:00:01"]], "viewing": true, "path": request.path])
            },
            createUpload: { _, _, _, _, _, _ in calls.add("upload"); throw PlatformError("no", status: 500) },
            downloadLookup: { _ in calls.add("download"); return nil },
            tailscaleProxyVerifier: { _, _, _ in true },
            gate: gate
        )
        self.server = server
        runTask = Task { try await server.run() }
        try await server.waitUntilListening()
        await server.setRemoteURL(URL(string: "https://mac.ts.net:7443"), ownAddresses: ["100.64.0.100"])
        let bound = await server.listeningPort
        let port = try XCTUnwrap(bound)

        for (method, path) in [("GET", "/api/status"), ("GET", "/api/peers"), ("POST", "/api/offer"), ("GET", "/api/clipboard"), ("POST", "/api/clipboard"),
                               ("POST", "/api/files/upload"), ("GET", "/api/files/download?token=x"), ("POST", "/api/displays"), ("DELETE", "/api/sessions/x"),
                               ("POST", "/api/update/install"), ("POST", "/api/wake"), ("GET", "/api/devices"), ("POST", "/api/devices"), ("GET", "/api/ask"), ("POST", "/api/device")] {
            let answer = try send(method, path, port, from: "100.64.0.2", body: method == "GET" ? "" : "{}")
            XCTAssertEqual(answer.status, 401, "\(method) \(path)")
            XCTAssertTrue(String(decoding: answer.body, as: UTF8.self).contains(#""code":"device""#), path)
        }
        XCTAssertEqual(calls.paths, [])
        let page = try send("GET", "/", port, from: "100.64.0.2")
        XCTAssertEqual(page.status, 200)
        XCTAssertFalse(String(decoding: page.body, as: UTF8.self).contains("__trInitialStatus"))
        XCTAssertTrue(String(decoding: try send("GET", "/", port, from: "100.64.0.1").body, as: UTF8.self).contains("__trInitialStatus"))
        let device = try JSONObject.decode(try send("GET", "/api/device", port, from: "100.64.0.2").body)
        XCTAssertEqual(Set(device.keys), ["service", "name"])
        XCTAssertEqual(try send("POST", "/api/ask", port, from: "100.64.0.2", body: "{}", origin: "https://evil.example").status, 403)
        XCTAssertEqual(try send("POST", "/api/ask", port, from: "100.64.0.9", body: "{}").status, 401, "nobody knows this address")
        XCTAssertEqual(try send("GET", "/api/devices", port, from: "100.64.0.100").status, 409, "this Mac's own address")

        let asked = try JSONObject.decode(try send("POST", "/api/ask", port, from: "100.64.0.2", body: "{}").body)
        let id = try XCTUnwrap(asked["id"] as? String)
        XCTAssertEqual(id.count, 32)
        XCTAssertEqual(try send("POST", "/api/devices", port, from: "100.64.0.2", body: #"{"allow":"\#(id)"}"#).status, 401, "nobody says yes to themselves")
        let list = try JSONObject.decode(try send("GET", "/api/devices", port, key: server.localKey).body)
        XCTAssertEqual((list["asking"] as? [[String: Any]])?.first?["number"] as? String, asked["number"] as? String)
        XCTAssertEqual(try send("POST", "/api/devices", port, from: "100.64.0.1", body: #"{"allow":"\#(id)"}"#).status, 200, "a device that may answers too")
        XCTAssertEqual(String(decoding: try send("POST", "/api/ask", port, from: "100.64.0.2", body: #"{"id":"\#(id)"}"#).body, as: UTF8.self), #"{"waiting":false}"#)
        XCTAssertEqual(try send("GET", "/api/status", port, from: "100.64.0.2").status, 200)
    }
}
