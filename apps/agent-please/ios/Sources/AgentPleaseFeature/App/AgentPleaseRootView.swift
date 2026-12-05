import SwiftUI

public struct AgentPleaseRootView: View {
    @State private var authMachine: AuthMachine
    @State private var counterMachine: CounterMachine?

    public init(
        authMachine: AuthMachine = AuthMachine(),
        counterMachine: CounterMachine? = nil
    ) {
        _authMachine = State(initialValue: authMachine)
        if let counterMachine {
            _counterMachine = State(initialValue: counterMachine)
        } else if case .authenticated = authMachine.state {
            _counterMachine = State(initialValue: CounterMachine())
        } else {
            _counterMachine = State(initialValue: nil)
        }
    }

    public var body: some View {
        Group {
            if case .authenticated = authMachine.state {
                if let counterMachine {
                    CounterScreen(machine: counterMachine) {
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
            if case .authenticated = state {
                if counterMachine == nil {
                    counterMachine = CounterMachine()
                }
            } else {
                counterMachine = nil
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
        counterMachine: CounterMachine(
            state: .ready(
                CounterSnapshot(
                    user: PasskeyUser(
                        id: "preview-user",
                        name: "user-preview-user",
                        displayName: "Agent Please user"
                    ),
                    counter: 42
                )
            )
        )
    )
}