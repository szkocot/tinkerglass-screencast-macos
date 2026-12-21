import AppKit
import AVFoundation
import CastCore
import SwiftUI

@main
struct ScreenCastApp: App {
    var body: some Scene {
        WindowGroup("TinkerGlass Screen Cast") { CastWindow() }
            .defaultSize(width: 940, height: 620)
    }
}

final class CastModel: ObservableObject {
    @Published var address = "192.168.4.1"
    @Published private(set) var status = "Connect your Mac to the goggles’ hotspot, then start Screen Cast on the goggles."
    @Published private(set) var connected = false
    @Published private(set) var metrics: StreamMetrics?
    @Published private(set) var showVideo = false
    @Published private(set) var surface = AVSampleBufferDisplayLayer()
    private var service: Receiver?
    private var session = UUID()

    func connect() {
        guard service == nil else { return }
        guard let endpoint = Endpoint(address) else {
            status = "Enter an IPv4 address, optionally with a port (for example 192.168.4.1:47800)."
            return
        }

        let layer = AVSampleBufferDisplayLayer()
        layer.videoGravity = .resizeAspect
        surface = layer
        let renderer = layer.sampleBufferRenderer
        let id = UUID()
        session = id
        showVideo = false
        metrics = nil
        connected = true
        status = "Connecting…"
        service = Receiver(endpoint: endpoint, onState: { [weak self] state in
            DispatchQueue.main.async {
                guard let self, self.session == id else { return }
                switch state {
                case .connecting: self.status = "Connecting…"
                case .waitingForVideo: self.status = "Connected · waiting for video…"
                case .playing(let video): self.status = "Live · \(video)"; self.showVideo = true
                case .ended(let reason):
                    self.status = reason; self.connected = false; self.showVideo = false; self.service = nil
                }
            }
        }, onSample: { sample in
            if renderer.requiresFlushToResumeDecoding {
                renderer.flush()
                return false
            }
            guard renderer.isReadyForMoreMediaData else { return false }
            renderer.enqueue(sample)
            return true
        }, onMetrics: { [weak self] metrics in
            DispatchQueue.main.async {
                guard let self, self.session == id else { return }
                self.metrics = metrics
            }
        })
        service?.start()
    }

    func disconnect() {
        session = UUID()
        service?.stop()
        service = nil
        showVideo = false
        connected = false
        status = "Disconnected"
    }

    deinit { service?.stop() }
}

struct CastWindow: View {
    @StateObject private var model = CastModel()
    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Image(systemName: "display").imageScale(.large).accessibilityHidden(true)
                TextField("Goggles IP", text: $model.address)
                    .textFieldStyle(.roundedBorder)
                    .frame(maxWidth: 250)
                    .disabled(model.connected)
                    .onSubmit { model.connect() }
                Button("Connect") { model.connect() }
                    .keyboardShortcut(.defaultAction)
                    .disabled(model.connected)
                Button("Disconnect") { model.disconnect() }
                    .disabled(!model.connected)
                Spacer()
            }.padding(14)
            ZStack {
                Color.black
                if model.showVideo {
                    DisplayView(surface: model.surface)
                        .accessibilityLabel("Live video")
                } else {
                    Image(systemName: "video")
                        .font(.system(size: 36, weight: .light)).foregroundStyle(.white.opacity(0.55))
                        .accessibilityHidden(true)
                }
            }
            VStack(alignment: .leading, spacing: 5) {
                Text(model.status).font(.callout).foregroundStyle(.secondary)
                MetricsBar(metrics: model.metrics)
            }.frame(maxWidth: .infinity, alignment: .leading).padding(12)
        }
        .frame(minWidth: 500, minHeight: 340)
        .onDisappear { model.disconnect() }
    }
}

struct DisplayView: NSViewRepresentable {
    let surface: AVSampleBufferDisplayLayer
    func makeNSView(context: Context) -> LayerView {
        let view = LayerView()
        view.wantsLayer = true
        view.layer = surface
        return view
    }
    func updateNSView(_ view: LayerView, context: Context) {
        if view.layer !== surface { view.layer = surface }
    }
}

final class LayerView: NSView {
    override var isFlipped: Bool { false }
}

struct MetricsBar: View {
    let metrics: StreamMetrics?
    var body: some View {
        HStack(spacing: 12) {
            metric("Framerate", metrics.map { String(format: "%.1f fps", $0.framerate) } ?? "–",
                   help: "Frames accepted by the Mac's display renderer per second.")
            metric("Dropped frames", metrics.map { String($0.droppedFrames) + ($0.hasBridgeStats ? "" : "*") } ?? "–",
                   help: "Session total: goggles' reported drops plus frames skipped by the app. * Mac skips only; no goggles statistics received yet.")
            metric("Bitrate", metrics.map { String(format: "%.2f Mb/s", $0.bitrate) } ?? "–",
                   help: "Received H.264 payload per second, excluding protocol overhead.")
            metric("Max bitrate", metrics.map { String(format: "%.2f Mb/s", $0.maxBitrate) } ?? "–",
                   help: "Highest measured one-second bitrate since connecting, not an encoder limit.")
        }
        .font(.caption).lineLimit(1).minimumScaleFactor(0.75)
    }

    private func metric(_ label: String, _ value: String, help: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label).foregroundStyle(.secondary)
            Text(value).monospacedDigit()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .help(help)
        .accessibilityElement(children: .combine)
    }
}
