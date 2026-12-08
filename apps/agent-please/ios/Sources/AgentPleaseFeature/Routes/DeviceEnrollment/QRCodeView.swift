import SwiftUI

struct QRCodeView: View {
    let text: String

    var body: some View {
        if let image = QRCodeRenderer.image(from: text) {
            image
                .interpolation(.none)
                .resizable()
                .scaledToFit()
                .accessibilityLabel("Pairing QR code")
        } else {
            ContentUnavailableView(
                "QR code unavailable",
                systemImage: "qrcode",
                description: Text("Use the pairing words instead.")
            )
        }
    }
}