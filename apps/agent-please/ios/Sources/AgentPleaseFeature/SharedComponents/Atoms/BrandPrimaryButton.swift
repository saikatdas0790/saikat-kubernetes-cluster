import SwiftUI

public struct BrandPrimaryButton: ButtonStyle {
    public init() {}

    public func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .foregroundStyle(BrandTheme.accentText)
            .frame(maxWidth: .infinity)
            .padding(.vertical, 13)
            .background(BrandTheme.accent)
            .clipShape(Capsule())
            .opacity(configuration.isPressed ? 0.75 : 1)
    }
}