import SwiftUI
import OvertureCore

public enum ThemePref: String, Codable, Sendable, CaseIterable, Identifiable {
    case dark
    case midnight
    case forest
    case espresso
    case light
    case nordic
    case system

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .dark: return "Obsidian"
        case .midnight: return "Midnight"
        case .forest: return "Forest"
        case .espresso: return "Espresso"
        case .light: return "Ivory"
        case .nordic: return "Nordic"
        case .system: return "System"
        }
    }

    public func resolved(for colorScheme: ColorScheme) -> ThemePref {
        if self == .system {
            return colorScheme == .dark ? .dark : .light
        }
        return self
    }

    public var isDark: Bool? {
        switch self {
        case .system: return nil
        case .light, .nordic: return false
        case .dark, .midnight, .forest, .espresso: return true
        }
    }
}

public enum BoardPreset: String, Codable, Sendable, CaseIterable, Identifiable {
    case walnut
    case slate
    case olive
    case tournament
    case midnight
    case mahogany
    case marble

    public var id: String { rawValue }

    public var displayName: String {
        rawValue.capitalized
    }

    public var lightSquare: Color {
        switch self {
        case .walnut: return Color(hex: 0xE8DFD1)
        case .slate: return Color(hex: 0xE4E6E8)
        case .olive: return Color(hex: 0xECEEE6)
        case .tournament: return Color(hex: 0xEEEED2)
        case .midnight: return Color(hex: 0xDEE4EC)
        case .mahogany: return Color(hex: 0xF0DCC8)
        case .marble: return Color(hex: 0xF2F2F0)
        }
    }

    public var darkSquare: Color {
        switch self {
        case .walnut: return Color(hex: 0x9E8267)
        case .slate: return Color(hex: 0x7E8792)
        case .olive: return Color(hex: 0x7B8C72)
        case .tournament: return Color(hex: 0x769656)
        case .midnight: return Color(hex: 0x5C7699)
        case .mahogany: return Color(hex: 0x8C4E38)
        case .marble: return Color(hex: 0x9BA0A8)
        }
    }
}

public enum PieceStyle: String, Codable, Sendable, CaseIterable, Identifiable {
    case classic
    case neo
    case merida
    case mono

    public var id: String { rawValue }

    public var displayName: String {
        switch self {
        case .classic: return "Classic"
        case .neo: return "Neo"
        case .merida: return "Merida"
        case .mono: return "Minimal"
        }
    }
}

public struct PieceVisualPalette: Sendable {
    public let fill: Color
    public let stroke: Color
    public let detail: Color
    public let strokeWidth: CGFloat

    public static func resolve(isWhite: Bool, style: PieceStyle) -> PieceVisualPalette {
        switch style {
        case .neo:
            return isWhite
                ? PieceVisualPalette(fill: Color(hex: 0xFAF8F2), stroke: Color(hex: 0x23262E), detail: Color(hex: 0x5A5D66), strokeWidth: 1.35)
                : PieceVisualPalette(fill: Color(hex: 0x272B34), stroke: Color(hex: 0x111318), detail: Color(hex: 0xA9AFBC), strokeWidth: 1.35)
        case .merida:
            return isWhite
                ? PieceVisualPalette(fill: Color(hex: 0xF3E7CC), stroke: Color(hex: 0x2B2018), detail: Color(hex: 0x4C382A), strokeWidth: 1.75)
                : PieceVisualPalette(fill: Color(hex: 0x251D18), stroke: Color(hex: 0x120D0A), detail: Color(hex: 0xCFA968), strokeWidth: 1.65)
        case .mono:
            return isWhite
                ? PieceVisualPalette(fill: Color(hex: 0xF4F3EF), stroke: Color(hex: 0x202329), detail: Color(hex: 0x202329), strokeWidth: 1.45)
                : PieceVisualPalette(fill: Color(hex: 0x1D2026), stroke: Color(hex: 0x555C69), detail: Color(hex: 0xC9A96E), strokeWidth: 1.30)
        case .classic:
            return isWhite
                ? PieceVisualPalette(fill: Color(hex: 0xF7F5EE), stroke: Color(hex: 0x202227), detail: Color(hex: 0x202227), strokeWidth: 1.65)
                : PieceVisualPalette(fill: Color(hex: 0x1E2127), stroke: Color(hex: 0x0E1014), detail: Color(hex: 0xD9D6CD), strokeWidth: 1.65)
        }
    }
}

