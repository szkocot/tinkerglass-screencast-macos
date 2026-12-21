public struct StreamMetrics: Equatable {
    public let framerate: Double
    public let droppedFrames: UInt64
    public let bitrate: Double
    public let maxBitrate: Double
    public let hasBridgeStats: Bool
}

struct StreamMeter {
    private var start: Double
    private var frames = 0
    private var bytes: UInt64 = 0
    private var dropped: UInt64 = 0
    private var peak = 0.0
    private var hasBridgeStats = false

    init(start: Double) { self.start = start }

    mutating func record(bytes: Int, accepted: Bool) {
        self.bytes += UInt64(bytes)
        if accepted { frames += 1 } else { dropped += 1 }
    }

    mutating func bridgeDropped(_ delta: UInt32) {
        hasBridgeStats = true
        dropped += UInt64(delta)
    }

    mutating func sample(at now: Double) -> StreamMetrics {
        let elapsed = max(now - start, 0.001)
        let bitrate = Double(bytes) * 8 / (1_000_000 * elapsed)
        peak = max(peak, bitrate)
        let snapshot = StreamMetrics(framerate: Double(frames) / elapsed, droppedFrames: dropped,
                                     bitrate: bitrate, maxBitrate: peak, hasBridgeStats: hasBridgeStats)
        start = now
        frames = 0
        bytes = 0
        return snapshot
    }
}
