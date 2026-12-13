import SwiftUI

public struct MainShellView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.overturePalette) private var palette
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass

    public init() {}

    public var body: some View {
        @Bindable var state = appState

        Group {
            if horizontalSizeClass == .regular {
                iPadShell(state: $state)
            } else {
                iPhoneShell(state: $state)
            }
        }
        .sheet(isPresented: $state.settingsPresented) {
            SettingsSheetView(initialTab: state.settingsTab)
                .environment(appState)
                .environment(\.overturePalette, palette)
        }
    }

    @ViewBuilder
    private func iPhoneShell(state: Bindable<AppState>) -> some View {
        VStack(spacing: 0) {
            topHeaderBar
                .padding(.horizontal, 14)
                .padding(.vertical, 8)

            TabView(selection: state.activeTab) {
                Tab(AppTab.build.title, systemImage: AppTab.build.systemImage, value: .build) {
                    BuildView()
                }

                Tab(AppTab.practice.title, systemImage: AppTab.practice.systemImage, value: .practice) {
                    PracticeView()
                }
                .badge(appState.totalDueMoves > 0 ? appState.totalDueMoves : 0)

                Tab(AppTab.repertoires.title, systemImage: AppTab.repertoires.systemImage, value: .repertoires) {
                    RepertoiresView()
                }
            }
            .tint(palette.accent)
        }
        .background(palette.canvas.ignoresSafeArea())
    }

    @ViewBuilder
    private func iPadShell(state: Bindable<AppState>) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: 14) {
                HStack(spacing: 8) {
                    Text("Overture")
                        .font(OvertureTypography.display(26))
                        .foregroundStyle(palette.textPrimary)
                    HyperionBadgeView(version: appState.health?.hyperion.version ?? "Hyperion", compact: true)
                }

                Spacer()

                HStack(spacing: 4) {
                    ForEach(AppTab.allCases) { tab in
                        Button {
                            appState.activeTab = tab
                        } label: {
                            HStack(spacing: 6) {
                                Image(systemName: tab.systemImage)
                                    .font(.system(size: 13, weight: .semibold))
                                Text(tab.title)
                                    .font(.subheadline.weight(.medium))
                                if tab == .practice && appState.totalDueMoves > 0 {
                                    Text("\(appState.totalDueMoves)")
                                        .font(OvertureTypography.mono(11, weight: .bold))
                                        .foregroundStyle(palette.accentForeground)
                                        .padding(.horizontal, 6)
                                        .padding(.vertical, 2)
                                        .background(palette.accent, in: Capsule())
                                }
                            }
                            .foregroundStyle(appState.activeTab == tab ? palette.textPrimary : palette.textSecondary)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 7)
                            .background(
                                appState.activeTab == tab ? palette.secondary : Color.clear,
                                in: Capsule()
                            )
                        }
                        .buttonStyle(.plain)
                    }
                }
                .padding(4)
                .overtureGlass(in: Capsule())

                Spacer()

                headerTrailingControls
            }
            .padding(.horizontal, 20)
            .padding(.vertical, 10)

            switch appState.activeTab {
            case .build:
                BuildView()
            case .practice:
                PracticeView()
            case .repertoires:
                RepertoiresView()
            }
        }
        .background(palette.canvas.ignoresSafeArea())
    }

    private var topHeaderBar: some View {
        HStack(spacing: 10) {
            Text("Overture")
                .font(OvertureTypography.display(24))
                .foregroundStyle(palette.textPrimary)

            HyperionBadgeView(version: "Hyperion", compact: true)

            Spacer()

            headerTrailingControls
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 7)
        .overtureGlass(in: Capsule())
    }

    @ViewBuilder
    private var headerTrailingControls: some View {
        HStack(spacing: 8) {
            if appState.isOffline {
                Label("Offline", systemImage: "icloud.slash")
                    .font(.caption.weight(.medium))
                    .foregroundStyle(palette.accent)
                    .padding(.horizontal, 8)
                    .padding(.vertical, 4)
                    .background(palette.accentSoft, in: Capsule())
            }

            if appState.authPhase == .guestBoard {
                Button {
                    appState.exitGuestToSignIn()
                } label: {
                    Text("Sign In")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(palette.accentForeground)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 6)
                        .background(palette.accent, in: Capsule())
                }
                .buttonStyle(.plain)
            } else {
                Button {
                    appState.openSettings(tab: .subscription)
                } label: {
                    HStack(spacing: 4) {
                        if appState.entitlement?.isLifetime == true {
                            Image(systemName: "crown.fill")
                                .font(.system(size: 10))
                            Text("Lifetime")
                        } else if appState.entitlement?.isPro == true {
                            Image(systemName: "crown.fill")
                                .font(.system(size: 10))
                            Text("Pro")
                        } else {
                            Text("Upgrade")
                        }
                    }
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(palette.accent)
                    .padding(.horizontal, 9)
                    .padding(.vertical, 5)
                    .background(palette.accentSoft, in: Capsule())
                }
                .buttonStyle(.plain)

                Button {
                    appState.openSettings(tab: .profile)
                } label: {
                    AvatarView(
                        displayName: appState.user?.displayName ?? appState.user?.email,
                        avatarUrl: appState.user?.avatarUrl,
                        size: 30
                    )
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Account & Settings")
            }
        }
    }
}
