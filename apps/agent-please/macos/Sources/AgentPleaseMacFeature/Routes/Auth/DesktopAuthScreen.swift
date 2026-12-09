import AppKit
import SwiftUI

public struct DesktopAuthScreen: View {
    private let machine: DesktopAuthMachine

    public init(machine: DesktopAuthMachine) {
        self.machine = machine
    }

    public var body: some View {
        ScrollView {
            VStack(spacing: 24) {
                Image(systemName: "key.fill")
                    .font(.system(size: 44))
                    .foregroundStyle(DesktopAuthTheme.accent)
                    .accessibilityHidden(true)

                VStack(spacing: 8) {
                    Text("Agent Please")
                        .font(.system(.largeTitle, design: .rounded).weight(.bold))
                        .foregroundStyle(DesktopAuthTheme.primaryText)

                    Text(
                        "Sign in with your passkey. Continue in your browser, then return here to finish."
                    )
                    .font(.body)
                    .multilineTextAlignment(.center)
                    .foregroundStyle(DesktopAuthTheme.secondaryText)
                }

                content
            }
            .frame(maxWidth: 420)
            .padding(32)
            .frame(maxWidth: .infinity)
        }
        .background(DesktopAuthTheme.background.ignoresSafeArea())
    }

    @ViewBuilder
    private var content: some View {
        switch machine.state {
        case .loading:
            ProgressView("Restoring your session…")
                .controlSize(.large)
        case .signedOut:
            VStack(spacing: 12) {
                Button {
                    machine.send(.signInRequested)
                } label: {
                    Text("Continue with passkey")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.large)
                .tint(DesktopAuthTheme.accent)

                Text(
                    "Use your fingerprint, face, screen lock, or security key. No password needed."
                )
                .font(.footnote)
                .multilineTextAlignment(.center)
                .foregroundStyle(DesktopAuthTheme.secondaryText)
            }
        case .openingBrowser:
            ProgressView("Continue in your browser…")
                .controlSize(.large)
        case .exchangingCode:
            ProgressView("Completing sign in…")
                .controlSize(.large)
        case let .authenticated(user):
            VStack(spacing: 12) {
                Image(systemName: "checkmark.circle.fill")
                    .font(.system(size: 32))
                    .foregroundStyle(DesktopAuthTheme.accent)
                    .accessibilityHidden(true)

                Text("Signed in as \(user.displayName)")
                    .font(.headline)
                    .foregroundStyle(DesktopAuthTheme.primaryText)

                Text(user.name)
                    .font(.subheadline)
                    .foregroundStyle(DesktopAuthTheme.secondaryText)

                Button("Sign Out", role: .destructive) {
                    machine.send(.signOutRequested)
                }
                .buttonStyle(.bordered)
            }
        case let .failed(message):
            VStack(spacing: 16) {
                Label {
                    Text(message)
                        .multilineTextAlignment(.leading)
                } icon: {
                    Image(systemName: "exclamationmark.triangle.fill")
                }
                .font(.body)
                .foregroundStyle(DesktopAuthTheme.errorText)
                .padding()
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(DesktopAuthTheme.errorBackground)
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))

                Button {
                    machine.send(.signInRequested)
                } label: {
                    Text("Try again")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.large)
                .tint(DesktopAuthTheme.accent)
            }
        }
    }
}

private enum DesktopAuthTheme {
    static let accent = dynamicColor(
        light: Color(red: 0x0F / 255, green: 0x4C / 255, blue: 0x4A / 255),
        dark: Color(red: 0x8A / 255, green: 0xD8 / 255, blue: 0xB4 / 255)
    )
    static let background = dynamicColor(
        light: Color(red: 0xFA / 255, green: 0xF7 / 255, blue: 0xF0 / 255),
        dark: Color(red: 0x10 / 255, green: 0x17 / 255, blue: 0x15 / 255)
    )
    static let primaryText = dynamicColor(
        light: Color(red: 0x17 / 255, green: 0x21 / 255, blue: 0x1F / 255),
        dark: Color(red: 0xED / 255, green: 0xF3 / 255, blue: 0xED / 255)
    )
    static let secondaryText = dynamicColor(
        light: Color(red: 0x5A / 255, green: 0x65 / 255, blue: 0x61 / 255),
        dark: Color(red: 0xA8 / 255, green: 0xB4 / 255, blue: 0xAD / 255)
    )
    static let errorText = dynamicColor(
        light: Color(red: 0xA1 / 255, green: 0x2B / 255, blue: 0x2B / 255),
        dark: Color(red: 0xFF / 255, green: 0xB4 / 255, blue: 0xAB / 255)
    )
    static let errorBackground = dynamicColor(
        light: Color(red: 1, green: 0xF1 / 255, blue: 0xF0 / 255),
        dark: Color(red: 0x32 / 255, green: 0x1B / 255, blue: 0x19 / 255)
    )

    private static func dynamicColor(light: Color, dark: Color) -> Color {
        Color(nsColor: NSColor(name: nil) { appearance in
            let isDark = appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            return isDark ? NSColor(dark) : NSColor(light)
        })
    }
}

#Preview("Signed Out") {
    DesktopAuthScreen(
        machine: DesktopAuthMachine(state: .signedOut, actors: .preview)
    )
}

#Preview("Loading") {
    DesktopAuthScreen(
        machine: DesktopAuthMachine(state: .loading, actors: .preview)
    )
}

#Preview("Authenticated") {
    DesktopAuthScreen(
        machine: DesktopAuthMachine(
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

#Preview("Error") {
    DesktopAuthScreen(
        machine: DesktopAuthMachine(
            state: .failed("The sign-in response state did not match."),
            actors: .preview
        )
    )
}
