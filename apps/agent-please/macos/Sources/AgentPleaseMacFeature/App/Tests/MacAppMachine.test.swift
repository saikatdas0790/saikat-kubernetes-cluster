import Testing
@testable import AgentPleaseMacFeature

struct MacAppMachineTests {
    @MainActor
    @Test
    func selecting_a_destination_replaces_the_current_route() {
        let transition = MacAppMachine.transition(
            from: .browsing(.home),
            on: .destinationSelected(.home)
        )

        #expect(transition.state == .browsing(.home))
    }

    @MainActor
    @Test
    func send_stores_the_transitioned_state() {
        let machine = MacAppMachine()

        machine.send(.destinationSelected(.home))

        #expect(machine.state == .browsing(.home))
    }
}
