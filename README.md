# TinkerGlass Screen Cast for macOS

An unofficial, native Apple Silicon receiver for the **existing** TinkerGlass Screen Cast service on DJI Goggles 3. It plays H.264 liveview over Wi-Fi. No Node.js, ffmpeg, driver or USB cable is needed by the app. It does not install or modify anything on the goggles.

![TinkerGlass Screen Cast for macOS showing one live DJI Goggles 3 feed mirrored across four tiles](docs/screencast.jpg)

*The screenshot shows one feed mirrored in the 2×2 layout.*

## Use it

1. Enable Network and **Screen Cast** on the goggles. Connect the Mac to the goggles’ hotspot, or connect both devices to the same trusted Wi-Fi network. Consider 2.4 GHz for the hotspot if 5 GHz Wi-Fi interferes with analog reception.
2. Open **Manage Addresses…** and save the goggles’ IP. The default hotspot address `192.168.4.1` is prefilled. Use `IP:port` if you changed the stream port (default `47800`).
3. Pick the address under **Add Source** to connect. Confirm local network access in macOS if requested. Use the Mac for preview, not as the primary FPV display.

Requires Apple Silicon and macOS 14+. This is a video-only, unencrypted LAN protocol; don't expose the goggles’ Screen Cast port to the internet. This app targets upstream Screen Cast protocol v5; earlier protocol versions are not supported. No audio, network discovery, recording, stream overlays or raw NV12 mode.

## Download or build

Download the arm64 ZIP from [GitHub Releases](https://github.com/szkocot/tinkerglass-screencast-macos/releases/latest). GitHub Actions builds the ZIP containing the `.app`. The app is ad-hoc signed, **not notarized**. If Gatekeeper declines the download, build the audited source locally rather than disabling system protections.

```sh
swift test
./scripts/build-app.sh
```

With Node.js 26, run the additional upstream check used by CI:

```sh
npm ci --allow-remote=root --ignore-scripts --omit=optional
TG_UPSTREAM_HELO="$(node scripts/upstream-hello.mjs)" swift test
```

The pinned [upstream TinkerGlass repository](https://github.com/tinkerglass-org/tinkerglass) is a GitHub npm development dependency for protocol conformance. It is not bundled or executed on the goggles by this app. Native tests exercise the real receiver against a loopback mock sender with a generated H.264 frame; this doesn't substitute for a test on physical goggles.

This project is not affiliated with DJI or the TinkerGlass maintainers.

### Stream metrics
The bottom bar shows the measured framerate (frames accepted by the Mac renderer), dropped frames since connect (goggles' reported drops plus app skips), H.264 payload bitrate, and the highest one-second payload bitrate this session. A `*` on the drop count means the goggles have not yet sent statistics and only Mac skips are counted. These aren't TCP loss or Wi-Fi airtime measurements; max bitrate is an observation, not an encoder setting.

### Up to four goggles

The app can display live video from up to four separate pairs of goggles at once. Available Wi-Fi throughput can limit how many feeds play smoothly, depending on their combined bitrate and network conditions. The viewer does not lower the bitrate sent by the goggles.

Use **Manage Addresses…** to save an IPv4 address (with an optional port). The default hotspot address is prefilled in the list. Choose a saved entry under **Add Source** to open and connect a tile. Choose it again to mirror the same stream elsewhere in the grid. Copies share one connection and its metrics within the window; closing one tile does not disconnect the others. Each display has its own decoder queue. The list persists locally and its entries can be forgotten without closing active tiles.

One tile fills the window, two are side by side, and three or four use a 2×2 grid (one empty slot with three). For separate goggles, put them on a trusted common Wi-Fi network in **Join** mode with Screen Cast enabled; wire the Mac to the access point when possible. Mirroring is useful for exercising the display layout, not for simulating the Wi-Fi traffic of four goggles.

### Analog 4:3 view
Switch on **4:3** in the top bar to center-crop all previews. A 1920×1080 stream is shown as its center 1440×1080, without stretch or vertical crop. Existing 4:3 or narrower streams are not cropped. This is display-only, so it leaves the connection, encoding and bitrate alone. The stream status and all four measurements share a single line under each preview.
