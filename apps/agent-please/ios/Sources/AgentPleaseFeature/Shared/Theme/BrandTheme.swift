import SwiftUI
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

public enum BrandTheme {
    public static let pageBackground = dynamicColor(
        light: Color(red: 0xEA / 255, green: 0xF2 / 255, blue: 0xEC / 255),
        dark: Color(red: 0x14 / 255, green: 0x14 / 255, blue: 0x14 / 255)
    )
    public static let cardBackground = dynamicColor(
        light: Color(red: 0xF8 / 255, green: 0xFC / 255, blue: 0xF8 / 255),
        dark: Color(red: 0x21 / 255, green: 0x21 / 255, blue: 0x21 / 255)
    )
    public static let primaryText = dynamicColor(
        light: Color(red: 0x19 / 255, green: 0x2B / 255, blue: 0x26 / 255),
        dark: Color(red: 0xF4 / 255, green: 0xF4 / 255, blue: 0xF4 / 255)
    )
    public static let secondaryText = dynamicColor(
        light: Color(red: 0x4E / 255, green: 0x64 / 255, blue: 0x5A / 255),
        dark: Color(red: 0xBC / 255, green: 0xBC / 255, blue: 0xBC / 255)
    )
    public static let border = dynamicColor(
        light: Color(red: 0xCB / 255, green: 0xDA / 255, blue: 0xD0 / 255),
        dark: Color(red: 0x3B / 255, green: 0x3B / 255, blue: 0x3B / 255)
    )
    public static let accent = dynamicColor(
        light: Color(red: 0x21 / 255, green: 0x64 / 255, blue: 0x4E / 255),
        dark: Color(red: 0x8B / 255, green: 0xD4 / 255, blue: 0xB8 / 255)
    )
    public static let accentText = dynamicColor(
        light: .white,
        dark: Color(red: 0x14 / 255, green: 0x14 / 255, blue: 0x14 / 255)
    )
    public static let errorText = dynamicColor(
        light: Color(red: 0xA1 / 255, green: 0x2B / 255, blue: 0x2B / 255),
        dark: Color(red: 0xFF / 255, green: 0xB4 / 255, blue: 0xAB / 255)
    )
    public static let errorBackground = dynamicColor(
        light: Color(red: 1, green: 0xF1 / 255, blue: 0xF0 / 255),
        dark: Color(red: 0x32 / 255, green: 0x1B / 255, blue: 0x19 / 255)
    )
    public static let coral = Color(
        red: 0xF2 / 255,
        green: 0x7D / 255,
        blue: 0x6D / 255
    )
    public static let gold = Color(
        red: 0xD9 / 255,
        green: 0xA6 / 255,
        blue: 0x2E / 255
    )

    public static var agentPImage: Image {
        Image("AgentP", bundle: .module)
    }

    private static func dynamicColor(light: Color, dark: Color) -> Color {
        #if canImport(UIKit)
        Color(uiColor: UIColor { traits in
            traits.userInterfaceStyle == .dark ? UIColor(dark) : UIColor(light)
        })
        #elseif canImport(AppKit)
        Color(nsColor: NSColor(name: nil) { appearance in
            let isDark = appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            return isDark ? NSColor(dark) : NSColor(light)
        })
        #else
        light
        #endif
    }
}

