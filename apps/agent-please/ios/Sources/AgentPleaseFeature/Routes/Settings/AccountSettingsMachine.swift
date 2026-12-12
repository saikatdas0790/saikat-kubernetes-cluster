import AuthenticationServices
import Foundation
import Observation

@MainActor
@Observable
public final class AccountSettingsMachine {
    public nonisolated enum State: Equatable, Sendable {
        case editing(PasskeyUser, errorMessage: String?)
        case saving(PasskeyUser)
        case notifyingProvider(PasskeyUser)
        case saved(PasskeyUser)
    }

    public nonisolated enum Event: Sendable {
        case saveRequested(name: String, displayName: String)
        case updateCompleted(PasskeyUser)
        case updateFailed(String)
        case providerNotified
        case dismissed
    }

    public nonisolated enum Effect: Equatable, Sendable {
        case update(name: String, displayName: String)
        case notifyProvider(PasskeyUser)
    }

    public nonisolated struct Transition: Equatable, Sendable {
        public let state: State
        public let effect: Effect?

        public init(state: State, effect: Effect? = nil) {
            self.state = state
            self.effect = effect
        }
    }

    public nonisolated struct Actors: Sendable {
        public var updateAccountProfile: @MainActor (
            _ name: String,
            _ displayName: String
        ) async throws -> PasskeyUser
        public var signalAccountMetadata: @MainActor (
            _ user: PasskeyUser
        ) async -> Void

        public init(
            updateAccountProfile: @escaping @MainActor (
                _ name: String,
                _ displayName: String
            ) async throws -> PasskeyUser,
            signalAccountMetadata: @escaping @MainActor (
                _ user: PasskeyUser
            ) async -> Void
        ) {
            self.updateAccountProfile = updateAccountProfile
            self.signalAccountMetadata = signalAccountMetadata
        }
    }

    public private(set) var state: State

    private let actors: Actors
    private var task: Task<Void, Never>?

    public init(user: PasskeyUser, actors: Actors) {
        state = .editing(user, errorMessage: nil)
        self.actors = actors
    }

    public init(state: State, actors: Actors) {
        self.state = state
        self.actors = actors
    }

    public func send(_ event: Event) {
        let transition = Self.transition(from: state, on: event)
        state = transition.state
        if let effect = transition.effect {
            run(effect)
        }
    }

    public static func transition(
        from state: State,
        on event: Event
    ) -> Transition {
        let transition: Transition
        switch (state, event) {
        case let (.editing(user, _), .saveRequested(name, displayName)),
             let (.saved(user), .saveRequested(name, displayName)):
            let trimmedName = name.trimmingCharacters(
                in: .whitespacesAndNewlines
            )
            let trimmedDisplayName = displayName.trimmingCharacters(
                in: .whitespacesAndNewlines
            )
            if
                trimmedName.isEmpty
                    || trimmedName.count > 200
                    || trimmedDisplayName.isEmpty
                    || trimmedDisplayName.count > 200
            {
                transition = Transition(state: .editing(
                    user,
                    errorMessage: "The account name and display name must each be between 1 and 200 characters."
                ))
            } else {
                transition = Transition(
                    state: .saving(user),
                    effect: .update(
                        name: trimmedName,
                        displayName: trimmedDisplayName
                    )
                )
            }
        case let (.saving, .updateCompleted(user)):
            transition = Transition(
                state: .notifyingProvider(user),
                effect: .notifyProvider(user)
            )
        case let (.saving(user), .updateFailed(message)):
            transition = Transition(
                state: .editing(user, errorMessage: message)
            )
        case let (.notifyingProvider(user), .providerNotified):
            transition = Transition(state: .saved(user))
        case let (.saved(user), .dismissed):
            transition = Transition(
                state: .editing(user, errorMessage: nil)
            )
        default:
            transition = Transition(state: state)
        }
        return transition
    }

    private func run(_ effect: Effect) {
        task?.cancel()
        task = Task { [weak self] in
            guard let self else { return }
            switch effect {
            case let .update(name, displayName):
                do {
                    send(.updateCompleted(
                        try await actors.updateAccountProfile(
                            name,
                            displayName
                        )
                    ))
                } catch is CancellationError {
                    return
                } catch {
                    let message =
                        (error as? AgentPleaseAPIError)?.message
                        ?? error.localizedDescription
                    send(.updateFailed(message))
                }
            case let .notifyProvider(user):
                await actors.signalAccountMetadata(user)
                send(.providerNotified)
            }
        }
    }
}

extension AccountSettingsMachine.Actors {
    @MainActor
    public static func live(
        userID: String,
        transport: any TransitionTransport = TransitionTransportMachine()
    ) -> AccountSettingsMachine.Actors {
        AccountSettingsMachine.Actors(
            updateAccountProfile: { name, displayName in
                guard case let .accountProfileUpdated(user) =
                    try await transport.perform(
                        .accountProfileUpdate(
                            name: name,
                            displayName: displayName
                        ),
                        userID: userID
                    )
                else {
                    throw AgentPleaseAPIError(
                        statusCode: 200,
                        body: nil,
                        message: "The server returned an unexpected account update response."
                    )
                }
                return user
            },
            signalAccountMetadata: { user in
                do {
                    if #available(iOS 26.2, macOS 26.2, *) {
                        try await ASCredentialDataManager()
                            .reportPublicKeyCredentialUpdate(
                                relyingPartyIdentifier: "agentp.lease",
                                userHandle: Data(user.id.utf8),
                                newName: user.name
                            )
                    }
                } catch {
                    // Provider metadata updates are best-effort.
                }
            }
        )
    }
}