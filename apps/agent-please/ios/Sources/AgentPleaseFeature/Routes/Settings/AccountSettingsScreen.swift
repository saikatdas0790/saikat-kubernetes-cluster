import SwiftUI

public struct AccountSettingsScreen: View {
    private let machine: AccountSettingsMachine
    private let onDismiss: @MainActor () -> Void
    private let onUserUpdated: @MainActor (PasskeyUser) -> Void

    @State private var name: String
    @State private var displayName: String

    public init(
        machine: AccountSettingsMachine,
        onDismiss: @escaping @MainActor () -> Void = {},
        onUserUpdated: @escaping @MainActor (PasskeyUser) -> Void = { _ in }
    ) {
        self.machine = machine
        self.onDismiss = onDismiss
        self.onUserUpdated = onUserUpdated
        switch machine.state {
        case let .editing(user, _),
             let .saving(user),
             let .notifyingProvider(user),
             let .saved(user):
            _name = State(initialValue: user.name)
            _displayName = State(initialValue: user.displayName)
        }
    }

    public var body: some View {
        Form {
                Section {
                    Image("AgentPAccountSettings")
                        .resizable()
                        .scaledToFit()
                        .frame(maxWidth: 120, maxHeight: 120)
                        .frame(maxWidth: .infinity)
                        .accessibilityHidden(true)
                }

                Section {
                TextField("Account name", text: $name)
                    .textContentType(.username)
                    .autocorrectionDisabled()
                TextField("Display name", text: $displayName)
                    .textContentType(.name)
            } header: {
                Text("WebAuthn account metadata")
            } footer: {
                Text(
                    "These values describe your account to passkey providers. Saving also asks supported providers to update the sign-in name for existing passkeys. This is account-wide and may not change the provider’s own passkey title."
                )
            }

            if case let .editing(_, message?) = machine.state {
                Section {
                    Text(message)
                        .foregroundStyle(BrandTheme.errorText)
                }
            }

            if case .saved = machine.state {
                Section {
                    Text(
                        "Account details saved. Your passkey provider may apply the updated sign-in name where supported."
                    )
                    .foregroundStyle(BrandTheme.secondaryText)
                }
            }

            Section {
                Button {
                    machine.send(.saveRequested(
                        name: name,
                        displayName: displayName
                    ))
                } label: {
                    if isSaving {
                        ProgressView()
                    } else {
                        Text("Save account details")
                    }
                }
                .disabled(isSaving)
            }
        }
        .navigationTitle("Settings")
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Done", action: onDismiss)
            }
        }
        .onChange(of: machine.state) { _, state in
            if case let .saved(user) = state {
                name = user.name
                displayName = user.displayName
                onUserUpdated(user)
            }
        }
    }

    private var isSaving: Bool {
        switch machine.state {
        case .saving, .notifyingProvider:
            true
        case .editing, .saved:
            false
        }
    }
}

private let previewUser = PasskeyUser(
    id: "preview-user",
    name: "user-preview-user",
    displayName: "Agent Please user"
)

private let previewActors = AccountSettingsMachine.Actors(
    updateAccountProfile: { _, displayName in
        PasskeyUser(
            id: previewUser.id,
            name: previewUser.name,
            displayName: displayName
        )
    },
    signalAccountMetadata: { _ in }
)

#Preview("Editing") {
    NavigationStack {
        AccountSettingsScreen(
            machine: AccountSettingsMachine(
                user: previewUser,
                actors: previewActors
            )
        )
    }
}

#Preview("Saved") {
    NavigationStack {
        AccountSettingsScreen(
            machine: AccountSettingsMachine(
                state: .saved(previewUser),
                actors: previewActors
            )
        )
    }
}

#Preview("Failed") {
    NavigationStack {
        AccountSettingsScreen(
            machine: AccountSettingsMachine(
                state: .editing(
                    previewUser,
                    errorMessage: "The account could not be updated."
                ),
                actors: previewActors
            )
        )
    }
}