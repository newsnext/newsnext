import AppKit
import SwiftUI

// Shared by the WidgetKit extension and the headless visual renderer.
// The system widget owns interaction, clipping, placement and timeline scheduling.
struct LiveCardView: View {
    let snapshot: LiveCardSnapshot
    var date: Date = .now
    @Environment(\.colorScheme) private var scheme
    @Environment(\.locale) private var locale
    private let palette = LiveCardPalette.shared

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            header
            panel
        }
        .padding(8)
        .foregroundStyle(palette.foreground(scheme))
        .font(.system(size: 14))
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var header: some View {
        HStack(spacing: 10) {
            sourceAvatar
                .frame(width: 32, height: 32)
                .clipShape(Circle())
                .overlay(alignment: .bottomTrailing) {
                    if let data = snapshot.badgePNG, let image = NSImage(data: data) {
                        Image(nsImage: image).resizable().interpolation(.high).scaledToFill()
                            .frame(width: 16, height: 16)
                            .clipShape(Circle())
                            .shadow(color: .black.opacity(0.6), radius: 0.5, y: 0.5)
                            .offset(x: 1, y: 1)
                    }
                }
                .accessibilityHidden(true)
            Text(snapshot.title)
                .font(.system(size: 16, weight: .bold))
                .lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        // Center the avatar over the content panel's continuous-corner tangent.
        .padding(.leading, 10)
        .padding(.trailing, 2)
    }

    private var panel: some View {
        VStack(alignment: .leading, spacing: 6) {
            if snapshot.items.isEmpty {
                Text("No saved items yet").font(.callout).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ViewThatFits(in: .vertical) {
                    ForEach(Array((1...snapshot.items.count).reversed()), id: \.self) { count in
                        rows(count).fixedSize(horizontal: false, vertical: true)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            }
            if !snapshot.sourceAvailable {
                Text("Source unavailable · saved content").font(.system(size: 10)).foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(8)
        .background {
            LiveCardContentBackground(color: snapshot.color)
        }
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
    }

    @ViewBuilder private var sourceAvatar: some View {
        if let data = snapshot.iconPNG, let image = NSImage(data: data) {
            Image(nsImage: image).resizable().interpolation(.high).scaledToFill()
        } else {
            LiveCardAvatar(seed: snapshot.sourceTitle, color: snapshot.color)
        }
    }

    private func rows(_ count: Int) -> some View {
        VStack(alignment: .leading, spacing: snapshot.presentation == .timeline ? 0 : 6) {
            ForEach(Array(snapshot.items.prefix(count).enumerated()), id: \.offset) { index, item in
                Button(intent: OpenArticleIntent(url: item.url)) {
                    row(item, index: index, last: index == count - 1)
                }
                .buttonStyle(.plain)
            }
        }
    }

    @ViewBuilder private func row(_ item: LiveCardItem, index: Int, last: Bool) -> some View {
        if snapshot.presentation == .timeline {
            timelineRow(item, index: index, last: last)
        } else {
            HStack(spacing: 8) {
                if snapshot.presentation == .ranking {
                    Text("\(index + 1)")
                        .font(.system(size: 11, weight: .medium))
                        .opacity(0.8)
                        .frame(width: 22)
                        .frame(maxHeight: .infinity)
                        .background(palette.muted.color.opacity(0.08), in: Capsule())
                } else {
                    Circle()
                        .fill(palette.foreground(scheme).opacity(0.4))
                        .frame(width: 5, height: 5)
                        .frame(width: 22)
                }
                summary(item, showTime: snapshot.presentation == .list)
            }
            .frame(minHeight: 22)
            .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func summary(_ item: LiveCardItem, showTime: Bool = false, lineLimit: Int = 3) -> some View {
        (Text(item.title)
            + (showTime ? Text(item.relativeTime(at: date, locale: locale.identifier).map { "  \($0)" } ?? "")
                .font(.system(size: 11))
                .foregroundColor(palette.muted.color.opacity(0.8)) : Text("")))
            .lineSpacing(2.5)
            .lineLimit(lineLimit)
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func timelineRow(_ item: LiveCardItem, index: Int, last: Bool) -> some View {
        let time = item.relativeTime(at: date, locale: locale.identifier)
        let showTime = time != nil && (index == 0 || snapshot.items[index - 1].relativeTime(at: date, locale: locale.identifier) != time)
        let railColor = palette.theme("\(snapshot.color)-\(scheme == .dark ? 300 : 500)")
        return VStack(alignment: .leading, spacing: 0) {
            if showTime {
                Text(time ?? "")
                    .font(.system(size: 11, weight: .medium))
                    .frame(height: 13)
                    .padding(.horizontal, 4)
                    .padding(.vertical, 2)
                    .background(palette.muted.color.opacity(0.08), in: Capsule())
                    .opacity(0.8)
                    .padding(.leading, 2)
                    .padding(.top, 2)
                    .padding(.bottom, 4)
            }
            // A system widget cannot scroll; reserve room for the next event.
            summary(item, lineLimit: 2)
                .padding(.leading, 20)
        }
        .padding(.bottom, last ? 0 : 5)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(alignment: .topLeading) {
            // Match timeline.tsx's absolute rail: it spans the row and its
            // trailing gap without taking width away from the time label.
            TimelineRail(hasLabel: showTime)
                .stroke(
                    LinearGradient(stops: [
                        .init(color: railColor.opacity(0.05), location: 0),
                        .init(color: railColor.opacity(0.35), location: 0.55),
                        .init(color: railColor.opacity(0.05), location: 1),
                    ], startPoint: .top, endPoint: .bottom),
                    style: StrokeStyle(lineWidth: 1.25, lineCap: .round, lineJoin: .round)
                )
                .frame(width: 14)
                .offset(x: -1)
                .accessibilityHidden(true)
                .allowsHitTesting(false)
        }
        .fixedSize(horizontal: false, vertical: true)
    }
}

// Same Bauhaus seed and geometry as the Web CardAvatar. See the bundled license.
private struct LiveCardAvatar: View {
    let seed: String
    let color: String

    var body: some View {
        Canvas { context, size in
            var hash: Int32 = 0
            for code in seed.utf16 { hash = (hash &* 31) &+ Int32(code) }
            let value = abs(Int64(hash))
            let colors = [200, 300, 500, 700, 900].map { LiveCardPalette.shared.theme("\(color)-\($0)") }
            let digit = { (position: Int) in Int64(Double(value) / pow(10, Double(position))) % 10 }
            func unit(_ value: Int64, _ range: Int64, _ sign: Int) -> Double {
                Double(value % range) * (digit(sign) % 2 == 0 ? -1 : 1)
            }
            var canvas = context
            canvas.scaleBy(x: size.width / 80, y: size.height / 80)
            let colorAt = { (offset: Int) in colors[(Int(value) + offset) % colors.count] }
            canvas.fill(Path(CGRect(x: 0, y: 0, width: 80, height: 80)), with: .color(colorAt(0)))
            for index in 1...3 {
                var shape = canvas
                let item = value * Int64(index + 1)
                shape.translateBy(x: unit(item, Int64(23 - index), 1), y: unit(item, Int64(23 - index), 2))
                if index != 2 {
                    shape.translateBy(x: 40, y: 40)
                    shape.rotate(by: .degrees(Double(item % 360)))
                    shape.translateBy(x: -40, y: -40)
                }
                if index == 1 {
                    shape.fill(Path(CGRect(x: 10, y: 30, width: 80, height: digit(2) % 2 == 0 ? 80 : 10)), with: .color(colorAt(index)))
                } else if index == 2 {
                    shape.fill(Path(ellipseIn: CGRect(x: 24, y: 24, width: 32, height: 32)), with: .color(colorAt(index)))
                } else {
                    var line = Path()
                    line.move(to: CGPoint(x: 0, y: 40))
                    line.addLine(to: CGPoint(x: 80, y: 40))
                    shape.stroke(line, with: .color(colorAt(index)), lineWidth: 2)
                }
            }
        }
    }
}

private struct TimelineRail: Shape {
    let hasLabel: Bool

    func path(in rect: CGRect) -> Path {
        var path = Path()
        // Preserve the Web SVG's 14 × 100 view box in the compact rail column.
        let x = rect.width / 14
        let y = rect.height / 100
        if hasLabel {
            path.move(to: CGPoint(x: 16 * x, y: 0))
            path.addQuadCurve(to: CGPoint(x: 2 * x, y: 20 * y), control: CGPoint(x: 3 * x, y: 0))
            path.addQuadCurve(to: CGPoint(x: 6 * x, y: 50 * y), control: CGPoint(x: 2 * x, y: 35 * y))
        } else {
            path.move(to: CGPoint(x: 6 * x, y: 0))
            path.addQuadCurve(to: CGPoint(x: 6 * x, y: 50 * y), control: CGPoint(x: 0, y: 25 * y))
        }
        path.addQuadCurve(to: CGPoint(x: 6 * x, y: 100 * y), control: CGPoint(x: 12 * x, y: 75 * y))
        return path
    }
}
