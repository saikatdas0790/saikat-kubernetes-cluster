import notify
import XCTest

@MainActor
final class PasskeyUITests: XCTestCase {
    func testPasskeySignInWithSimulatorFaceID() {
        let app = XCUIApplication()
        app.launch()

        let continueButton = app.buttons["Continue with passkey"]
        XCTAssertTrue(
            continueButton.waitForExistence(timeout: 20),
            "The passkey sign-in button did not appear"
        )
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

        let signedIn = app.staticTexts["Signed in with your passkey."]
        XCTAssertTrue(
            signedIn.waitForExistence(timeout: 60),
            "Simulator Face ID did not complete passkey sign-in"
        )

        let startLiveConversation = app.buttons[
            "Start live conversation"
        ]
        XCTAssertTrue(
            startLiveConversation.waitForExistence(timeout: 20),
            "The signed-in home screen did not appear"
        )
        startLiveConversation.tap()

        let agentPFace = app.images["Agent P the panda"]
        XCTAssertTrue(
            agentPFace.waitForExistence(timeout: 20),
            "The live conversation did not show Agent P"
        )
        XCTAssertFalse(app.staticTexts["Gemini Live"].exists)
        XCTAssertFalse(app.staticTexts["Amazon Nova Sonic"].exists)
        XCTAssertFalse(app.staticTexts["Azure GPT Live"].exists)

        let shareScreen = app.buttons["Share screen"]
        XCTAssertTrue(
            shareScreen.waitForExistence(timeout: 20),
            "The live conversation did not offer screen sharing"
        )
        #if targetEnvironment(simulator)
        shareScreen.tap()

        let retryScreenSharing = app.buttons["Retry screen sharing"]
        XCTAssertTrue(
            retryScreenSharing.waitForExistence(timeout: 20),
            "The simulator did not surface the unavailable capture state"
        )
        #endif
    }
}