public struct OverturePalette: Sendable {
    public let isDark: Bool
    public let canvas: Color
    public let elevated: Color
    public let secondary: Color
    public let textPrimary: Color
    public let textSecondary: Color
    public let hairline: Color
    public let strongBorder: Color
    public let accent: Color
    public let accentForeground: Color
    public let accentSoft: Color
    public let sage: Color
    public let sageSoft: Color
    public let crimson: Color
    public let crimsonSoft: Color

    public static func forTheme(_ pref: ThemePref, systemScheme: ColorScheme) -> OverturePalette {
        switch pref.resolved(for: systemScheme) {
        case .midnight:
            return OverturePalette(
                isDark: true,
                canvas: Color(hex: 0x090D16),
                elevated: Color(hex: 0x111827),
                secondary: Color(hex: 0x1A2334),
                textPrimary: Color(hex: 0xF1F5FB),
                textSecondary: Color(hex: 0x94A3B8),
                hairline: Color(hex: 0xE2E8F0, opacity: 0.09),
                strongBorder: Color(hex: 0xE2E8F0, opacity: 0.18),
                accent: Color(hex: 0x7EA8F8),
                accentForeground: Color(hex: 0x090D16),
                accentSoft: Color(hex: 0x7EA8F8, opacity: 0.14),
                sage: Color(hex: 0x5BB98C),
                sageSoft: Color(hex: 0x5BB98C, opacity: 0.16),
                crimson: Color(hex: 0xE07070),
                crimsonSoft: Color(hex: 0xE07070, opacity: 0.16)
            )
        case .forest:
            return OverturePalette(
                isDark: true,
                canvas: Color(hex: 0x09110E),
                elevated: Color(hex: 0x111D18),
                secondary: Color(hex: 0x182922),
                textPrimary: Color(hex: 0xF2F5F2),
                textSecondary: Color(hex: 0x96A99F),
                hairline: Color(hex: 0xE8F2EC, opacity: 0.09),
                strongBorder: Color(hex: 0xE8F2EC, opacity: 0.17),
                accent: Color(hex: 0xD4B475),
                accentForeground: Color(hex: 0x0D1612),
                accentSoft: Color(hex: 0xD4B475, opacity: 0.15),
                sage: Color(hex: 0x67C087),
                sageSoft: Color(hex: 0x67C087, opacity: 0.16),
                crimson: Color(hex: 0xD97272),
                crimsonSoft: Color(hex: 0xD97272, opacity: 0.16)
            )
        case .espresso:
            return OverturePalette(
                isDark: true,
                canvas: Color(hex: 0x110D0B),
                elevated: Color(hex: 0x1B1512),
                secondary: Color(hex: 0x261E19),
                textPrimary: Color(hex: 0xF6F0EA),
                textSecondary: Color(hex: 0xAD9F95),
                hairline: Color(hex: 0xF6EBE0, opacity: 0.09),
                strongBorder: Color(hex: 0xF6EBE0, opacity: 0.18),
                accent: Color(hex: 0xDCA167),
                accentForeground: Color(hex: 0x18110C),
                accentSoft: Color(hex: 0xDCA167, opacity: 0.16),
                sage: Color(hex: 0x6BB483),
                sageSoft: Color(hex: 0x6BB483, opacity: 0.16),
                crimson: Color(hex: 0xD97268),
                crimsonSoft: Color(hex: 0xD97268, opacity: 0.16)
            )
        case .light:
            return OverturePalette(
                isDark: false,
                canvas: Color(hex: 0xF7F5F0),
                elevated: Color(hex: 0xFFFFFF),
                secondary: Color(hex: 0xEFECE5),
                textPrimary: Color(hex: 0x141518),
                textSecondary: Color(hex: 0x62646D),
                hairline: Color(hex: 0x141518, opacity: 0.09),
                strongBorder: Color(hex: 0x141518, opacity: 0.18),
                accent: Color(hex: 0x9A7B42),
                accentForeground: .white,
                accentSoft: Color(hex: 0x9A7B42, opacity: 0.13),
                sage: Color(hex: 0x3F8457),
                sageSoft: Color(hex: 0x3F8457, opacity: 0.14),
                crimson: Color(hex: 0xB84A4A),
                crimsonSoft: Color(hex: 0xB84A4A, opacity: 0.14)
            )
        case .nordic:
            return OverturePalette(
                isDark: false,
                canvas: Color(hex: 0xF3F5F8),
                elevated: Color(hex: 0xFFFFFF),
                secondary: Color(hex: 0xE7ECF2),
                textPrimary: Color(hex: 0x131B26),
                textSecondary: Color(hex: 0x5B6778),
                hairline: Color(hex: 0x131B26, opacity: 0.09),
                strongBorder: Color(hex: 0x131B26, opacity: 0.18),
                accent: Color(hex: 0x2F5D8A),
                accentForeground: .white,
                accentSoft: Color(hex: 0x2F5D8A, opacity: 0.12),
                sage: Color(hex: 0x2E7D5B),
                sageSoft: Color(hex: 0x2E7D5B, opacity: 0.14),
                crimson: Color(hex: 0xB84752),
                crimsonSoft: Color(hex: 0xB84752, opacity: 0.14)
            )
        case .dark, .system:
            return OverturePalette(
                isDark: true,
                canvas: Color(hex: 0x0B0C0E),
                elevated: Color(hex: 0x14161A),
                secondary: Color(hex: 0x1C1F25),
                textPrimary: Color(hex: 0xF4F3EF),
                textSecondary: Color(hex: 0x9B9CA4),
                hairline: Color.white.opacity(0.08),
                strongBorder: Color.white.opacity(0.16),
                accent: Color(hex: 0xC9A96E),
                accentForeground: Color(hex: 0x141518),
                accentSoft: Color(hex: 0xC9A96E, opacity: 0.14),
                sage: Color(hex: 0x5FA777),
                sageSoft: Color(hex: 0x5FA777, opacity: 0.16),
                crimson: Color(hex: 0xC96A6A),
                crimsonSoft: Color(hex: 0xC96A6A, opacity: 0.16)
            )
        }
    }
}

