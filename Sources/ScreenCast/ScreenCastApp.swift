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

struct CastWindow: View {
    @StateObject private var grid = CastGrid()
    @AppStorage("savedScreenCastSources") private var saved = "192.168.4.1"
    @AppStorage("cropScreenCastToFourThree") private var cropToFourThree = false
    @State private var managing = false

    var body: some View {
        let tiles = grid.tiles
        VStack(spacing: 0) {
            HStack {
                Label("\(tiles.count) / \(SourceGrid.limit) sources", systemImage: "rectangle.split.2x2")
                    .font(.callout).foregroundStyle(.secondary)
                Spacer()
                Toggle("4:3", isOn: $cropToFourThree)
                    .toggleStyle(.switch).controlSize(.small).fixedSize()
                    .help("Center-crop all video to 4:3 without stretching.")
                    .accessibilityLabel("Crop all sources to 4:3")
                Button("Manage Addresses…") { managing = true }
                Menu {
                    ForEach(SavedSources(saved).entries, id: \.self) { endpoint in
                        Button(endpoint.label) { grid.add(endpoint) }
                    }
                    Divider()
                    Button("Add Address…") { managing = true }
                } label: {
                    Label("Add Source", systemImage: "plus")
                }
                .fixedSize()
                .disabled(tiles.count >= SourceGrid.limit)
            }
            .padding(.horizontal, 12).padding(.vertical, 8)
            Divider()
            if tiles.isEmpty {
                ContentUnavailableView("No Sources", systemImage: "video",
                    description: Text("Choose a saved address under Add Source. Choose it again to mirror that feed."))
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                GeometryReader { proxy in
                    let rows = SourceGrid.rows(for: tiles.count)
                    let columns = rows[0].count
                    let gap: CGFloat = 6
                    let width = max(0, (proxy.size.width - gap * CGFloat(columns - 1)) / CGFloat(columns))
                    let height = max(0, (proxy.size.height - gap * CGFloat(rows.count - 1)) / CGFloat(rows.count))
                    ZStack(alignment: .topLeading) {
                        ForEach(Array(tiles.enumerated()), id: \.element.id) { index, tile in
                            CastTile(feed: tile.feed, surface: tile.layer, index: index,
                                     compact: tiles.count > 1, cropToFourThree: cropToFourThree, remove: { grid.remove(tile.id) })
                                .frame(width: width, height: height)
                                .position(x: width / 2 + CGFloat(index % columns) * (width + gap),
                                          y: height / 2 + CGFloat(index / columns) * (height + gap))
                        }
                    }
                    .frame(width: proxy.size.width, height: proxy.size.height)
                }
            }
        }
        .frame(minWidth: tiles.count > 1 ? 760 : 500,
               minHeight: tiles.count >= 3 ? 490 : 340)
        .sheet(isPresented: $managing) {
            AddressBook(storage: $saved)
        }
        .onDisappear { grid.close() }
    }
}

struct AddressBook: View {
    @Binding var storage: String
    @Environment(\.dismiss) private var dismiss
    @State private var input = ""
    @State private var notice = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Saved Addresses").font(.headline)
            HStack {
                TextField("IPv4 address or IPv4:port", text: $input).textFieldStyle(.roundedBorder)
                    .onSubmit(add)
                Button("Save Address", action: add)
                    .disabled(input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            if !notice.isEmpty { Text(notice).font(.caption).foregroundStyle(.secondary) }
            List(SavedSources(storage).entries, id: \.self) { source in
                HStack {
                    Text(source.label).monospacedDigit()
                    Spacer()
                    Button(role: .destructive) {
                        var list = SavedSources(storage)
                        list.remove(source)
                        storage = list.storage
                    } label: { Image(systemName: "trash") }
                    .buttonStyle(.borderless)
                    .accessibilityLabel("Forget \(source.label)")
                }
            }
            Text("Removing a saved address does not close its open tiles.")
                .font(.caption).foregroundStyle(.secondary)
            HStack {
                Spacer()
                Button("Done") { dismiss() }.keyboardShortcut(.cancelAction)
            }
        }
        .padding(16).frame(width: 440, height: 330)
    }

    private func add() {
        guard let endpoint = Endpoint(input) else {
            notice = "Enter an IPv4 address, optionally followed by :port."
            return
        }
        var list = SavedSources(storage)
        if list.add(endpoint) {
            storage = list.storage
            input = ""
            notice = "Saved \(endpoint.label)."
        } else {
            notice = "\(endpoint.label) is already saved. You can choose it more than once in Add Source."
        }
    }
}

