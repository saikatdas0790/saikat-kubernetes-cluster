import Foundation
import Testing
@testable import AgentPleaseMacFeature

@MainActor
struct DesktopAuthMachineTests {
    static let user = DesktopAuthUser(
        id: "user-123",
        name: "user-123",
        displayName: "Agent Please User"
    )
    static let credentials = DesktopAuthCredentials(
        token: "token-123",
        userId: "user-123",
        expiresAt: 1_800_000_000_000
    )
    static let session = DesktopAuthSession(
        user: user,
        token: credentials.token,
        expiresAt: credentials.expiresAt
    )
    static let configuration = DesktopAuthConfiguration(
        webBaseURL: URL(string: "https://agentp.test")!,
        apiBaseURL: URL(string: "https://api.agentp.test")!
    )

    @Test
    func pkce_generates_base64url_values_with_the_required_length() {
        let pkce = DesktopPKCE.generate()

        #expect(pkce.verifier.count == 43)
        #expect(pkce.state.count == 43)
        #expect(pkce.codeChallenge.count == 43)
        #expect(pkce.codeChallenge == DesktopPKCE.codeChallenge(for: pkce.verifier))
        #expect(!pkce.verifier.contains("="))
        #expect(!pkce.verifier.contains("+"))
        #expect(!pkce.verifier.contains("/"))
    }

    @Test
    func pkce_challenge_matches_the_rfc7636_vector() {
        let pkce = DesktopPKCE(
            state: "state",
            verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
        )

        #expect(
            pkce.codeChallenge == "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        )
    }

    @Test
    func configuration_builds_the_contract_urls_and_query() throws {
        let signInURL = Self.configuration.signInURL(
            state: "state value",
            codeChallenge: "challenge"
        )
        let components = try #require(
            URLComponents(url: signInURL, resolvingAgainstBaseURL: false)
        )
        let query = Dictionary(
            uniqueKeysWithValues: (components.queryItems ?? []).map {
                ($0.name, $0.value)
            }
        )

