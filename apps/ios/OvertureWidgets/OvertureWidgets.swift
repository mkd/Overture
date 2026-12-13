import SwiftUI
import WidgetKit

public struct MovesDueSnapshot: Codable, Sendable {
    public var movesDue: Int
    public var dailyStreakDays: Int
    public var positionsMastered: Int
    public var totalPlayerMoves: Int
    public var nextOpeningName: String?
    public var updatedAt: Date

    public static let placeholder = MovesDueSnapshot(
        movesDue: 12,
        dailyStreakDays: 5,
        positionsMastered: 48,
        totalPlayerMoves: 72,
        nextOpeningName: "Ruy Lopez",
        updatedAt: Date()
    )

    public static func load() -> MovesDueSnapshot? {
        guard let defaults = UserDefaults(suiteName: "group.com.cmcgrowth.overture"),
              let data = defaults.data(forKey: "overture_widget_snapshot_v1"),
              let decoded = try? JSONDecoder().decode(MovesDueSnapshot.self, from: data) else {
            return nil
        }
        return decoded
    }
}

public struct MovesDueEntry: TimelineEntry {
    public let date: Date
    public let snapshot: MovesDueSnapshot?
}

public struct MovesDueProvider: TimelineProvider {
    public func placeholder(in context: Context) -> MovesDueEntry {
        MovesDueEntry(date: Date(), snapshot: .placeholder)
    }

    public func getSnapshot(in context: Context, completion: @escaping (MovesDueEntry) -> Void) {
        completion(MovesDueEntry(date: Date(), snapshot: MovesDueSnapshot.load() ?? .placeholder))
    }

    public func getTimeline(in context: Context, completion: @escaping (Timeline<MovesDueEntry>) -> Void) {
        let entry = MovesDueEntry(date: Date(), snapshot: MovesDueSnapshot.load())
        let nextRefresh = Calendar.current.date(byAdding: .minute, value: 30, to: Date()) ?? Date().addingTimeInterval(1800)
        completion(Timeline(entries: [entry], policy: .after(nextRefresh)))
    }
}

public struct MovesDueWidgetView: View {
    @Environment(\.widgetFamily) private var family
    public let entry: MovesDueEntry

    private let brass = Color(red: 0.788, green: 0.663, blue: 0.431)
    private let sage = Color(red: 0.373, green: 0.655, blue: 0.467)
    private let textPrimary = Color(red: 0.957, green: 0.953, blue: 0.937)
    private let textSecondary = Color(red: 0.608, green: 0.612, blue: 0.643)

    public var body: some View {
        let snap = entry.snapshot
        let due = snap?.movesDue ?? 0
        let streak = snap?.dailyStreakDays ?? 0

        Group {
            if family == .systemSmall {
                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text("Overture")
                            .font(.system(size: 14, weight: .semibold, design: .serif))
                            .foregroundStyle(textPrimary)
                        Spacer()
                        if streak > 0 {
                            Label("\(streak)d", systemImage: "flame.fill")
                                .font(.caption2.weight(.semibold))
                                .foregroundStyle(brass)
                        }
                    }

                    Spacer()

                    Text("\(due)")
                        .font(.system(size: 36, weight: .bold, design: .monospaced))
                        .monospacedDigit()
                        .foregroundStyle(due > 0 ? brass : sage)

                    Text(snap == nil ? "Open to sync" : (due == 0 ? "All caught up" : "moves due"))
                        .font(.caption.weight(.medium))
                        .foregroundStyle(textSecondary)
                        .lineLimit(1)
                }
            } else {
                HStack(spacing: 14) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Overture")
                            .font(.system(size: 16, weight: .semibold, design: .serif))
                            .foregroundStyle(textPrimary)

                        Spacer()

                        Text("\(due)")
                            .font(.system(size: 38, weight: .bold, design: .monospaced))
                            .monospacedDigit()
                            .foregroundStyle(due > 0 ? brass : sage)

                        Text(snap == nil ? "Open Overture to sync" : (due == 0 ? "Caught up for today" : "moves due today"))
                            .font(.caption.weight(.medium))
                            .foregroundStyle(textSecondary)
                    }

                    Spacer()

                    VStack(alignment: .trailing, spacing: 8) {
                        if streak > 0 {
                            Label("\(streak)d streak", systemImage: "flame.fill")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(brass)
                                .padding(.horizontal, 9)
                                .padding(.vertical, 4)
                                .background(brass.opacity(0.15), in: Capsule())
                        }

                        Spacer()

                        if let opening = snap?.nextOpeningName {
                            VStack(alignment: .trailing, spacing: 2) {
                                Text("Next Opening")
                                    .font(.caption2)
                                    .foregroundStyle(textSecondary)
                                Text(opening)
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(textPrimary)
                                    .lineLimit(1)
                            }
                        }

                        if let snap, snap.totalPlayerMoves > 0 {
                            Text("\(snap.positionsMastered)/\(snap.totalPlayerMoves) mastered")
                                .font(.caption2.monospacedDigit())
                                .foregroundStyle(textSecondary)
                        }
                    }
                }
            }
        }
        .padding(2)
        .widgetURL(URL(string: "overture://practice")!)
        .containerBackground(Color(red: 0.043, green: 0.047, blue: 0.055), for: .widget)
    }
}

public struct MovesDueWidget: Widget {
    public let kind = "OvertureMovesDueWidget"

    public init() {}

    public var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: MovesDueProvider()) { entry in
            MovesDueWidgetView(entry: entry)
        }
        .configurationDisplayName("Moves Due")
        .description("Track your daily chess opening drills and streak.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

@main
public struct OvertureWidgetsBundle: WidgetBundle {
    public init() {}

    public var body: some Widget {
        MovesDueWidget()
    }
}
