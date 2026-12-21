import Foundation

public struct SavedSources {
    public private(set) var entries: [Endpoint] = []

    public init(_ storage: String) {
        for line in storage.split(whereSeparator: \.isNewline) {
            if let endpoint = Endpoint(String(line)) { _ = add(endpoint) }
        }
    }

    public var storage: String { entries.map(\.label).joined(separator: "\n") }

    @discardableResult
    public mutating func add(_ endpoint: Endpoint) -> Bool {
        guard !entries.contains(endpoint) else { return false }
        entries.append(endpoint)
        return true
    }

    public mutating func remove(_ endpoint: Endpoint) { entries.removeAll { $0 == endpoint } }
}

// Owned by one window. Each tile holds a claim on its endpoint.
public struct SharedSources<Feed> {
    private var entries: [Endpoint: (feed: Feed, tiles: Int)] = [:]

    public init() {}

    public mutating func acquire(_ endpoint: Endpoint, make: () -> Feed) -> Feed {
        if let entry = entries[endpoint] {
            entries[endpoint] = (entry.feed, entry.tiles + 1)
            return entry.feed
        }
        let feed = make()
        entries[endpoint] = (feed, 1)
        return feed
    }

    // Only the last tile gets the feed back to shut down.
    public mutating func release(_ endpoint: Endpoint) -> Feed? {
        guard let entry = entries[endpoint] else { return nil }
        if entry.tiles > 1 {
            entries[endpoint] = (entry.feed, entry.tiles - 1)
            return nil
        }
        entries.removeValue(forKey: endpoint)
        return entry.feed
    }
}

// One producer, several independent display queues. New and backpressured
// consumers rejoin at an IDR without stalling consumers that can keep up.
public final class SampleFanout<Sample> {
    private struct Sink {
        var needsKey = true
        let submit: (Sample) -> Bool
    }

    private let lock = NSLock()
    private var sinks: [UUID: Sink] = [:]

    public init() {}

    @discardableResult
    public func add(_ submit: @escaping (Sample) -> Bool) -> UUID {
        let id = UUID()
        lock.lock(); defer { lock.unlock() }
        sinks[id] = Sink(submit: submit)
        return id
    }

    public func remove(_ id: UUID) {
        lock.lock(); defer { lock.unlock() }
        sinks.removeValue(forKey: id)
    }

    public func reset() {
        lock.lock(); defer { lock.unlock() }
        for id in Array(sinks.keys) { sinks[id]?.needsKey = true }
    }

    public func offer(_ sample: Sample, isKey: Bool) -> Bool {
        lock.lock(); defer { lock.unlock() }
        var accepted = false
        for id in Array(sinks.keys) {
            guard var sink = sinks[id], isKey || !sink.needsKey else { continue }
            let submitted = sink.submit(sample)
            sink.needsKey = !submitted
            sinks[id] = sink
            accepted = submitted || accepted
        }
        return accepted
    }
}
