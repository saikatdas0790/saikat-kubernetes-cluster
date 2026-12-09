import SwiftUI

public struct MacRootView: View {
    @State private var machine: MacAppMachine

    public init(machine: MacAppMachine = MacAppMachine()) {
        _machine = State(initialValue: machine)
    }

    public var body: some View {
        NavigationSplitView {
            List(
                selection: Binding<MacAppMachine.Destination?>(
                    get: {
                        if case let .browsing(destination) = machine.state {
                            destination
                        } else {
                            nil
                        }
                    },
                    set: { destination in
                        if let destination {
                            machine.send(.destinationSelected(destination))
                        }
                    }
                )
            ) {
                ForEach(MacAppMachine.Destination.allCases, id: \.self) { destination in
                    Label(destination.title, systemImage: destination.symbolName)
                        .tag(destination)
                }
            }
            .navigationTitle("Agent Please")
        } detail: {
            switch machine.state {
            case .browsing(.home):
                HomeScreen()
            }
        }
    }
}

#Preview {
    MacRootView()
}
