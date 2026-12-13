import Foundation
import OvertureCore

public struct APIError: Error, LocalizedError, Sendable {
    public let statusCode: Int
    public let message: String
    public let code: String?

    public init(statusCode: Int, message: String, code: String? = nil) {
        self.statusCode = statusCode
        self.message = message
        self.code = code
    }

    public var errorDescription: String? {
        message
    }
}

public enum HyperionStreamEvent: Sendable {
    case progress(HyperionAnalysisResponse)
    case result(HyperionAnalysisResponse)
}

private struct ServerErrorBody: Decodable {
    let error: String?
    let code: String?
    let status: Int?
}

public actor OvertureAPIClient {
    public static let shared = OvertureAPIClient()

    public let baseURL: URL
    private let session: URLSession
    private let tokenStore: any TokenStore
    private let decoder: JSONDecoder
    private let encoder: JSONEncoder
    private var refreshTask: Task<AuthTokens?, Never>?
    private var unauthorizedCallback: (@Sendable () -> Void)?

    public init(
        baseURL: URL? = nil,
        session: URLSession = .shared,
        tokenStore: any TokenStore = KeychainStore.shared
    ) {
        if let baseURL {
            self.baseURL = baseURL
        } else if let env = ProcessInfo.processInfo.environment["OVERTURE_API_BASE"],
                  let url = URL(string: env) {
            self.baseURL = url
        } else if let plist = Bundle.main.object(forInfoDictionaryKey: "OvertureAPIBaseURL") as? String,
                  let url = URL(string: plist) {
            self.baseURL = url
        } else {
            self.baseURL = URL(string: "https://cmc-growth.com/overture/api/v1")!
        }

        self.session = session
        self.tokenStore = tokenStore
        self.decoder = JSONDecoder()
        self.encoder = JSONEncoder()
    }

    public func setOnUnauthorized(_ handler: (@Sendable () -> Void)?) {
        self.unauthorizedCallback = handler
    }

    public func hasStoredSession() -> Bool {
        tokenStore.load() != nil
    }

    public func googleOAuthStartURL() -> URL {
        baseURL.appendingPathComponent("auth/google/start")
            .appending(queryItems: [URLQueryItem(name: "client", value: "ios")])
    }

    public func resolvePublicURL(_ relativeOrAbsolute: String?) -> URL? {
        guard let raw = relativeOrAbsolute?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
            return nil
        }
        if raw.hasPrefix("http://") || raw.hasPrefix("https://") {
            return URL(string: raw)
        }
        // Handle `/api/v1/avatars/...?v=...` relative to site root (`https://cmc-growth.com/overture`)
        let baseStr = baseURL.absoluteString
        let rootStr = baseStr.hasSuffix("/api/v1")
            ? String(baseStr.dropLast("/api/v1".count))
            : baseStr.replacingOccurrences(of: "/api/v1", with: "")
        let normalizedPath = raw.hasPrefix("/") ? raw : "/\(raw)"
        return URL(string: rootStr + normalizedPath)
    }

    // MARK: - Token Refresh & Core HTTP

    private func refreshTokens() async -> AuthTokens? {
        if let existing = refreshTask {
            return await existing.value
        }

        let task = Task<AuthTokens?, Never> {
            defer { self.clearRefreshTask() }
            guard let current = tokenStore.load() else { return nil }

            var request = makeRequest(path: "auth/refresh", method: "POST", includeAuth: false)
            request.httpBody = try? JSONSerialization.data(withJSONObject: ["refreshToken": current.refreshToken])
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")

            do {
                let (data, response) = try await session.data(for: request)
                guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
                    tokenStore.save(nil)
                    return nil
                }
                let parsed = try decoder.decode(AuthSessionResponse.self, from: data)
                let next = AuthTokens(accessToken: parsed.accessToken, refreshToken: parsed.refreshToken)
                tokenStore.save(next)
                return next
            } catch {
                return nil
            }
        }

        self.refreshTask = task
        return await task.value
    }

    private func clearRefreshTask() {
        self.refreshTask = nil
    }

    private func makeRequest(
        path: String,
        method: String = "GET",
        queryItems: [URLQueryItem] = [],
        includeAuth: Bool = true,
        timeoutInterval: TimeInterval = 30
    ) -> URLRequest {
        let trimmedPath = path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let endpointURL = baseURL.appendingPathComponent(trimmedPath)
        let finalURL: URL
        if !queryItems.isEmpty,
           var components = URLComponents(url: endpointURL, resolvingAgainstBaseURL: false) {
            components.queryItems = queryItems
            finalURL = components.url ?? endpointURL
        } else {
            finalURL = endpointURL
        }
        var request = URLRequest(url: finalURL)
        request.httpMethod = method
        request.timeoutInterval = timeoutInterval
        request.setValue("Overture-iOS/1.0", forHTTPHeaderField: "User-Agent")
        if includeAuth, let tokens = tokenStore.load() {
            request.setValue("Bearer \(tokens.accessToken)", forHTTPHeaderField: "Authorization")
        }
        return request
    }

    private func request<T: Decodable>(
        path: String,
        method: String = "GET",
        queryItems: [URLQueryItem] = [],
        bodyData: Data? = nil,
        auth: Bool = true,
        retryOn401: Bool = true,
        silent401: Bool = false,
        timeoutInterval: TimeInterval = 30
    ) async throws -> T {
        var req = makeRequest(
            path: path,
            method: method,
            queryItems: queryItems,
            includeAuth: auth,
            timeoutInterval: timeoutInterval
        )
        if let bodyData {
            req.httpBody = bodyData
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }

        let (data, response) = try await session.data(for: req)
        guard let http = response as? HTTPURLResponse else {
            throw APIError(statusCode: 0, message: "No HTTP response received.")
        }

        if http.statusCode == 401 && auth && retryOn401 {
            if await refreshTokens() != nil {
                return try await request(
                    path: path,
                    method: method,
                    queryItems: queryItems,
                    bodyData: bodyData,
                    auth: auth,
                    retryOn401: false,
                    silent401: silent401,
                    timeoutInterval: timeoutInterval
                )
            }
            tokenStore.save(nil)
            if !silent401 {
                unauthorizedCallback?()
            }
        }

        guard (200..<300).contains(http.statusCode) else {
            let errBody = try? decoder.decode(ServerErrorBody.self, from: data)
            throw APIError(
                statusCode: http.statusCode,
                message: errBody?.error ?? "Request failed (HTTP \(http.statusCode)).",
                code: errBody?.code
            )
        }

        return try decoder.decode(T.self, from: data)
    }

    private func encodeJSON<B: Encodable>(_ body: B) throws -> Data {
        try encoder.encode(body)
    }

    // MARK: - Health

    public func getHealth() async throws -> HealthResponse {
        try await request(path: "health", auth: false, retryOn401: false)
    }

    // MARK: - Auth

    public func login(email: String, password: String) async throws -> AuthSessionResponse {
        struct Payload: Encodable { let email: String; let password: String }
        let res: AuthSessionResponse = try await request(
            path: "auth/login",
            method: "POST",
            bodyData: try encodeJSON(Payload(email: email, password: password)),
            auth: false,
            retryOn401: false
        )
        tokenStore.save(AuthTokens(accessToken: res.accessToken, refreshToken: res.refreshToken))
        return res
    }

    public func register(email: String, password: String, displayName: String?) async throws -> AuthSessionResponse {
        struct Payload: Encodable { let email: String; let password: String; let displayName: String? }
        let res: AuthSessionResponse = try await request(
            path: "auth/register",
            method: "POST",
            bodyData: try encodeJSON(Payload(email: email, password: password, displayName: displayName)),
            auth: false,
            retryOn401: false
        )
        tokenStore.save(AuthTokens(accessToken: res.accessToken, refreshToken: res.refreshToken))
        return res
    }

    public func signInWithApple(identityToken: String, displayName: String?) async throws -> AuthSessionResponse {
        struct Payload: Encodable { let identityToken: String; let displayName: String? }
        let res: AuthSessionResponse = try await request(
            path: "auth/apple",
            method: "POST",
            bodyData: try encodeJSON(Payload(identityToken: identityToken, displayName: displayName)),
            auth: false,
            retryOn401: false
        )
        tokenStore.save(AuthTokens(accessToken: res.accessToken, refreshToken: res.refreshToken))
        return res
    }

    public func exchangeMobileOAuth(ticket: String) async throws -> AuthSessionResponse {
        struct Payload: Encodable { let ticket: String }
        let res: AuthSessionResponse = try await request(
            path: "auth/mobile/exchange",
            method: "POST",
            bodyData: try encodeJSON(Payload(ticket: ticket)),
            auth: false,
            retryOn401: false
        )
        tokenStore.save(AuthTokens(accessToken: res.accessToken, refreshToken: res.refreshToken))
        return res
    }

    public func forgotPassword(email: String) async throws -> ForgotPasswordResponse {
        struct Payload: Encodable { let email: String }
        return try await request(
            path: "auth/forgot-password",
            method: "POST",
            bodyData: try encodeJSON(Payload(email: email)),
            auth: false,
            retryOn401: false
        )
    }

    public func resetPassword(email: String, code: String, newPassword: String) async throws -> AuthSessionResponse {
        struct Payload: Encodable { let email: String; let code: String; let newPassword: String }
        let res: AuthSessionResponse = try await request(
            path: "auth/reset-password",
            method: "POST",
            bodyData: try encodeJSON(Payload(email: email, code: code, newPassword: newPassword)),
            auth: false,
            retryOn401: false
        )
        tokenStore.save(AuthTokens(accessToken: res.accessToken, refreshToken: res.refreshToken))
        return res
    }

    public func logout() async {
        struct Payload: Encodable { let refreshToken: String? }
        let tokens = tokenStore.load()
        defer { tokenStore.save(nil) }
        struct OkRes: Decodable { let ok: Bool }
        let _: OkRes? = try? await request(
            path: "auth/logout",
            method: "POST",
            bodyData: try? encodeJSON(Payload(refreshToken: tokens?.refreshToken)),
            auth: false,
            retryOn401: false
        )
    }

    // MARK: - Account

    public func getAccount(silent401: Bool = false, timeoutInterval: TimeInterval = 30) async throws -> AccountResponse {
        try await request(path: "account", silent401: silent401, timeoutInterval: timeoutInterval)
    }

    public func updateAccount(
        displayName: String? = nil,
        preferredSessionMinutes: Int? = nil,
        themePref: ThemePref? = nil,
        boardPreset: BoardPreset? = nil,
        pieceStyle: PieceStyle? = nil
    ) async throws -> AccountPatchResponse {
        struct Payload: Encodable {
            let displayName: String?
            let preferredSessionMinutes: Int?
            let themePref: ThemePref?
            let boardPreset: BoardPreset?
            let pieceStyle: PieceStyle?
        }
        return try await request(
            path: "account",
            method: "PATCH",
            bodyData: try encodeJSON(
                Payload(
                    displayName: displayName,
                    preferredSessionMinutes: preferredSessionMinutes,
                    themePref: themePref,
                    boardPreset: boardPreset,
                    pieceStyle: pieceStyle
                )
            )
        )
    }

    public func changePassword(currentPassword: String?, newPassword: String) async throws {
        struct Payload: Encodable { let currentPassword: String?; let newPassword: String }
        struct Res: Decodable { let ok: Bool }
        let _: Res = try await request(
            path: "account/password",
            method: "POST",
            bodyData: try encodeJSON(Payload(currentPassword: currentPassword, newPassword: newPassword))
        )
    }

    public func uploadAvatar(dataUrl: String) async throws -> PublicUser {
        struct Payload: Encodable { let dataUrl: String }
        struct Res: Decodable { let user: PublicUser }
        let res: Res = try await request(
            path: "account/avatar",
            method: "POST",
            bodyData: try encodeJSON(Payload(dataUrl: dataUrl))
        )
        return res.user
    }

    public func deleteAvatar() async throws -> PublicUser {
        struct Res: Decodable { let user: PublicUser }
        let res: Res = try await request(path: "account/avatar", method: "DELETE")
        return res.user
    }

    public func deleteAccount() async throws -> DeleteAccountResponse {
        let res: DeleteAccountResponse = try await request(path: "account", method: "DELETE")
        tokenStore.save(nil)
        return res
    }

    // MARK: - Repertoires & Sync

    public func listRepertoires() async throws -> [RepertoireSummary] {
        struct Res: Decodable { let repertoires: [RepertoireSummary] }
        let res: Res = try await request(path: "repertoires")
        return res.repertoires
    }

    public func createRepertoire(name: String, side: Side, startFen: String? = nil) async throws -> CreateRepertoireResponse {
        struct Payload: Encodable { let name: String; let side: Side; let startFen: String? }
        return try await request(
            path: "repertoires",
            method: "POST",
            bodyData: try encodeJSON(Payload(name: name, side: side, startFen: startFen))
        )
    }

    public func getRepertoire(id: String) async throws -> RepertoireDetailResponse {
        try await request(path: "repertoires/\(id)")
    }

    public func renameRepertoire(id: String, name: String) async throws {
        struct Payload: Encodable { let name: String }
        struct Res: Decodable { let repertoire: RepertoireHeader }
        let _: Res = try await request(
            path: "repertoires/\(id)",
            method: "PATCH",
            bodyData: try encodeJSON(Payload(name: name))
        )
    }

    public func deleteRepertoire(id: String) async throws {
        struct Res: Decodable { let ok: Bool }
        let _: Res = try await request(path: "repertoires/\(id)", method: "DELETE")
    }

    public func createChapter(
        repertoireId: String,
        name: String,
        entryFen: String,
        entryPly: Int,
        entryMovesUci: [String]
    ) async throws -> ChapterItem {
        struct Payload: Encodable {
            let name: String; let entryFen: String; let entryPly: Int; let entryMovesUci: [String]
        }
        struct Res: Decodable { let chapter: ChapterItem }
        let res: Res = try await request(
            path: "repertoires/\(repertoireId)/chapters",
            method: "POST",
            bodyData: try encodeJSON(Payload(name: name, entryFen: entryFen, entryPly: entryPly, entryMovesUci: entryMovesUci))
        )
        return res.chapter
    }

    public func deleteChapter(repertoireId: String, chapterId: String) async throws {
        struct Res: Decodable { let ok: Bool }
        let _: Res = try await request(
            path: "repertoires/\(repertoireId)/chapters/\(chapterId)",
            method: "DELETE"
        )
    }

    public func addMove(
        repertoireId: String,
        fromFen: String,
        move: String,
        priority: Int = 0,
        comment: String? = nil,
        nags: [Int]? = nil,
        arrows: [BoardArrow]? = nil
    ) async throws -> RepertoireMoveEdge {
        struct Payload: Encodable {
            let fromFen: String
            let move: String
            let priority: Int
            let comment: String?
            let nags: [Int]?
            let arrows: [BoardArrow]?
        }
        struct Res: Decodable { let move: RepertoireMoveEdge }
        let res: Res = try await request(
            path: "repertoires/\(repertoireId)/moves",
            method: "POST",
            bodyData: try encodeJSON(
                Payload(fromFen: fromFen, move: move, priority: priority, comment: comment, nags: nags, arrows: arrows)
            )
        )
        return res.move
    }

    public func updateMove(
        repertoireId: String,
        moveId: String,
        priority: Int? = nil,
        comment: String? = nil,
        nags: [Int]? = nil,
        arrows: [BoardArrow]? = nil
    ) async throws -> RepertoireMoveEdge {
        struct Payload: Encodable {
            let priority: Int?
            let comment: String?
            let nags: [Int]?
            let arrows: [BoardArrow]?
        }
        struct Res: Decodable { let move: RepertoireMoveEdge }
        let res: Res = try await request(
            path: "repertoires/\(repertoireId)/moves/\(moveId)",
            method: "PATCH",
            bodyData: try encodeJSON(Payload(priority: priority, comment: comment, nags: nags, arrows: arrows))
        )
        return res.move
    }

    public func deleteMove(repertoireId: String, moveId: String) async throws {
        struct Res: Decodable { let ok: Bool }
        let _: Res = try await request(path: "repertoires/\(repertoireId)/moves/\(moveId)", method: "DELETE")
    }

    public func importPgn(
        repertoireId: String,
        pgn: String,
        chapterName: String?
    ) async throws -> (importedMoves: Int, newMoves: Int, warnings: [String], chapter: ChapterItem?) {
        struct Payload: Encodable { let pgn: String; let chapterName: String? }
        struct Res: Decodable {
            let importedMoves: Int
            let newMoves: Int
            let warnings: [String]
            let chapter: ChapterItem?
        }
        let res: Res = try await request(
            path: "repertoires/\(repertoireId)/import-pgn",
            method: "POST",
            bodyData: try encodeJSON(Payload(pgn: pgn, chapterName: chapterName))
        )
        return (res.importedMoves, res.newMoves, res.warnings, res.chapter)
    }

    public func exportPgn(repertoireId: String, chapterId: String? = nil) async throws -> (pgn: String, event: String) {
        struct Res: Decodable { let pgn: String; let event: String }
        var qi = [URLQueryItem(name: "format", value: "json")]
        if let chapterId { qi.append(URLQueryItem(name: "chapterId", value: chapterId)) }
        let res: Res = try await request(path: "repertoires/\(repertoireId)/export-pgn", queryItems: qi)
        return (res.pgn, res.event)
    }

    public func syncAll(since: String? = nil) async throws -> SyncResponse {
        let qi = since.map { [URLQueryItem(name: "since", value: $0)] } ?? []
        return try await request(path: "sync", queryItems: qi)
    }

    // MARK: - Drills & Stats

    public func createDrillSession(
        repertoireId: String? = nil,
        chapterId: String? = nil,
        durationMinutes: SessionDurationMinutes? = nil,
        includeNew: Bool = true
    ) async throws -> DrillSessionResponse {
        struct Payload: Encodable {
            let repertoireId: String?
            let chapterId: String?
            let durationMinutes: Int?
            let includeNew: Bool
        }
        return try await request(
            path: "drills/session",
            method: "POST",
            bodyData: try encodeJSON(
                Payload(
                    repertoireId: repertoireId,
                    chapterId: chapterId,
                    durationMinutes: durationMinutes?.rawValue,
                    includeNew: includeNew
                )
            )
        )
    }

    public func submitDrillReview(
        cardId: String,
        rating: Int? = nil,
        correct: Bool? = nil,
        usedHint: Bool? = nil,
        elapsedMs: Int,
        chainLength: Int = 1
    ) async throws -> DrillReviewResponse {
        struct Payload: Encodable {
            let cardId: String
            let rating: Int?
            let correct: Bool?
            let usedHint: Bool?
            let elapsedMs: Int
            let chainLength: Int
        }
        return try await request(
            path: "drills/review",
            method: "POST",
            bodyData: try encodeJSON(
                Payload(
                    cardId: cardId,
                    rating: rating,
                    correct: correct,
                    usedHint: usedHint,
                    elapsedMs: elapsedMs,
                    chainLength: chainLength
                )
            )
        )
    }

    public func getStatsOverview() async throws -> StatsOverviewResponse {
        try await request(path: "stats/overview")
    }

    // MARK: - Explorer & Live SSE Hyperion

    public func getLichessExplorer(fen: String, source: LichessSource, topGames: Int = 4) async throws -> LichessExplorerResponse {
        try await request(
            path: "explorer/lichess",
            queryItems: [
                URLQueryItem(name: "fen", value: fen),
                URLQueryItem(name: "source", value: source.rawValue),
                URLQueryItem(name: "topGames", value: String(topGames)),
            ],
            auth: false,
            retryOn401: false
        )
    }

    public func streamHyperionAnalysis(
        fen: String,
        depth: Int,
        multipv: Int? = nil
    ) -> AsyncThrowingStream<HyperionStreamEvent, Error> {
        AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    try await self.performHyperionStream(
                        fen: fen,
                        depth: depth,
                        multipv: multipv,
                        retryOn401: true,
                        continuation: continuation
                    )
                } catch {
                    if !Task.isCancelled {
                        continuation.finish(throwing: error)
                    } else {
                        continuation.finish()
                    }
                }
            }
            continuation.onTermination = { _ in
                task.cancel()
            }
        }
    }

    private func performHyperionStream(
        fen: String,
        depth: Int,
        multipv: Int?,
        retryOn401: Bool,
        continuation: AsyncThrowingStream<HyperionStreamEvent, Error>.Continuation
    ) async throws {
        struct Payload: Encodable {
            let fen: String
            let depth: Int
            let multipv: Int?
        }

        var req = makeRequest(path: "analysis/hyperion/stream", method: "POST", includeAuth: true)
        req.timeoutInterval = 120
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        req.httpBody = try encodeJSON(Payload(fen: fen, depth: depth, multipv: multipv))

        let (bytes, response) = try await session.bytes(for: req)
        guard let http = response as? HTTPURLResponse else {
            throw APIError(statusCode: 0, message: "Hyperion connection failed.")
        }

        if http.statusCode == 401 && retryOn401 {
            if await refreshTokens() != nil {
                try await performHyperionStream(
                    fen: fen,
                    depth: depth,
                    multipv: multipv,
                    retryOn401: false,
                    continuation: continuation
                )
                return
            }
            tokenStore.save(nil)
            unauthorizedCallback?()
        }

        if !(200..<300).contains(http.statusCode) {
            var errData = Data()
            for try await byte in bytes {
                errData.append(byte)
                if errData.count > 16_384 { break }
            }
            let errBody = try? decoder.decode(ServerErrorBody.self, from: errData)
            throw APIError(
                statusCode: http.statusCode,
                message: errBody?.error ?? "Hyperion analysis failed (HTTP \(http.statusCode)).",
                code: errBody?.code
            )
        }

        var frameBuffer = Data()
        var currentLine = Data()
        var finalReceived = false

        func handleFrame(_ data: Data) throws {
            guard let text = String(data: data, encoding: .utf8) else { return }
            var eventName = "message"
            var dataLines: [String] = []
            for rawLine in text.split(separator: "\n", omittingEmptySubsequences: false) {
                let line = rawLine.hasSuffix("\r") ? String(rawLine.dropLast()) : String(rawLine)
                if line.hasPrefix("event:") {
                    eventName = String(line.dropFirst(6)).trimmingCharacters(in: .whitespaces)
                } else if line.hasPrefix("data:") {
                    dataLines.append(String(line.dropFirst(5)).trimmingCharacters(in: .whitespaces))
                }
            }
            guard !dataLines.isEmpty else { return }
            let jsonData = Data(dataLines.joined(separator: "\n").utf8)
            switch eventName {
            case "progress":
                if let partial = try? decoder.decode(HyperionAnalysisResponse.self, from: jsonData) {
                    continuation.yield(.progress(partial))
                }
            case "result":
                let finalResult = try decoder.decode(HyperionAnalysisResponse.self, from: jsonData)
                finalReceived = true
                continuation.yield(.result(finalResult))
            case "error":
                let errBody = try? decoder.decode(ServerErrorBody.self, from: jsonData)
                throw APIError(
                    statusCode: errBody?.status ?? 500,
                    message: errBody?.error ?? "Hyperion analysis failed.",
                    code: errBody?.code
                )
            default:
                break
            }
        }

        for try await byte in bytes {
            try Task.checkCancellation()
            if byte == UInt8(ascii: "\r") {
                continue
            }
            if byte == UInt8(ascii: "\n") {
                if currentLine.isEmpty {
                    if !frameBuffer.isEmpty {
                        try handleFrame(frameBuffer)
                        frameBuffer.removeAll(keepingCapacity: true)
                    }
                } else {
                    if !frameBuffer.isEmpty {
                        frameBuffer.append(UInt8(ascii: "\n"))
                    }
                    frameBuffer.append(currentLine)
                    currentLine.removeAll(keepingCapacity: true)
                }
            } else {
                currentLine.append(byte)
            }
        }

        if !currentLine.isEmpty {
            if !frameBuffer.isEmpty { frameBuffer.append(UInt8(ascii: "\n")) }
            frameBuffer.append(currentLine)
        }
        if !frameBuffer.isEmpty {
            try handleFrame(frameBuffer)
        }

        if !finalReceived && !Task.isCancelled {
            throw APIError(statusCode: 500, message: "Engine stream ended before returning a final evaluation.")
        }
        continuation.finish()
    }

    // MARK: - Billing

    public func getBillingStatus() async throws -> BillingStatusResponse {
        try await request(path: "billing/status")
    }

    public func verifyAppleTransactions(_ jwsTokens: [String]) async throws -> AppleVerifyResponse {
        struct Payload: Encodable { let transactions: [String] }
        return try await request(
            path: "billing/apple/verify",
            method: "POST",
            bodyData: try encodeJSON(Payload(transactions: jwsTokens))
        )
    }
}
