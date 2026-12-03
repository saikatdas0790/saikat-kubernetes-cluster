import SwiftUI

public struct AuthScreen: View {
    private enum Destination: Hashable {
        case linkDevice
    }

    private let machine: AuthMachine
    private let interactive: Bool

    public init(machine: AuthMachine, interactive: Bool = true) {
        self.machine = machine
        self.interactive = interactive
    }

    public var body: some View {
        NavigationStack(path: Binding<[Destination]>(
            get: {
                if case .linkingDevice = machine.state { return [.linkDevice] }
                return []
            },
            set: { path in
                if path.isEmpty { machine.send(.linkBackRequested) }
            }
        )) {
            signInContent
                .navigationDestination(for: Destination.self) { destination in
                    switch (destination, machine.state) {
                    case let (.linkDevice, .linkingDevice(linkingDevice)):
                        let enrollmentInProgress = switch linkingDevice {
                        case .claiming, .requestingEnrollmentOptions, .awaitingEnrollmentPasskey,
                             .completingEnrollment: true
                        case .enteringCode, .scanning, .readingQRCode, .scannerFailed: false
                        }
                        ScrollView {
                            linkingDeviceContent(linkingDevice)
                                .frame(maxWidth: 480)
                                .padding(20)
                                .frame(maxWidth: .infinity)
                        }
                        .background { BrandTheme.pageBackground.ignoresSafeArea() }
                        .navigationTitle("Link this device")
                        .navigationBarBackButtonHidden(enrollmentInProgress)
                    default:
                        EmptyView()
                    }
                }
        }
    }

    private var signInContent: some View {
        ScrollView {
            VStack(spacing: 18) {
                AgentPHero(
                    headline: "Continue with a passkey",
                    showsBrandName: true
                )

                Text(
                    "Use your fingerprint, face, screen lock, or security key. No password needed."
                )
                .font(.body)
                .multilineTextAlignment(.center)
                .foregroundStyle(BrandTheme.secondaryText)

                statusLabel

                stateContent
            }
            .frame(maxWidth: 480)
            .padding(20)
            .frame(maxWidth: .infinity)
        }
        .background { BrandTheme.pageBackground.ignoresSafeArea() }
        .task {
            machine.send(.appeared)
        }
    }

    private var statusLabel: some View {
        Label {
            Text(statusText)
                .font(.subheadline)
        } icon: {
            Circle()
                .fill(statusColor)
                .frame(width: 8, height: 8)
        }
        .foregroundStyle(BrandTheme.secondaryText)
        .accessibilityIdentifier("passkey-state")
    }

