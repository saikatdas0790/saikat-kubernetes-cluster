import SwiftUI

public struct HomeScreen: View {
    public init() {}

    public var body: some View {
        VStack(spacing: 20) {
            Image(systemName: "sparkles")
                .font(.system(size: 56))
                .foregroundStyle(.tint)
            Text("Agent Please")
                .font(.largeTitle)
                .bold()
            Text("A native home for your personal agent on macOS.")
                .font(.title3)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .navigationTitle("Home")
    }
}

#Preview {
    HomeScreen()
}
