#if os(iOS)
import AVFAudio
import Foundation
import Observation

@MainActor
@Observable
final class AudioRecordPlaybackMachine {
    enum State: Equatable {
        case idle
        case requestingPermission
        case recording
        case playing
        case finished
        case failed(String)
    }

    enum Event {
        case recordButtonTapped
        case playButtonTapped
        case permissionResolved(Bool)
        case playbackFinished
        case operationFailed(String)
    }

    enum Effect {
        case requestPermission
        case startRecording
        case stopRecordingAndPlay
        case playRecording
        case stopPlayback
    }

    struct Actors {
        var requestPermission: @MainActor () async -> Bool
        var startRecording: @MainActor () async throws -> Void
        var stopRecordingAndPlay: @MainActor (
            @escaping @MainActor () -> Void
        ) throws -> Void
        var playRecording: @MainActor (
            @escaping @MainActor () -> Void
        ) throws -> Void
        var stopPlayback: @MainActor () -> Void
    }

    private(set) var state: State = .idle
    private let actors: Actors

    init(actors: Actors) {
        self.actors = actors
    }

    func send(_ event: Event) {
        let transition = Self.transition(from: state, on: event)
        state = transition.state
        if let effect = transition.effect {
            Task { await run(effect) }
        }
    }

    private static func transition(
        from state: State,
        on event: Event
    ) -> (state: State, effect: Effect?) {
        switch (state, event) {
        case (.idle, .recordButtonTapped),
             (.finished, .recordButtonTapped),
             (.failed, .recordButtonTapped):
            return (.requestingPermission, .requestPermission)
        case (.requestingPermission, .permissionResolved(true)):
            return (.recording, .startRecording)
        case (.requestingPermission, .permissionResolved(false)):
            return (.failed("Microphone permission is required."), nil)
        case (.recording, .recordButtonTapped):
            return (.playing, .stopRecordingAndPlay)
        case (.playing, .recordButtonTapped):
            return (.finished, .stopPlayback)
        case (.finished, .playButtonTapped):
            return (.playing, .playRecording)
        case (.playing, .playbackFinished):
            return (.finished, nil)
        case let (_, .operationFailed(message)):
            return (.failed(message), nil)
        default:
            return (state, nil)
        }
    }

    private func run(_ effect: Effect) async {
        do {
            switch effect {
            case .requestPermission:
                let granted = await actors.requestPermission()
                send(.permissionResolved(granted))
            case .startRecording:
                try await actors.startRecording()
            case .stopRecordingAndPlay:
                try actors.stopRecordingAndPlay {
                    [weak self] in
                    self?.send(.playbackFinished)
                }
            case .playRecording:
                try actors.playRecording {
                    [weak self] in
                    self?.send(.playbackFinished)
                }
            case .stopPlayback:
                actors.stopPlayback()
            }
        } catch {
            send(.operationFailed(error.localizedDescription))
        }
    }
}

private final class PlaybackDelegate: NSObject, AVAudioPlayerDelegate {
    private let onFinish: @MainActor () -> Void

    init(onFinish: @escaping @MainActor () -> Void) {
        self.onFinish = onFinish
    }

    func audioPlayerDidFinishPlaying(
        _ player: AVAudioPlayer,
        successfully flag: Bool
    ) {
        Task { @MainActor in onFinish() }
    }
}

private final class AudioRecorderBox: @unchecked Sendable {
    var recorder: AVAudioRecorder?
}

extension AudioRecordPlaybackMachine.Actors {
    @MainActor
    static var live: AudioRecordPlaybackMachine.Actors {
        let recorderBox = AudioRecorderBox()
        var audioPlayer: AVAudioPlayer?
        var playbackDelegates: [PlaybackDelegate] = []
        let recordingURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("audio-record-playback-test.m4a")

        func activateSession() async throws {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(
                .playAndRecord,
                mode: .default,
                options: [.defaultToSpeaker]
            )
            try await withCheckedThrowingContinuation {
                (continuation: CheckedContinuation<Void, Error>) in
                DispatchQueue.global(qos: .userInitiated).async {
                    do {
                        try session.setActive(true)
                        continuation.resume()
                    } catch {
                        continuation.resume(throwing: error)
                    }
                }
            }
        }

        func playRecording(
            onFinish: @escaping @MainActor () -> Void
        ) throws {
            let player = try AVAudioPlayer(contentsOf: recordingURL)
            let delegate = PlaybackDelegate(onFinish: onFinish)
            player.delegate = delegate
            playbackDelegates.removeAll()
            playbackDelegates.append(delegate)
            audioPlayer = player
            player.play()
        }

        return AudioRecordPlaybackMachine.Actors(
            requestPermission: {
                switch AVAudioApplication.shared.recordPermission {
                case .granted:
                    return true
                case .denied:
                    return false
                case .undetermined:
                    return await AVAudioApplication.requestRecordPermission()
                @unknown default:
                    return await AVAudioApplication.requestRecordPermission()
                }
            },
            startRecording: {
                try await activateSession()
                try await withCheckedThrowingContinuation {
                    (continuation: CheckedContinuation<Void, Error>) in
                    DispatchQueue.global(qos: .userInitiated).async {
                        do {
                            let recorder = try AVAudioRecorder(
                                url: recordingURL,
                                settings: [
                                    AVFormatIDKey: Int(kAudioFormatMPEG4AAC),
                                    AVSampleRateKey: 44_100,
                                    AVNumberOfChannelsKey: 1,
                                    AVEncoderAudioQualityKey: AVAudioQuality.high.rawValue,
                                ]
                            )
                            recorder.prepareToRecord()
                            guard recorder.record() else {
                                throw AudioRecordPlaybackError.recordingUnavailable
                            }
                            recorderBox.recorder = recorder
                            continuation.resume()
                        } catch {
                            continuation.resume(throwing: error)
                        }
                    }
                }
            },
            stopRecordingAndPlay: { onFinish in
                recorderBox.recorder?.stop()
                try playRecording(onFinish: onFinish)
            },
            playRecording: { onFinish in
                try playRecording(onFinish: onFinish)
            },
            stopPlayback: {
                audioPlayer?.stop()
                playbackDelegates.removeAll()
            }
        )
    }
}

private enum AudioRecordPlaybackError: LocalizedError {
    case recordingUnavailable

    var errorDescription: String? {
        "The microphone could not start recording."
    }
}
#endif