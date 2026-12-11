import SwiftUI

public struct AgentPFace: View {
    private let isSpeaking: Bool
    private let size: CGFloat

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    public init(isSpeaking: Bool, size: CGFloat = 128) {
        self.isSpeaking = isSpeaking
        self.size = size
    }

    public var body: some View {
        TimelineView(
            .animation(
                minimumInterval: 0.18,
                paused: !isSpeaking || reduceMotion
            )
        ) { context in
            let showsSpeakingFrame = isSpeaking
                && !reduceMotion
                && Int(context.date.timeIntervalSinceReferenceDate / 0.18)
                    .isMultiple(of: 2) == false
            Image(
                showsSpeakingFrame
                    ? "AgentPFaceSpeaking"
                    : "AgentPFaceClosed",
                bundle: .module
            )
            .resizable()
            .scaledToFit()
            .frame(width: size, height: size)
            .clipShape(Circle())
            .accessibilityLabel("Agent P the panda")
            .accessibilityValue(isSpeaking ? "Speaking" : "Listening")
        }
    }
}

#Preview("Listening") {
    AgentPFace(isSpeaking: false)
        .padding()
}

#Preview("Speaking") {
    AgentPFace(isSpeaking: true)
        .padding()
}