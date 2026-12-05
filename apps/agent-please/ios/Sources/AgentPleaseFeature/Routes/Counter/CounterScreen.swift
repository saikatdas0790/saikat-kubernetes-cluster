import SwiftUI

public struct CounterScreen: View {
    private let machine: CounterMachine
    private let onSignedOut: @MainActor () -> Void

    public init(
        machine: CounterMachine,
        onSignedOut: @escaping @MainActor () -> Void = {}
    ) {
        self.machine = machine
        self.onSignedOut = onSignedOut
    }

    public var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 18) {
                    AgentPHero(
                        headline: "Your counter",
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
        }
        .task {
            machine.send(.appeared)
        }
        .onChange(of: machine.state) { _, state in
            if state == .signedOut {
                onSignedOut()
            }
        }
    }

    @ViewBuilder
    private var stateContent: some View {
        switch machine.state {
        case .loading:
            ProgressView("Loading your counter…")
        case let .ready(snapshot):
            counterContent(snapshot)
        case let .incrementing(snapshot):
            counterContent(snapshot, isBusy: true)
        case let .signingOut(snapshot):
            counterContent(snapshot, isBusy: true)
        case let .failed(snapshot, message):
            VStack(spacing: 16) {
                counterContent(snapshot)
                errorText(message)
            }
        case let .loadFailed(message):
            VStack(spacing: 16) {
                errorText(message)
                Button("Try again") {
                    machine.send(.appeared)
                }
                .buttonStyle(BrandPrimaryButton())
            }
        case .signedOut:
            ProgressView("Signing out…")
        }
    }

    private var realtimeStatus: String? {
        switch machine.realtime.state {
        case .live:
            "Live"
        case .connecting:
            "Connecting…"
        case .retrying:
            "Reconnecting…"
        case .idle, .stopped:
            nil
        }
    }

    private func counterContent(
        _ snapshot: CounterSnapshot,
        isBusy: Bool = false
    ) -> some View {
        VStack(spacing: 16) {
            Text(snapshot.user.displayName)
                .font(.headline)
                .foregroundStyle(BrandTheme.secondaryText)

            if let realtimeStatus {
                Text(realtimeStatus)
                    .font(.caption)
                    .foregroundStyle(BrandTheme.secondaryText)
            }

            Text("\(snapshot.counter)")
                .font(.system(size: 72, weight: .bold, design: .rounded))
                .foregroundStyle(BrandTheme.accent)
                .contentTransition(.numericText())

            if isBusy {
                ProgressView()
            }

            Button("Increment counter") {
                machine.send(.incrementRequested)
            }
            .buttonStyle(BrandPrimaryButton())
            .disabled(isBusy)

            NavigationLink {
                DeviceEnrollmentScreen(
                    machine: DeviceEnrollmentMachine(userID: snapshot.user.id)
                )
            } label: {
                Text("Link a device")
            }
            .buttonStyle(BrandSecondaryButton())

            Button("Sign out") {
                machine.send(.signOutRequested)
            }
            .buttonStyle(BrandSecondaryButton())
            .disabled(isBusy)
        }
    }

    private func errorText(_ message: String) -> some View {
        Text(message)
            .multilineTextAlignment(.center)
            .foregroundStyle(BrandTheme.errorText)
            .padding()
            .frame(maxWidth: .infinity)
            .background(BrandTheme.errorBackground)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }
}

#Preview("Ready") {
    CounterScreen(
        machine: CounterMachine(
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

#Preview("Incrementing") {
    CounterScreen(
        machine: CounterMachine(
            state: .incrementing(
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

#Preview("Load failed") {
    CounterScreen(
        machine: CounterMachine(
            state: .loadFailed("The counter could not be loaded.")
        )
    )
}