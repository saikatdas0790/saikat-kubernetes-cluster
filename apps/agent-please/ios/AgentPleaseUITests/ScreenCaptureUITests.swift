import XCTest

@MainActor
final class ScreenCaptureUITests: XCTestCase {
    func testPhysicalDeviceScreenSharing() async throws {
        #if targetEnvironment(simulator)
        throw XCTSkip(
            "ScreenCaptureKit requires a physical device running iOS 27."
        )
        #else
        guard ProcessInfo.processInfo.environment[
            "AGENT_PLEASE_DEVICE_SCREEN_CAPTURE_TEST"
        ] == "1" else {
            throw XCTSkip(
                "Set AGENT_PLEASE_DEVICE_SCREEN_CAPTURE_TEST=1 to run the manual physical-device capture test."
            )
        }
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
        }

        let startLiveConversation = app.buttons[
            "Start live conversation"
        ]
        XCTAssertTrue(
            startLiveConversation.waitForExistence(timeout: 120),
            "Complete Face ID on the device to finish passkey sign-in"
        )
        startLiveConversation.tap()

        let shareScreen = app.buttons["Share screen"]
        XCTAssertTrue(
            shareScreen.waitForExistence(timeout: 60),
            "The live conversation did not offer screen sharing"
        )
        shareScreen.tap()

        let springboard = XCUIApplication(
            bundleIdentifier: "com.apple.springboard"
        )
        let pickerEntireScreen = app.descendants(
            matching: .any
        ).matching(
            NSPredicate(format: "label ==[c] 'Entire Screen'")
        ).firstMatch
        let springboardEntireScreen = springboard.descendants(
            matching: .any
        ).matching(
            NSPredicate(format: "label ==[c] 'Entire Screen'")
        ).firstMatch
        let entireScreen: XCUIElement
        if pickerEntireScreen.waitForExistence(timeout: 20) {
            entireScreen = pickerEntireScreen
        } else {
            XCTAssertTrue(
                springboardEntireScreen.waitForExistence(timeout: 20),
                "The system screen-sharing picker did not appear"
            )
            entireScreen = springboardEntireScreen
        }
        entireScreen.tap()

        let stopScreenSharing = app.buttons["Stop screen sharing"]
        XCTAssertTrue(
            stopScreenSharing.waitForExistence(timeout: 30),
            "Screen capture did not reach the capturing state"
        )

        XCUIDevice.shared.press(.home)
        app.activate()
        XCTAssertTrue(
            stopScreenSharing.waitForExistence(timeout: 20),
            "Screen capture stopped when the app entered the background"
        )
        stopScreenSharing.tap()

        XCTAssertTrue(
            shareScreen.waitForExistence(timeout: 20),
            "Stopping screen capture did not return to the idle state"
        )

        let shareCamera = app.buttons["Share camera"]
        XCTAssertTrue(
            shareCamera.waitForExistence(timeout: 20),
            "The live conversation did not offer camera sharing"
        )
        shareCamera.tap()
        let allowCamera = springboard.buttons["Allow"]
        if allowCamera.waitForExistence(timeout: 5) {
            allowCamera.tap()
        }
        let stopCamera = app.buttons["Stop camera"]
        XCTAssertTrue(
            stopCamera.waitForExistence(timeout: 20),
            "Camera capture did not reach the capturing state"
        )
        let useFrontCamera = app.buttons["Use front camera"]
        XCTAssertTrue(
            useFrontCamera.waitForExistence(timeout: 10),
            "The camera did not offer a front-facing switch"
        )
        useFrontCamera.tap()
        let useRearCamera = app.buttons["Use rear camera"]
        XCTAssertTrue(
            useRearCamera.waitForExistence(timeout: 20),
            "The front camera did not become active"
        )
        useRearCamera.tap()
        XCTAssertTrue(
            useFrontCamera.waitForExistence(timeout: 20),
            "The rear camera did not become active again"
        )
        stopCamera.tap()
        XCTAssertTrue(
            shareCamera.waitForExistence(timeout: 20),
            "Stopping camera capture did not return to the idle state"
        )
        app.buttons["End conversation"].tap()
        #endif
    }
}