import SwiftUI

public struct DeviceEnrollmentScreen: View {
    private let machine: DeviceEnrollmentMachine

    public init(machine: DeviceEnrollmentMachine) {
        self.machine = machine
    }

    public var body: some View {
        ScrollView {
            BrandCard {
                VStack(spacing: 18) {
                    Text("Link a device")
                        .font(.system(.largeTitle, design: .rounded, weight: .bold))
                        .foregroundStyle(BrandTheme.primaryText)
                        .accessibilityAddTraits(.isHeader)

                    stateContent
                }
            }
            .padding(20)
        }
        .background(BrandTheme.pageBackground)
        .navigationTitle("Link a device")
    }

    @ViewBuilder
    private var stateContent: some View {
        switch machine.state {
        case .idle:
            VStack(spacing: 12) {
                Text(
                    "Create a short-lived code to add this account’s passkey to another device."
                )
                .multilineTextAlignment(.center)
                .foregroundStyle(BrandTheme.secondaryText)
                Button("Create pairing code") {
                    machine.send(.startRequested)
                }
                .buttonStyle(BrandPrimaryButton())
            }
        case .starting:
            ProgressView("Creating a pairing code…")
        case let .showing(pairing):
            VStack(spacing: 16) {
                Text(
                    "Scan this code with the new device, or enter the pairing words."
                )
                .multilineTextAlignment(.center)
                .foregroundStyle(BrandTheme.secondaryText)

                if let pairingURL = machine.pairingURL {
                    QRCodeView(text: pairingURL.absoluteString)
                        .frame(width: 240, height: 240)
                        .padding()
                        .background(.white)
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                }

                Text(pairing.code)
                    .font(.system(.title3, design: .monospaced))
                    .textSelection(.enabled)
                    .multilineTextAlignment(.center)

                Button("Cancel pairing") {
                    machine.send(.cancelRequested)
                }
                .buttonStyle(BrandSecondaryButton())
            }
        case .cancelling:
            ProgressView("Cancelling the pairing code…")
        case .consumed:
            completionContent(
                title: "Device linked",
                message: "The new device can now use this account."
            )
        case .cancelled:
            completionContent(
                title: "Pairing cancelled",
                message: "The pairing code is no longer active."
            )
        case .expired:
            completionContent(
                title: "Pairing code expired",
                message: "Create a new code to link a device."
            )
        case let .failed(message):
            VStack(spacing: 12) {
                Text(message)
                    .multilineTextAlignment(.center)
                    .foregroundStyle(BrandTheme.errorText)
                    .padding()
                    .frame(maxWidth: .infinity)
                    .background(BrandTheme.errorBackground)
                    .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                Button("Try again") {
                    machine.send(.startRequested)
                }
                .buttonStyle(BrandPrimaryButton())
                Button("Dismiss") {
                    machine.send(.dismissed)
                }
                .buttonStyle(BrandSecondaryButton())
            }
        }
    }

    private func completionContent(title: String, message: String) -> some View {
        VStack(spacing: 12) {
            Text(title)
                .font(.title2.bold())
                .foregroundStyle(BrandTheme.primaryText)
            Text(message)
                .multilineTextAlignment(.center)
                .foregroundStyle(BrandTheme.secondaryText)
            Button("Done") {
                machine.send(.dismissed)
            }
            .buttonStyle(BrandPrimaryButton())
        }
    }
}

#Preview("Idle") {
    NavigationStack {
        DeviceEnrollmentScreen(
            machine: DeviceEnrollmentMachine(userID: "preview-user")
        )
    }
}

#Preview("Showing code") {
    NavigationStack {
        DeviceEnrollmentScreen(
            machine: DeviceEnrollmentMachine(
                userID: "preview-user",
                state: .showing(
                    StartedPairing(
                        code: "alpha bravo delta echo",
                        pairingID: "pairing-id",
                        expiresAt: 0
                    )
                )
            )
        )
    }
}

#Preview("Linked") {
    NavigationStack {
        DeviceEnrollmentScreen(
            machine: DeviceEnrollmentMachine(
                userID: "preview-user",
                state: .consumed
            )
        )
    }
}

#Preview("Failed") {
    NavigationStack {
        DeviceEnrollmentScreen(
            machine: DeviceEnrollmentMachine(
                userID: "preview-user",
                state: .failed("The pairing code could not be created.")
            )
        )
    }
}