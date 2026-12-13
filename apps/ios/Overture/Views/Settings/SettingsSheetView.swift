import PhotosUI
import StoreKit
import SwiftUI
import UIKit
import OvertureCore

public struct SettingsSheetView: View {
    @Environment(AppState.self) private var appState
    @Environment(\.overturePalette) private var palette
    @Environment(\.dismiss) private var dismiss

    @State private var tab: SettingsTab

    // Profile
    @State private var displayNameDraft = ""
    @State private var sessionMinutes: SessionDurationMinutes = .ten
    @State private var selectedPhotoItem: PhotosPickerItem?
    @State private var uploadingAvatar = false
    @State private var savingName = false

    // Security
    @State private var currentPassword = ""
    @State private var newPassword = ""
    @State private var savingPassword = false
    @State private var deleteConfirmText = ""
    @State private var deletingAccount = false

    // Billing
    @State private var billingStatus: BillingStatusResponse?
    @State private var loadingBilling = false

    public init(initialTab: SettingsTab = .profile) {
        _tab = State(initialValue: initialTab)
    }

    public var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                Picker("Settings Section", selection: $tab) {
                    ForEach(SettingsTab.allCases) { item in
                        Text(item.title).tag(item)
                    }
                }
                .pickerStyle(.segmented)
                .padding(.horizontal, 16)
                .padding(.vertical, 10)

