import Foundation

/// Which devices of the tailnet may control this Mac. Whoever was in the tailnet when this began may; a device that
/// joins later waits for a yes, here or on a device that may already. So a tailnet account in the wrong hands is not enough.
/// Devices are told apart by Tailscale's own ID: an address can be given to another device.
actor DeviceGate {
    struct Device: Equatable {
        let id: String
        var name: String
        let since: Int
    }

    struct Question: Sendable, Equatable {
        let id: String
        let device: String
        let name: String
        let number: String
        let until: Date
        var refused = false
    }

    struct Entry {
        let at: Int
        let id: String
        let name: String
        let what: String
    }

    enum Verdict {
        case allowed
        case asks(TSAccess.Node)
        case unknown
    }

    static let questionTime: TimeInterval = 120
    static let refusedTime: TimeInterval = 60
    static let listTime: TimeInterval = 60
    static let rereadTime: TimeInterval = 5
    static let maxQuestions = 8
    static let maxAllowed = 256
    static let maxLog = 200

    static var defaultURL: URL {
        SettingsStore.defaultURL.deletingLastPathComponent().appendingPathComponent("devices.json")
    }

    private let url: URL
    private let now: @Sendable () -> Date
    private let readNodes: @Sendable () async -> [TSAccess.Node]?
    private var nodes: [TSAccess.Node] = []
    private var readAt = Date.distantPast
    private var triedAt = Date.distantPast
    private var reading: Task<[TSAccess.Node]?, Never>?

    private var on = true
    private var allowed: [Device] = []
    private var log: [Entry] = []
    /// False until the first list of devices was written down.
    private var known = false
    /// The file is there and cannot be understood: nobody is allowed until somebody at this Mac says so.
    private var broken = false
    private var questions: [Question] = []
    private var refusedUntil: [String: Date] = [:]

    private var onAsked: (@Sendable (Question) -> Void)?
    private var onSettled: (@Sendable (String) -> Void)?
    /// Ends the sessions of every device that the given ones do not name.
    private var onShutOut: (@Sendable (Set<String>) -> Void)?
    private var onChange: (@Sendable (Overview) -> Void)?

    init(
        url: URL = DeviceGate.defaultURL,
        now: @escaping @Sendable () -> Date = { Date() },
        readNodes: @escaping @Sendable () async -> [TSAccess.Node]? = {
            await withCheckedContinuation { cont in TSAccess.peers { cont.resume(returning: try? $0.get()) } }
        }
    ) {
        self.url = url
        self.now = now
        self.readNodes = readNodes
        guard FileManager.default.fileExists(atPath: url.path) else { return }
        known = true
        let root = SettingsStore.readDictionary(from: url)
        guard let on = JSONObject.bool(root, "on"), let rows = root["allowed"] as? [[String: Any]] else {
            broken = true
            return
        }
        self.on = on
        allowed = rows.compactMap { row in
            guard let id = row["id"] as? String, !id.isEmpty else { return nil }
            return Device(id: id, name: Self.clean(row["name"] as? String), since: JSONObject.int(row, "since") ?? 0)
        }
        log = (root["log"] as? [[String: Any]] ?? []).compactMap { row in
            guard let at = JSONObject.int(row, "at"), let id = row["id"] as? String, let what = row["what"] as? String else { return nil }
            return Entry(at: at, id: id, name: Self.clean(row["name"] as? String), what: what)
        }
    }

    func observe(
        asked: @escaping @Sendable (Question) -> Void,
        settled: @escaping @Sendable (String) -> Void,
        shutOut: @escaping @Sendable (_ allowed: Set<String>) -> Void,
        changed: @escaping @Sendable (Overview) -> Void = { _ in }
    ) {
        onChange = changed
        defer { tell() }
        onAsked = asked
        onSettled = settled
        onShutOut = shutOut
    }

    // MARK: - Who is it

    /// The list of devices as Tailscale gave it. Those in the very first one may from now on.
    func learn(_ list: [TSAccess.Node]) {
        // Rented exit servers, hundreds of them: they would fill the list, and nobody sits at one.
        nodes = list.filter { !$0.DNSName.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: ".")).hasSuffix(".mullvad.ts.net") }
        readAt = now()
        defer { tell() }
        guard !known else { return }
        known = true
        allowed = nodes.prefix(Self.maxAllowed).map { Device(id: $0.ID, name: Self.name(of: $0), since: seconds) }
        do { try save() } catch { NSLog("Lance Remote devices: %@", error.localizedDescription) }
    }

    func verdict(for address: String?) async -> Verdict {
        let node = await node(at: address)
        guard known else { return .unknown }
        if !on { return .allowed }
        guard let node else { return .unknown }
        return mayControl(node.ID) ? .allowed : .asks(node)
    }

    func id(at address: String?) async -> String? { await node(at: address)?.ID }

    func mayControl(_ id: String) -> Bool { known && (!on || allowed.contains { $0.id == id }) }

    private func node(at address: String?) async -> TSAccess.Node? {
        guard let address = address?.lowercased(), !address.isEmpty else { return nil }
        func find() -> TSAccess.Node? {
            nodes.first { $0.TailscaleIPs?.contains { $0.lowercased() == address } == true }
        }
        // An old list may still give an address to a device that is gone.
        if find() == nil || now().timeIntervalSince(readAt) >= Self.listTime { await reread() }
        return find()
    }

    private func reread() async {
        if reading == nil {
            guard now().timeIntervalSince(triedAt) >= Self.rereadTime else { return }
            triedAt = now()
            reading = Task { [readNodes] in await readNodes() }
        }
        guard let task = reading else { return }
        let found = await task.value
        guard reading == task else { return } // another request that waited has taken it in
        reading = nil
        if let found { learn(found) }
    }

    // MARK: - Asking

    enum Answer: Equatable {
        case asked(id: String, number: String)
        case waiting
        case allowed
        case refused
        case unanswered
        case tooSoon(Int)
    }

    func ask(_ node: TSAccess.Node, questionID: String?) -> Answer {
        if mayControl(node.ID) { return .allowed }
        expire()
        if let questionID {
            guard let question = questions.first(where: { $0.id == questionID && $0.device == node.ID }) else { return .unanswered }
            return question.refused ? .refused : .waiting
        }
        if let until = refusedUntil[node.ID] { return .tooSoon(max(1, Int(until.timeIntervalSince(now()).rounded(.up)))) }
        drop { $0.device == node.ID }
        while questions.count >= Self.maxQuestions { drop { [first = questions[0].id] in $0.id == first } }
        var number: String
        repeat { number = String(Int.random(in: 10...99)) } while questions.contains { $0.number == number }
        let question = Question(
            id: (0..<4).map { _ in String(format: "%08x", UInt32.random(in: .min ... .max)) }.joined(),
            device: node.ID, name: Self.name(of: node), number: number, until: now().addingTimeInterval(Self.questionTime)
        )
        questions.append(question)
        onAsked?(question)
        return .asked(id: question.id, number: number)
    }

    /// Questions nobody has answered yet.
    func open() -> [Question] {
        expire()
        return questions.filter { !$0.refused }
    }

    private func expire() {
        let time = now()
        refusedUntil = refusedUntil.filter { $0.value > time }
        drop { $0.until <= time }
    }

    private func drop(_ gone: (Question) -> Bool) {
        let ended = questions.filter(gone)
        guard !ended.isEmpty else { return }
        questions.removeAll(where: gone)
        for question in ended where !question.refused { onSettled?(question.id) }
    }

    // MARK: - Deciding

    /// What `POST /api/devices` asks for. `caller` is nil for somebody at this Mac.
    func change(_ body: [String: Any], caller: String?) throws {
        let keys = ["allow", "refuse", "remove", "on"].filter { body[$0] != nil }
        let unclear = PlatformError("Say one of allow, refuse, remove or on.", status: 400)
        guard keys.count == 1, let key = keys.first else { throw unclear }
        guard known else { throw PlatformError("The list of devices is not ready yet.", status: 409) }
        expire()
        defer { tell() }
        if key == "on" {
            guard let value = JSONObject.bool(body, "on") else { throw unclear }
            let before = on
            on = value
            if on && !before { onShutOut?(Set(allowed.map(\.id))) }
            try save(decided: true) { self.on = before || self.on }
            return
        }
        guard let id = body[key] as? String else { throw unclear }
        if key == "remove" {
            guard id != caller else { throw PlatformError("This device cannot remove itself.", status: 400) }
            guard let gone = allowed.first(where: { $0.id == id }) else { throw PlatformError("No such device.", status: 404) }
            allowed.removeAll { $0.id == id }
            add("removed", id: id, name: gone.name)
            if on { onShutOut?(Set(allowed.map(\.id))) }
            try save(decided: true)
            return
        }
        guard let index = questions.firstIndex(where: { $0.id == id && !$0.refused }) else {
            throw PlatformError("This question has ended.", status: 404)
        }
        let question = questions[index]
        if key == "allow" {
            guard allowed.count < Self.maxAllowed else { throw PlatformError("Too many devices. Remove one first.", status: 409) }
            allowed.append(Device(id: question.device, name: question.name, since: seconds))
            add("allowed", id: question.device, name: question.name)
            try save(decided: true) {
                self.allowed.removeAll { $0.id == question.device }
                self.log.removeLast()
            }
            questions.remove(at: index)
        } else {
            questions[index].refused = true
            refusedUntil[question.device] = now().addingTimeInterval(Self.refusedTime)
            add("refused", id: question.device, name: question.name)
            try? save()
        }
        onSettled?(id)
    }

    /// For the menu, which cannot wait for an answer: told after every change.
    struct Overview: Sendable, Equatable {
        var on = true
        var devices: [Row] = []
        struct Row: Sendable, Equatable { let id, name: String }
    }

    private func tell() {
        let names = Dictionary(nodes.map { ($0.ID, Self.name(of: $0)) }, uniquingKeysWith: { first, _ in first })
        onChange?(Overview(on: on, devices: allowed.map { .init(id: $0.id, name: names[$0.id] ?? $0.name) }))
    }

    func connected(_ node: TSAccess.Node) {
        // A weak network connects again and again; that is one visit.
        if let last = log.last, last.what == "connected", last.id == node.ID, seconds - last.at < 600 { return }
        add("connected", id: node.ID, name: Self.name(of: node))
        try? save()
    }

    func payload(caller: String?) -> [String: Any] {
        let asking = open()
        let time = now()
        let current = Dictionary(nodes.map { ($0.ID, $0) }, uniquingKeysWith: { first, _ in first })
        return [
            "on": on,
            "allowed": allowed.map { device -> [String: Any] in
                let node = current[device.id]
                return ["id": device.id, "name": node.map(Self.name(of:)) ?? device.name, "since": device.since,
                        "online": node?.Online == true, "here": device.id == caller]
            },
            "asking": asking.map { ["id": $0.id, "name": $0.name, "number": $0.number, "left": max(0, Int($0.until.timeIntervalSince(time)))] as [String: Any] },
            "log": log.suffix(50).reversed().map(Self.dictionary(of:)),
        ]
    }

    // MARK: - Writing it down

    private var seconds: Int { Int(now().timeIntervalSince1970) }

    private func add(_ what: String, id: String, name: String) {
        log.append(Entry(at: seconds, id: id, name: name, what: what))
        log.removeFirst(max(0, log.count - Self.maxLog))
    }

    /// Only somebody's decision replaces a file that cannot be understood, not a line of the log.
    private func save(decided: Bool = false, undo: () -> Void = {}) throws {
        if broken && !decided { return }
        do {
            try SettingsStore.writeDictionary([
                "on": on,
                "allowed": allowed.map { ["id": $0.id, "name": $0.name, "since": $0.since] as [String: Any] },
                "log": log.map(Self.dictionary(of:)),
            ], to: url)
            broken = false
        } catch {
            undo()
            throw PlatformError("Could not save the list of devices.", status: 500)
        }
    }

    private static func dictionary(of entry: Entry) -> [String: Any] {
        ["at": entry.at, "id": entry.id, "name": entry.name, "what": entry.what]
    }

    static func name(of node: TSAccess.Node) -> String {
        // Every Android phone calls itself "localhost"; its name in the tailnet tells it apart.
        let own = clean(node.HostName)
        if !own.isEmpty && own.lowercased() != "localhost" { return own }
        return clean(node.DNSName.split(separator: ".").first.map(String.init) ?? node.ID)
    }

    /// The other side chose this name, and a question shows it.
    private static func clean(_ name: String?) -> String {
        let plain = (name ?? "").unicodeScalars.filter {
            ![.control, .format, .lineSeparator, .paragraphSeparator].contains($0.properties.generalCategory)
        }
        return String(String(String.UnicodeScalarView(plain)).trimmingCharacters(in: .whitespaces).prefix(64))
    }
}
