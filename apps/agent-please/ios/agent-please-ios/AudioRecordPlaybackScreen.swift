#if os(iOS)
import SwiftUI

struct AudioRecordPlaybackScreen: View {
    @State private var machine = AudioRecordPlaybackMachine(actors: .live)

    var body: some View {
        VStack(spacing: 24) {
            Text("Audio Record / Playback")
                .font(.title2.bold())

            Text(statusText)
                .multilineTextAlignment(.center)
                .accessibilityIdentifier("audio-record-playback-status")

            Button(primaryButtonTitle) {
                machine.send(.recordButtonTapped)
            }
            .buttonStyle(.borderedProminent)
            .accessibilityIdentifier("audio-record-button")

            if case .finished = machine.state {
                Button("Play Again") {
                    machine.send(.playButtonTapped)
                }
                .buttonStyle(.bordered)
                .accessibilityIdentifier("audio-play-button")
            }
        }
        .padding(24)
        .navigationTitle("Audio Test")
    }

    private var statusText: String {
        switch machine.state {
        case .idle:
            "Tap Record, speak, then tap Stop & Play."
        case .requestingPermission:
            "Requesting microphone permission…"
        case .recording:
            "Recording…"
        case .playing:
            "Playing the recording…"
        case .finished:
            "Playback finished."
        case let .failed(message):
            message
        }
    }

    private var primaryButtonTitle: String {
        switch machine.state {
        case .recording:
            "Stop & Play"
        case .playing:
            "Stop"
        case .finished:
            "Record Again"
        case .failed:
            "Try Again"
        case .idle, .requestingPermission:
            "Record"
        }
    }
}

#Preview {
    NavigationStack {
        AudioRecordPlaybackScreen()
    }
}
#endif