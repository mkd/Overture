import AuthenticationServices
import SwiftUI

public struct AuthView: View {
    private enum Mode: String, CaseIterable {
        case signIn = "Sign In"
        case signUp = "Create Account"
        case reset = "Reset Password"
    }

    @Environment(AppState.self) private var appState
    @Environment(\.overturePalette) private var palette
    @Environment(\.colorScheme) private var colorScheme

    @State private var mode: Mode = .signIn
    @State private var email = ""
    @State private var password = ""
    @State private var displayName = ""
    @State private var resetCode = ""
    @State private var newPassword = ""
    @State private var codeRequested = false

    @State private var busy = false
    @State private var errorMessage: String?

    public init() {}

    public var body: some View {
        ScrollView {
            VStack(spacing: 24) {
                // Hero Header
                VStack(spacing: 10) {
                    HStack(spacing: 10) {
                        Text("Overture")
                            .font(OvertureTypography.display(42))
                            .foregroundStyle(palette.textPrimary)
                        HyperionBadgeView(version: appState.health?.hyperion.version ?? "Hyperion", compact: true)
                    }

                    Text("Quiet mastery for your opening repertoire.")
                        .font(.subheadline)
                        .foregroundStyle(palette.textSecondary)
                        .multilineTextAlignment(.center)
                }
                .padding(.top, 24)

                // Auth Card
                VStack(spacing: 16) {
                    // SSO Buttons (Sign in with Apple first per App Store Guideline 4.8)
                    VStack(spacing: 10) {
                        SignInWithAppleButton(.signIn) { request in
                            request.requestedScopes = [.fullName, .email]
                        } onCompletion: { result in
                            Task { await handleAppleResult(result) }
                        }
                        .signInWithAppleButtonStyle(palette.isDark ? .white : .black)
                        .frame(height: 48)
                        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                        .disabled(busy)

                        Button {
                            Task { await handleGoogleSignIn() }
                        } label: {
                            HStack(spacing: 8) {
                                Image(systemName: "g.circle.fill")
                                    .font(.system(size: 18))
                                Text("Continue with Google")
                                    .font(.subheadline.weight(.semibold))
                            }
                            .frame(maxWidth: .infinity)
                            .frame(height: 48)
                            .foregroundStyle(palette.textPrimary)
                            .background(palette.secondary, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                            .overlay(
                                RoundedRectangle(cornerRadius: 12, style: .continuous)
                                    .strokeBorder(palette.hairline, lineWidth: 1)
                            )
                        }
                        .buttonStyle(.plain)
                        .disabled(busy)
                    }

                    HStack(spacing: 12) {
                        Rectangle().fill(palette.hairline).frame(height: 1)
                        Text("or")
                            .font(.caption.weight(.medium))
                            .foregroundStyle(palette.textSecondary)
                        Rectangle().fill(palette.hairline).frame(height: 1)
                    }

                    // Mode Switcher
                    if mode != .reset {
                        Picker("Authentication Mode", selection: $mode) {
                            Text("Sign In").tag(Mode.signIn)
                            Text("Create Account").tag(Mode.signUp)
                        }
                        .pickerStyle(.segmented)
                    }

                    if let errorMessage {
                        Text(errorMessage)
                            .font(.footnote)
                            .foregroundStyle(palette.crimson)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(10)
                            .background(palette.crimsonSoft, in: RoundedRectangle(cornerRadius: 10))
                    }

                    VStack(spacing: 12) {
                        if mode == .signUp {
                            styledField(title: "Display name", text: $displayName, keyboard: .default)
                        }

                        styledField(title: "Email address", text: $email, keyboard: .emailAddress)

                        if mode != .reset {
                            styledSecureField(title: "Password (8+ characters)", text: $password)
                        } else {
                            if codeRequested {
                                styledField(title: "6-digit code from email", text: $resetCode, keyboard: .numberPad)
                                styledSecureField(title: "New password (8+ characters)", text: $newPassword)
                            }
                        }
                    }

                    Button {
                        Task { await submitEmailForm() }
                    } label: {
                        HStack {
                            if busy {
                                ProgressView()
                                    .tint(palette.accentForeground)
                                    .scaleEffect(0.85)
                            }
                            Text(primaryButtonTitle)
                                .font(.subheadline.weight(.semibold))
                        }
                        .frame(maxWidth: .infinity)
                        .frame(height: 46)
                        .foregroundStyle(palette.accentForeground)
                        .background(palette.accent, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .disabled(busy)

                    HStack {
                        if mode == .reset {
                            Button("Back to Sign In") {
                                mode = .signIn
                                errorMessage = nil
                                codeRequested = false
                            }
                            .font(.footnote.weight(.medium))
                            .foregroundStyle(palette.accent)
                        } else {
                            Button("Forgot password?") {
                                mode = .reset
                                errorMessage = nil
                            }
                            .font(.footnote.weight(.medium))
                            .foregroundStyle(palette.textSecondary)
                        }
                        Spacer()
                    }
                }
                .padding(20)
                .background(palette.elevated, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                .overlay(
                    RoundedRectangle(cornerRadius: 18, style: .continuous)
                        .strokeBorder(palette.hairline, lineWidth: 1)
                )
                .frame(maxWidth: 460)

                // Guest Exploration
                Button {
                    appState.enterGuestBoard()
                } label: {
                    Label("Explore Opening Board without Signing In", systemImage: "checkerboard.rectangle")
                        .font(.subheadline.weight(.medium))
                        .foregroundStyle(palette.accent)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 10)
                        .background(palette.accentSoft, in: Capsule())
                }
                .buttonStyle(.plain)

                Spacer(minLength: 24)
            }
            .padding(.horizontal, 20)
        }
        .background(palette.canvas.ignoresSafeArea())
    }

    private var primaryButtonTitle: String {
        switch mode {
        case .signIn: return "Sign In"
        case .signUp: return "Create Account"
        case .reset: return codeRequested ? "Reset Password" : "Send Reset Code"
        }
    }

    @ViewBuilder
    private func styledField(title: String, text: Binding<String>, keyboard: UIKeyboardType) -> some View {
        TextField(title, text: text)
            .textInputAutocapitalization(keyboard == .emailAddress ? .never : .words)
            .autocorrectionDisabled(keyboard == .emailAddress)
            .keyboardType(keyboard)
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .background(palette.secondary, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .strokeBorder(palette.hairline, lineWidth: 1)
            )
            .foregroundStyle(palette.textPrimary)
    }

    @ViewBuilder
    private func styledSecureField(title: String, text: Binding<String>) -> some View {
        SecureField(title, text: text)
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .background(palette.secondary, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .strokeBorder(palette.hairline, lineWidth: 1)
            )
            .foregroundStyle(palette.textPrimary)
    }

    private func handleAppleResult(_ result: Result<ASAuthorization, Error>) async {
        busy = true
        errorMessage = nil
        defer { busy = false }
        do {
            let session = try await AuthService.shared.handleAppleAuthorization(result)
            await appState.completeAuthSession(session)
        } catch AuthFlowError.canceled {
            // calm ignore
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func handleGoogleSignIn() async {
        busy = true
        errorMessage = nil
        defer { busy = false }
        do {
            let session = try await AuthService.shared.signInWithGoogle()
            await appState.completeAuthSession(session)
        } catch AuthFlowError.canceled {
            // calm ignore
        } catch {
            errorMessage = error.localizedDescription
        }
    }

    private func submitEmailForm() async {
        let trimmedEmail = email.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedEmail.isEmpty else {
            errorMessage = "Please enter your email address."
            return
        }

        busy = true
        errorMessage = nil
        defer { busy = false }

        do {
            switch mode {
            case .signIn:
                let session = try await OvertureAPIClient.shared.login(email: trimmedEmail, password: password)
                await appState.completeAuthSession(session)
            case .signUp:
                guard password.count >= 8 else {
                    errorMessage = "Password must be at least 8 characters."
                    return
                }
                let nameTrim = displayName.trimmingCharacters(in: .whitespacesAndNewlines)
                let session = try await OvertureAPIClient.shared.register(
                    email: trimmedEmail,
                    password: password,
                    displayName: nameTrim.isEmpty ? nil : nameTrim
                )
                await appState.completeAuthSession(session)
            case .reset:
                if !codeRequested {
                    let res = try await OvertureAPIClient.shared.forgotPassword(email: trimmedEmail)
                    codeRequested = true
                    appState.showToast(res.message, tone: .brass)
                } else {
                    let session = try await OvertureAPIClient.shared.resetPassword(
                        email: trimmedEmail,
                        code: resetCode.trimmingCharacters(in: .whitespacesAndNewlines),
                        newPassword: newPassword
                    )
                    await appState.completeAuthSession(session)
                }
            }
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}
