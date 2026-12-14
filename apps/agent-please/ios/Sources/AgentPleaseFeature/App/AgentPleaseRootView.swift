import SwiftUI

public struct AgentPleaseRootView: View {
    @State private var authMachine: AuthMachine
    @State private var homeMachine: HomeMachine?
    @State private var navigationMachine: AppNavigationMachine

    public init(
        authMachine: AuthMachine = AuthMachine(),
        homeMachine: HomeMachine? = nil
    ) {
        _authMachine = State(initialValue: authMachine)
        if let homeMachine {
            _homeMachine = State(initialValue: homeMachine)
        } else if case let .authenticated(user) = authMachine.state {
            _homeMachine = State(initialValue: HomeMachine(user: user))
        } else {
            _homeMachine = State(initialValue: nil)
        }
        let initialNavigationState: AppNavigationMachine.State
        if case .authenticated = authMachine.state {
            initialNavigationState = .active(path: [])
        } else {
            initialNavigationState = .inactive
        }
        _navigationMachine = State(
            initialValue: AppNavigationMachine(state: initialNavigationState)
        )
    }

    private func remoteAgentSignalingConfiguration(
        userID: String
    ) -> RemoteAgentSignalingMachine.Configuration {
        let baseURL: URL
        #if DEBUG
        if let value = ProcessInfo.processInfo.environment[
            "AGENT_PLEASE_API_BASE_URL"
        ],
            let environmentURL = URL(string: value)
        {
            baseURL = environmentURL
        } else {
            baseURL = URL(string: "https://api.agentp.lease")!
        }
        #else
        baseURL = URL(string: "https://api.agentp.lease")!
        #endif
        let sessionCookies = HTTPCookieStorage.shared.cookies?
            .filter { $0.name == "agent_please_session" } ?? []
        let authToken =
            sessionCookies.first { $0.domain == baseURL.host }?.value
            ?? sessionCookies.first?.value
        return RemoteAgentSignalingMachine.Configuration(
            baseURL: baseURL,
            userID: userID,
            role: .controller,
            deviceID: UUID().uuidString,
            deviceName: String(
                ProcessInfo.processInfo.hostName.prefix(64)
            ),
            authToken: authToken
        )
    }

