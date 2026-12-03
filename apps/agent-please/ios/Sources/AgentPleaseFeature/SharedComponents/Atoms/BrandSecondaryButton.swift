import SwiftUI

public struct BrandSecondaryButton: ButtonStyle {
    public init() {}

    public func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .foregroundStyle(BrandTheme.accent)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 13)
            .background(.clear)
            .clipShape(Capsule())
            .overlay {
                Capsule().stroke(BrandTheme.border, lineWidth: 1)
            }
            .opacity(configuration.isPressed ? 0.75 : 1)
    }
}