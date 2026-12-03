import Foundation

extension AuthMachine.Actors {
    @MainActor
    public static func live(
        transport: any TransitionTransport = LiveTransitionTransport(),
        passkeyClient: any PasskeyClient = LivePasskeyClient()
    ) -> AuthMachine.Actors {
        AuthMachine.Actors(
            checkSupport: {
                passkeyClient.isSupported
            },
            requestLoginOptions: {
                let result = try await transport.perform(
                    .loginOptionsRequested,
                    userID: "anonymous"
                )
                guard case let .loginOptions(options) = result else {
                    throw unexpectedResult("login options", result)
                }
                return options
            },
            authenticate: { options in
                try await passkeyClient.authenticate(options: options)
            },
            verifyLogin: { credential in
                guard
                    let userHandle = credential.response.userHandle,
                    let userData = AuthMachine.Base64URL.decode(userHandle),
                    let userID = String(data: userData, encoding: .utf8)
                else {
                    throw AgentPleaseAPIError(
                        statusCode: nil,
                        body: nil,
                        message: "The passkey did not identify a user."
                    )
                }
                let result = try await transport.perform(
                    .loginSubmitted(credential),
                    userID: userID
                )
                guard case let .loginCompleted(user) = result else {
                    throw unexpectedResult("login completion", result)
                }
                return user
            },
            requestRegistrationOptions: { userID in
                let result = try await transport.perform(
                    .registrationOptionsRequested,
                    userID: userID
                )
                guard case let .registrationOptions(options) = result else {
                    throw unexpectedResult("registration options", result)
                }
                return options
            },
            createPasskey: { options in
                try await passkeyClient.register(options: options)
            },
            submitRegistration: { userID, credential in
                let result = try await transport.perform(
                    .registrationSubmitted(credential),
                    userID: userID
                )
                guard case let .registrationCompleted(user) = result else {
                    throw unexpectedResult("registration completion", result)
                }
                return user
            },
            claimPairing: { code in
                let pairingID = AuthMachine.PairingCode.identifier(for: code)
                let result = try await transport.perform(
                    .claim(code: code),
                    pairingID: pairingID
                )
                guard case let .claimed(claim) = result else {
                    throw unexpectedResult("pairing claim", result)
                }
                return claim
            },
            requestPairingOptions: { claim in
                let result = try await transport.perform(
                    .pairingRegistrationOptions(claim),
                    userID: claim.userID
                )
                guard case let .pairingRegistrationOptions(options) = result else {
                    throw unexpectedResult("pairing registration options", result)
                }
                return options
            },
            submitPairing: { claim, credential in
                let result = try await transport.perform(
                    .pairingRegistrationSubmitted(claim, credential),
                    userID: claim.userID
                )
                guard case let .pairingCompleted(user) = result else {
                    throw unexpectedResult("pairing completion", result)
                }
                return user
            }
        )
    }
}