    public var body: some View {
        Group {
            if case .authenticated = authMachine.state {
                if let homeMachine {
                    NavigationStack(path: Binding(
                        get: { navigationMachine.path },
                        set: { navigationMachine.send(.pathChanged($0)) }
                    )) {
                        HomeScreen(
                            machine: homeMachine,
                            onStartLiveConversation: { userID in
                                navigationMachine.send(
                                    .liveConversationRequested(userID: userID)
                                )
                            },
                            onLinkDevice: { userID in
                                navigationMachine.send(
                                    .deviceEnrollmentRequested(userID: userID)
                                )
                            },
                            onOpenRemoteAgent: {
                                navigationMachine.send(.remoteAgentRequested)
                            },
                            onOpenSettings: { userID in
                                navigationMachine.send(
                                    .accountSettingsRequested(userID: userID)
                                )
                            },
                            onOpenHistory: { userID in
                                navigationMachine.send(
                                    .conversationHistoryRequested(
                                        userID: userID
                                    )
                                )
                            },
                            onOpenConversation: { userID, conversation in
                                navigationMachine.send(
                                    .conversationDetailRequested(
                                        userID: userID,
                                        conversation: conversation
                                    )
                                )
                            },
                            onSignedOut: {
                                authMachine.send(.sessionCleared)
                            }
                        )
                        .navigationDestination(
                            for: AppNavigationMachine.Destination.self
                        ) { destination in
                            switch destination {
                            case let .liveConversation(userID):
                                LiveConversationScreen(
                                    machine: LiveConversationMachine(
                                        userID: userID
                                    ),
                                    startOnAppear: true,
                                    onDismiss: {
                                        navigationMachine.send(.backRequested)
                                    }
                                )
                            case let .liveConversationContinuation(
                                userID,
                                context
                            ):
                                LiveConversationScreen(
                                    machine: LiveConversationMachine(
                                        userID: userID,
                                        initialContext: context
                                    ),
                                    startOnAppear: true,
                                    initialContext: context,
                                    onDismiss: {
                                        navigationMachine.send(.backRequested)
                                    }
                                )
                            case let .conversationHistory(userID):
                                ConversationHistoryScreen(
                                    machine: ConversationHistoryMachine(
                                        userID: userID
                                    ),
                                    onOpenConversation: { conversation in
                                        navigationMachine.send(
                                            .conversationDetailRequested(
                                                userID: userID,
                                                conversation: conversation
                                            )
                                        )
                                    },
                                    onDismiss: {
                                        navigationMachine.send(.backRequested)
                                    }
                                )
                            case let .conversationDetail(
                                userID,
                                conversation
                            ):
                                ConversationDetailScreen(
                                    machine: ConversationHistoryMachine(
                                        userID: userID,
                                        state: .ready([conversation])
                                    ),
                                    conversation: conversation,
                                    onContinue: {
                                        navigationMachine.send(
                                            .liveConversationContinuationRequested(
                                                userID: userID,
                                                context:
                                                    conversation.contextText
                                            )
                                        )
                                    },
                                    onDismiss: {
                                        navigationMachine.send(.backRequested)
                                    }
                                )
                            case let .deviceEnrollment(userID):
                                DeviceEnrollmentScreen(
                                    machine: DeviceEnrollmentMachine(
                                        userID: userID
                                    ),
                                    onDismiss: {
                                        navigationMachine.send(.backRequested)
                                    }
                                )
                            case let .accountSettings(userID):
                                if case let .authenticated(user) =
                                    authMachine.state {
                                    AccountSettingsScreen(
                                        machine: AccountSettingsMachine(
                                            user: user,
                                            actors: .live(userID: userID)
                                        ),
                                        onDismiss: {
                                            navigationMachine.send(
                                                .backRequested
                                            )
                                        },
                                        onUserUpdated: { updatedUser in
                                            authMachine.send(
                                                .userUpdated(updatedUser)
                                            )
                                        },
                                        onAccountDeleted: {
                                            authMachine.send(.sessionCleared)
                                        }
                                    )
                                }
                            case .remoteAgent:
                                if case let .authenticated(user) =
                                    authMachine.state {
                                    RemoteAgentScreen(
                                        machine: RemoteAgentClientMachine(
                                            actors: .live
                                        ),
                                        signalingConfiguration:
                                            remoteAgentSignalingConfiguration(
                                                userID: user.id
                                            )
                                    )
                                }
                            }
                        }
                    }
                } else {
                    ProgressView()
                }
            } else {
                AuthScreen(machine: authMachine)
            }
        }
        .onChange(of: authMachine.state) { _, state in
            if case let .authenticated(user) = state {
                if homeMachine == nil {
                    homeMachine = HomeMachine(user: user)
                } else {
                    homeMachine?.send(.userUpdated(user))
                }
                if navigationMachine.state == .inactive {
                    navigationMachine.send(.sessionStarted)
                }
            } else {
                homeMachine = nil
                navigationMachine.send(.sessionEnded)
            }
        }
    }
}

#Preview("Signed out") {
    AgentPleaseRootView(
        authMachine: AuthMachine(state: .idle)
    )
}

#Preview("Signed in") {
    AgentPleaseRootView(
        authMachine: AuthMachine(
            state: .authenticated(
                PasskeyUser(
                    id: "preview-user",
                    name: "user-preview-user",
                    displayName: "Agent Please user"
                )
            )
        ),
        homeMachine: HomeMachine(
            state: .signedIn(
                PasskeyUser(
                    id: "preview-user",
                    name: "user-preview-user",
                    displayName: "Agent Please user"
                )
            ),
            actors: HomeMachine.Actors(endSession: {})
        )
    )
}