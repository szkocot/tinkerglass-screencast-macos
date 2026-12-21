import Foundation
import CoreMedia

public struct VideoPacker {
    private var sps = Data()
    private var pps = Data()
    private var format: CMFormatDescription?
    private var needsKey = true
    private var frameIndex: Int64 = 0

    public init() {}
    public mutating func resync() { needsKey = true }

    public mutating func sample(_ data: Data) -> CMSampleBuffer? {
        var payload = Data()
        var idr = false
        var picture = false
        for nalu in annexB(data) {
            switch nalu.first.map({ $0 & 31 }) {
            case 7:
                if nalu != sps { sps = nalu; format = nil; needsKey = true }
            case 8:
                if nalu != pps { pps = nalu; format = nil; needsKey = true }
            case 1, 5, 6:
                let kind = nalu[nalu.startIndex] & 31
                idr = idr || kind == 5
                picture = picture || kind == 1 || kind == 5
                payload.append(Wire.word(UInt32(nalu.count)))
                payload.append(nalu)
            default: break
            }
        }
        guard picture, !needsKey || idr else { return nil }
        if format == nil, !sps.isEmpty, !pps.isEmpty {
            let result = sps.withUnsafeBytes { a in
                pps.withUnsafeBytes { b in
                    let pointers = [a.bindMemory(to: UInt8.self).baseAddress!, b.bindMemory(to: UInt8.self).baseAddress!]
                    return CMVideoFormatDescriptionCreateFromH264ParameterSets(
                        allocator: kCFAllocatorDefault, parameterSetCount: 2,
                        parameterSetPointers: pointers, parameterSetSizes: [a.count, b.count],
                        nalUnitHeaderLength: 4, formatDescriptionOut: &format)
                }
            }
            guard result == noErr else { return nil }
        }
        guard let format else { return nil }
        var block: CMBlockBuffer?
        guard CMBlockBufferCreateWithMemoryBlock(allocator: kCFAllocatorDefault, memoryBlock: nil,
                blockLength: payload.count, blockAllocator: kCFAllocatorDefault, customBlockSource: nil,
                offsetToData: 0, dataLength: payload.count, flags: 0, blockBufferOut: &block) == noErr,
              let block else { return nil }
        guard payload.withUnsafeBytes({ CMBlockBufferReplaceDataBytes(with: $0.baseAddress!, blockBuffer: block,
                    offsetIntoDestination: 0, dataLength: $0.count) }) == noErr else { return nil }
        frameIndex += 1
        var timing = CMSampleTimingInfo(duration: .invalid, presentationTimeStamp: CMTime(value: frameIndex, timescale: 120),
                                       decodeTimeStamp: .invalid)
        var size = payload.count
        var sample: CMSampleBuffer?
        guard CMSampleBufferCreateReady(allocator: kCFAllocatorDefault, dataBuffer: block,
                formatDescription: format, sampleCount: 1, sampleTimingEntryCount: 1,
                sampleTimingArray: &timing, sampleSizeEntryCount: 1, sampleSizeArray: &size,
                sampleBufferOut: &sample) == noErr, let sample else { return nil }

        if let attachments = CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: true),
           let raw = CFArrayGetValueAtIndex(attachments, 0) {
            let map = Unmanaged<CFMutableDictionary>.fromOpaque(raw).takeUnretainedValue()
            let key = Unmanaged.passUnretained(kCMSampleAttachmentKey_DisplayImmediately).toOpaque()
            CFDictionarySetValue(map, key, Unmanaged.passUnretained(kCFBooleanTrue).toOpaque())
            if !idr {
                CFDictionarySetValue(map, Unmanaged.passUnretained(kCMSampleAttachmentKey_NotSync).toOpaque(),
                    Unmanaged.passUnretained(kCFBooleanTrue).toOpaque())
            }
        }
        needsKey = false
        return sample
    }
}
