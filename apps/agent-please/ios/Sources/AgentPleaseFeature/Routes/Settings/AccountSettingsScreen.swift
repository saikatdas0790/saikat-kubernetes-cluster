import SwiftUI

public struct AccountSettingsScreen: View {
    private let machine: AccountSettingsMachine
    private let onDismiss: @MainActor () -> Void
    private let onUserUpdated: @MainActor (PasskeyUser) -> Void
    private let onAccountDeleted: @MainActor () -> Void

    @State private var accountName: String

    public init(
        machine: AccountSettingsMachine,
        onDismiss: @escaping @MainActor () -> Void = {},
        onUserUpdated: @escaping @MainActor (PasskeyUser) -> Void = { _ in },
        onAccountDeleted: @escaping @MainActor () -> Void = {}
    ) {
        self.machine = machine
        self.onDismiss = onDismiss
        self.onUserUpdated = onUserUpdated
        self.onAccountDeleted = onAccountDeleted
        switch machine.state {
        case let .editing(user, _),
             let .saving(user),
             let .notifyingProvider(user),
             let .saved(user),
             let .confirmingDeletion(user),
             let .deleting(user),
             let .deleted(user, _):
            _accountName = State(initialValue: user.name)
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
                TextField("Account name", text: $accountName)
                    .textContentType(.username)
                    .autocorrectionDisabled()
            } header: {
                Text("WebAuthn account metadata")
            } footer: {
                Text(
                    "This name is used as both the WebAuthn user.name and displayName. It does not need to be unique. Saving also asks supported providers to update the sign-in name for existing passkeys; a provider may keep its own passkey title."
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
                        accountName: accountName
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

            if case let .deleted(_, localCleanupFailed) = machine.state {
                Section {
                    Text(
                        localCleanupFailed
                            ? "Account deleted. Local conversation history could not be removed."
                            : "Account deleted."
                    )
                    .foregroundStyle(BrandTheme.secondaryText)
                }
            } else {
                Section {
                    Button("Delete account", role: .destructive) {
                        machine.send(.deleteRequested)
                    }
                    .disabled(isSaving)
                } footer: {
                    Text(
                        "Permanently deletes your passkey account, sessions, device links, and server-side data. This cannot be undone."
                    )
                }
            }

            Section("Privacy and legal") {
                Link(
                    "Privacy policy",
                    destination: URL(string: "https://agentp.lease/privacy")!
                )
                Link(
                    "Terms of service",
                    destination: URL(string: "https://agentp.lease/terms")!
                )
                Link(
                    "Account deletion instructions",
                    destination: URL(
                        string: "https://agentp.lease/account-deletion"
                    )!
                )
                Link(
                    "Support",
                    destination: URL(string: "https://agentp.lease/support")!
                )
            }
        }
        .navigationTitle("Settings")
        .confirmationDialog(
            "Delete account?",
            isPresented: Binding(
                get: {
                    if case .confirmingDeletion = machine.state {
                        true
                    } else {
                        false
                    }
                },
                set: { isPresented in
                    if !isPresented {
                        machine.send(.deleteCancelled)
                    }
                }
            ),
            titleVisibility: .visible
        ) {
            Button("Delete account", role: .destructive) {
                machine.send(.deleteConfirmed)
            }
            Button("Cancel", role: .cancel) {
                machine.send(.deleteCancelled)
            }
        } message: {
            Text(
                "This permanently deletes your account and associated server data."
            )
        }
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Done", action: onDismiss)
            }
        }
        .onChange(of: machine.state) { _, state in
            if case let .saved(user) = state {
                accountName = user.name
                onUserUpdated(user)
            }
            if case .deleted = state {
                onAccountDeleted()
            }
        }
    }

    private var isSaving: Bool {
        switch machine.state {
        case .saving, .notifyingProvider, .deleting:
            true
        case .editing, .saved, .confirmingDeletion, .deleted:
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
    updateAccountProfile: { accountName in
        PasskeyUser(
            id: previewUser.id,
            name: accountName,
            displayName: accountName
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