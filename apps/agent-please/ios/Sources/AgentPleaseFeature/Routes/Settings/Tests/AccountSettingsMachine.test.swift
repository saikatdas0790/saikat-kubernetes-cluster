import Foundation
import Testing
@testable import AgentPleaseFeature

@MainActor
private func waitForSettingsState(
    _ machine: AccountSettingsMachine,
    timeout: Duration = .seconds(1),
    predicate: @escaping @MainActor (AccountSettingsMachine) -> Bool
) async throws {
    let clock = ContinuousClock()
    let deadline = clock.now.advanced(by: timeout)
    while clock.now < deadline {
        if predicate(machine) {
            return
        }
        try await Task.sleep(for: .milliseconds(10))
    }
    Issue.record("Timed out waiting for account settings state")
}

@MainActor
struct AccountSettingsMachineTests {
    private let user = PasskeyUser(
        id: "user-id",
        name: "user-user-id",
        displayName: "Agent Please user"
    )

    @Test
    func saveTrimsMetadataAndSignalsProvider() async throws {
        var update: (name: String, displayName: String)?
        var signaledUser: PasskeyUser?
        let updatedUser = PasskeyUser(
            id: user.id,
            name: "ada@example.com",
            displayName: "Ada Lovelace"
        )
        let machine = AccountSettingsMachine(
            user: user,
            actors: AccountSettingsMachine.Actors(
                updateAccountProfile: { name, displayName in
                    update = (name, displayName)
                    return updatedUser
                },
                signalAccountMetadata: { signaledUser = $0 }
            )
        )

        machine.send(.saveRequested(
            name: "  ada@example.com  ",
            displayName: "  Ada Lovelace  "
        ))

        try await waitForSettingsState(machine) {
            if case .saved = $0.state { return true }
            return false
        }
        #expect(update?.name == "ada@example.com")
        #expect(update?.displayName == "Ada Lovelace")
        #expect(signaledUser == updatedUser)
        #expect(machine.state == .saved(updatedUser))
    }

    @Test
    func invalidMetadataDoesNotCallTheServer() async throws {
        var updateCount = 0
        let machine = AccountSettingsMachine(
            user: user,
            actors: AccountSettingsMachine.Actors(
                updateAccountProfile: { _, _ in
                    updateCount += 1
                    return updatedUser(name: "Ada")
                },
                signalAccountMetadata: { _ in }
            )
        )

        machine.send(.saveRequested(name: " ", displayName: "Ada"))

        #expect(updateCount == 0)
        #expect(
            machine.state
                == .editing(
                    user,
                    errorMessage: "The account name and display name must each be between 1 and 200 characters."
                )
        )
    }

    @Test
    func updateFailureKeepsTheUserInTheEditor() async throws {
        let machine = AccountSettingsMachine(
            user: user,
            actors: AccountSettingsMachine.Actors(
                updateAccountProfile: { _, _ in
                    throw AgentPleaseAPIError(
                        statusCode: 400,
                        body: nil,
                        message: "The display name is too long."
                    )
                },
                signalAccountMetadata: { _ in }
            )
        )

        machine.send(.saveRequested(
            name: "ada@example.com",
            displayName: "Ada"
        ))

        try await waitForSettingsState(machine) {
            if case .editing = $0.state { return true }
            return false
        }
        #expect(
            machine.state
                == .editing(
                    user,
                    errorMessage: "The display name is too long."
                )
        )
    }

    private func updatedUser(name: String) -> PasskeyUser {
        PasskeyUser(
            id: user.id,
            name: user.name,
            displayName: name
        )
    }
}