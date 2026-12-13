import AuthenticationServices
import Foundation
import UIKit

public enum AuthFlowError: Error, LocalizedError, Sendable {
    case canceled
    case missingCredential
    case invalidCallback

    public var errorDescription: String? {
        switch self {
        case .canceled: return "Sign in was canceled."
        case .missingCredential: return "Could not read Apple sign-in credentials."
        case .invalidCallback: return "Could not complete Google sign-in."
        }
    }
}

@MainActor
private final class WebAuthPresentationProvider: NSObject, ASWebAuthenticationPresentationContextProviding {
    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        if let keyWindow = scenes.flatMap(\.windows).first(where: \.isKeyWindow) {
            return keyWindow
        }
        if let firstScene = scenes.first {
            return ASPresentationAnchor(windowScene: firstScene)
        }
        return ASPresentationAnchor()
    }
}

@MainActor
public final class AuthService {
    public static let shared = AuthService()
    private let presentationProvider = WebAuthPresentationProvider()
    private var activeWebSession: ASWebAuthenticationSession?

    private init() {}

    public func handleAppleAuthorization(_ result: Result<ASAuthorization, Error>) async throws -> AuthSessionResponse {
        let auth: ASAuthorization
        do {
            auth = try result.get()
        } catch let err as ASAuthorizationError where err.code == .canceled {
            throw AuthFlowError.canceled
        }

        guard let cred = auth.credential as? ASAuthorizationAppleIDCredential,
              let tokenData = cred.identityToken,
              let identityToken = String(data: tokenData, encoding: .utf8) else {
            throw AuthFlowError.missingCredential
        }

        var displayName: String?
        if let fullName = cred.fullName {
            let formatted = PersonNameComponentsFormatter().string(from: fullName)
                .trimmingCharacters(in: .whitespacesAndNewlines)
            if !formatted.isEmpty {
                displayName = formatted
            }
        }

        return try await OvertureAPIClient.shared.signInWithApple(
            identityToken: identityToken,
            displayName: displayName
        )
    }

    public func signInWithGoogle() async throws -> AuthSessionResponse {
        let startURL = await OvertureAPIClient.shared.googleOAuthStartURL()

        let callbackURL: URL = try await withCheckedThrowingContinuation { continuation in
            let session = ASWebAuthenticationSession(
                url: startURL,
                callbackURLScheme: "overture"
            ) { [weak self] url, error in
                Task { @MainActor [weak self] in
                    self?.activeWebSession = nil
                }
                if let err = error as? ASWebAuthenticationSessionError, err.code == .canceledLogin {
                    continuation.resume(throwing: AuthFlowError.canceled)
                    return
                }
                if let error {
                    continuation.resume(throwing: error)
                    return
                }
                guard let url else {
                    continuation.resume(throwing: AuthFlowError.invalidCallback)
                    return
                }
                continuation.resume(returning: url)
            }
            session.presentationContextProvider = presentationProvider
            session.prefersEphemeralWebBrowserSession = false
            self.activeWebSession = session
            session.start()
        }

        guard let components = URLComponents(url: callbackURL, resolvingAgainstBaseURL: false),
              let ticket = components.queryItems?.first(where: { $0.name == "ticket" })?.value,
              !ticket.isEmpty else {
            throw AuthFlowError.invalidCallback
        }

        return try await OvertureAPIClient.shared.exchangeMobileOAuth(ticket: ticket)
    }
}
