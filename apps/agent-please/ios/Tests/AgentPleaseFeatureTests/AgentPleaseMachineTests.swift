import Foundation
import Testing
@testable import AgentPleaseFeature

@MainActor
struct AuthMachineTests {
    private let user = AuthMachine.User(
        id: "user-id",
        name: "user-user-id",
        displayName: "Agent Please user"
    )

    @Test func continueRequestsLoginOptions() {
        let transition = AuthMachine.transition(
            from: .idle,
            on: .continueRequested
        )

        #expect(transition.state == .requestingLoginOptions)
        #expect(transition.effect == .requestLoginOptions)
    }

    @Test func accountCreationStartsDirectlyFromIdle() {
        let transition = AuthMachine.transition(
            from: .idle,
            on: .createRequestedWithID("new-user-id")
        )

        #expect(
            transition.state == .creatingAccount(
                .requestingOptions(userID: "new-user-id")
            )
        )
        #expect(
            transition.effect == .requestRegistrationOptions(
                userID: "new-user-id"
            )
        )
    }

    @Test func cancelledLoginOffersAccountAndDevicePaths() {
        let options = AuthMachine.AuthenticationOptions(
            challenge: "challenge",
            relyingPartyIdentifier: "agentp.lease",
            allowedCredentialIDs: []
        )
        let transition = AuthMachine.transition(
            from: .awaitingLoginPasskey(options),
            on: .loginAssertionCancelled
        )

        #expect(transition.state == .choosingPath)
        #expect(transition.effect == nil)
    }

    @Test func pairingWordsStartAClaim() {
        let transition = AuthMachine.transition(
            from: .linkingDevice(.enteringCode(code: "  Alpha   Bravo ")),
            on: .codeSubmitted
        )

        #expect(
            transition.state == .linkingDevice(
                .claiming(code: "alpha bravo")
            )
        )
        #expect(transition.effect == .claimPairing(code: "alpha bravo"))
    }

    @Test func scannedPairingLinkStartsAClaim() {
        let transition = AuthMachine.transition(
            from: .linkingDevice(.readingQRCode(code: "")),
            on: .qrCodeDetected(
                "https://agentp.lease/link#code=Alpha%20Bravo"
            )
        )

        #expect(
            transition.state == .linkingDevice(
                .claiming(code: "alpha bravo")
            )
        )
        #expect(transition.effect == .claimPairing(code: "alpha bravo"))
    }

    @Test func clearingTheSessionReturnsToIdle() {
        let transition = AuthMachine.transition(
            from: .authenticated(user),
            on: .sessionCleared
        )

        #expect(transition.state == .idle)
    }

    @Test func base64URLRoundTripsBinaryData() {
        let data = Data([0, 1, 2, 250, 255])
        let encoded = AuthMachine.Base64URL.encode(data)

        #expect(encoded == "AAEC-v8")
        #expect(AuthMachine.Base64URL.decode(encoded) == data)
    }

    @Test func pairingCodeNormalizationMatchesTheWebContract() {
        #expect(
            AuthMachine.PairingCode.normalize("  Alpha   Bravo\nDelta ")
                == "alpha bravo delta"
        )
        #expect(
            AuthMachine.PairingCode.normalize(
                "https://agentp.lease/link#code=Alpha%20Bravo"
            ) == "alpha bravo"
        )
    }
}

@MainActor
struct CounterMachineTests {
    private let snapshot = CounterMachine.Snapshot(
        user: AuthMachine.User(
            id: "user-id",
            name: "user-user-id",
            displayName: "Agent Please user"
        ),
        counter: 42
    )

    @Test func incrementMovesThroughTheBusyState() {
        let incrementing = CounterMachine.transition(
            from: .ready(snapshot),
            on: .incrementRequested
        )
        #expect(incrementing.state == .incrementing(snapshot))
        #expect(incrementing.effect == .incrementCounter)

        let updated = CounterMachine.Snapshot(
            user: snapshot.user,
            counter: 43
        )
        let ready = CounterMachine.transition(
            from: incrementing.state,
            on: .incrementCompleted(updated)
        )
        #expect(ready.state == .ready(updated))
        #expect(ready.effect == nil)
    }

    @Test func signOutEndsAtSignedOut() {
        let signingOut = CounterMachine.transition(
            from: .ready(snapshot),
            on: .signOutRequested
        )
        #expect(signingOut.state == .signingOut(snapshot))
        #expect(signingOut.effect == .endSession)

        let signedOut = CounterMachine.transition(
            from: signingOut.state,
            on: .signOutCompleted
        )
        #expect(signedOut.state == .signedOut)
    }
}

#if os(iOS) || os(visionOS)
@MainActor
struct QRCodeScannerMachineTests {
    @Test func grantedPermissionStartsTheCamera() {
        let transition = QRCodeScannerMachine.transition(
            from: .requestingPermission,
            on: .permissionResolved(true)
        )

        #expect(transition.state == .starting)
        #expect(transition.effect == .start)
    }

    @Test func detectedCodeStopsTheCamera() {
        let transition = QRCodeScannerMachine.transition(
            from: .scanning,
            on: .codeDetected("alpha bravo")
        )

        #expect(transition.state == .detected("alpha bravo"))
        #expect(transition.effect == .stop)
    }

    @Test func stoppingTheCameraIsAnExplicitState() {
        let transition = QRCodeScannerMachine.transition(
            from: .scanning,
            on: .stopRequested
        )

        #expect(transition.state == .stopped)
        #expect(transition.effect == .stop)
    }
}
#endif

@MainActor
struct DeviceEnrollmentMachineTests {
    private let pairing = DeviceEnrollmentMachine.StartedPairing(
        code: "alpha bravo",
        pairingID: "pairing-id",
        expiresAt: 0
    )

    @Test func startedPairingShowsTheCodeAndPolls() {
        let transition = DeviceEnrollmentMachine.transition(
            from: .starting,
            on: .pairingStarted(pairing)
        )

        #expect(transition.state == .showing(pairing))
        #expect(transition.effect == .poll(pairingID: "pairing-id"))
    }

    @Test func pendingStatusPollsAgainAfterADelay() {
        let transition = DeviceEnrollmentMachine.transition(
            from: .showing(pairing),
            on: .statusReceived(.pending)
        )

        #expect(transition.state == .showing(pairing))
        #expect(
            transition.effect == .pollAfterDelay(pairingID: "pairing-id")
        )
    }

    @Test func cancellingStopsThePollingLifecycle() {
        let transition = DeviceEnrollmentMachine.transition(
            from: .showing(pairing),
            on: .cancelRequested
        )

        #expect(transition.state == .cancelling(pairing))
        #expect(transition.effect == .cancel(pairingID: "pairing-id"))
    }
}