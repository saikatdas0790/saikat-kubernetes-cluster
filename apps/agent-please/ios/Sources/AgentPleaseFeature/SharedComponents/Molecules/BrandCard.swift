import SwiftUI

public struct BrandCard<Content: View>: View {
    private let content: Content

    public init(@ViewBuilder content: () -> Content) {
        self.content = content()
    }

    public var body: some View {
        content
            .padding(28)
            .frame(maxWidth: 480)
            .background(BrandTheme.cardBackground)
            .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: 24, style: .continuous)
                    .stroke(BrandTheme.border, lineWidth: 1)
            }
            .shadow(color: .black.opacity(0.12), radius: 24, y: 12)
    }
}