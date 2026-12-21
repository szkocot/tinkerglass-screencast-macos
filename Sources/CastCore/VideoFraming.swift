import CoreGraphics

public struct VideoFraming {
    public let viewport: CGRect
    public let video: CGRect

    public init(source: CGSize, in bounds: CGSize, cropToFourThree: Bool) {
        guard source.width > 0, source.height > 0, bounds.width > 0, bounds.height > 0 else {
            viewport = .zero
            video = .zero
            return
        }
        let aspect = source.width / source.height
        let visible = cropToFourThree ? min(aspect, 4.0 / 3.0) : aspect
        let height = min(bounds.height, bounds.width / visible)
        let width = visible * height
        let imageWidth = aspect * height
        viewport = CGRect(x: (bounds.width - width) / 2, y: (bounds.height - height) / 2,
                          width: width, height: height)
        video = CGRect(x: (width - imageWidth) / 2, y: 0, width: imageWidth, height: height)
    }
}
