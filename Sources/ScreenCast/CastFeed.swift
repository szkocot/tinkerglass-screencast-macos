import AVFoundation
import CastCore
import SwiftUI

final class CastFeed: ObservableObject {
    let endpoint: Endpoint
    @Published private(set) var status = "Connecting…"
    @Published private(set) var connected = false
    @Published private(set) var metrics: StreamMetrics?
    @Published private(set) var format: Receiver.VideoFormat?
    private let fanout = SampleFanout<CMSampleBuffer>()
    private var service: Receiver?
    private var session = UUID()

    init(endpoint: Endpoint) { self.endpoint = endpoint }

    func attach(_ layer: AVSampleBufferDisplayLayer) -> UUID {
        let renderer = layer.sampleBufferRenderer
        return fanout.add { sample in
            if renderer.requiresFlushToResumeDecoding {
                renderer.flush()
                if !Self.isKey(sample) { return false }
            }
            guard renderer.isReadyForMoreMediaData else {
                renderer.flush()
                return false
            }
            renderer.enqueue(sample)
            return true
        }
    }

    func detach(_ sink: UUID) { fanout.remove(sink) }

    func connect() {
        guard service == nil else { return }
        let id = UUID()
        session = id
        format = nil
        metrics = nil
        connected = true
        status = "Connecting…"
        fanout.reset()
        let sink = fanout
        let receiver = Receiver(endpoint: endpoint, onState: { [weak self] state in
            DispatchQueue.main.async {
                guard let self, self.session == id else { return }
                switch state {
                case .connecting: self.status = "Connecting…"
                case .waitingForVideo: self.status = "Connected · waiting for video…"
                case .playing(let video): self.status = "Live · \(video.description)"; self.format = video
                case .ended(let reason):
                    self.status = reason; self.connected = false; self.format = nil; self.service = nil
                }
            }
        }, onSample: { sample in
            sink.offer(sample, isKey: Self.isKey(sample))
        }, onMetrics: { [weak self] metrics in
            DispatchQueue.main.async {
                guard let self, self.session == id else { return }
                self.metrics = metrics
            }
        })
        service = receiver
        receiver.start()
    }

    func disconnect() {
        session = UUID()
        service?.stop()
        service = nil
        connected = false
        format = nil
        status = "Disconnected"
    }

    private static func isKey(_ sample: CMSampleBuffer) -> Bool {
        guard let attachments = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false),
              CFArrayGetCount(attachments) > 0,
              let raw = CFArrayGetValueAtIndex(attachments, 0) else { return true }
        let values = Unmanaged<CFDictionary>.fromOpaque(raw).takeUnretainedValue()
        let key = Unmanaged.passUnretained(kCMSampleAttachmentKey_NotSync).toOpaque()
        return !CFDictionaryContainsKey(values, key)
    }

    deinit { service?.stop() }
}

final class CastGrid: ObservableObject {
    struct Tile: Identifiable {
        let id = UUID()
        let feed: CastFeed
        let layer: AVSampleBufferDisplayLayer
        let sink: UUID
    }

    @Published private(set) var tiles: [Tile] = []
    private var sources = SharedSources<CastFeed>()

    func add(_ endpoint: Endpoint) {
        guard tiles.count < SourceGrid.limit else { return }
        let feed = sources.acquire(endpoint) { CastFeed(endpoint: endpoint) }
        let layer = AVSampleBufferDisplayLayer()
        layer.videoGravity = .resizeAspect
        tiles.append(Tile(feed: feed, layer: layer, sink: feed.attach(layer)))
        feed.connect()
    }

    func remove(_ id: UUID) {
        guard let index = tiles.firstIndex(where: { $0.id == id }) else { return }
        let tile = tiles.remove(at: index)
        tile.feed.detach(tile.sink)
        sources.release(tile.feed.endpoint)?.disconnect()
    }

    func close() {
        for id in tiles.map(\.id) { remove(id) }
    }
}
