import CoreImage.CIFilterBuiltins
import SwiftUI
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

enum QRCodeRenderer {
    static func image(from text: String) -> Image? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        filter.correctionLevel = "M"
        guard
            let output = filter.outputImage?.transformed(
                by: CGAffineTransform(scaleX: 10, y: 10)
            ),
            let cgImage = CIContext().createCGImage(
                output,
                from: output.extent
            )
        else {
            return nil
        }
        #if canImport(UIKit)
        return Image(uiImage: UIImage(cgImage: cgImage))
        #elseif canImport(AppKit)
        return Image(
            nsImage: NSImage(
                cgImage: cgImage,
                size: NSSize(width: cgImage.width, height: cgImage.height)
            )
        )
        #else
        return nil
        #endif
    }
}