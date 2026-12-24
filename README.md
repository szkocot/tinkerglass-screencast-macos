# TinkerGlass Screen Cast Viewer

An unofficial viewer for the **existing** TinkerGlass Screen Cast service on DJI Goggles 3. Use the native Apple Silicon app, or install the web viewer as a PWA and run a small local bridge on macOS, Windows, or Linux. The native app and local bridge play H.264 liveview over Wi-Fi with existing Screen Cast releases. The web viewer also has an experimental opt-in direct WebSocket path for a compatible, separately installed Screen Cast mod.

![TinkerGlass Screen Cast for macOS showing one live DJI Goggles 3 feed mirrored across four tiles](docs/screencast.jpg)

*The screenshot shows one feed mirrored in the 2×2 layout.*

## Web viewer (Chrome, Brave or Edge)

![TinkerGlass web viewer showing a live Goggles 3 feed across four tiles](docs/screencast-web.jpg)

*One physical Goggles 3 feed mirrored across four tiles in Chrome on macOS, with the local bridge running.*

### Existing Screen Cast releases (local bridge)

1. While online, open the [web viewer](https://szkocot.github.io/tinkerglass-screencast-viewer/) and install it from Chrome or Edge. Open it once and wait for its offline-ready indicator before disconnecting from the internet.
2. Download the matching **bridge** archive from [GitHub Releases](https://github.com/szkocot/tinkerglass-screencast-viewer/releases/latest), extract it, and run `tinkerglass-bridge` (`tinkerglass-bridge.exe` on Windows). Keep that terminal window open. On macOS or Linux, run `./tinkerglass-bridge` from the extracted folder; on Windows PowerShell, run `.\tinkerglass-bridge.exe` from that folder. No Node.js, Go, or ffmpeg is required to run the prebuilt bridge.
3. Switch the computer to the goggles’ hotspot (or use a trusted shared Wi-Fi network), then turn on **Screen Cast** in the goggles. Paste the pairing token printed by the bridge into the web viewer and allow local network access if the browser asks. Use **Add Source** to open the saved hotspot address (`192.168.4.1`), or save the goggles’ LAN address under **Manage Addresses…** first.

The PWA runs from its local cache when the goggles’ hotspot has no internet. In bridge mode the browser only connects to the bridge on this computer; video doesn’t pass through GitHub or another server. The bridge binds to `127.0.0.1:47802` only and accepts user-entered private IPv4 endpoints (RFC 1918), not hostnames; `-adb-forward PORT` adds `127.0.0.1` at that one port. A restart prints a new pairing token. Only share it with the viewer on this computer. The bridge is not notarized on macOS. If your OS blocks a downloaded binary, build from source rather than disabling system protections.

**Testers wanted:** The browser and bridge were tested end to end on macOS with a simulated Screen Cast stream, including playback after taking the app’s HTTPS server offline. Playback and 4:3 crop were also verified in the published PWA with one physical pair of DJI Goggles 3 over Wi-Fi. On Linux (Fedora, x86-64, Chromium 159) the same simulated end-to-end test passes; no goggles were used. The Windows bridge build is available for testing, but playback there has not been verified. If you try Windows or Linux with physical goggles, please report the OS, CPU architecture, browser version, network mode (hotspot or LAN), and number of sources in [Issues](https://github.com/szkocot/tinkerglass-screencast-viewer/issues). Don’t include pairing tokens.

### Goggles N3, over USB

The Goggles N3 have no Wi-Fi that mods can use, so their stream comes through `adb forward`. This needs a Screen Cast that serves over ADB ([proposed](https://github.com/tinkerglass-org/tinkerglass/pull/312), not released yet). **It has not been tested on real goggles.**

1. Connect the goggles over USB, turn on **Screen Cast** in the goggles, and run `adb forward tcp:47800 tcp:47800`.
2. Start the bridge with `./tinkerglass-bridge -adb-forward 47800`. Without this option it refuses every loopback address.
3. Save `127.0.0.1` under **Manage Addresses…** and pick it under **Add Source**. The macOS app takes the same address, without the bridge.
4. When you are done, turn Screen Cast off and run `adb forward --remove tcp:47800`.

### Experimental direct WebSocket (no bridge)

Version 0.2.0 adds **Auto Connect…** for the paired WebSocket transport proposed in [Screen Cast PR #6](https://github.com/tinkerglass-org/tinkerglass-mod-screencast/pull/6) ([issue #3](https://github.com/tinkerglass-org/tinkerglass-mod-screencast/issues/3)). This is not a capability of the official Screen Cast 0.5.0 release; keep using Connect Bridge with existing releases. The compatible experimental mod must be installed and reviewed independently.

1. With the compatible mod running, switch **Network** on in the goggles, wait for the private IPv4 address, and ensure the computer is on the same trusted Wi-Fi.
2. In the trusted Screen Cast panel, stop any previous cast and select **Start browser pairing**. Use the exact viewer origin `https://szkocot.github.io`. Copy the fresh one-time code (64 hexadecimal characters).
3. Open **Auto Connect…** in the [viewer](https://szkocot.github.io/tinkerglass-screencast-viewer/), enter the goggles' private IPv4 address (or an already known, explicitly allowed .local hostname), and the code. Allow local network access if prompted. The viewer tries one endpoint on port 47803 and never scans or silently falls back to the local bridge.
4. Pair within the displayed time. Reconnecting after a failed or finished session requires a fresh grant; stop the previous Screen Cast before rearming. Mirroring an already-connected source does not require another code. Stop the Screen Cast after use.

Plain WebSocket does **not** encrypt the token or video or authenticate a hostile LAN peer. Use only a trusted, isolated LAN, never public Wi-Fi or public exposure. The viewer does not intentionally persist or log pairing codes. `Try Direct WS…` and the unpaired simulator checkbox are for synthetic test fixtures only (see [websocket-video-simulator](https://github.com/szkocot/websocket-video-simulator)); do not use them with the paired device.

The paired viewer was physically verified using one DJI Goggles 3 on FW 01.00.1600, TinkerGlass core 0.5.0-dev-dd240129 and the experimental Screen Cast 0.5.1-alpha.3: Brave on macOS rendered 2,397 frames at 1920×1080 with zero local bridge connections. This is a limited single-device test, not a sustained bitrate/fps guarantee, a four-goggle benchmark, or upstream approval of the experimental module. The legacy bridge was separately regression-tested. See the [experiment notes](docs/issue3-direct-spike.md).

### Build and test the bridge

With Go 1.25 or newer:

```sh
cd bridge
go test ./...
go build -o tinkerglass-bridge .
```

On Windows use `go build -o tinkerglass-bridge.exe .`. Chrome or Edge requires WebCodecs with H.264 support for playback. From the repository root, `node --test web/tests/*.test.mjs` runs the web unit tests. On macOS, `node scripts/test-pwa-browser.mjs` runs the offline video smoke test with an isolated Chrome profile and generated footage (requires Go, Node 24+, Chrome, FFmpeg and OpenSSL).

## Native macOS app

1. Enable Network and **Screen Cast** on the goggles. Connect the Mac to the goggles’ hotspot, or connect both devices to the same trusted Wi-Fi network. Consider 2.4 GHz for the hotspot if 5 GHz Wi-Fi interferes with analog reception.
2. Open **Manage Addresses…** and save the goggles’ IP. The default hotspot address `192.168.4.1` is prefilled. Use `IP:port` if you changed the stream port (default `47800`).
3. Pick the address under **Add Source** to connect. Confirm local network access in macOS if requested. Use the Mac for preview, not as the primary FPV display.

Requires Apple Silicon and macOS 14+. This is a video-only, unencrypted LAN protocol; don't expose the goggles’ Screen Cast port to the internet. This app targets upstream Screen Cast protocol v5; earlier protocol versions are not supported. No audio, network discovery, recording, stream overlays or raw NV12 mode.

## Download or build

Download the arm64 ZIP from [GitHub Releases](https://github.com/szkocot/tinkerglass-screencast-viewer/releases/latest). GitHub Actions builds the ZIP containing the `.app`. The app is ad-hoc signed, **not notarized**. If Gatekeeper declines the download, build the audited source locally rather than disabling system protections.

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

## License

The original viewer and bridge code are licensed under the [MIT License](LICENSE). Upstream TinkerGlass is separately licensed under AGPL-3.0; this project does not relicense upstream code or dependencies under MIT.
