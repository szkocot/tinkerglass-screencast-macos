import Foundation
import CoreMedia
import Network
import XCTest
@testable import CastCore

final class MultiReceiverTests: XCTestCase {
    func testFourSourcesReceiveAndReportIndependentDropsInParallel() throws {
        let fixture = try XCTUnwrap(Bundle.module.url(forResource: "blue", withExtension: "h264", subdirectory: "Fixtures"))
        let video = try Data(contentsOf: fixture)
        let q = DispatchQueue(label: "screencast.fixtures")
        let ready = expectation(description: "four local listeners")
        ready.expectedFulfillmentCount = 4
        let stats = expectation(description: "each receiver gets its own drop count")
        stats.expectedFulfillmentCount = 4
        let copies = (1...4).map(UInt32.init)
        let listeners = try copies.map { drops -> NWListener in
            let listener = try NWListener(using: .tcp)
            listener.stateUpdateHandler = { state in
                if case .ready = state { ready.fulfill() }
                if case .failed(let error) = state { XCTFail(error.localizedDescription); ready.fulfill() }
            }
            listener.newConnectionHandler = { peer in
                peer.start(queue: q)
                peer.receive(minimumIncompleteLength: 28, maximumLength: 28) { data, _, _, _ in
                    guard let data, data.count == 28 else { XCTFail("incomplete HELO"); peer.cancel(); return }
                    let nonce = data[12..<16].reduce(UInt32(0)) { ($0 << 8) | UInt32($1) }
                    func record(_ tag: String, _ body: Data) -> Data {
                        Wire.word(UInt32(4 + body.count)) + Data(tag.utf8) + body
                    }
                    func words(_ words: [UInt32]) -> Data {
                        words.reduce(into: Data()) { $0.append(Wire.word($1)) }
                    }
                    let info = record("INFO", words([5, nonce, 64, 64, 25, 1]))
                    let frame = record("FRAM", Data(repeating: 0, count: 12) + video)
                    let stat = record("STAT", words([0, 0, 1000, drops + 1, 1, drops, 0, UInt32(video.count), 0, 0, 1, 0, 0]))
                    peer.send(content: info + frame + stat, completion: .contentProcessed { error in
                        XCTAssertNil(error)
                        peer.receive(minimumIncompleteLength: 1, maximumLength: 256) { _, _, _, _ in peer.cancel() }
                    })
                }
            }
            listener.start(queue: q)
            return listener
        }
        defer { listeners.forEach { $0.cancel() } }
        wait(for: [ready], timeout: 5)
        let receivers = try zip(listeners, copies).map { listener, drops -> Receiver in
            let port = try XCTUnwrap(listener.port)
            let endpoint = try XCTUnwrap(Endpoint("127.0.0.1:\(port.rawValue)"))
            var reported = false // callbacks for this source are on the same receiver queue
            return Receiver(endpoint: endpoint, onState: { _ in }, onSample: { sample in
                XCTAssertEqual(CMSampleBufferGetNumSamples(sample), 1)
                return true
            }, onMetrics: { sample in
                guard !reported else { return }
                reported = true
                XCTAssertTrue(sample.hasBridgeStats)
                XCTAssertEqual(sample.droppedFrames, UInt64(drops))
                XCTAssertGreaterThan(sample.framerate, 0)
                XCTAssertGreaterThan(sample.bitrate, 0)
                stats.fulfill()
            })
        }
        defer { receivers.forEach { $0.stop() } }
        receivers.forEach { $0.start() }
        wait(for: [stats], timeout: 7)
    }
}
