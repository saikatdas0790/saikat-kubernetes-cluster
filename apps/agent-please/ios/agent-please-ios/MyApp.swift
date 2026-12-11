import AgentPleaseFeature
import Foundation
import SwiftUI

@main struct MyApp: App {
    var body: some Scene {
        WindowGroup {
            ContentView()
                .task {
                    #if DEBUG
                    if ProcessInfo.processInfo.environment[
                        "AGENT_PLEASE_AUDIO_REGRESSION_TEST"
                    ] == "1" {
                        let audio = LiveConversationMachine.AudioEngineResource()
                        do {
                            try await audio.requestPermission()
                            let stream = try await audio.start()
                            var bufferCount = 0
                            for await data in stream {
                                bufferCount += data.isEmpty ? 0 : 1
                                if bufferCount >= 200 {
                                    break
                                }
                            }
                            await audio.stop()
                            exit(0)
                        } catch {
                            // ! XCUITest fails when the app stays alive after a capture error.
                        }
                    }
                    #endif
                }
        }
    }
}
