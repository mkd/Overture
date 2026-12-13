import Foundation
import Security

public struct AuthTokens: Codable, Sendable, Equatable {
    public var accessToken: String
    public var refreshToken: String

    public init(accessToken: String, refreshToken: String) {
        self.accessToken = accessToken
        self.refreshToken = refreshToken
    }
}

public protocol TokenStore: Sendable {
    func load() -> AuthTokens?
    func save(_ tokens: AuthTokens?)
}

public final class KeychainStore: TokenStore, @unchecked Sendable {
    public static let shared = KeychainStore()

    private let service = "com.cmcgrowth.overture.tokens"
    private let account = "session_tokens_v1"
    private let fallbackDefaultsKey = "overture_tokens_fallback_v1"
    private let lock = NSLock()

    private init() {}

    public func load() -> AuthTokens? {
        lock.lock()
        defer { lock.unlock() }

        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecSuccess, let data = result as? Data {
            if let decoded = try? JSONDecoder().decode(AuthTokens.self, from: data) {
                return decoded
            }
        }

        // Fallback if Keychain entitlement is unavailable in unsigned test builds
        if let raw = UserDefaults.standard.data(forKey: fallbackDefaultsKey),
           let decoded = try? JSONDecoder().decode(AuthTokens.self, from: raw) {
            return decoded
        }
        return nil
    }

    public func save(_ tokens: AuthTokens?) {
        lock.lock()
        defer { lock.unlock() }

        let baseQuery: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]

        guard let tokens else {
            SecItemDelete(baseQuery as CFDictionary)
            UserDefaults.standard.removeObject(forKey: fallbackDefaultsKey)
            return
        }

        guard let data = try? JSONEncoder().encode(tokens) else { return }

        var addQuery = baseQuery
        addQuery[kSecValueData as String] = data
        addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly

        let addStatus = SecItemAdd(addQuery as CFDictionary, nil)
        if addStatus == errSecDuplicateItem {
            let updateStatus = SecItemUpdate(
                baseQuery as CFDictionary,
                [kSecValueData as String: data] as CFDictionary
            )
            if updateStatus == errSecSuccess {
                UserDefaults.standard.removeObject(forKey: fallbackDefaultsKey)
                return
            }
        } else if addStatus == errSecSuccess {
            UserDefaults.standard.removeObject(forKey: fallbackDefaultsKey)
            return
        }

        // Fallback only when Keychain isn't writable (e.g. unsigned simulator builds)
        UserDefaults.standard.set(data, forKey: fallbackDefaultsKey)
    }
}
