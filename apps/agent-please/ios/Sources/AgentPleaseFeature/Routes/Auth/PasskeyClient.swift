import AuthenticationServices
import Foundation
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

public nonisolated enum PasskeyClientError: Error, LocalizedError, Sendable {
    case cancelled
    case invalidOptions
    case invalidCredential
    case presentationUnavailable
    case failed(String)

    public var errorDescription: String? {
        switch self {
        case .cancelled:
            "The passkey request was cancelled or timed out."
        case .invalidOptions:
            "The passkey options were invalid."
        case .invalidCredential:
            "The passkey response was invalid."
        case .presentationUnavailable:
            "There is no active window to present the passkey request."
        case let .failed(message):
            message
        }
    }
}

@MainActor
public protocol PasskeyClient {
    var isSupported: Bool { get }

    func register(options: RegistrationOptions) async throws -> PasskeyRegistrationCredential
    func authenticate(
        options: AuthenticationOptions
    ) async throws -> PasskeyAuthenticationCredential
}

@MainActor
public final class LivePasskeyClient: PasskeyClient {
    private var authorizationController: ASAuthorizationController?
    private var authorizationDelegate: AuthorizationDelegate?

    public init() {}

    public var isSupported: Bool { true }

    public func register(
        options: RegistrationOptions
    ) async throws -> PasskeyRegistrationCredential {
        guard
            let challenge = Base64URL.decode(options.challenge),
            let userID = Base64URL.decode(options.userID)
        else {
            throw PasskeyClientError.invalidOptions
        }
        let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(
            relyingPartyIdentifier: options.relyingPartyIdentifier
        )
        let request = provider.createCredentialRegistrationRequest(
            challenge: challenge,
            name: options.userName,
            userID: userID
        )
        request.displayName = options.userDisplayName
        request.userVerificationPreference = .required

        return try await perform(request) { credential in
            guard
                let registration = credential as? ASAuthorizationPlatformPublicKeyCredentialRegistration,
                let attestationObject = registration.rawAttestationObject
            else {
                throw PasskeyClientError.invalidCredential
            }
            let credentialID = Base64URL.encode(registration.credentialID)
            return PasskeyRegistrationCredential(
                id: credentialID,
                rawId: credentialID,
                response: .init(
                    clientDataJSON: Base64URL.encode(registration.rawClientDataJSON),
                    attestationObject: Base64URL.encode(attestationObject),
                    transports: ["internal"]
                )
            )
        }
    }

    public func authenticate(
        options: AuthenticationOptions
    ) async throws -> PasskeyAuthenticationCredential {
        guard let challenge = Base64URL.decode(options.challenge) else {
            throw PasskeyClientError.invalidOptions
        }
        let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(
            relyingPartyIdentifier: options.relyingPartyIdentifier
        )
        let request = provider.createCredentialAssertionRequest(challenge: challenge)
        request.allowedCredentials = options.allowedCredentialIDs.compactMap { credentialID in
            Base64URL.decode(credentialID).map {
                ASAuthorizationPlatformPublicKeyCredentialDescriptor(credentialID: $0)
            }
        }
        request.userVerificationPreference = .required

        return try await perform(request) { credential in
            guard let assertion = credential as? ASAuthorizationPlatformPublicKeyCredentialAssertion else {
                throw PasskeyClientError.invalidCredential
            }
            let credentialID = Base64URL.encode(assertion.credentialID)
            return PasskeyAuthenticationCredential(
                id: credentialID,
                rawId: credentialID,
                response: .init(
                    clientDataJSON: Base64URL.encode(assertion.rawClientDataJSON),
                    authenticatorData: Base64URL.encode(assertion.rawAuthenticatorData),
                    signature: Base64URL.encode(assertion.signature),
                    userHandle: Base64URL.encode(assertion.userID)
                )
            )
        }
    }

    private func perform<Credential: Sendable>(
        _ request: ASAuthorizationRequest,
        transform: @escaping @MainActor (ASAuthorizationCredential) throws -> Credential
    ) async throws -> Credential {
        #if os(macOS)
        let anchor = NSApplication.shared.keyWindow
            ?? NSApplication.shared.windows.first
            ?? NSWindow()
        #else
        guard let anchor = UIApplication.shared.connectedScenes
            .compactMap({ $0 as? UIWindowScene })
            .filter({ $0.activationState == .foregroundActive })
            .compactMap(\.keyWindow)
            .first
        else {
            throw PasskeyClientError.presentationUnavailable
        }
        #endif
        return try await withCheckedThrowingContinuation { continuation in
            let delegate = AuthorizationDelegate(
                anchor: anchor,
                onSuccess: { credential in
                    do {
                        continuation.resume(returning: try transform(credential))
                    } catch {
                        continuation.resume(throwing: error)
                    }
                },
                onError: { error in
                    continuation.resume(throwing: error)
                },
                onFinish: { [weak self] in
                    self?.authorizationController = nil
                    self?.authorizationDelegate = nil
                }
            )
            let controller = ASAuthorizationController(authorizationRequests: [request])
            controller.delegate = delegate
            controller.presentationContextProvider = delegate
            authorizationController = controller
            authorizationDelegate = delegate
            controller.performRequests()
        }
    }
}

@MainActor
private final class AuthorizationDelegate: NSObject,
    ASAuthorizationControllerDelegate,
    ASAuthorizationControllerPresentationContextProviding
{
    private let anchor: ASPresentationAnchor
    private let onSuccess: @MainActor (ASAuthorizationCredential) -> Void
    private let onError: @MainActor (Error) -> Void
    private let onFinish: @MainActor () -> Void

    init(
        anchor: ASPresentationAnchor,
        onSuccess: @escaping @MainActor (ASAuthorizationCredential) -> Void,
        onError: @escaping @MainActor (Error) -> Void,
        onFinish: @escaping @MainActor () -> Void
    ) {
        self.anchor = anchor
        self.onSuccess = onSuccess
        self.onError = onError
        self.onFinish = onFinish
    }

    func presentationAnchor(
        for controller: ASAuthorizationController
    ) -> ASPresentationAnchor {
        anchor
    }

    func authorizationController(
        controller: ASAuthorizationController,
        didCompleteWithAuthorization authorization: ASAuthorization
    ) {
        onSuccess(authorization.credential)
        onFinish()
    }

    func authorizationController(
        controller: ASAuthorizationController,
        didCompleteWithError error: Error
    ) {
        if let authorizationError = error as? ASAuthorizationError,
           authorizationError.code == .canceled {
            onError(PasskeyClientError.cancelled)
        } else {
            onError(error)
        }
        onFinish()
    }
}