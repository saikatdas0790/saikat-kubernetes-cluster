import AgentPleaseFeature
import Foundation
import SwiftUI

@main struct MyApp: App {
    var body: some Scene {
        WindowGroup {
            #if DEBUG
            if ProcessInfo.processInfo.environment[
                "AGENT_PLEASE_AUDIO_RECORD_TEST"
            ] == "1" {
                NavigationStack {
                    AudioRecordPlaybackScreen()
                }
            } else {
                ContentView()
                    .task {
                        if ProcessInfo.processInfo.environment[
                            "AGENT_PLEASE_AUDIO_SELF_TEST"
                        ] == "1" {
                            let audio = LiveConversationMachine.AudioEngineResource()
                            do {
                                try await audio.requestPermission()
                                let stream = try await audio.start()
                                print("AUDIO_SELF_TEST_STARTED")
                                var bufferCount = 0
                                for await data in stream {
                                    let samples = data.withUnsafeBytes {
                                        Array($0.bindMemory(to: Int16.self))
                                    }
                                    let peak = samples.reduce(0) { peak, sample in
                                        max(peak, abs(Int(sample)))
                                    }
                                    if bufferCount % 20 == 0 {
                                        print(
                                            "AUDIO_SELF_TEST buffer=\(bufferCount) bytes=\(data.count) peak=\(peak)"
                                        )
                                    }
                                    bufferCount += 1
                                    if bufferCount >= 200 {
                                        break
                                    }
                                }
                                await audio.stop()
                                print("AUDIO_SELF_TEST_DONE")
                                exit(0)
                            } catch {
                                print("AUDIO_SELF_TEST_FAILED \(error)")
                                // ! UI tests distinguish capture failures by the app staying alive.
                            }
                        }
                    }
            }
            #else
            ContentView()
            #endif
        }
    }
}
