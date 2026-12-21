import Foundation

public struct Endpoint: Hashable {
    public let host: String
    public let port: UInt16
    public var label: String { port == 47800 ? host : "\(host):\(port)" }
    public init?(_ text: String) {
        let parts = text.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: ":", omittingEmptySubsequences: false)
        guard (1...2).contains(parts.count) else { return nil }
        let octets = parts[0].split(separator: ".", omittingEmptySubsequences: false)
        guard octets.count == 4, octets.allSatisfy({ Self.digits($0) && UInt8($0) != nil }) else { return nil }
        host = octets.compactMap { UInt8($0).map(String.init) }.joined(separator: ".")
        if parts.count == 2 {
            guard Self.digits(parts[1]), let p = UInt16(parts[1]), p > 0 else { return nil }
            port = p
        } else { port = 47800 }
    }
    private static func digits(_ s: Substring) -> Bool {
        !s.isEmpty && s.utf8.allSatisfy { (48...57).contains($0) }
    }
}

// Screen Cast v5, network byte order. The nonce correlates a reply, not authentication.
public struct Wire {
    public enum Message: Equatable {
        case info(width: Int, height: Int, fps: Int)
        case frame(sequence: UInt32, data: Data)
        case stats(dropped: UInt32)
        case end(String)
    }
    public enum Issue: LocalizedError {
        case invalidLength, invalidVideo
        public var errorDescription: String? {
            switch self {
            case .invalidLength: return "Invalid record from Screen Cast."
            case .invalidVideo: return "The goggles did not advertise a valid H.264 stream."
            }
        }
    }

    private let signature: Data
    private var synced = false
    private var pending = Data()

    public init(nonce: UInt32) {
        signature = Self.word(28) + Data("INFO".utf8) + Self.word(5) + Self.word(nonce)
    }

    private static func bytes<T: FixedWidthInteger>(_ x: T) -> Data {
        var big = x.bigEndian
        return withUnsafeBytes(of: &big) { Data($0) }
    }
    public static func word(_ x: UInt32) -> Data { bytes(x) }
    private static func record(_ tag: String, _ body: Data) -> Data {
        word(UInt32(body.count + 4)) + Data(tag.utf8) + body
    }

    public static func hello(_ nonce: UInt32) -> Data {
        record("HELO", [UInt32(5), nonce, 1, 0, 0].reduce(into: Data()) { $0.append(word($1)) })
    }
    public static func ping(_ micros: UInt64) -> Data { record("PING", bytes(micros)) }
    public static var quit: Data { record("QUIT", Data()) }

    public mutating func receive(_ data: Data) throws -> [Message] {
        pending.append(data)
        if !synced {
            guard let start = pending.range(of: signature)?.lowerBound else {
                pending = Data(pending.suffix(signature.count - 1))
                return []
            }
            pending = Data(pending[start...])
            synced = true
        }

        func u32(_ i: Int) -> UInt32 {
            pending[i..<(i + 4)].reduce(0) { ($0 << 8) | UInt32($1) }
        }
        var result: [Message] = []
        var cursor = 0
        while pending.count - cursor >= 4 {
            let count = Int(u32(cursor))
            guard (4...8_388_608).contains(count) else { throw Issue.invalidLength }
            let end = cursor + count + 4
            guard pending.count >= end else { break }
            let body = cursor + 8
            switch String(decoding: pending[(cursor + 4)..<body], as: UTF8.self) {
            case "INFO":
                guard end - body == 24, u32(body) == 5, u32(body + 20) == 1 else { throw Issue.invalidVideo }
                let w = Int(u32(body + 8)), h = Int(u32(body + 12)), fps = Int(u32(body + 16))
                guard (16...4096).contains(w), (16...4096).contains(h), (1...240).contains(fps) else { throw Issue.invalidVideo }
                result.append(.info(width: w, height: h, fps: fps))
            case "FRAM" where end - body > 12:
                result.append(.frame(sequence: u32(body + 8), data: Data(pending[(body + 12)..<end])))
            case "STAT" where end - body >= 52:
                result.append(.stats(dropped: u32(body + 20)))
            case "DONE":
                result.append(.end(String(decoding: pending[body..<min(end, body + 256)], as: UTF8.self)))
            default: break
            }
            cursor = end
        }
        if cursor != 0 { pending = Data(pending.dropFirst(cursor)) }
        return result
    }
}

public func annexB(_ data: Data) -> [Data] {
    var units: [Data] = []
    var zeros = 0
    var start: Int?
    for (i, byte) in data.enumerated() {
        if byte == 0 { zeros += 1; continue }
        if byte == 1, zeros >= 2 {
            let end = i - zeros
            if let begin = start, end > begin { units.append(Data(data.dropFirst(begin).prefix(end - begin))) }
            start = i + 1
        }
        zeros = 0
    }
    if let begin = start, data.count - zeros > begin {
        units.append(Data(data.dropFirst(begin).prefix(data.count - zeros - begin)))
    }
    return units
}
