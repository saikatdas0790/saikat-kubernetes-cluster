import Foundation

@MainActor
@Observable
public final class MacAppMachine {
    public enum Destination: String, CaseIterable, Hashable {
        case home
        #if DEBUG
        case agent
        #endif
    }

    public enum State: Equatable {
        case browsing(Destination)
    }

    public enum Event: Equatable {
        case destinationSelected(Destination)
    }

    public struct Transition: Equatable {
        public let state: State
    }

    public private(set) var state: State

    public init(state: State = .browsing(.home)) {
        self.state = state
    }

    public func send(_ event: Event) {
        let transition = Self.transition(from: state, on: event)
        state = transition.state
    }

    public static func transition(from state: State, on event: Event) -> Transition {
        switch (state, event) {
        case let (.browsing, .destinationSelected(destination)):
            Transition(state: .browsing(destination))
        }
    }
}

extension MacAppMachine.Destination {
    var title: String {
        switch self {
        case .home:
            "Home"
        #if DEBUG
        case .agent:
            "Agent"
        #endif
        }
    }

    var symbolName: String {
        switch self {
        case .home:
            "house"
        #if DEBUG
        case .agent:
            "sparkles"
        #endif
        }
    }
}