    @ViewBuilder
    private var stateContent: some View {
        switch machine.state {
        case .checkingSupport:
            ProgressView("Checking passkey support…")
        case .unsupported:
            Text(
                "This device does not support passkeys. Try a current iPhone, iPad, or Mac."
            )
            .multilineTextAlignment(.center)
            .foregroundStyle(BrandTheme.errorText)
        case .idle:
            VStack(spacing: 12) {
                Button("Continue with passkey") {
                    machine.send(.continueRequested)
                }
                .buttonStyle(BrandPrimaryButton())
                .disabled(!interactive)

                Button("Create a new account") {
                    machine.send(.createRequested)
                }
                .buttonStyle(BrandSecondaryButton())
                .disabled(!interactive)

                Text(
                    "Create an account with a passkey, or link this device from an account that is already signed in."
                )
                .font(.footnote)
                .multilineTextAlignment(.center)
                .foregroundStyle(BrandTheme.secondaryText)
            }
        case .requestingLoginOptions, .awaitingLoginPasskey, .verifyingLogin:
            ProgressView("Working with your passkey…")
        case .choosingPath:
            VStack(spacing: 12) {
                Text(
                    "No passkey was used. Create a new account, link this device, or try your passkey again."
                )
                .multilineTextAlignment(.center)
                .foregroundStyle(BrandTheme.secondaryText)

                Button("Create a new account") {
                    machine.send(.createRequested)
                }
                .buttonStyle(BrandPrimaryButton())
                .disabled(!interactive)

                Button("Link this device") {
                    machine.send(.linkRequested(code: nil))
                }
                .buttonStyle(BrandSecondaryButton())
                .disabled(!interactive)

                Button("Try passkey again") {
                    machine.send(.continueRequested)
                }
                .buttonStyle(BrandSecondaryButton())
                .disabled(!interactive)
            }
        case let .creatingAccount(creatingAccount):
            ProgressView(creatingAccountText(creatingAccount))
        case .linkingDevice:
            EmptyView()
        case let .authenticated(user):
            VStack(spacing: 12) {
                Text("Welcome, \(user.displayName)")
                    .font(.headline)
                Text("You’re signed in.")
                    .foregroundStyle(BrandTheme.secondaryText)
            }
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
                    machine.send(.retryRequested)
                }
                .buttonStyle(BrandPrimaryButton())
                .disabled(!interactive)
            }
        }
    }

    @ViewBuilder
    private func linkingDeviceContent(_ linkingDevice: AuthMachine.LinkingDevice) -> some View {
        switch linkingDevice {
        case let .enteringCode(code):
            VStack(spacing: 12) {
                TextField(
                    "Pairing words",
                    text: Binding(
                        get: { code },
                        set: { machine.send(.codeChanged($0)) }
                    )
                )
                .textFieldStyle(.roundedBorder)
                .autocorrectionDisabled()
                .disabled(!interactive)

                Button("Link this device") {
                    machine.send(.codeSubmitted)
                }
                .buttonStyle(BrandPrimaryButton())
                .disabled(!interactive || code.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)

                #if os(iOS) || os(visionOS)
                Button("Scan QR code") {
                    machine.send(.scanRequested)
                }
                .buttonStyle(BrandSecondaryButton())
                .disabled(!interactive)
                #endif
            }
        case .scanning, .readingQRCode:
            VStack(spacing: 12) {
                #if os(iOS) || os(visionOS)
                QRCodeScannerView(
                    onReady: { machine.send(.scannerStarted) },
                    onCode: { machine.send(.qrCodeDetected($0)) },
                    onError: { machine.send(.scannerFailed($0)) }
                )
                .frame(maxWidth: .infinity)
                .frame(height: 280)
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                #else
                ContentUnavailableView(
                    "Camera unavailable",
                    systemImage: "camera",
                    description: Text("Enter the pairing words on this device.")
                )
                #endif

                Button("Cancel scan") {
                    machine.send(.scanCancelled)
                }
                .buttonStyle(BrandSecondaryButton())
                .disabled(!interactive)
            }
        case let .scannerFailed(_, message):
            VStack(spacing: 12) {
                Text(message)
                    .multilineTextAlignment(.center)
                    .foregroundStyle(BrandTheme.errorText)
                Button("Try camera again") {
                    machine.send(.scanRetryRequested)
                }
                .buttonStyle(BrandPrimaryButton())
                .disabled(!interactive)
                Button("Enter code instead") {
                    machine.send(.scanCancelled)
                }
                .buttonStyle(BrandSecondaryButton())
                .disabled(!interactive)
            }
        case .claiming, .requestingEnrollmentOptions, .awaitingEnrollmentPasskey,
             .completingEnrollment:
            ProgressView("Linking this device…")
        }
    }

    private func creatingAccountText(_ state: AuthMachine.CreatingAccount) -> String {
        switch state {
        case .requestingOptions:
            "Preparing your account…"
        case .awaitingPasskey:
            "Create your passkey…"
        case .submitting:
            "Finishing your account…"
        }
    }

    private var statusText: String {
        switch machine.state {
        case .checkingSupport:
            "Checking passkey support…"
        case .unsupported:
            "Passkeys unavailable"
        case .idle:
            "Ready to continue"
        case .requestingLoginOptions:
            "Preparing passkey…"
        case .awaitingLoginPasskey:
            "Waiting for your passkey…"
        case .verifyingLogin:
            "Verifying your passkey…"
        case .choosingPath:
            "No passkey was used"
        case .creatingAccount:
            "Creating your account…"
        case .linkingDevice:
            "Linking this device…"
        case .authenticated:
            "Signed in"
        case .failed:
            "Something went wrong"
        }
    }

    private var statusColor: Color {
        switch machine.state {
        case .failed, .unsupported:
            BrandTheme.errorText
        default:
            BrandTheme.accent
        }
    }
}

#Preview("Sign in") {
    AuthScreen(machine: AuthMachine(state: .idle))
}

#Preview("Choose path") {
    AuthScreen(machine: AuthMachine(state: .choosingPath))
}

#Preview("Create account") {
    AuthScreen(
        machine: AuthMachine(
            state: .creatingAccount(.requestingOptions(userID: "preview-user"))
        )
    )
}

#Preview("Link device") {
    AuthScreen(
        machine: AuthMachine(
            state: .linkingDevice(.enteringCode(code: "alpha bravo"))
        )
    )
}

#Preview("Camera error") {
    AuthScreen(
        machine: AuthMachine(
            state: .linkingDevice(.scannerFailed(code: "", message: "Camera access was denied."))
        ),
        interactive: false
    )
}

#Preview("Failed") {
    AuthScreen(machine: AuthMachine(state: .failed("The passkey request failed.")))
}