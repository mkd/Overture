import Foundation
import Observation
import StoreKit
import UIKit

public enum OvertureProductID {
    public static let proMonthly = "com.cmcgrowth.overture.pro.monthly"
    public static let proYearly = "com.cmcgrowth.overture.pro.yearly"
    public static let credits50 = "com.cmcgrowth.overture.credits.50"

    public static let all: [String] = [proMonthly, proYearly, credits50]
}

@MainActor
@Observable
public final class StoreKitManager {
    public private(set) var products: [Product] = []
    public private(set) var loadingProducts = false
    public private(set) var purchasingProductID: String?
    public private(set) var restoring = false
    public private(set) var lastError: String?

    private var updatesTask: Task<Void, Never>?
    public var onEntitlementUpdated: (@MainActor (EffectiveEntitlement) -> Void)?

    public init() {}

    public var proMonthly: Product? {
        products.first { $0.id == OvertureProductID.proMonthly }
    }

    public var proYearly: Product? {
        products.first { $0.id == OvertureProductID.proYearly }
    }

    public var credits50: Product? {
        products.first { $0.id == OvertureProductID.credits50 }
    }

    public func startListening() {
        guard updatesTask == nil else { return }
        updatesTask = Task { [weak self] in
            for await result in Transaction.updates {
                guard let self else { return }
                await self.handle(verification: result)
            }
        }
        Task {
            await loadProducts()
        }
    }

    public func loadProducts() async {
        guard !loadingProducts else { return }
        loadingProducts = true
        defer { loadingProducts = false }
        do {
            let loaded = try await Product.products(for: OvertureProductID.all)
            self.products = loaded.sorted { $0.price < $1.price }
            self.lastError = nil
        } catch {
            self.lastError = error.localizedDescription
        }
    }

    public func purchase(_ product: Product) async -> (entitlement: EffectiveEntitlement?, creditsGranted: Int, canceled: Bool) {
        purchasingProductID = product.id
        lastError = nil
        defer { purchasingProductID = nil }

        do {
            let result = try await product.purchase()
            switch result {
            case .success(let verification):
                switch verification {
                case .verified(let transaction):
                    guard await OvertureAPIClient.shared.hasStoredSession() else {
                        lastError = "Please sign in first to attach your purchase to your Overture account."
                        return (nil, 0, false)
                    }
                    let res = try await OvertureAPIClient.shared.verifyAppleTransactions([verification.jwsRepresentation])
                    await transaction.finish()
                    onEntitlementUpdated?(res.entitlement)
                    return (res.entitlement, res.creditsGranted, false)
                case .unverified(_, let verificationError):
                    lastError = "Apple could not verify this purchase: \(verificationError.localizedDescription)"
                    return (nil, 0, false)
                }
            case .pending:
                lastError = "Purchase is pending approval."
                return (nil, 0, false)
            case .userCancelled:
                return (nil, 0, true)
            @unknown default:
                return (nil, 0, false)
            }
        } catch {
            lastError = error.localizedDescription
            return (nil, 0, false)
        }
    }

    public func restorePurchases() async -> EffectiveEntitlement? {
        restoring = true
        lastError = nil
        defer { restoring = false }

        do {
            try await AppStore.sync()
            var jwsTokens: [String] = []
            for await verification in Transaction.currentEntitlements {
                if case .verified(_) = verification {
                    jwsTokens.append(verification.jwsRepresentation)
                }
            }
            guard !jwsTokens.isEmpty else {
                return nil
            }
            guard await OvertureAPIClient.shared.hasStoredSession() else {
                lastError = "Sign in to restore App Store purchases to your account."
                return nil
            }
            let res = try await OvertureAPIClient.shared.verifyAppleTransactions(jwsTokens)
            onEntitlementUpdated?(res.entitlement)
            return res.entitlement
        } catch {
            lastError = error.localizedDescription
            return nil
        }
    }

    public func openManageSubscriptions() async {
        guard let scene = UIApplication.shared.connectedScenes
            .compactMap({ $0 as? UIWindowScene })
            .first else { return }
        try? await AppStore.showManageSubscriptions(in: scene)
    }

    private func handle(verification: VerificationResult<Transaction>) async {
        guard case .verified(let transaction) = verification else { return }
        guard await OvertureAPIClient.shared.hasStoredSession() else { return }
        do {
            let res = try await OvertureAPIClient.shared.verifyAppleTransactions([verification.jwsRepresentation])
            await transaction.finish()
            onEntitlementUpdated?(res.entitlement)
        } catch {
            // Keep transaction unfinished so StoreKit retries on next launch/session
        }
    }
}
