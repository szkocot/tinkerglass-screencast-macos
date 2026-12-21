# Design and verification
A standalone Apple Silicon SwiftUI receiver for the existing TinkerGlass Screen Cast TCP service. Enter an IPv4 address and click Connect; optional port defaults to 47800. No device management or installation, streaming back, Wi-Fi changes, CLI or extra dependencies. The Mac app negotiates version 5 H.264 liveview, reads bounded frames and displays using AVFoundation. Direct Swift avoids packaging Node and ffplay in a GUI wrapper.
1. Test record framing (including partial/coalesced chunks, nonce, invalid lengths), addresses and Annex B access unit normalization.
2. Connect using Network.framework with timeouts, keepalive, cancellation and status. Render H.264 by waiting for SPS/PPS and an IDR.
3. Build and ad-hoc sign .app; CI repeats tests/build and uploads a ZIP. Smoke test with a mock Screen Cast sender and real H.264 input on macOS; distinguish that from goggles hardware testing.
