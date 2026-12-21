import CoreMedia
import XCTest
@testable import CastCore

final class VideoTests: XCTestCase {
    func testRealKeyframeMakesCompressedSample() throws {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "blue", withExtension: "h264", subdirectory: "Fixtures"))
        var packer = VideoPacker()
        XCTAssertNil(packer.sample(Data([0,0,1,0x41,1])))
        let sample = try XCTUnwrap(packer.sample(Data(contentsOf: url)))
        XCTAssertEqual(CMSampleBufferGetNumSamples(sample), 1)
        let format = try XCTUnwrap(CMSampleBufferGetFormatDescription(sample))
        XCTAssertEqual(CMVideoFormatDescriptionGetDimensions(format).width, 64)
        XCTAssertEqual(CMVideoFormatDescriptionGetDimensions(format).height, 64)
    }
}
