import Foundation
import Network
import CoreMedia

public final class Receiver {
    public enum State {
        case connecting, waitingForVideo, playing(VideoFormat), ended(String)
    }

    public struct VideoFormat: Equatable {
        public let width: Int
        public let height: Int
        public let fps: Int

        public var description: String { "\(width) × \(height) · \(fps) fps" }
    }

    private let queue = DispatchQueue(label: "ScreenCast.receiver")
    private let connection: NWConnection
    private let onState: (State) -> Void
    private let onMetrics: (StreamMetrics) -> Void
    private var meter = StreamMeter(start: 0)
    private let onSample: (CMSampleBuffer) -> Bool
    private let nonce = UInt32.random(in: 1...UInt32.max)
    private lazy var wire = Wire(nonce: nonce)
    private var packer = VideoPacker()
    private var timer: DispatchSourceTimer?
    private var finished = false
    private var ready = false
    private var dimensions: VideoFormat?
    private var started = DispatchTime.now()
    private var imageAt: DispatchTime?
    private var sequence: UInt32?

    public init(endpoint: Endpoint, onState: @escaping (State) -> Void, onSample: @escaping (CMSampleBuffer) -> Bool,
                onMetrics: @escaping (StreamMetrics) -> Void = { _ in }) {
        let tcp = NWProtocolTCP.Options()
        tcp.noDelay = true
        connection = NWConnection(host: NWEndpoint.Host(endpoint.host), port: NWEndpoint.Port(rawValue: endpoint.port)!,
                                  using: NWParameters(tls: nil, tcp: tcp))
        self.onState = onState
        self.onSample = onSample
        self.onMetrics = onMetrics
    }

    public func start() {
        queue.async { [self] in
            guard !finished, timer == nil else { return }
            started = .now()
            onState(.connecting)
            connection.stateUpdateHandler = { [weak self] state in
                guard let self, !self.finished else { return }
                switch state {
                case .ready where !self.ready:
                    self.ready = true
                    self.meter = StreamMeter(start: Double(DispatchTime.now().uptimeNanoseconds) / 1e9)
                    self.timer?.schedule(deadline: .now() + 1, repeating: 1)
                    self.send(Wire.hello(self.nonce))
                    self.read()
                case .failed(let error): self.end(error.localizedDescription)
                default: break
                }
            }
            let timer = DispatchSource.makeTimerSource(queue: queue)
            timer.schedule(deadline: .now() + 1, repeating: 1)
            timer.setEventHandler { [weak self] in self?.tick() }
            self.timer = timer
            timer.resume()
            connection.start(queue: queue)
        }
    }

    private func tick() {
        let now = DispatchTime.now().uptimeNanoseconds
        if let imageAt {
            if now - imageAt.uptimeNanoseconds > 6_000_000_000 {
                end("Video stopped. Check the goggles and Wi-Fi, then reconnect.")
                return
            }
        } else if now - started.uptimeNanoseconds > 10_000_000_000 {
            end(dimensions == nil
                ? "No Screen Cast reply. Check the IP, Wi-Fi and Screen Cast on the goggles."
                : "No decodable video. Check that the goggles show a live image.")
            return
        }
        if ready {
            if dimensions != nil { onMetrics(meter.sample(at: Double(now) / 1e9)) }
            send(Wire.ping(now / 1_000))
        }
    }

    private func send(_ bytes: Data) {
        connection.send(content: bytes, completion: .contentProcessed { [weak self] error in
            if let error { self?.end(error.localizedDescription) }
        })
    }

    private func read() {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65_536) { [weak self] data, _, eof, error in
            guard let self, !self.finished else { return }
            do {
                for message in try self.wire.receive(data ?? Data()) {
                    switch message {
                    case .info(let w, let h, let fps):
                        self.dimensions = VideoFormat(width: w, height: h, fps: fps)
                        self.onState(.waitingForVideo)
                    case .frame(let number, let video):
                        guard let dimensions = self.dimensions else { continue }
                        if let previous = self.sequence, previous &+ 1 != number { self.packer.resync() }
                        self.sequence = number
                        let sample = self.packer.sample(video)
                        let accepted = sample.map(self.onSample) ?? false
                        self.meter.record(bytes: video.count, accepted: accepted)
                        if sample != nil && !accepted { self.packer.resync() }
                        if accepted {
                            if self.imageAt == nil { self.onState(.playing(dimensions)) }
                            self.imageAt = .now()
                        }
                    case .stats(let dropped):
                        self.meter.bridgeDropped(dropped)
                    case .end(let reason):
                        self.end(reason.isEmpty ? "The goggles ended Screen Cast." : "Screen Cast ended: \(reason)")
                        return
                    }
                }
            } catch { self.end(error.localizedDescription); return }
            if let error { self.end(error.localizedDescription) }
            else if eof { self.end("The goggles closed the connection.") }
            else { self.read() }
        }
    }

    public func stop() { queue.async { [self] in end("Disconnected", graceful: true) } }

    private func end(_ detail: String, graceful: Bool = false) {
        guard !finished else { return }
        finished = true
        timer?.cancel()
        timer = nil
        connection.stateUpdateHandler = nil
        if graceful, ready {
            let transport = connection
            transport.send(content: Wire.quit, completion: .contentProcessed { _ in transport.cancel() })
            queue.asyncAfter(deadline: .now() + 0.4) { transport.cancel() }
        } else { connection.cancel() }
        onState(.ended(detail))
    }
}
