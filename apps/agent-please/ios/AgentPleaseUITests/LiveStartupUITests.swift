import notify
import XCTest

@MainActor
final class LiveStartupUITests: XCTestCase {
    func testLiveConversationStartsAndReportsScreenCaptureUnavailable() async throws {
        #if !targetEnvironment(simulator)
        throw XCTSkip("Simulator-only autonomous sign-in coverage")
        #else
        let app = XCUIApplication()
        app.launch()

        let continueButton = app.buttons["Continue with passkey"]
        if continueButton.waitForExistence(timeout: 5) {
            continueButton.tap()

            let authenticationUI = XCUIApplication(
                bundleIdentifier: "com.apple.AuthenticationServicesUI"
            )
            let useSelectedPasskey = authenticationUI.buttons[
                "Use Selected Passkey"
            ]
            XCTAssertTrue(
                useSelectedPasskey.waitForExistence(timeout: 20),
                "The native passkey selection modal did not appear"
            )
            useSelectedPasskey.tap()
            XCTAssertEqual(
                notify_post("com.apple.BiometricKit_Sim.pearl.match"),
                0,
                "The Simulator rejected the Face ID match notification"
            )
        }

        let startLiveConversation = app.buttons[
            "Start live conversation"
        ]
        XCTAssertTrue(
            startLiveConversation.waitForExistence(timeout: 60),
            "The signed-in home screen did not appear"
        )
        let startedAt = Date()
        startLiveConversation.tap()

        let shareScreen = app.buttons["Share screen"]
        XCTAssertTrue(
            shareScreen.waitForExistence(timeout: 90),
            "The live conversation did not become ready"
        )
        XCTAssertFalse(
            app.buttons["Share app only"].exists,
            "Screen sharing should offer the full-display capture path"
        )
        XCTAssertTrue(
            app.buttons["Share camera"].waitForExistence(timeout: 20),
            "The live conversation did not offer camera sharing"
        )
        let startupDuration = Date().timeIntervalSince(startedAt)
        print(
            "Live conversation became ready in "
            + "\(startupDuration) seconds"
        )
        XCTAssertLessThan(
            startupDuration,
            15,
            "Live conversation startup took \(startupDuration) seconds"
        )

        shareScreen.tap()
        let retryScreenSharing = app.buttons["Retry screen sharing"]
        XCTAssertTrue(
            retryScreenSharing.waitForExistence(timeout: 20),
            "The simulator did not surface the unavailable capture state"
        )

        let muteMicrophone = app.buttons["Mute microphone"]
        XCTAssertTrue(
            muteMicrophone.waitForExistence(timeout: 20),
            "The live conversation did not offer microphone mute"
        )
        muteMicrophone.tap()
        let unmuteMicrophone = app.buttons["Unmute microphone"]
        XCTAssertTrue(
            unmuteMicrophone.waitForExistence(timeout: 20),
            "Muting did not change the control to unmute"
        )
        unmuteMicrophone.tap()
        XCTAssertTrue(
            muteMicrophone.waitForExistence(timeout: 20),
            "Unmuting did not restore the microphone control"
        )

        app.buttons["End conversation"].tap()
        #endif
    }
}