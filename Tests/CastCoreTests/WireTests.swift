import Foundation
import XCTest
@testable import CastCore
final class WireTests: XCTestCase {
    let info = Data([0,0,0,28,73,78,70,79,0,0,0,5,0,0,0,42,0,0,7,128,0,0,4,56,0,0,0,30,0,0,0,1])
    let frame = Data([0,0,0,19,70,82,65,77,0,0,0,0,0,0,0,9,0,0,0,7,1,2,3])
    func testEndpoint() {
        XCTAssertEqual(Endpoint(" 192.168.4.1 ")?.port, 47800)
        XCTAssertEqual(Endpoint("192.168.4.1:5000")?.host, "192.168.4.1")
        XCTAssertNil(Endpoint("192.168.4.999"))
        XCTAssertNil(Endpoint("http://192.168.4.1"))
        XCTAssertNil(Endpoint("192.168.4.1:0"))
    }
    func testHello() {
        XCTAssertEqual(Wire.hello(42), Data([0,0,0,24,72,69,76,79,0,0,0,5,0,0,0,42,0,0,0,1,0,0,0,0,0,0,0,0]))
    }
    func testFragmentedHandshakeAndCoalescedFrames() throws {
        var reader = Wire(nonce: 42)
        XCTAssertEqual(try reader.receive(Data(info.prefix(9))), [])
        XCTAssertEqual(try reader.receive(Data(info.dropFirst(9)) + frame + frame), [
            .info(width: 1920, height: 1080, fps: 30),
            .frame(sequence: 7, data: Data([1,2,3])),
            .frame(sequence: 7, data: Data([1,2,3]))
        ])
    }
    func testWrongNonceIsNotAccepted() throws {
        var reader = Wire(nonce: 43)
        XCTAssertEqual(try reader.receive(info + frame), [])
    }
    func testOversizedRecordEndsSession() throws {
        var reader = Wire(nonce: 42)
        _ = try reader.receive(info)
        XCTAssertThrowsError(try reader.receive(Data([255,255,255,255])))
    }
    func testAnnexBMixedPrefixes() {
        XCTAssertEqual(annexB(Data([0,0,0,1,0x67,2,0,0,1,0x65,3])), [Data([0x67,2]), Data([0x65,3])])
        XCTAssertTrue(annexB(Data([0x65,3])).isEmpty)
    }
}
