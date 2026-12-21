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

final class CastModel: ObservableObject, Identifiable {
    let id = UUID()
    @Published var address: String
    @Published private(set) var status = "Connect your Mac to the goggles’ hotspot, then start Screen Cast on the goggles."
    @Published private(set) var connected = false
    @Published private(set) var metrics: StreamMetrics?
    @Published private(set) var showVideo = false
    @Published private(set) var surface = AVSampleBufferDisplayLayer()
    private(set) var activeEndpoint: Endpoint?
    private var service: Receiver?
    private var session = UUID()

    init(address: String = "") { self.address = address }

    func connect(isInUse: (Endpoint) -> Bool) {
        guard service == nil else { return }
        guard let endpoint = Endpoint(address) else {
            status = "Enter an IPv4 address, optionally with a port (for example 192.168.4.1:47800)."
            return
        }

        guard !isInUse(endpoint) else {
            status = "This address is already connected in another source."
            return
        }
        activeEndpoint = endpoint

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
                    self.status = reason; self.connected = false; self.showVideo = false; self.service = nil; self.activeEndpoint = nil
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
        activeEndpoint = nil
        showVideo = false
        connected = false
        status = "Disconnected"
    }

    deinit { service?.stop() }
}

struct CastWindow: View {
    @State private var sources = [CastModel(address: "192.168.4.1")]

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Label("\(sources.count) / \(SourceGrid.limit) sources", systemImage: "rectangle.split.2x2")
                    .font(.callout).foregroundStyle(.secondary)
                Spacer()
                Button {
                    if sources.count < SourceGrid.limit { sources.append(CastModel()) }
                } label: {
                    Label("Add Source", systemImage: "plus")
                }
                .disabled(sources.count >= SourceGrid.limit)
            }
            .padding(.horizontal, 12).padding(.vertical, 8)
            Divider()
            GeometryReader { proxy in
                let rows = SourceGrid.rows(for: sources.count)
                let columns = rows.first?.count ?? 1
                let gap: CGFloat = 6
                let width = max(0, (proxy.size.width - gap * CGFloat(columns - 1)) / CGFloat(columns))
                let height = max(0, (proxy.size.height - gap * CGFloat(rows.count - 1)) / CGFloat(rows.count))
                ZStack(alignment: .topLeading) {
                    // Stable model IDs keep surviving video surfaces mounted when a tile moves.
                    ForEach(Array(sources.enumerated()), id: \.element.id) { index, model in
                        CastTile(model: model, index: index,
                                 canRemove: sources.count > 1, compact: sources.count > 1,
                                 isInUse: { endpoint in
                                     sources.contains { $0.id != model.id && $0.activeEndpoint == endpoint }
                                 },
                                 remove: {
                                     guard sources.count > 1 else { return }
                                     model.disconnect()
                                     sources.removeAll { $0.id == model.id }
                                 })
                        .frame(width: width, height: height)
                        .position(x: width / 2 + CGFloat(index % columns) * (width + gap),
                                  y: height / 2 + CGFloat(index / columns) * (height + gap))
                    }
                }
                .frame(width: proxy.size.width, height: proxy.size.height)
            }
        }
        .frame(minWidth: sources.count > 1 ? 760 : 500,
               minHeight: sources.count >= 3 ? 490 : 340)
        .onDisappear { sources.forEach { $0.disconnect() } }
    }
}

struct CastTile: View {
    @ObservedObject var model: CastModel
    let index: Int
    let canRemove: Bool
    let compact: Bool
    let isInUse: (Endpoint) -> Bool
    let remove: () -> Void

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 6) {
                Text("Source \(index + 1)").font(.caption).foregroundStyle(.secondary)
                    .fixedSize()
                TextField("Goggles IP", text: $model.address)
                    .textFieldStyle(.roundedBorder)
                    .frame(maxWidth: 250)
                    .disabled(model.connected)
                    .onSubmit { model.connect(isInUse: isInUse) }
                if model.connected {
                    Button("Disconnect") { model.disconnect() }
                } else {
                    Button("Connect") { model.connect(isInUse: isInUse) }
                        .disabled(model.address.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                Spacer(minLength: 0)
                if canRemove {
                    Button(action: remove) {
                        Image(systemName: "xmark.circle")
                    }
                    .buttonStyle(.borderless)
                    .help("Remove source")
                    .accessibilityLabel("Remove source \(index + 1)")
                }
            }.padding(compact ? 8 : 12)
            ZStack {
                Color.black
                if model.showVideo {
                    DisplayView(surface: model.surface)
                        .accessibilityLabel("Live video for source \(index + 1)")
                } else {
                    Image(systemName: "video")
                        .font(.system(size: 36, weight: .light)).foregroundStyle(.white.opacity(0.55))
                        .accessibilityHidden(true)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            VStack(alignment: .leading, spacing: 5) {
                Text(model.status).font(.callout).foregroundStyle(.secondary)
                    .lineLimit(compact ? 1 : 2).help(model.status)
                MetricsBar(metrics: model.metrics)
            }.frame(maxWidth: .infinity, alignment: .leading).padding(compact ? 8 : 12)
        }
        .frame(minWidth: 0, maxWidth: .infinity, maxHeight: .infinity)
        .background(.regularMaterial)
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
