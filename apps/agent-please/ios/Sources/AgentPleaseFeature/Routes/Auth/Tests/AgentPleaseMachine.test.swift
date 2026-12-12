import Foundation
import Testing
@testable import AgentPleaseFeature

private enum TestActorError: Error {
    case unused
}

@MainActor
private func waitForState<Machine>(
    _ machine: Machine,
    timeout: Duration = .seconds(1),
    predicate: @escaping @MainActor (Machine) -> Bool
) async throws {
    let clock = ContinuousClock()
    let deadline = clock.now.advanced(by: timeout)
    while clock.now < deadline {
        if predicate(machine) {
            return
        }
        try await Task.sleep(for: .milliseconds(10))
    }
    Issue.record("Timed out waiting for machine state")
}

private extension AuthMachine.Actors {
    static func test(
        requestLoginOptions: @escaping @MainActor () async throws -> AuthMachine.AuthenticationOptions = { throw TestActorError.unused },
        authenticate: @escaping @MainActor (AuthMachine.AuthenticationOptions) async throws -> AuthMachine.AuthenticationCredential = { _ in throw TestActorError.unused },
        verifyLogin: @escaping @MainActor (AuthMachine.AuthenticationCredential) async throws -> AuthMachine.User = { _ in throw TestActorError.unused },
        requestRegistrationOptions: @escaping @MainActor (String) async throws -> AuthMachine.RegistrationOptions = { _ in throw TestActorError.unused },
        createPasskey: @escaping @MainActor (AuthMachine.RegistrationOptions) async throws -> AuthMachine.RegistrationCredential = { _ in throw TestActorError.unused },
        submitRegistration: @escaping @MainActor (String, AuthMachine.RegistrationCredential) async throws -> AuthMachine.User = { _, _ in throw TestActorError.unused },
        claimPairing: @escaping @MainActor (String) async throws -> AuthMachine.PairingClaim = { _ in throw TestActorError.unused },
        requestPairingOptions: @escaping @MainActor (AuthMachine.PairingClaim) async throws -> AuthMachine.RegistrationOptions = { _ in throw TestActorError.unused },
        submitPairing: @escaping @MainActor (AuthMachine.PairingClaim, AuthMachine.RegistrationCredential) async throws -> AuthMachine.User = { _, _ in throw TestActorError.unused }
    ) -> AuthMachine.Actors {
        AuthMachine.Actors(
            checkSupport: { true },
            requestLoginOptions: requestLoginOptions,
            authenticate: authenticate,
            verifyLogin: verifyLogin,
            requestRegistrationOptions: requestRegistrationOptions,
            createPasskey: createPasskey,
            submitRegistration: submitRegistration,
            claimPairing: claimPairing,
            requestPairingOptions: requestPairingOptions,
            submitPairing: submitPairing
        )
    }
}

@MainActor
struct AuthMachineTests {
    private let user = AuthMachine.User(
        id: "user-id",
        name: "user-user-id",
        displayName: "Agent Please user"
    )

