import CoreGraphics
import XCTest
@testable import CastCore

final class VideoFramingTests: XCTestCase {
    let source = CGSize(width: 1920, height: 1080)

    func testWideVideoUsesFullHeightAndEqualHorizontalCrop() {
        let f = VideoFraming(source: source, in: CGSize(width: 800, height: 600), cropToFourThree: true)
        XCTAssertEqual(f.viewport, CGRect(x: 0, y: 0, width: 800, height: 600))
        XCTAssertEqual(f.video.width, 1066.6667, accuracy: 0.0001)
        XCTAssertEqual(f.video.height, 600, accuracy: 0.0001)
        XCTAssertEqual(f.video.midX, 400, accuracy: 0.0001)
    }

    func testWideTileGetsCenteredFourByThreeViewportWithoutVerticalCrop() {
        let f = VideoFraming(source: source, in: CGSize(width: 1200, height: 600), cropToFourThree: true)
        XCTAssertEqual(f.viewport, CGRect(x: 200, y: 0, width: 800, height: 600))
        XCTAssertEqual(f.video.minY, 0)
        XCTAssertEqual(f.video.height, 600)
    }

    func testUncroppedVideoFitsAndRetainsAllPixels() {
        let f = VideoFraming(source: source, in: CGSize(width: 800, height: 600), cropToFourThree: false)
        XCTAssertEqual(f.viewport, CGRect(x: 0, y: 75, width: 800, height: 450))
        XCTAssertEqual(f.video, CGRect(x: 0, y: 0, width: 800, height: 450))
    }

    func testNativeFourThreeAndNarrowerSourcesAreNotCutOrStretched() {
        for size in [CGSize(width: 640, height: 480), CGSize(width: 480, height: 480)] {
            let f = VideoFraming(source: size, in: CGSize(width: 800, height: 600), cropToFourThree: true)
            XCTAssertEqual(f.viewport.width / f.viewport.height, size.width / size.height, accuracy: 0.001)
            XCTAssertEqual(f.viewport.size, f.video.size)
            XCTAssertEqual(f.video.origin, .zero)
        }
    }

    func testNarrowTileAndEmptyBounds() {
        let f = VideoFraming(source: source, in: CGSize(width: 400, height: 700), cropToFourThree: true)
        XCTAssertEqual(f.viewport, CGRect(x: 0, y: 200, width: 400, height: 300))
        XCTAssertEqual(f.video.midX, 200, accuracy: 0.001)
        XCTAssertEqual(VideoFraming(source: source, in: .zero, cropToFourThree: true).viewport, .zero)
    }
}
