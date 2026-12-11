import XCTest

@MainActor
final class AudioEngineUITests: XCTestCase {
    func testVoiceProcessingCaptureSurvivesEngineReconfiguration() {
        let app = XCUIApplication()
        app.launchEnvironment["AGENT_PLEASE_AUDIO_REGRESSION_TEST"] = "1"
        app.launch()

        XCTAssertTrue(
            app.waitForExistence(timeout: 20),
            "The audio self-test did not launch"
        )
        XCTAssertTrue(
            app.wait(for: .notRunning, timeout: 45),
            "Microphone capture stopped after voice-processing reconfiguration"
        )
    }
}