        #expect(components.path == "/desktop/sign-in")
        #expect(query["state"] == "state value")
        #expect(query["code_challenge"] == "challenge")
        #expect(query["code_challenge_method"] == "S256")
        #expect(query["redirect_uri"] == "agentplease://auth/callback")
        #expect(
            Self.configuration.exchangeURL.absoluteString
                == "https://api.agentp.test/desktop/session/exchange"
        )
        #expect(
            Self.configuration.transitionURL(userID: "user-123").absoluteString
                == "https://api.agentp.test/user/user-123/transition"
        )

        let overridden = DesktopAuthConfiguration.live(
            environment: [
                "AGENT_PLEASE_WEB_BASE_URL": "http://localhost:5173",
                "AGENT_PLEASE_API_BASE_URL": "http://localhost:8787",
            ]
        )
        #expect(overridden.webBaseURL.absoluteString == "http://localhost:5173")
        #expect(overridden.apiBaseURL.absoluteString == "http://localhost:8787")
    }

    @Test
    func callback_validation_accepts_only_the_expected_redirect_and_state() {
        let valid = URL(
            string: "agentplease://auth/callback?code=code-123&state=state-123"
        )!
        #expect(
            DesktopAuthMachine.validateCallback(
                valid,
                expectedState: "state-123"
            ) == .valid(code: "code-123")
        )

        let mismatchedState = URL(
            string: "agentplease://auth/callback?code=code-123&state=other"
        )!
        #expect(
            DesktopAuthMachine.validateCallback(
                mismatchedState,
                expectedState: "state-123"
            ) == .invalid("The sign-in response state did not match.")
        )

        let wrongPath = URL(
            string: "agentplease://auth/other?code=code-123&state=state-123"
        )!
        #expect(
            DesktopAuthMachine.validateCallback(
                wrongPath,
                expectedState: "state-123"
            ) == .invalid("The sign-in callback URL was not recognized.")
        )

        let wrongScheme = URL(
            string: "https://auth/callback?code=code-123&state=state-123"
        )!
        #expect(
            DesktopAuthMachine.validateCallback(
                wrongScheme,
                expectedState: "state-123"
            ) == .invalid("The sign-in callback URL was not recognized.")
        )
    }

    @Test
    func authorization_prepared_opens_the_browser() {
        let pkce = DesktopPKCE(state: "state-123", verifier: "verifier-123")
        let url = URL(string: "https://agentp.test/desktop/sign-in")!

        let transition = DesktopAuthMachine.transition(
            from: .signedOut,
            on: .authorizationPrepared(pkce: pkce, url: url)
        )

        #expect(
            transition.state
                == .openingBrowser(state: "state-123", verifier: "verifier-123")
        )
        #expect(transition.effect == .openBrowser(url))
    }

    @Test
    func valid_callback_transitions_to_code_exchange() {
        let callback = URL(
            string: "agentplease://auth/callback?code=code-123&state=state-123"
        )!

        let transition = DesktopAuthMachine.transition(
            from: .openingBrowser(state: "state-123", verifier: "verifier-123"),
            on: .browserCallbackReceived(callback)
        )

        #expect(transition.state == .exchangingCode)
        #expect(
            transition.effect
                == .exchangeCode(code: "code-123", verifier: "verifier-123")
        )
    }

    @Test
    func invalid_callback_does_not_exchange_a_code() {
        let callback = URL(
            string: "agentplease://auth/callback?code=code-123&state=attacker"
        )!

        let transition = DesktopAuthMachine.transition(
            from: .openingBrowser(state: "state-123", verifier: "verifier-123"),
            on: .browserCallbackReceived(callback)
        )

        #expect(
            transition.state == .failed("The sign-in response state did not match.")
        )
        #expect(transition.effect == nil)
    }

    @Test
    func exchange_success_authenticates_and_writes_credentials() {
        let transition = DesktopAuthMachine.transition(
            from: .exchangingCode,
            on: .exchangeSucceeded(Self.session)
        )

        #expect(transition.state == .authenticated(Self.user))
        #expect(
            transition.effect == .writeKeychain(Self.credentials)
        )
    }

    @Test
    func exchange_failure_surfaces_the_server_error() {
        let transition = DesktopAuthMachine.transition(
            from: .exchangingCode,
            on: .exchangeFailed("The authorization code is invalid.")
        )

        #expect(
            transition.state == .failed("The authorization code is invalid.")
        )
        #expect(transition.effect == nil)
    }

    @Test
    func launch_restores_a_stored_session() {
        let stored = DesktopAuthMachine.transition(
            from: .loading,
            on: .storedSessionLoaded(Self.credentials)
        )
        #expect(stored.state == .loading)
        #expect(stored.effect == .restoreSession(Self.credentials))

        let restored = DesktopAuthMachine.transition(
            from: .loading,
            on: .sessionRestored(Self.user)
        )
        #expect(restored.state == .authenticated(Self.user))
        #expect(restored.effect == nil)
    }

    @Test
    func launch_without_a_stored_session_is_signed_out() {
        let transition = DesktopAuthMachine.transition(
            from: .loading,
            on: .storedSessionLoaded(nil)
        )

        #expect(transition.state == .signedOut)
        #expect(transition.effect == nil)
    }

    @Test
    func restore_failure_clears_the_keychain() {
        let transition = DesktopAuthMachine.transition(
            from: .loading,
            on: .sessionRestoreFailed("expired")
        )

        #expect(transition.state == .signedOut)
        #expect(transition.effect == .deleteKeychain)
    }

    @Test
    func sign_out_calls_the_endpoint_then_clears_the_keychain() {
        let requested = DesktopAuthMachine.transition(
            from: .authenticated(Self.user),
            on: .signOutRequested
        )
        #expect(requested.state == .authenticated(Self.user))
        #expect(requested.effect == .signOut(userID: Self.user.id))

        let succeeded = DesktopAuthMachine.transition(
            from: .authenticated(Self.user),
            on: .signOutSucceeded
        )
        #expect(succeeded.state == .signedOut)
        #expect(succeeded.effect == .deleteKeychain)
    }

    @Test
    func credentials_encode_the_contract_keychain_payload() throws {
        let data = try JSONEncoder().encode(Self.credentials)
        let object = try #require(
            JSONSerialization.jsonObject(with: data) as? [String: Any]
        )

        #expect(object["token"] as? String == "token-123")
        #expect(object["userId"] as? String == "user-123")
        #expect(object["expiresAt"] as? Double == 1_800_000_000_000)
    }

    @Test
    func exchange_effect_uses_injected_actors_without_real_services() async {
        let recorder = ActorRecorder()
        let machine = DesktopAuthMachine(
            state: .signedOut,
            configuration: Self.configuration,
            actors: recorder.actors(
                session: Self.session,
                user: Self.user
            ),
            pkceGenerator: {
                DesktopPKCE(state: "state-123", verifier: "verifier-123")
            }
        )

        machine.send(.signInRequested)

        #expect(
            await waitForState(machine) { state in
                state == .authenticated(Self.user)
            }
        )
        #expect(recorder.openedURL != nil)
        #expect(recorder.exchangedCode == "code-123")
        #expect(recorder.exchangedVerifier == "verifier-123")
        #expect(recorder.writtenCredentials == Self.credentials)
    }

    @Test
    func exchange_effect_failure_surfaces_the_response_body() async {
        let recorder = ActorRecorder()
        var actors = recorder.actors(
            session: Self.session,
            user: Self.user
        )
        actors.exchangeCode = { _, _ in
            throw DesktopAuthAPIError(
                statusCode: 400,
                body: "The authorization code is invalid."
            )
        }
        let machine = DesktopAuthMachine(
            state: .signedOut,
            configuration: Self.configuration,
            actors: actors,
            pkceGenerator: {
                DesktopPKCE(state: "state-123", verifier: "verifier-123")
            }
        )

        machine.send(.signInRequested)

        #expect(
            await waitForState(machine) { state in
                if case .failed = state {
                    return true
                }
                return false
            }
        )
        if case let .failed(message) = machine.state {
            #expect(message == "The authorization code is invalid.")
        } else {
            Issue.record("Expected the machine to fail.")
        }
    }

    @Test
    func restore_effect_uses_injected_keychain_and_session_actors() async {
        let recorder = ActorRecorder()
        let machine = DesktopAuthMachine(
            state: .loading,
            actors: recorder.actors(
                session: Self.session,
                user: Self.user,
                storedCredentials: Self.credentials
            )
        )

        machine.send(.appeared)

        #expect(
            await waitForState(machine) { state in
                state == .authenticated(Self.user)
            }
        )
        #expect(recorder.readKeychainCount == 1)
        #expect(recorder.restoredCredentials == Self.credentials)
    }

    @Test
    func sign_out_effect_uses_injected_session_and_keychain_actors() async {
        let recorder = ActorRecorder()
        let machine = DesktopAuthMachine(
            state: .authenticated(Self.user),
            actors: recorder.actors(
                session: Self.session,
                user: Self.user
            )
        )

        machine.send(.signOutRequested)

        #expect(
            await waitForState(machine) { state in
                state == .signedOut
            }
        )
        #expect(
            await waitForCondition {
                recorder.deleteKeychainCount == 1
            }
        )
        #expect(recorder.signedOutUserID == Self.user.id)
    }

    private func waitForState(
        _ machine: DesktopAuthMachine,
        timeout: Duration = .seconds(1),
        predicate: (DesktopAuthMachine.State) -> Bool
    ) async -> Bool {
        await waitForCondition(timeout: timeout) {
            predicate(machine.state)
        }
    }

    private func waitForCondition(
        timeout: Duration = .seconds(1),
        condition: () -> Bool
    ) async -> Bool {
        let clock = ContinuousClock()
        let deadline = clock.now.advanced(by: timeout)
        while clock.now < deadline {
            if condition() {
                return true
            }
            try? await Task.sleep(for: .milliseconds(5))
        }
        return condition()
    }
}