struct CastTile: View {
    @ObservedObject var feed: CastFeed
    let surface: AVSampleBufferDisplayLayer
    let index: Int
    let compact: Bool
    let cropToFourThree: Bool
    let remove: () -> Void

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Text("Source \(index + 1)").font(.caption).foregroundStyle(.secondary).fixedSize()
                Text(feed.endpoint.label).monospacedDigit().lineLimit(1)
                Spacer(minLength: 0)
                if !feed.connected { Button("Reconnect") { feed.connect() } }
                Button(action: remove) {
                    Image(systemName: "xmark.circle")
                }
                .buttonStyle(.borderless)
                .help("Remove tile")
                .accessibilityLabel("Remove source \(index + 1)")
            }.padding(compact ? 8 : 12)
            ZStack {
                Color.black
                if let format = feed.format {
                    DisplayView(surface: surface, format: format, cropToFourThree: cropToFourThree)
                        .accessibilityLabel("Live video for source \(index + 1)")
                } else {
                    Image(systemName: "video")
                        .font(.system(size: 36, weight: .light)).foregroundStyle(.white.opacity(0.55))
                        .accessibilityHidden(true)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            MetricsBar(status: feed.status, metrics: feed.metrics, compact: compact)
                .padding(.horizontal, compact ? 8 : 12)
                .padding(.vertical, 4)
        }
        .frame(minWidth: 0, maxWidth: .infinity, maxHeight: .infinity)
        .background(.regularMaterial)
    }
}

struct DisplayView: NSViewRepresentable {
    let surface: AVSampleBufferDisplayLayer
    let format: Receiver.VideoFormat
    let cropToFourThree: Bool

    func makeNSView(context: Context) -> LayerView { LayerView(frame: .zero) }

    func updateNSView(_ view: LayerView, context: Context) {
        view.configure(surface, size: CGSize(width: format.width, height: format.height),
                       cropToFourThree: cropToFourThree)
    }
}

final class LayerView: NSView {
    private let aperture = CALayer()
    private var video: AVSampleBufferDisplayLayer?
    private var sourceSize: CGSize = .zero
    private var cropToFourThree = false

    override init(frame: NSRect) {
        super.init(frame: frame)
        wantsLayer = true
        aperture.masksToBounds = true
        layer?.addSublayer(aperture)
    }

    required init?(coder: NSCoder) { return nil }

    func configure(_ surface: AVSampleBufferDisplayLayer, size: CGSize, cropToFourThree: Bool) {
        let changedSurface = video !== surface
        if changedSurface {
            video?.removeFromSuperlayer()
            aperture.addSublayer(surface)
            video = surface
        }
        guard changedSurface || sourceSize != size || self.cropToFourThree != cropToFourThree else { return }
        sourceSize = size
        self.cropToFourThree = cropToFourThree
        needsLayout = true
    }

    override func layout() {
        super.layout()
        let framing = VideoFraming(source: sourceSize, in: bounds.size, cropToFourThree: cropToFourThree)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        aperture.frame = framing.viewport
        video?.frame = framing.video
        CATransaction.commit()
    }
}

struct MetricsBar: View {
    let status: String
    let metrics: StreamMetrics?
    let compact: Bool

    var body: some View {
        HStack(spacing: compact ? 8 : 14) {
            Text(status).foregroundStyle(.secondary)
                .lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                .help(status)
            metric("FPS", "Framerate", metrics.map { String(format: "%.1f", $0.framerate) } ?? "–",
                   help: "Frames accepted by the Mac's display renderer per second.")
            metric("Drop", "Dropped frames", metrics.map { String($0.droppedFrames) + ($0.hasBridgeStats ? "" : "*") } ?? "–",
                   help: "Goggles' reported drops plus frames skipped by the app. * Mac skips only; no goggles statistics received yet.")
            metric("Rate", "Bitrate", rate(metrics?.bitrate),
                   help: "Received H.264 payload per second, excluding protocol overhead.")
            metric("Peak", "Max bitrate", rate(metrics?.maxBitrate),
                   help: "Highest measured one-second bitrate since connecting, not an encoder limit.")
        }
        .font(.caption).lineLimit(1)
    }

    private func rate(_ value: Double?) -> String {
        value.map { String(format: "%.2f Mb/s", $0) } ?? "–"
    }

    private func metric(_ short: String, _ label: String, _ value: String, help: String) -> some View {
        HStack(spacing: 3) {
            Text(short).foregroundStyle(.secondary)
            Text(value).monospacedDigit()
        }
        .fixedSize(horizontal: true, vertical: false)
        .help(help)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
        .accessibilityValue(value)
    }
}
