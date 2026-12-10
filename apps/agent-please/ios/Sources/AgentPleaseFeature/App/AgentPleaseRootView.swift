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
                            case let .deviceEnrollment(userID):
                                DeviceEnrollmentScreen(
                                    machine: DeviceEnrollmentMachine(
                                        userID: userID
                                    ),
                                    onDismiss: {
                                        navigationMachine.send(.backRequested)
                                    }
                                )
                            case .remoteAgent:
                                RemoteAgentScreen(
                                    machine: RemoteAgentClientMachine(
                                        actors: .live
                                    )
                                )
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
                }
                navigationMachine.send(.sessionStarted)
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