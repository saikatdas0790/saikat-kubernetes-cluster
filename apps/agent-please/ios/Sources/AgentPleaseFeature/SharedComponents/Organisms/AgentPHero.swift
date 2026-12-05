import SwiftUI

public struct AgentPHero: View {
    private let headline: String
    private let showsBrandName: Bool
    private let imageSize: CGFloat

    public init(
        headline: String,
        showsBrandName: Bool = false,
        imageSize: CGFloat = 160
    ) {
        self.headline = headline
        self.showsBrandName = showsBrandName
        self.imageSize = imageSize
    }

    public var body: some View {
        VStack(spacing: 12) {
            BrandTheme.agentPImage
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