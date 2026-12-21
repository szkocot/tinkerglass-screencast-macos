import Foundation
import CoreMedia
import Network
import XCTest
@testable import CastCore

final class ReceiverTests: XCTestCase {
    func testOneTCPConnectionDeliversH264ToTwoDisplaySinks() throws {
        let fixture = try XCTUnwrap(Bundle.module.url(forResource: "blue", withExtension: "h264", subdirectory: "Fixtures"))
        let video = try Data(contentsOf: fixture)
        let ready = expectation(description: "loopback listener is ready")
        let play = expectation(description: "both display sinks accept the H.264 sample")
        play.expectedFulfillmentCount = 2
        let connection = expectation(description: "only one TCP connection")
        connection.assertForOverFulfill = true
        let live = expectation(description: "playing status is reported")
        let q = DispatchQueue(label: "screencast.mock-goggles")
        let listener = try NWListener(using: .tcp)
        defer { listener.cancel() }
        listener.stateUpdateHandler = { state in
            if case .ready = state { ready.fulfill() }
            if case .failed(let error) = state { XCTFail(error.localizedDescription); ready.fulfill() }
        }
        listener.newConnectionHandler = { peer in
            connection.fulfill()
            peer.start(queue: q)
            peer.receive(minimumIncompleteLength: 28, maximumLength: 28) { data, _, _, _ in
                guard let data, data.count == 28 else { XCTFail("incomplete HELO"); peer.cancel(); return }
                let nonce = data[12..<16].reduce(UInt32(0)) { ($0 << 8) | UInt32($1) }
                XCTAssertEqual(data, Wire.hello(nonce))
                func make(_ tag: String, _ d: Data) -> Data {
                    Wire.word(UInt32(4 + d.count)) + Data(tag.utf8) + d
                }
                let info = [UInt32(5), nonce, 64, 64, 25, 1].reduce(into: Data()) { $0.append(Wire.word($1)) }
                let frame = Data(repeating: 0, count: 12) + video
                peer.send(content: make("INFO", info) + make("FRAM", frame), completion: .contentProcessed { error in
                    XCTAssertNil(error)
                    peer.receive(minimumIncompleteLength: 1, maximumLength: 256) { _, _, _, _ in peer.cancel() }
                })
            }
        }
        listener.start(queue: q)
        wait(for: [ready], timeout: 3)
        let port = try XCTUnwrap(listener.port)
        let endpoint = try XCTUnwrap(Endpoint("127.0.0.1:\(port.rawValue)"))
        let fanout = SampleFanout<CMSampleBuffer>()
        for _ in 0..<2 {
            fanout.add { sample in
                XCTAssertEqual(CMSampleBufferGetNumSamples(sample), 1)
                play.fulfill()
                return true
            }
        }
        let receiver = Receiver(endpoint: endpoint, onState: { state in
            if case .playing(let dimensions) = state {
                XCTAssertEqual(dimensions, Receiver.VideoFormat(width: 64, height: 64, fps: 25)); live.fulfill()
            }
        }, onSample: { sample in
            fanout.offer(sample, isKey: true)
        })
        defer { receiver.stop() }
        receiver.start()
        wait(for: [connection, play, live], timeout: 5)
    }

    func testUpstreamHelloWhenSuppliedByCI() throws {
        guard let h = ProcessInfo.processInfo.environment["TG_UPSTREAM_HELO"] else {
            throw XCTSkip("Set TG_UPSTREAM_HELO using the pinned upstream npm dependency")
        }
        XCTAssertEqual(Wire.hello(42).map { String(format: "%02x", $0) }.joined(), h)
    }
}
