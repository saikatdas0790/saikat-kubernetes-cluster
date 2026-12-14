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
        var updatedAccountName: String?
        var signaledUser: PasskeyUser?
        let updatedUser = PasskeyUser(
            id: user.id,
            name: "Ada Lovelace",
            displayName: "Ada Lovelace"
        )
        let machine = AccountSettingsMachine(
            user: user,
            actors: AccountSettingsMachine.Actors(
                updateAccountProfile: { accountName in
                    updatedAccountName = accountName
                    return updatedUser
                },
                signalAccountMetadata: { signaledUser = $0 }
            )
        )

        machine.send(.saveRequested(
            accountName: "  Ada Lovelace  "
        ))

        try await waitForSettingsState(machine) {
            if case .saved = $0.state { return true }
            return false
        }
        #expect(updatedAccountName == "Ada Lovelace")
        #expect(signaledUser == updatedUser)
        #expect(machine.state == .saved(updatedUser))
    }

    @Test
    func invalidMetadataDoesNotCallTheServer() async throws {
        var updateCount = 0
        let machine = AccountSettingsMachine(
            user: user,
            actors: AccountSettingsMachine.Actors(
                updateAccountProfile: { _ in
                    updateCount += 1
                    return updatedUser(name: "Ada")
                },
                signalAccountMetadata: { _ in }
            )
        )

        machine.send(.saveRequested(accountName: " "))

        #expect(updateCount == 0)
        #expect(
            machine.state
                == .editing(
                    user,
                    errorMessage: "The account name must be between 1 and 200 characters."
                )
        )
    }

    @Test
    func accountDeletionConfirmsAndCompletes() async throws {
        var deleteCount = 0
        let machine = AccountSettingsMachine(
            user: user,
            actors: AccountSettingsMachine.Actors(
                updateAccountProfile: { _ in user },
                signalAccountMetadata: { _ in },
                deleteAccount: {
                    deleteCount += 1
                    return true
                }
            )
        )

        machine.send(.deleteRequested)
        guard case .confirmingDeletion = machine.state else {
            Issue.record("Expected account deletion confirmation")
            return
        }
        machine.send(.deleteConfirmed)
        try await waitForSettingsState(machine) { settings in
            if case .deleted = settings.state {
                true
            } else {
                false
            }
        }

        #expect(deleteCount == 1)
        guard case let .deleted(_, localCleanupFailed) =
            machine.state
        else {
            Issue.record("Expected the deleted state")
            return
        }
        #expect(localCleanupFailed)
    }

    @Test
    func updateFailureKeepsTheUserInTheEditor() async throws {
        let machine = AccountSettingsMachine(
            user: user,
            actors: AccountSettingsMachine.Actors(
                updateAccountProfile: { _ in
                    throw AgentPleaseAPIError(
                        statusCode: 400,
                        body: nil,
                        message: "The account name is too long."
                    )
                },
                signalAccountMetadata: { _ in }
            )
        )

        machine.send(.saveRequested(
            accountName: "Ada"
        ))

        try await waitForSettingsState(machine) {
            if case .editing = $0.state { return true }
            return false
        }
        #expect(
            machine.state
                == .editing(
                    user,
                    errorMessage: "The account name is too long."
                )
        )
    }

    private func updatedUser(name: String) -> PasskeyUser {
        PasskeyUser(
            id: user.id,
            name: name,
            displayName: name
        )
    }
}