public extension Color {
    init(hex: UInt32, opacity: Double = 1.0) {
        let r = Double((hex >> 16) & 0xFF) / 255.0
        let g = Double((hex >> 8) & 0xFF) / 255.0
        let b = Double(hex & 0xFF) / 255.0
        self.init(.sRGB, red: r, green: g, blue: b, opacity: opacity)
    }
}

public enum OvertureTypography {
    public static func display(_ size: CGFloat, weight: Font.Weight = .semibold) -> Font {
        .system(size: size, weight: weight, design: .serif)
    }

    public static func mono(_ size: CGFloat, weight: Font.Weight = .medium) -> Font {
        .system(size: size, weight: weight, design: .monospaced).monospacedDigit()
    }
}

private struct PaletteEnvironmentKey: EnvironmentKey {
    static let defaultValue = OverturePalette.forTheme(.dark, systemScheme: .dark)
}

public extension EnvironmentValues {
    var overturePalette: OverturePalette {
        get { self[PaletteEnvironmentKey.self] }
        set { self[PaletteEnvironmentKey.self] = newValue }
    }
}

public extension View {
    /// Applies Liquid Glass strictly to floating chrome, transport controls, pills, and banners.
    /// Never apply this to the chessboard or move tree lists.
    @ViewBuilder
    func overtureGlass<S: InsettableShape>(in shape: S) -> some View {
        if #available(iOS 26.0, *) {
            self.glassEffect(.regular, in: shape)
        } else {
            self
                .background(.ultraThinMaterial, in: shape)
                .overlay(
                    shape.strokeBorder(Color.white.opacity(0.12), lineWidth: 0.75)
                )
        }
    }
}
