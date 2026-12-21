import XCTest
@testable import CastCore

final class SourceGridTests: XCTestCase {
    func testRowsKeepStableTwoByTwoGeometryForThree() {
        XCTAssertEqual(SourceGrid.rows(for: 1), [[0]])
        XCTAssertEqual(SourceGrid.rows(for: 2), [[0, 1]])
        XCTAssertEqual(SourceGrid.rows(for: 3), [[0, 1], [2, nil]])
        XCTAssertEqual(SourceGrid.rows(for: 4), [[0, 1], [2, 3]])
    }

    func testSourcesAreBounded() {
        XCTAssertEqual(SourceGrid.limit, 4)
        XCTAssertEqual(SourceGrid.rows(for: 0), [])
        XCTAssertEqual(SourceGrid.rows(for: 20), [[0, 1], [2, 3]])
    }
}