                ScrollView {
                    VStack(alignment: .leading, spacing: 18) {
                        switch tab {
                        case .profile: profileTab
                        case .security: securityTab
                        case .themes: themesTab
                        case .subscription: subscriptionTab
                        }
                    }
                    .padding(18)
                }
            }
            .background(palette.canvas.ignoresSafeArea())
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
            .onAppear {
                displayNameDraft = appState.user?.displayName ?? ""
                sessionMinutes = appState.user?.sessionMinutes ?? .ten
            }
            .task(id: tab == .subscription) {
                if tab == .subscription {
                    async let statusTask: () = loadBillingStatus()
                    if appState.storeKit.products.isEmpty {
                        await appState.storeKit.loadProducts()
                    }
                    await statusTask
                }
            }
            .onChange(of: selectedPhotoItem) { _, item in
                guard let item else { return }
                Task { await uploadPickedPhoto(item) }
            }
        }
    }

    // MARK: - Profile Tab

    private var profileTab: some View {
        VStack(alignment: .leading, spacing: 16) {
            if let user = appState.user {
                HStack(spacing: 14) {
                    AvatarView(displayName: user.displayName, avatarUrl: user.avatarUrl, size: 60)

                    VStack(alignment: .leading, spacing: 4) {
                        Text(user.displayName)
                            .font(.headline)
                            .foregroundStyle(palette.textPrimary)
                        Text(user.email)
                            .font(.caption)
                            .foregroundStyle(palette.textSecondary)

                        HStack(spacing: 10) {
                            let isUploading = uploadingAvatar
                            let accentColor = palette.accent
                            PhotosPicker(selection: $selectedPhotoItem, matching: .images) {
                                Text(isUploading ? "Uploading…" : "Change Photo")
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(accentColor)
                            }
                            .disabled(uploadingAvatar)

                            if user.avatarUrl != nil {
                                Button("Remove") {
                                    Task { await removeAvatar() }
                                }
                                .font(.caption.weight(.medium))
                                .foregroundStyle(palette.crimson)
                            }
                        }
                    }
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(palette.elevated, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(palette.hairline, lineWidth: 1))

                VStack(alignment: .leading, spacing: 10) {
                    Text("Display Name")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(palette.textSecondary)
                    HStack(spacing: 8) {
                        TextField("Your name", text: $displayNameDraft)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 10)
                            .background(palette.secondary, in: RoundedRectangle(cornerRadius: 10))
                            .foregroundStyle(palette.textPrimary)

                        Button("Save") {
                            Task { await saveDisplayName() }
                        }
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(palette.accentForeground)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 10)
                        .background(palette.accent, in: RoundedRectangle(cornerRadius: 10))
                        .disabled(savingName || displayNameDraft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
                .padding(14)
                .background(palette.elevated, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(palette.hairline, lineWidth: 1))

                VStack(alignment: .leading, spacing: 10) {
                    Text("Default Practice Length")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(palette.textSecondary)

                    HStack(spacing: 8) {
                        ForEach(SessionDurationMinutes.allCases, id: \.self) { mins in
                            let selected = sessionMinutes == mins
                            Button {
                                sessionMinutes = mins
                                Task {
                                    _ = try? await OvertureAPIClient.shared.updateAccount(preferredSessionMinutes: mins.rawValue)
                                    await appState.refreshAccountOnly()
                                }
                            } label: {
                                Text(mins.label)
                                    .font(.caption.weight(.semibold))
                                    .frame(maxWidth: .infinity)
                                    .padding(.vertical, 9)
                                    .foregroundStyle(selected ? palette.accentForeground : palette.textPrimary)
                                    .background(selected ? palette.accent : palette.secondary, in: Capsule())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                .padding(14)
                .background(palette.elevated, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(palette.hairline, lineWidth: 1))

                Button {
                    dismiss()
                    Task { await appState.signOut() }
                } label: {
                    Text("Sign Out")
                        .font(.subheadline.weight(.semibold))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 12)
                        .foregroundStyle(palette.crimson)
                        .background(palette.crimsonSoft, in: RoundedRectangle(cornerRadius: 12))
                }
                .buttonStyle(.plain)
            }
        }
    }

    // MARK: - Security Tab

    private var securityTab: some View {
        let hasPassword = appState.user?.hasPassword ?? true
        return VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 12) {
                Text(hasPassword ? "Change Password" : "Set Account Password")
                    .font(.headline)
                    .foregroundStyle(palette.textPrimary)

                if hasPassword {
                    SecureField("Current password", text: $currentPassword)
                        .padding(12)
                        .background(palette.secondary, in: RoundedRectangle(cornerRadius: 10))
                        .foregroundStyle(palette.textPrimary)
                }

                SecureField("New password (8+ characters)", text: $newPassword)
                    .padding(12)
                    .background(palette.secondary, in: RoundedRectangle(cornerRadius: 10))
                    .foregroundStyle(palette.textPrimary)

                Button {
                    Task { await submitPasswordChange() }
                } label: {
                    Text(savingPassword ? "Updating…" : (hasPassword ? "Update Password" : "Save Password"))
                        .font(.subheadline.weight(.semibold))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 11)
                        .foregroundStyle(palette.accentForeground)
                        .background(palette.accent, in: RoundedRectangle(cornerRadius: 10))
                }
                .disabled(savingPassword || newPassword.count < 8)
            }
            .padding(14)
            .background(palette.elevated, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(palette.hairline, lineWidth: 1))

            // Account Deletion (App Store Guideline 5.1.1(v))
            VStack(alignment: .leading, spacing: 10) {
                Text("Delete Account")
                    .font(.headline)
                    .foregroundStyle(palette.crimson)

                Text("Permanently removes your repertoires, notes, review history, and credentials. Type DELETE to confirm.")
                    .font(.footnote)
                    .foregroundStyle(palette.textSecondary)

                TextField("Type DELETE", text: $deleteConfirmText)
                    .textInputAutocapitalization(.characters)
                    .autocorrectionDisabled()
                    .padding(12)
                    .background(palette.secondary, in: RoundedRectangle(cornerRadius: 10))
                    .foregroundStyle(palette.textPrimary)

                Button {
                    Task { await deleteAccount() }
                } label: {
                    Text(deletingAccount ? "Deleting…" : "Permanently Delete Account")
                        .font(.subheadline.weight(.semibold))
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 12)
                        .foregroundStyle(.white)
                        .background(palette.crimson, in: RoundedRectangle(cornerRadius: 10))
                }
                .disabled(deletingAccount || deleteConfirmText.trimmingCharacters(in: .whitespacesAndNewlines) != "DELETE")
            }
            .padding(14)
            .background(palette.crimsonSoft, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(palette.crimson.opacity(0.3), lineWidth: 1))
        }
    }

    // MARK: - Themes, Boards, Pieces & Sensory Feedback Tab

    private var themesTab: some View {
        @Bindable var feedback = FeedbackEngine.shared
        return VStack(alignment: .leading, spacing: 18) {
            // App Theme (7 themes)
            VStack(alignment: .leading, spacing: 10) {
                Text("App Theme")
                    .font(.headline)
                    .foregroundStyle(palette.textPrimary)

                LazyVGrid(columns: [GridItem(.adaptive(minimum: 98), spacing: 8)], spacing: 8) {
                    ForEach(ThemePref.allCases) { pref in
                        let selected = appState.themePref == pref
                        let preview = OverturePalette.forTheme(pref, systemScheme: .dark)
                        Button {
                            Task { await appState.updateAppearance(theme: pref) }
                        } label: {
                            HStack(spacing: 7) {
                                Circle()
                                    .fill(preview.canvas)
                                    .overlay(
                                        Circle()
                                            .fill(preview.accent)
                                            .frame(width: 8, height: 8)
                                    )
                                    .overlay(Circle().strokeBorder(palette.strongBorder, lineWidth: 1))
                                    .frame(width: 18, height: 18)
                                Text(pref.displayName)
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(palette.textPrimary)
                                    .lineLimit(1)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 9)
                            .background(selected ? palette.accentSoft : palette.elevated, in: RoundedRectangle(cornerRadius: 10))
                            .overlay(
                                RoundedRectangle(cornerRadius: 10)
                                    .strokeBorder(selected ? palette.accent : palette.hairline, lineWidth: selected ? 1.5 : 1)
                            )
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            // Board Surface (7 presets)
            VStack(alignment: .leading, spacing: 10) {
                Text("Board Surface")
                    .font(.headline)
                    .foregroundStyle(palette.textPrimary)

                LazyVGrid(columns: [GridItem(.adaptive(minimum: 98), spacing: 8)], spacing: 8) {
                    ForEach(BoardPreset.allCases) { preset in
                        let selected = appState.boardPreset == preset
                        Button {
                            Task { await appState.updateAppearance(board: preset) }
                        } label: {
                            HStack(spacing: 8) {
                                VStack(spacing: 0) {
                                    HStack(spacing: 0) {
                                        preset.lightSquare.frame(width: 9, height: 9)
                                        preset.darkSquare.frame(width: 9, height: 9)
                                    }
                                    HStack(spacing: 0) {
                                        preset.darkSquare.frame(width: 9, height: 9)
                                        preset.lightSquare.frame(width: 9, height: 9)
                                    }
                                }
                                .clipShape(RoundedRectangle(cornerRadius: 3))

                                Text(preset.displayName)
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(palette.textPrimary)
                                    .lineLimit(1)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 9)
                            .background(selected ? palette.accentSoft : palette.elevated, in: RoundedRectangle(cornerRadius: 10))
                            .overlay(
                                RoundedRectangle(cornerRadius: 10)
                                    .strokeBorder(selected ? palette.accent : palette.hairline, lineWidth: selected ? 1.5 : 1)
                            )
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            // Piece Style (4 styles)
            VStack(alignment: .leading, spacing: 10) {
                Text("Piece Style")
                    .font(.headline)
                    .foregroundStyle(palette.textPrimary)

                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 4), spacing: 8) {
                    ForEach(PieceStyle.allCases) { style in
                        let selected = appState.pieceStyle == style
                        Button {
                            Task { await appState.updateAppearance(pieces: style) }
                        } label: {
                            VStack(spacing: 4) {
                                ChessPieceView(piece: Piece(side: .white, type: .knight), pieceStyle: style)
                                    .frame(width: 34, height: 34)
                                Text(style.displayName)
                                    .font(.caption2.weight(.semibold))
                                    .foregroundStyle(palette.textPrimary)
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 10)
                            .background(selected ? palette.accentSoft : palette.elevated, in: RoundedRectangle(cornerRadius: 12))
                            .overlay(
                                RoundedRectangle(cornerRadius: 12)
                                    .strokeBorder(selected ? palette.accent : palette.hairline, lineWidth: selected ? 1.5 : 1)
                            )
                        }
                        .buttonStyle(.plain)
                    }
                }
            }

            // Audio & Haptics
            VStack(spacing: 12) {
                Toggle("Board Sounds", isOn: $feedback.soundEnabled)
                    .tint(palette.accent)
                Divider().overlay(palette.hairline)
                Toggle("Tactile Haptics", isOn: $feedback.hapticsEnabled)
                    .tint(palette.accent)
            }
            .font(.subheadline.weight(.medium))
            .foregroundStyle(palette.textPrimary)
            .padding(14)
            .background(palette.elevated, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(palette.hairline, lineWidth: 1))
        }
    }

    // MARK: - Netflix-Minimalist Subscription Tab (StoreKit 2)

    private var subscriptionTab: some View {
        let ent = billingStatus?.entitlement ?? appState.entitlement
        return VStack(alignment: .leading, spacing: 16) {
            if ent?.isLifetime == true {
                // Single minimal clean card for Lifetime Pro (claudiomkd@gmail.com)
                VStack(alignment: .leading, spacing: 10) {
                    HStack {
                        Label("Lifetime Pro", systemImage: "crown.fill")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(palette.accent)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 5)
                            .background(palette.accentSoft, in: Capsule())
                        Spacer()
                        Text("Active")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.sage)
                    }

                    Text("Unlimited repertoires and deep Hyperion analysis up to depth 48 are included forever for \(appState.user?.email ?? "").")
                        .font(.subheadline)
                        .foregroundStyle(palette.textSecondary)
                        .lineSpacing(4)
                }
                .padding(18)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(palette.elevated, in: RoundedRectangle(cornerRadius: 16))
                .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(palette.accent.opacity(0.45), lineWidth: 1))
            } else if ent?.isPro == true {
                VStack(alignment: .leading, spacing: 12) {
                    HStack {
                        Label("Overture Pro", systemImage: "crown.fill")
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(palette.accent)
                        Spacer()
                        Text(ent?.status.capitalized ?? "Active")
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.sage)
                    }

                    if let end = ent?.currentPeriodEnd {
                        Text("Renews on \(formattedDate(end))")
                            .font(.subheadline)
                            .foregroundStyle(palette.textPrimary)
                    }
                    if let source = ent?.source {
                        Text("Managed via \(source == "apple" ? "Apple App Store" : "Web Billing")")
                            .font(.caption)
                            .foregroundStyle(palette.textSecondary)
                    }
                    if let credits = ent?.creditsBalance, credits > 0 {
                        Text("\(credits) Analysis Credits remaining")
                            .font(.caption.weight(.medium))
                            .foregroundStyle(palette.accent)
                    }

                    if ent?.source == "apple" {
                        Button("Manage Subscription") {
                            Task { await appState.storeKit.openManageSubscriptions() }
                        }
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(palette.textPrimary)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 9)
                        .background(palette.secondary, in: Capsule())
                    }
                }
                .padding(18)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(palette.elevated, in: RoundedRectangle(cornerRadius: 16))
                .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(palette.hairline, lineWidth: 1))

                creditsPackCard
            } else {
                // Free User Clean Upgrade Card
                VStack(alignment: .leading, spacing: 12) {
                    HStack {
                        Text("Free Plan")
                            .font(.headline)
                            .foregroundStyle(palette.textPrimary)
                        Spacer()
                        if let credits = ent?.creditsBalance, credits > 0 {
                            Text("\(credits) credits")
                                .font(OvertureTypography.mono(12, weight: .semibold))
                                .foregroundStyle(palette.accent)
                        }
                    }
                    Text("Includes 2 repertoires (300 moves), full daily practice drills, Opening Book, and 10 quick Hyperion checks/day (Depth 20).")
                        .font(.caption)
                        .foregroundStyle(palette.textSecondary)
                }
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(palette.elevated, in: RoundedRectangle(cornerRadius: 16))
                .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(palette.hairline, lineWidth: 1))

                // Pro Upgrade
                VStack(alignment: .leading, spacing: 12) {
                    Text("Overture Pro")
                        .font(OvertureTypography.display(24))
                        .foregroundStyle(palette.textPrimary)

                    VStack(alignment: .leading, spacing: 6) {
                        Label("Unlimited repertoires, chapters & moves", systemImage: "checkmark")
                        Label("Deep Hyperion analysis up to Depth 40", systemImage: "checkmark")
                        Label("Seamless Web, iPhone & iPad sync", systemImage: "checkmark")
                    }
                    .font(.caption)
                    .foregroundStyle(palette.textSecondary)

                    HStack(spacing: 10) {
                        purchaseButton(
                            product: appState.storeKit.proMonthly,
                            fallbackTitle: "Monthly · €1.99",
                            productID: OvertureProductID.proMonthly,
                            emphasized: false
                        )
                        purchaseButton(
                            product: appState.storeKit.proYearly,
                            fallbackTitle: "Yearly · €19.99",
                            productID: OvertureProductID.proYearly,
                            emphasized: true
                        )
                    }
                }
                .padding(18)
                .background(palette.elevated, in: RoundedRectangle(cornerRadius: 16))
                .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(palette.accent.opacity(0.45), lineWidth: 1))

                creditsPackCard

                Button {
                    Task { await handleRestorePurchases() }
                } label: {
                    Text(appState.storeKit.restoring ? "Restoring…" : "Restore App Store Purchases")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(palette.textSecondary)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 8)
                }
                .disabled(appState.storeKit.restoring)
            }

            if ent?.isLifetime != true {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Payment is charged to your Apple Account at confirmation of purchase. Subscriptions automatically renew unless canceled at least 24 hours before the end of the current period. Manage or cancel anytime in App Store Account Settings.")
                        .font(.caption2)
                        .foregroundStyle(palette.textSecondary)
                        .lineSpacing(3)

                    HStack(spacing: 16) {
                        Link("Terms of Use", destination: URL(string: "https://cmc-growth.com/overture/terms")!)
                            .font(.caption2.weight(.medium))
                            .foregroundStyle(palette.accent)
                        Link("Privacy Policy", destination: URL(string: "https://cmc-growth.com/overture/privacy")!)
                            .font(.caption2.weight(.medium))
                            .foregroundStyle(palette.accent)
                    }
                }
                .padding(.top, 4)
            }

            if let err = appState.storeKit.lastError {
                Text(err)
                    .font(.caption)
                    .foregroundStyle(palette.crimson)
            }
        }
    }

    private var creditsPackCard: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text("50 Analysis Credits")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(palette.textPrimary)
                    Text("One-time · Never expires · Depth 44 & 48")
                        .font(.caption)
                        .foregroundStyle(palette.textSecondary)
                }
                Spacer()
                purchaseButton(
                    product: appState.storeKit.credits50,
                    fallbackTitle: "€0.99",
                    productID: OvertureProductID.credits50,
                    emphasized: false
                )
                .frame(width: 110)
            }
        }
        .padding(14)
        .background(palette.elevated, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(palette.hairline, lineWidth: 1))
    }

    private func purchaseButton(
        product: Product?,
        fallbackTitle: String,
        productID: String,
        emphasized: Bool
    ) -> some View {
        let busy = appState.storeKit.purchasingProductID == productID
        let label = product.map { "\($0.displayPrice)" }
            .map { price in
                productID == OvertureProductID.proYearly
                ? "Yearly · \(price)"
                : (productID == OvertureProductID.proMonthly ? "Monthly · \(price)" : price)
            } ?? fallbackTitle

        return Button {
            Task {
                var target = product
                if target == nil {
                    await appState.storeKit.loadProducts()
                    target = appState.storeKit.products.first { $0.id == productID }
                }
                guard let resolved = target else {
                    appState.showToast("StoreKit products are unavailable right now.", tone: .brass)
                    return
                }
                let res = await appState.storeKit.purchase(resolved)
                if res.entitlement != nil || res.creditsGranted > 0 {
                    await appState.refreshAccountOnly()
                    await loadBillingStatus()
                    appState.showToast(
                        res.creditsGranted > 0 ? "Added \(res.creditsGranted) Analysis Credits." : "Overture Pro activated.",
                        tone: .sage
                    )
                }
            }
        } label: {
            HStack {
                if busy {
                    ProgressView().scaleEffect(0.75)
                } else {
                    Text(label)
                        .font(.caption.weight(.semibold))
                }
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 11)
            .foregroundStyle(emphasized ? palette.accentForeground : palette.textPrimary)
            .background(emphasized ? palette.accent : palette.secondary, in: RoundedRectangle(cornerRadius: 10))
        }
        .buttonStyle(.plain)
        .disabled(busy)
    }

    // MARK: - Actions

    private func loadBillingStatus() async {
        loadingBilling = true
        defer { loadingBilling = false }
        billingStatus = try? await OvertureAPIClient.shared.getBillingStatus()
    }

    private func handleRestorePurchases() async {
        if let ent = await appState.storeKit.restorePurchases() {
            appState.entitlement = ent
            await loadBillingStatus()
            appState.showToast("Purchases restored.", tone: .sage)
        } else if appState.storeKit.lastError == nil {
            appState.showToast("No active App Store purchases found.", tone: .brass)
        }
    }

    private func saveDisplayName() async {
        let trimmed = displayNameDraft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        savingName = true
        defer { savingName = false }
        do {
            _ = try await OvertureAPIClient.shared.updateAccount(displayName: trimmed)
            await appState.refreshAccountOnly()
            appState.showToast("Name updated.", tone: .sage)
        } catch {
            appState.showToast(error.localizedDescription, tone: .crimson)
        }
    }

    private func uploadPickedPhoto(_ item: PhotosPickerItem) async {
        uploadingAvatar = true
        defer {
            uploadingAvatar = false
            selectedPhotoItem = nil
        }
        do {
            guard let data = try await item.loadTransferable(type: Data.self),
                  let image = UIImage(data: data),
                  let jpeg = resizeToAvatarJpeg(image) else {
                appState.showToast("Could not process image.", tone: .crimson)
                return
            }
            let dataUrl = "data:image/jpeg;base64,\(jpeg.base64EncodedString())"
            _ = try await OvertureAPIClient.shared.uploadAvatar(dataUrl: dataUrl)
            await appState.refreshAccountOnly()
            appState.showToast("Profile photo updated.", tone: .sage)
        } catch {
            appState.showToast(error.localizedDescription, tone: .crimson)
        }
    }

    private func resizeToAvatarJpeg(_ image: UIImage) -> Data? {
        let maxSide: CGFloat = 360
        let scale = min(maxSide / max(1, image.size.width), maxSide / max(1, image.size.height), 1.0)
        let targetSize = CGSize(width: floor(image.size.width * scale), height: floor(image.size.height * scale))
        let renderer = UIGraphicsImageRenderer(size: targetSize)
        let resized = renderer.image { _ in
            image.draw(in: CGRect(origin: .zero, size: targetSize))
        }
        var quality: CGFloat = 0.82
        while quality >= 0.3 {
            if let data = resized.jpegData(compressionQuality: quality), data.count <= 450_000 {
                return data
            }
            quality -= 0.15
        }
        return resized.jpegData(compressionQuality: 0.3)
    }

    private func removeAvatar() async {
        uploadingAvatar = true
        defer { uploadingAvatar = false }
        do {
            _ = try await OvertureAPIClient.shared.deleteAvatar()
            await appState.refreshAccountOnly()
            appState.showToast("Photo removed.", tone: .brass)
        } catch {
            appState.showToast(error.localizedDescription, tone: .crimson)
        }
    }

    private func submitPasswordChange() async {
        savingPassword = true
        defer { savingPassword = false }
        do {
            let hasPass = appState.user?.hasPassword ?? true
            try await OvertureAPIClient.shared.changePassword(
                currentPassword: hasPass ? currentPassword : nil,
                newPassword: newPassword
            )
            currentPassword = ""
            newPassword = ""
            await appState.refreshAccountOnly()
            appState.showToast("Password updated.", tone: .sage)
        } catch {
            appState.showToast(error.localizedDescription, tone: .crimson)
        }
    }

    private func deleteAccount() async {
        deletingAccount = true
        defer { deletingAccount = false }
        do {
            let res = try await OvertureAPIClient.shared.deleteAccount()
            appState.handleDeletedAccount(res)
        } catch {
            appState.showToast(error.localizedDescription, tone: .crimson)
        }
    }

    private func formattedDate(_ iso: String) -> String {
        if let date = FSRSDateCoding.parse(iso) {
            return date.formatted(date: .abbreviated, time: .omitted)
        }
        return String(iso.prefix(10))
    }
}