@MainActor
private final class ActorRecorder {
    var openedURL: URL?
    var exchangedCode: String?
    var exchangedVerifier: String?
    var writtenCredentials: DesktopAuthCredentials?
    var readKeychainCount = 0
    var restoredCredentials: DesktopAuthCredentials?
    var signedOutUserID: String?
    var deleteKeychainCount = 0

    func actors(
        session: DesktopAuthSession,
        user: DesktopAuthUser,
        storedCredentials: DesktopAuthCredentials? = nil
    ) -> DesktopAuthMachine.Actors {
        DesktopAuthMachine.Actors(
            openBrowser: { [weak self] url in
                self?.openedURL = url
                return URL(
                    string: "agentplease://auth/callback?code=code-123&state=state-123"
                )!
            },
            exchangeCode: { [weak self] code, verifier in
                self?.exchangedCode = code
                self?.exchangedVerifier = verifier
                return session
            },
            restoreSession: { [weak self] credentials in
                self?.restoredCredentials = credentials
                return user
            },
            signOut: { [weak self] userID in
                self?.signedOutUserID = userID
            },
            readKeychain: { [weak self] in
                self?.readKeychainCount += 1
                return storedCredentials
            },
            writeKeychain: { [weak self] credentials in
                self?.writtenCredentials = credentials
            },
            deleteKeychain: { [weak self] in
                self?.deleteKeychainCount += 1
            }
        )
    }
}
