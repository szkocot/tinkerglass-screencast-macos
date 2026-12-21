import XCTest
@testable import CastCore

final class SavedSourceTests: XCTestCase {
    func testAddressBookNormalizesEquivalentAddressesAndPreservesOrder() {
        var list = SavedSources("192.168.4.001:47800\ninvalid\n192.168.4.1\n192.168.4.1:47802")
        XCTAssertEqual(list.entries.map(\.label), ["192.168.4.1", "192.168.4.1:47802"])
        let new = Endpoint("192.168.50.136")!
        XCTAssertTrue(list.add(new))
        XCTAssertFalse(list.add(new))
        list.remove(Endpoint("192.168.4.1")!)
        XCTAssertEqual(SavedSources(list.storage).entries, [Endpoint("192.168.4.1:47802")!, new])
    }

    func testDuplicateTilesReuseTheSameFeedUntilLastRemoval() {
        final class Feed {}
        var pool = SharedSources<Feed>()
        let endpoint = Endpoint("192.168.4.1")!
        let alias = Endpoint("192.168.004.1:47800")!
        let otherPort = Endpoint("192.168.4.1:47900")!
        let first = pool.acquire(endpoint) { Feed() }
        XCTAssertTrue(first === pool.acquire(alias) { XCTFail("duplicate connection"); return Feed() })
        let second = pool.acquire(otherPort) { Feed() }
        XCTAssertFalse(first === second)
        XCTAssertNil(pool.release(alias))
        XCTAssertTrue(pool.release(endpoint) === first)
        XCTAssertTrue(pool.release(otherPort) === second)
        XCTAssertNil(pool.release(otherPort))
    }

    func testNewAndSlowTilesWaitForKeyframesWithoutBlockingOtherTiles() {
        let fanout = SampleFanout<Int>()
        var first: [Int] = [], second: [Int] = []
        let id = fanout.add { v in first.append(v); return true }
        XCTAssertFalse(fanout.offer(1, isKey: false))
        XCTAssertTrue(fanout.offer(2, isKey: true))
        let duplicate = fanout.add { v in
            if v == 5 { return false }
            second.append(v); return true
        }
        XCTAssertTrue(fanout.offer(3, isKey: false))
        XCTAssertTrue(fanout.offer(4, isKey: true))
        XCTAssertTrue(fanout.offer(5, isKey: false))
        XCTAssertTrue(fanout.offer(6, isKey: false))
        fanout.remove(id)
        XCTAssertTrue(fanout.offer(7, isKey: true))
        XCTAssertEqual(first, [2,3,4,5,6])
        XCTAssertEqual(second, [4,7])
        fanout.reset()
        XCTAssertFalse(fanout.offer(8, isKey: false))
        fanout.remove(duplicate)
        XCTAssertFalse(fanout.offer(9, isKey: true))
    }
}
