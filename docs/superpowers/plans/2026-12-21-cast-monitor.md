# Two independent release checkpoints
1. Add tests for STAT decoding, one-second measurements and persistent peak. Implement StreamMetrics in CastCore, wire it into Receiver and the existing status bar, bump plist to 0.0.3, test, build and publish.
2. Add tests for source limits/layout and independent simultaneous loopback reception. Keep one CastModel per tile, add/remove individually, reject duplicate endpoints within the grid, bump plist to 0.0.4, test, build and publish. Verify each tag’s own arm64 GitHub Actions ZIP.
