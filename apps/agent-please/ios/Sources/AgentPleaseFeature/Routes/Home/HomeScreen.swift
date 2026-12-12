import SwiftUI

public struct HomeScreen: View {
    private let machine: HomeMachine
    private let onStartLiveConversation: @MainActor (String) -> Void
    private let onLinkDevice: @MainActor (String) -> Void
    private let onOpenRemoteAgent: @MainActor () -> Void
    private let onOpenSettings: @MainActor (String) -> Void
    private let onSignedOut: @MainActor () -> Void

    public init(
        machine: HomeMachine,
        onStartLiveConversation: @escaping @MainActor (String) -> Void = { _ in },
        onLinkDevice: @escaping @MainActor (String) -> Void = { _ in },
        onOpenRemoteAgent: @escaping @MainActor () -> Void = {},
        onOpenSettings: @escaping @MainActor (String) -> Void = { _ in },
        onSignedOut: @escaping @MainActor () -> Void = {}
    ) {
        self.machine = machine
        self.onStartLiveConversation = onStartLiveConversation
        self.onLinkDevice = onLinkDevice
        self.onOpenRemoteAgent = onOpenRemoteAgent
        self.onOpenSettings = onOpenSettings
        self.onSignedOut = onSignedOut
    }

    public var body: some View {
        ScrollView {
            VStack(spacing: 18) {
                AgentPHero(
                    headline: "Agent Please",
                    imageSize: 120
                )

                stateContent
            }
            .frame(maxWidth: 480)
            .padding(20)
            .frame(maxWidth: .infinity)
        }
        .background { BrandTheme.pageBackground.ignoresSafeArea() }
        .navigationTitle("Agent Please")
        .onChange(of: machine.state) { _, state in
            if state == .signedOut {
                onSignedOut()
            }
        }
    }

    @ViewBuilder
    private var stateContent: some View {
        switch machine.state {
        case let .signedIn(user):
            signedInContent(user)
        case .signingOut:
            ProgressView("Signing out…")
        case let .failed(user, message):
            VStack(spacing: 16) {
                signedInContent(user)
                Text(message)
                    .multilineTextAlignment(.center)
                    .foregroundStyle(BrandTheme.errorText)
                    .padding()
                    .frame(maxWidth: .infinity)
                    .background(BrandTheme.errorBackground)
                    .clipShape(
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                    )
            }
        case .signedOut:
            ProgressView()
        }
    }

    private func signedInContent(_ user: PasskeyUser) -> some View {
        VStack(spacing: 16) {
            Text("Welcome, \(user.displayName)")
                .font(.title2.bold())
                .multilineTextAlignment(.center)

            Text("Signed in with your passkey.")
                .foregroundStyle(BrandTheme.secondaryText)

            Button {
                onStartLiveConversation(user.id)
            } label: {
                Text("Start live conversation")
            }
            .buttonStyle(BrandPrimaryButton())

            Button {
                onLinkDevice(user.id)
            } label: {
                Text("Link a device")
            }
            .buttonStyle(BrandSecondaryButton())

            Button {
                onOpenRemoteAgent()
            } label: {
                Text("Desktop agent")
            }
            .buttonStyle(BrandSecondaryButton())

            Button {
                onOpenSettings(user.id)
            } label: {
                Text("Account settings")
            }
            .buttonStyle(BrandSecondaryButton())

            Button("Sign out") {
                machine.send(.signOutRequested)
            }
            .buttonStyle(BrandSecondaryButton())
        }
    }
}

#Preview("Signed in") {
    HomeScreen(
        machine: HomeMachine(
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

#Preview("Signing out") {
    HomeScreen(
        machine: HomeMachine(
            state: .signingOut(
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

#Preview("Failed") {
    HomeScreen(
        machine: HomeMachine(
            state: .failed(
                PasskeyUser(
                    id: "preview-user",
                    name: "user-preview-user",
                    displayName: "Agent Please user"
                ),
                "The session could not be ended."
            ),
            actors: HomeMachine.Actors(endSession: {})
        )
    )
}