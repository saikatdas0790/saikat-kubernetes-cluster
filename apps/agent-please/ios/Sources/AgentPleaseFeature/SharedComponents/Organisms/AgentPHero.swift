import SwiftUI

public struct AgentPHero: View {
    private let headline: String
    private let showsBrandName: Bool
    private let imageSize: CGFloat
    private let imageName: String

    public init(
        headline: String,
        showsBrandName: Bool = false,
        imageSize: CGFloat = 160,
        imageName: String = "AgentP"
    ) {
        self.headline = headline
        self.showsBrandName = showsBrandName
        self.imageSize = imageSize
        self.imageName = imageName
    }

    public var body: some View {
        VStack(spacing: 12) {
            Image(imageName, bundle: .module)
                .resizable()
                .scaledToFit()
                .frame(width: imageSize, height: imageSize)
                .accessibilityLabel("Agent P the panda")

            if showsBrandName {
                Text("Agent Please")
                    .font(.caption.weight(.bold))
                    .tracking(2)
                    .textCase(.uppercase)
                    .foregroundStyle(BrandTheme.accent)
            }

            Text(headline)
                .font(.system(.largeTitle, design: .rounded, weight: .bold))
                .multilineTextAlignment(.center)
                .foregroundStyle(BrandTheme.primaryText)
                .accessibilityAddTraits(.isHeader)
        }
    }
}