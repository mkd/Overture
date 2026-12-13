import SwiftData
import SwiftUI

@main
struct OvertureApp: App {
    @State private var appState = AppState()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(appState)
                .modelContainer(appState.offlineStore.container)
                .onOpenURL { url in
                    appState.handleDeepLink(url)
                }
        }
    }
}

struct RootView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.colorScheme) private var systemScheme

    var body: some View {
        let palette = OverturePalette.forTheme(appState.themePref, systemScheme: systemScheme)

        ZStack {
            palette.canvas.ignoresSafeArea()

            switch appState.authPhase {
            case .checking:
                VStack(spacing: 14) {
                    Text("Overture")
                        .font(OvertureTypography.display(40))
                        .foregroundStyle(palette.textPrimary)
                    ProgressView()
                        .tint(palette.accent)
                }
            case .signedOut:
                AuthView()
            case .guestBoard, .authenticated:
                MainShellView()
            }

            if let toast = appState.toast {
                VStack {
                    ToastBannerView(toast: toast)
                        .padding(.top, 12)
                        .padding(.horizontal, 16)
                    Spacer()
                }
                .transition(.move(edge: .top).combined(with: .opacity))
                .zIndex(50)
            }
        }
        .environment(\.overturePalette, palette)
        .preferredColorScheme(appState.themePref.isDark.map { $0 ? .dark : .light })
        .task {
            await appState.bootstrap()
        }
        .alert(
            "Account Deleted",
            isPresented: Binding(
                get: { appState.deletedBannerGuidance != nil },
                set: { if !$0 { appState.deletedBannerGuidance = nil } }
            )
        ) {
            if let appleUrlStr = appState.deletedBannerGuidance?.first(where: { $0.manageUrl != nil })?.manageUrl,
               let url = URL(string: appleUrlStr) {
                Link("Manage Apple Subscriptions", destination: url)
            }
            Button("OK", role: .cancel) {
                appState.deletedBannerGuidance = nil
            }
        } message: {
            Text(
                appState.deletedBannerGuidance?.map(\.message).joined(separator: "\n\n")
                ?? "Your Overture account and study history have been removed."
            )
        }
    }
}

private struct ToastBannerView: View {
    let toast: ToastMessage
    @Environment(\.overturePalette) private var palette

    var body: some View {
        let dotColor: Color = {
            switch toast.tone {
            case .brass: return palette.accent
            case .sage: return palette.sage
            case .crimson: return palette.crimson
            }
        }()

        HStack(spacing: 10) {
            Circle()
                .fill(dotColor)
                .frame(width: 8, height: 8)
            Text(toast.text)
                .font(.footnote.weight(.medium))
                .foregroundStyle(palette.textPrimary)
                .lineLimit(2)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .overtureGlass(in: Capsule())
        .shadow(color: .black.opacity(0.28), radius: 12, y: 6)
    }
}
