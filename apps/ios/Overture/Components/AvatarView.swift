import SwiftUI

public struct AvatarView: View {
    public let displayName: String?
    public let avatarUrl: String?
    public var size: CGFloat = 30

    @Environment(\.overturePalette) private var palette
    @State private var resolvedURL: URL?

    public init(displayName: String?, avatarUrl: String?, size: CGFloat = 30) {
        self.displayName = displayName
        self.avatarUrl = avatarUrl
        self.size = size
    }

    private var initials: String {
        let trimmed = (displayName ?? "O").trimmingCharacters(in: .whitespacesAndNewlines)
        return String(trimmed.prefix(2)).uppercased()
    }

    public var body: some View {
        Group {
            if let url = resolvedURL {
                AsyncImage(url: url) { phase in
                    switch phase {
                    case .success(let image):
                        image
                            .resizable()
                            .scaledToFill()
                    default:
                        initialsView
                    }
                }
            } else {
                initialsView
            }
        }
        .frame(width: size, height: size)
        .clipShape(Circle())
        .overlay(
            Circle()
                .strokeBorder(palette.strongBorder, lineWidth: 1)
        )
        .task(id: avatarUrl) {
            resolvedURL = await OvertureAPIClient.shared.resolvePublicURL(avatarUrl)
        }
    }

    private var initialsView: some View {
        ZStack {
            palette.accentSoft
            Text(initials.isEmpty ? "O" : initials)
                .font(.system(size: size * 0.4, weight: .semibold))
                .foregroundStyle(palette.accent)
        }
    }
}
