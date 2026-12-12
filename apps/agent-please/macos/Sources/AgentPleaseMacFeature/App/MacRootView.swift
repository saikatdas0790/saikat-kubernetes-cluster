import AuthenticationServices
import SwiftUI

public struct MacRootView: View {
    @Environment(\.webAuthenticationSession)
    private var webAuthenticationSession

    @State private var machine: MacAppMachine
    #if DEBUG
    @State private var agentMachine: DesktopAgentMachine
    #endif
    private let authMachine: DesktopAuthMachine?

    public init(
        machine: MacAppMachine = MacAppMachine(),
        authMachine: DesktopAuthMachine? = nil
    ) {
        _machine = State(initialValue: machine)
        #if DEBUG
        _agentMachine = State(
            initialValue: DesktopAgentMachine(actors: .live())
        )
        #endif
        self.authMachine = authMachine
    }

    public var body: some View {
        DesktopAuthGate(
            machine: authMachine,
            configuration: .live(),
            browserAuthenticate: { url in
                try await authenticateInBrowser(using: url)
            }
        ) { authMachine, user in
            navigationContent(authMachine: authMachine, user: user)
        }
    }

    @MainActor
    private func authenticateInBrowser(using url: URL) async throws -> URL {
        do {
            return try await webAuthenticationSession.authenticate(
                using: url,
                callback: .customScheme("agentplease"),
                additionalHeaderFields: [:]
            )
        } catch let error as ASWebAuthenticationSessionError
            where error.code == .canceledLogin
        {
            throw DesktopAuthError.cancelled
        }
    }

    @ViewBuilder
    private func navigationContent(
        authMachine: DesktopAuthMachine,
        user: DesktopAuthUser
    ) -> some View {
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
            .safeAreaInset(edge: .bottom) {
                signedInFooter(authMachine: authMachine, user: user)
            }
        } detail: {
            switch machine.state {
            case .browsing(.home):
                HomeScreen()
            #if DEBUG
            case .browsing(.agent):
                DesktopAgentScreen(
                    machine: agentMachine,
                    userID: user.id
                )
            #endif
            }
        }
    }

    private func signedInFooter(
        authMachine: DesktopAuthMachine,
        user: DesktopAuthUser
    ) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(user.displayName)
                .font(.headline)
            Text(user.name)
                .font(.caption)
                .foregroundStyle(.secondary)
            Link(
                "Account settings",
                destination: DesktopAuthConfiguration.live()
                    .webBaseURL
                    .appending(path: "settings")
            )
            .buttonStyle(.borderless)
            Button("Sign Out") {
                authMachine.send(.signOutRequested)
            }
            .buttonStyle(.borderless)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal)
        .padding(.vertical, 8)
    }
}

public struct DesktopAuthGate<AuthenticatedContent: View>: View {
    @State private var machine: DesktopAuthMachine
    private let authenticatedContent:
        (DesktopAuthMachine, DesktopAuthUser) -> AuthenticatedContent

    public init(
        machine: DesktopAuthMachine? = nil,
        configuration: DesktopAuthConfiguration = .live(),
        browserAuthenticate: @escaping @MainActor (URL) async throws -> URL = {
            _ in throw DesktopAuthError.browserUnavailable
        },
        @ViewBuilder authenticatedContent: @escaping (
            DesktopAuthMachine,
            DesktopAuthUser
        ) -> AuthenticatedContent
    ) {
        if let machine {
            _machine = State(initialValue: machine)
        } else {
            _machine = State(
                initialValue: DesktopAuthMachine(
                    configuration: configuration,
                    actors: .live(
                        configuration: configuration,
                        browserAuthenticate: browserAuthenticate
                    )
                )
            )
        }
        self.authenticatedContent = authenticatedContent
    }

    public var body: some View {
        Group {
            switch machine.state {
            case .loading:
                ProgressView("Restoring your session…")
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            case let .authenticated(user):
                authenticatedContent(machine, user)
            case .signedOut, .openingBrowser, .exchangingCode, .failed:
                DesktopAuthScreen(machine: machine)
            }
        }
        .task {
            machine.send(.appeared)
        }
    }
}

#Preview("Signed Out") {
    MacRootView(
        authMachine: DesktopAuthMachine(state: .signedOut, actors: .preview)
    )
}

#Preview("Signed In") {
    MacRootView(
        authMachine: DesktopAuthMachine(
            state: .authenticated(
                DesktopAuthUser(
                    id: "preview-user",
                    name: "preview-user",
                    displayName: "Agent Please User"
                )
            ),
            actors: .preview
        )
    )
}
