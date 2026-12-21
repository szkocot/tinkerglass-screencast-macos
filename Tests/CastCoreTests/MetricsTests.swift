import Foundation
import XCTest
@testable import CastCore

final class MetricsTests: XCTestCase {
    func testIntervalRatesPeakAndDropCounters() {
        var meter = StreamMeter(start: 0)
        meter.record(bytes: 250_000, accepted: true)
        meter.record(bytes: 250_000, accepted: false)
        meter.bridgeDropped(8)
        XCTAssertEqual(meter.sample(at: 1), StreamMetrics(framerate: 1, droppedFrames: 9, bitrate: 4, maxBitrate: 4, hasBridgeStats: true))
        meter.record(bytes: 125_000, accepted: true)
        XCTAssertEqual(meter.sample(at: 2), StreamMetrics(framerate: 1, droppedFrames: 9, bitrate: 1, maxBitrate: 4, hasBridgeStats: true))
        XCTAssertEqual(meter.sample(at: 3).bitrate, 0)
    }

    func testLongerIntervalUsesElapsedTimeAndMissingSTATIsDistinct() {
        var meter = StreamMeter(start: 10)
        meter.record(bytes: 500_000, accepted: false)
        XCTAssertEqual(meter.sample(at: 12), StreamMetrics(framerate: 0, droppedFrames: 1, bitrate: 2, maxBitrate: 2, hasBridgeStats: false))
    }

    func testDecodesBridgeDroppedFromSTATOffset() throws {
        func record(_ tag: String, _ words: [UInt32]) -> Data {
            Wire.word(UInt32(4 + 4 * words.count)) + Data(tag.utf8) + words.reduce(into: Data()) { $0.append(Wire.word($1)) }
        }
        var wire = Wire(nonce: 42)
        let info = record("INFO", [5, 42, 64, 64, 25, 1])
        let stat = record("STAT", [0, 0, 1000, 60, 53, 7, 1, 2000, 1, 100, 2, 1, 1])
        XCTAssertEqual(try wire.receive(info + stat.prefix(22)), [.info(width: 64, height: 64, fps: 25)])
        XCTAssertEqual(try wire.receive(stat.dropFirst(22)), [.stats(dropped: 7)])
        XCTAssertEqual(try wire.receive(record("STAT", [0, 0, 0])), [])
    }
}
