import SwiftUI

struct LiveCardPalette: Decodable, Sendable {
    struct RGB: Decodable, Sendable {
        let red: Double
        let green: Double
        let blue: Double

        var color: Color { Color(.sRGB, red: red, green: green, blue: blue) }
    }

    let lightBackground: RGB
    let darkBackground: RGB
    let lightForeground: RGB
    let darkForeground: RGB
    let muted: RGB
    let themes: [String: RGB]

    static let shared: LiveCardPalette = {
        guard let url = Bundle.main.url(forResource: "livecard-palette", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let palette = try? JSONDecoder().decode(LiveCardPalette.self, from: data) else {
            preconditionFailure("Package the desktop App to generate its shared WidgetKit palette")
        }
        return palette
    }()

    func background(_ scheme: ColorScheme) -> Color {
        (scheme == .dark ? darkBackground : lightBackground).color
    }

    func foreground(_ scheme: ColorScheme) -> Color {
        (scheme == .dark ? darkForeground : lightForeground).color
    }

    func theme(_ name: String) -> Color { (themes[name] ?? themes["blue"]!).color }
}

struct LiveCardOuterBackground: View {
    let color: String
    @Environment(\.colorScheme) private var scheme
    private let palette = LiveCardPalette.shared

    var body: some View {
        palette.background(scheme)
            .overlay(palette.theme(color).opacity(0.45))
    }
}

struct LiveCardContentBackground: View {
    let color: String
    @Environment(\.colorScheme) private var scheme
    private let palette = LiveCardPalette.shared

    var body: some View {
        GeometryReader { geometry in
            // Match the Web shell's zenith wash: offscreen origin, theme at the
            // top, and a translucent background painted exactly once.
            RadialGradient(
                stops: [
                    .init(color: wash(0.24), location: 0),
                    .init(color: wash(0.14), location: 0.38),
                    .init(color: wash(0.05), location: 0.64),
                    .init(color: palette.background(scheme).opacity(0.7), location: 0.88),
                ],
                center: UnitPoint(x: 0.5, y: -0.25),
                startRadius: 0,
                endRadius: geometry.size.height * 0.95 * 1.15
            )
            .scaleEffect(x: max(1, geometry.size.width * 1.2 / max(1, geometry.size.height * 0.95)), y: 1)
        }
    }

    private func wash(_ opacity: Double) -> Color {
        // The palette is generated from this checkout's Tailwind tokens.
        let theme = palette.themes[color] ?? palette.themes["blue"]!
        let base = scheme == .dark ? palette.darkBackground : palette.lightBackground
        return Color(
            .sRGB,
            red: theme.red * opacity + base.red * (1 - opacity),
            green: theme.green * opacity + base.green * (1 - opacity),
            blue: theme.blue * opacity + base.blue * (1 - opacity),
            opacity: 0.7 + 0.3 * opacity
        )
    }
}
