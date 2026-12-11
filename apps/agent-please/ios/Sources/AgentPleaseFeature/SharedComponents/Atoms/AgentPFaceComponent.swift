import SwiftUI

public struct AgentPFace: View {
    private let isSpeaking: Bool
    private let size: CGFloat

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var animation = TalkingFaceAnimation()

    public init(isSpeaking: Bool, size: CGFloat = 128) {
        self.isSpeaking = isSpeaking
        self.size = size
    }

    public var body: some View {
        TimelineView(
            .animation(
                minimumInterval: 1.0 / 30.0,
                paused: reduceMotion
            )
        ) { context in
            let frame = animation.frame(
                at: context.date,
                isSpeaking: isSpeaking && !reduceMotion
            )
            ZStack {
                Image("AgentPHeadClosed", bundle: .module)
                    .resizable()
                    .scaledToFit()
                Image("AgentPHeadSmall", bundle: .module)
                    .resizable()
                    .scaledToFit()
                    .opacity(frame.mouthStep == 1 ? 1 : 0)
                Image("AgentPHeadWide", bundle: .module)
                    .resizable()
                    .scaledToFit()
                    .opacity(frame.mouthStep == 2 ? 1 : 0)
            }
            .frame(width: size, height: size)
            .offset(y: frame.bobOffset)
            .animation(.easeOut(duration: 0.09), value: frame.mouthStep)
            .accessibilityLabel("Agent P the panda")
            .accessibilityValue(isSpeaking ? "Speaking" : "Listening")
        }
    }
}

private struct TalkingFaceFrame {
    var bobOffset: CGFloat = 0
    var mouthStep = 0
}

private final class TalkingFaceAnimation {
    private var previousDate: Date?
    private var elapsed: TimeInterval = 0
    private var amplitude = 0.0

    func frame(at date: Date, isSpeaking: Bool) -> TalkingFaceFrame {
        let deltaSeconds = min(
            date.timeIntervalSince(previousDate ?? date),
            0.1
        )
        previousDate = date
        elapsed += deltaSeconds

        // * One amplitude envelope eases every layer in and out together, so
        // starting and stopping never snaps mid-pose.
        let target = isSpeaking ? 1.0 : 0.0
        let easingRate = target > amplitude ? 0.9 : 1.4
        amplitude += (target - amplitude)
            * (1 - exp(-easingRate * deltaSeconds))
        if abs(target - amplitude) < 0.001 {
            amplitude = target
        }

        let bobPhase = sin(elapsed * 2 * .pi / 2.4)
        let bobOffset = ((bobPhase - 1) / 2) * 3 * amplitude
        let cyclePosition = elapsed.truncatingRemainder(
            dividingBy: 0.66
        ) / 0.66
        let mouthStep: Int
        if amplitude <= 0.35 {
            mouthStep = 0
        } else if cyclePosition < 0.34 {
            mouthStep = 0
        } else if cyclePosition < 0.67 {
            mouthStep = 1
        } else {
            mouthStep = 2
        }
        return TalkingFaceFrame(
            bobOffset: bobOffset,
            mouthStep: mouthStep
        )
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