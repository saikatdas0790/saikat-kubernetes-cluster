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
        case confirmingDeletion(PasskeyUser)
        case deleting(PasskeyUser)
        case deleted(PasskeyUser, localCleanupFailed: Bool)
    }

    public nonisolated enum Event: Sendable {
        case saveRequested(accountName: String)
        case updateCompleted(PasskeyUser)
        case updateFailed(String)
        case providerNotified
        case dismissed
        case deleteRequested
        case deleteConfirmed
        case deleteCancelled
        case deleteCompleted(Bool)
        case deleteFailed(String)
    }

    public nonisolated enum Effect: Equatable, Sendable {
        case update(accountName: String)
        case notifyProvider(PasskeyUser)
        case deleteAccount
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
            _ accountName: String
        ) async throws -> PasskeyUser
        public var signalAccountMetadata: @MainActor (
            _ user: PasskeyUser
        ) async -> Void
        public var deleteAccount: @MainActor () async throws -> Bool

        public init(
            updateAccountProfile: @escaping @MainActor (
                _ accountName: String
            ) async throws -> PasskeyUser,
            signalAccountMetadata: @escaping @MainActor (
                _ user: PasskeyUser
            ) async -> Void,
            deleteAccount: @escaping @MainActor () async throws -> Bool = {
                false
            }
        ) {
            self.updateAccountProfile = updateAccountProfile
            self.signalAccountMetadata = signalAccountMetadata
            self.deleteAccount = deleteAccount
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
        case let (.editing(user, _), .saveRequested(accountName)),
             let (.saved(user), .saveRequested(accountName)):
            let trimmedAccountName = accountName.trimmingCharacters(
                in: .whitespacesAndNewlines
            )
            if trimmedAccountName.isEmpty || trimmedAccountName.count > 200 {
                transition = Transition(state: .editing(
                    user,
                    errorMessage: "The account name must be between 1 and 200 characters."
                ))
            } else {
                transition = Transition(
                    state: .saving(user),
                    effect: .update(accountName: trimmedAccountName)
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
        case let (.editing(user, _), .deleteRequested),
             let (.saved(user), .deleteRequested):
            transition = Transition(
                state: .confirmingDeletion(user)
            )
        case let (.confirmingDeletion(user), .deleteConfirmed):
            transition = Transition(
                state: .deleting(user),
                effect: .deleteAccount
            )
        case let (.confirmingDeletion(user), .deleteCancelled):
            transition = Transition(
                state: .editing(user, errorMessage: nil)
            )
        case let (.deleting(user), .deleteCompleted(localCleanupFailed)):
            transition = Transition(
                state: .deleted(
                    user,
                    localCleanupFailed: localCleanupFailed
                )
            )
        case let (.deleting(user), .deleteFailed(message)):
            transition = Transition(
                state: .editing(user, errorMessage: message)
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
            case let .update(accountName):
                do {
                    send(.updateCompleted(
                        try await actors.updateAccountProfile(accountName)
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
            case .deleteAccount:
                do {
                    let localCleanupFailed =
                        try await actors.deleteAccount()
                    send(.deleteCompleted(localCleanupFailed))
                } catch is CancellationError {
                    return
                } catch {
                    let message =
                        (error as? AgentPleaseAPIError)?.message
                        ?? error.localizedDescription
                    send(.deleteFailed(message))
                }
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
            updateAccountProfile: { accountName in
                guard case let .accountProfileUpdated(user) =
                    try await transport.perform(
                        .accountProfileUpdate(
                            name: accountName,
                            displayName: accountName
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
            },
            deleteAccount: {
                guard case .accountDeleted = try await transport.perform(
                    .accountDelete,
                    userID: userID
                ) else {
                    throw AgentPleaseAPIError(
                        statusCode: 200,
                        body: nil,
                        message: "The server returned an unexpected account deletion response."
                    )
                }
                var localCleanupFailed = false
                do {
                    try await ConversationStore.shared.deleteAll(
                        userID: userID
                    )
                } catch {
                    localCleanupFailed = true
                }
                for cookie in HTTPCookieStorage.shared.cookies ?? []
                where cookie.name == "agent_please_session" {
                    HTTPCookieStorage.shared.deleteCookie(cookie)
                }
                return localCleanupFailed
            }
        )
    }
}