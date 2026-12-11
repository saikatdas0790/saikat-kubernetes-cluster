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
    }
}