public enum SourceGrid {
    public static let limit = 4

    public static func rows(for count: Int) -> [[Int?]] {
        switch min(count, limit) {
        case 1: return [[0]]
        case 2: return [[0, 1]]
        case 3: return [[0, 1], [2, nil]]
        case 4: return [[0, 1], [2, 3]]
        default: return []
        }
    }
}