    #if os(iOS)
    @Test func passkeyAuthenticationWithoutAnAppWindowFailsBeforePresenting() async {
        let options = AuthMachine.AuthenticationOptions(
            challenge: "Y2hhbGxlbmdl",
            relyingPartyIdentifier: "agentp.lease",
            allowedCredentialIDs: []
        )

        await #expect {
            _ = try await LivePasskeyClient().authenticate(options: options)
        } throws: { error in
            guard case PasskeyClientError.presentationUnavailable = error else { return false }
            return true
        }
    }
    #endif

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

    @Test(arguments: [
        AuthMachine.LinkingDevice.enteringCode(code: "alpha bravo"),
        .scanning(code: "alpha bravo"),
        .readingQRCode(code: "alpha bravo"),
        .scannerFailed(code: "alpha bravo", message: "Camera access was denied.")
    ])
    func backFromDeviceLinkingReturnsToSignInChoices(_ linkingDevice: AuthMachine.LinkingDevice) {
        let transition = AuthMachine.transition(from: .linkingDevice(linkingDevice), on: .linkBackRequested)
        #expect(transition.state == .choosingPath)
        #expect(transition.effect == nil)
        #expect(AuthMachine.transition(from: transition.state, on: .qrCodeDetected("alpha bravo")).state == .choosingPath)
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

    @Test func accountMetadataUpdatesTheAuthenticatedUser() {
        let updatedUser = PasskeyUser(
            id: user.id,
            name: "ada@example.com",
            displayName: "Ada Lovelace"
        )
        let transition = AuthMachine.transition(
            from: .authenticated(user),
            on: .userUpdated(updatedUser)
        )

        #expect(transition.state == .authenticated(updatedUser))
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

    @Test func directAccountCreationRunsTheActors() async throws {
        let options = AuthMachine.RegistrationOptions(
            challenge: "challenge",
            relyingPartyIdentifier: "agentp.lease",
            userID: "new-user-id",
            userName: "user-new-user-id",
            userDisplayName: "Agent Please user"
        )
        let credential = AuthMachine.RegistrationCredential(
            id: "credential-id",
            rawId: "credential-id",
            response: .init(
                clientDataJSON: "client-data",
                attestationObject: "attestation",
                transports: ["internal"]
            )
        )
        let actors = AuthMachine.Actors.test(
            requestRegistrationOptions: { userID in
                #expect(userID == "new-user-id")
                return options
            },
            createPasskey: { receivedOptions in
                #expect(receivedOptions == options)
                return credential
            },
            submitRegistration: { userID, receivedCredential in
                #expect(userID == "new-user-id")
                #expect(receivedCredential == credential)
                return self.user
            }
        )
        let machine = AuthMachine(
            state: .idle,
            actors: actors,
            idGenerator: { "new-user-id" }
        )

        machine.send(.createRequested)
        try await waitForState(machine) { $0.state == .authenticated(self.user) }
    }

    @Test func passkeyLoginRunsTheActors() async throws {
        let options = AuthMachine.AuthenticationOptions(
            challenge: "challenge",
            relyingPartyIdentifier: "agentp.lease",
            allowedCredentialIDs: []
        )
        let credential = AuthMachine.AuthenticationCredential(
            id: "credential-id",
            rawId: "credential-id",
            response: .init(
                clientDataJSON: "client-data",
                authenticatorData: "authenticator-data",
                signature: "signature",
                userHandle: AuthMachine.Base64URL.encode(
                    Data("user-id".utf8)
                )
            )
        )
        let actors = AuthMachine.Actors.test(
            requestLoginOptions: { options },
            authenticate: { receivedOptions in
                #expect(receivedOptions == options)
                return credential
            },
            verifyLogin: { receivedCredential in
                #expect(receivedCredential == credential)
                return self.user
            }
        )
        let machine = AuthMachine(state: .idle, actors: actors)

        machine.send(.continueRequested)
        try await waitForState(machine) { $0.state == .authenticated(self.user) }
    }
}

@MainActor
struct HomeMachineTests {
    private let user = AuthMachine.User(
        id: "user-id",
        name: "user-user-id",
        displayName: "Agent Please user"
    )

    @Test func signOutEndsAtSignedOut() {
        let signingOut = HomeMachine.transition(
            from: .signedIn(user),
            on: .signOutRequested
        )
        #expect(signingOut.state == .signingOut(user))
        #expect(signingOut.effect == .endSession)

        let signedOut = HomeMachine.transition(
            from: signingOut.state,
            on: .signOutCompleted
        )
        #expect(signedOut.state == .signedOut)
        #expect(signedOut.effect == nil)
    }

    @Test func signOutFailureKeepsTheUserSignedIn() {
        let transition = HomeMachine.transition(
            from: .signingOut(user),
            on: .signOutFailed("The network is unavailable.")
        )

        #expect(
            transition.state == .failed(
                user,
                "The network is unavailable."
            )
        )
        #expect(transition.effect == nil)
    }

    @Test func accountMetadataUpdatesTheHomeUser() {
        let updatedUser = AuthMachine.User(
            id: user.id,
            name: "ada@example.com",
            displayName: "Ada Lovelace"
        )
        let transition = HomeMachine.transition(
            from: .signedIn(user),
            on: .userUpdated(updatedUser)
        )

        #expect(transition.state == .signedIn(updatedUser))
    }
}

#if os(iOS) || os(visionOS)
@MainActor
struct QRCodeScannerMachineTests {
    @Test func leavingDuringPermissionDoesNotStartTheCamera() {
        let stopped = QRCodeScannerMachine.transition(from: .requestingPermission, on: .stopRequested)
        #expect(stopped.state == .stopped)
        let latePermission = QRCodeScannerMachine.transition(from: stopped.state, on: .permissionResolved(true))
        #expect(latePermission.state == .stopped)
        #expect(latePermission.effect == nil)
    }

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
        #expect(transition.effect == .poll(pairingID: "pairing-id", delay: nil))
    }

    @Test func pendingStatusPollsAgainAfterADelay() {
        let transition = DeviceEnrollmentMachine.transition(
            from: .showing(pairing),
            on: .statusReceived(.pending)
        )

        #expect(transition.state == .showing(pairing))
        #expect(
            transition.effect == .poll(pairingID: "pairing-id", delay: .seconds(2))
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
@MainActor
struct AppNavigationMachineTests {
    @Test func signedOutStartsInactive() {
        let machine = AppNavigationMachine()

        #expect(machine.state == .inactive)
        #expect(machine.path.isEmpty)
    }

    @Test func sessionStartsAtHomeAndPushesDestinations() {
        let machine = AppNavigationMachine()

        machine.send(.sessionStarted)
        #expect(machine.state == .active(path: []))

        machine.send(.liveConversationRequested(userID: "user-1"))
        #expect(machine.path == [.liveConversation(userID: "user-1")])

        machine.send(.deviceEnrollmentRequested(userID: "user-1"))
        #expect(
            machine.path == [
                .liveConversation(userID: "user-1"),
                .deviceEnrollment(userID: "user-1")
            ]
        )

        machine.send(.accountSettingsRequested(userID: "user-1"))
        #expect(
            machine.path == [
                .liveConversation(userID: "user-1"),
                .deviceEnrollment(userID: "user-1"),
                .accountSettings(userID: "user-1")
            ]
        )
    }

    @Test func backActionsPopTheNativeNavigationPath() {
        let machine = AppNavigationMachine(
            state: .active(path: [.liveConversation(userID: "user-1")])
        )

        machine.send(.backRequested)
        #expect(machine.path.isEmpty)

        machine.send(
            .pathChanged([.deviceEnrollment(userID: "user-1")])
        )
        #expect(
            machine.path == [.deviceEnrollment(userID: "user-1")]
        )
    }

    @Test func sessionEndResetsNavigation() {
        let machine = AppNavigationMachine(
            state: .active(
                path: [
                    .liveConversation(userID: "user-1"),
                    .deviceEnrollment(userID: "user-1")
                ]
            )
        )

        machine.send(.sessionEnded)

        #expect(machine.state == .inactive)
        #expect(machine.path.isEmpty)
    }
}
