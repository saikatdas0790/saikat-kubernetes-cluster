import SwiftUI

public struct AgentPleaseRootView: View {
    @State private var authMachine: AuthMachine
    @State private var homeMachine: HomeMachine?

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
    }

    public var body: some View {
        Group {
            if case .authenticated = authMachine.state {
                if let homeMachine {
                    HomeScreen(machine: homeMachine) {
                        authMachine.send(.sessionCleared)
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
            } else {
                homeMachine = nil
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