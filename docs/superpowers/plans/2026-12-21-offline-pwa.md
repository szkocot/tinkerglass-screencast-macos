# Offline web viewer, v0.1.0

- Keep the native Swift receiver and UI. In `web/`, implement the corresponding four-tile layout, saved addresses, global 4:3 crop and one-line metrics. Decode the local H.264 stream in Chromium WebCodecs and share a single feed per normalized endpoint.
- In `bridge/`, implement a standalone loopback-only Go binary. A per-run token authorizes local requests; restrict CORS to the deployed origin and restrict destinations to manually entered private IPv4 endpoints. Relay v5 Screen Cast records over streaming HTTP without transcoding.
- Precache the standalone UI and local icons with a scoped service worker; do not cache streams. Publish the release-tagged site on GitHub Pages. Build native macOS plus macOS, Windows and Linux bridge archives in Actions.
- Test records and connection limits with loopback fixtures, and run Chrome end to end on macOS with generated H.264 and an origin-offline reload. Label untested hardware and Windows/Linux runtime separately. Rename and publish only once the web app and bridge are verified together.
