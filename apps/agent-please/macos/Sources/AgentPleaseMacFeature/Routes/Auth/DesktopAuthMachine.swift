import CryptoKit
import Foundation
import Observation
import Security

public struct DesktopAuthConfiguration: Equatable, Sendable {
    public static let redirectURI = "agentplease://auth/callback"

    public let webBaseURL: URL
    public let apiBaseURL: URL

    public init(webBaseURL: URL, apiBaseURL: URL) {
        self.webBaseURL = webBaseURL
        self.apiBaseURL = apiBaseURL
    }

    #if DEBUG
    public static let defaultWebBaseURL = URL(string: "http://localhost:5173")!
    public static let defaultAPIBaseURL = URL(string: "http://localhost:8787")!
    #else
    public static let defaultWebBaseURL = URL(string: "https://agentp.lease")!
    public static let defaultAPIBaseURL = URL(string: "https://api.agentp.lease")!
    #endif

    public static func live(
        environment: [String: String] = ProcessInfo.processInfo.environment
    ) -> DesktopAuthConfiguration {
        DesktopAuthConfiguration(
            webBaseURL: httpURL(environment["AGENT_PLEASE_WEB_BASE_URL"])
                ?? defaultWebBaseURL,
            apiBaseURL: httpURL(environment["AGENT_PLEASE_API_BASE_URL"])
                ?? defaultAPIBaseURL
        )
    }

    public func signInURL(state: String, codeChallenge: String) -> URL {
        var components = URLComponents(
            url: webBaseURL.appending(path: "desktop/sign-in"),
            resolvingAgainstBaseURL: false
        )
        components?.queryItems = [
            URLQueryItem(name: "state", value: state),
            URLQueryItem(name: "code_challenge", value: codeChallenge),
            URLQueryItem(name: "code_challenge_method", value: "S256"),
            URLQueryItem(name: "redirect_uri", value: Self.redirectURI),
        ]
        return components?.url ?? webBaseURL
    }

    public var exchangeURL: URL {
        apiBaseURL.appending(path: "desktop/session/exchange")
    }

    public func transitionURL(userID: String) -> URL {
        apiBaseURL.appending(path: "user/\(userID)/transition")
    }

    private static func httpURL(_ value: String?) -> URL? {
        guard
            let value = value?.trimmingCharacters(in: .whitespacesAndNewlines),
            !value.isEmpty,
            let url = URL(string: value),
            let scheme = url.scheme?.lowercased(),
            scheme == "http" || scheme == "https",
            url.host != nil
        else {
            return nil
        }
        return url
    }
}

public struct DesktopAuthUser: Codable, Equatable, Hashable, Identifiable, Sendable {
    public let id: String
    public let name: String
    public let displayName: String

    public init(id: String, name: String, displayName: String) {
        self.id = id
        self.name = name
        self.displayName = displayName
    }
}

public struct DesktopAuthCredentials: Codable, Equatable, Sendable {
    public let token: String
    public let userId: String
    public let expiresAt: Double

    public init(token: String, userId: String, expiresAt: Double) {
        self.token = token
        self.userId = userId
        self.expiresAt = expiresAt
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        token = try container.decode(String.self, forKey: .token)
        userId = try container.decode(String.self, forKey: .userId)
        expiresAt = try DesktopAuthJSON.decodeExpiration(
            from: container,
            forKey: .expiresAt
        )
    }
}

public struct DesktopAuthSession: Equatable, Sendable {
    public let user: DesktopAuthUser
    public let token: String
    public let expiresAt: Double

    public init(user: DesktopAuthUser, token: String, expiresAt: Double) {
        self.user = user
        self.token = token
        self.expiresAt = expiresAt
    }

    public var credentials: DesktopAuthCredentials {
        DesktopAuthCredentials(
            token: token,
            userId: user.id,
            expiresAt: expiresAt
        )
    }
}

public struct DesktopPKCE: Equatable, Sendable {
    public let state: String
    public let verifier: String
    public let codeChallenge: String

    public init(state: String, verifier: String) {
        self.state = state
        self.verifier = verifier
        self.codeChallenge = Self.codeChallenge(for: verifier)
    }

    public static func make(verifierData: Data, stateData: Data) -> DesktopPKCE {
        DesktopPKCE(
            state: base64URLEncoded(stateData),
            verifier: base64URLEncoded(verifierData)
        )
    }

    public static func generate() -> DesktopPKCE {
        make(
            verifierData: secureRandomData(count: 32),
            stateData: secureRandomData(count: 32)
        )
    }

    public static func codeChallenge(for verifier: String) -> String {
        base64URLEncoded(
            Data(SHA256.hash(data: Data(verifier.utf8)))
        )
    }

    public static func base64URLEncoded(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    private static func secureRandomData(count: Int) -> Data {
        var data = Data(count: count)
        let status = data.withUnsafeMutableBytes { buffer in
            SecRandomCopyBytes(
                kSecRandomDefault,
                count,
                buffer.baseAddress!
            )
        }
        if status == errSecSuccess {
            return data
        }
        return Data((0..<count).map { _ in UInt8.random(in: UInt8.min...UInt8.max) })
    }
}

public enum DesktopAuthError: Error, Equatable, LocalizedError, Sendable {
    case browserUnavailable
    case cancelled
    case invalidResponse(String)

    public var errorDescription: String? {
        switch self {
        case .browserUnavailable:
            "Browser authentication is unavailable."
        case .cancelled:
            "The sign-in request was cancelled."
        case let .invalidResponse(message):
            message
        }
    }
}

public struct DesktopAuthAPIError: Error, Equatable, LocalizedError, Sendable {
    public let statusCode: Int?
    public let body: String?
    public let message: String?

    public init(statusCode: Int?, body: String?, message: String? = nil) {
        self.statusCode = statusCode
        self.body = body
        self.message = message
    }

    public var errorDescription: String? {
        if let body, !body.isEmpty {
            return body
        }
        if let message {
            return message
        }
        if let statusCode {
            return "The request failed (HTTP \(statusCode))."
        }
        return "The request failed."
    }
}

public struct DesktopKeychainError: Error, Equatable, LocalizedError, Sendable {
    public let status: OSStatus

    public init(status: OSStatus) {
        self.status = status
    }

    public var errorDescription: String? {
        if let message = SecCopyErrorMessageString(status, nil) as String? {
            return message
        }
        return "The Keychain operation failed (\(status))."
    }
}

public struct DesktopKeychainStore: Sendable {
    public static let service = "dev.agentp.lease.desktop.auth"
    public static let account = "desktop-session"

    public init() {}

    public func read() throws -> DesktopAuthCredentials? {
        var query = baseQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne

        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound {
            return nil
        }
        guard status == errSecSuccess else {
            throw DesktopKeychainError(status: status)
        }
        guard let data = result as? Data else {
            throw DesktopKeychainError(status: errSecDecode)
        }
        return try JSONDecoder().decode(DesktopAuthCredentials.self, from: data)
    }

    public func write(_ credentials: DesktopAuthCredentials) throws {
        let data = try JSONEncoder().encode(credentials)
        let query = baseQuery as CFDictionary
        let update = [kSecValueData as String: data] as CFDictionary
        var status = SecItemUpdate(query, update)

        if status == errSecItemNotFound {
            var attributes = baseQuery
            attributes[kSecValueData as String] = data
            attributes[kSecAttrAccessible as String] =
                kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            status = SecItemAdd(attributes as CFDictionary, nil)
        }

        guard status == errSecSuccess else {
            throw DesktopKeychainError(status: status)
        }
    }

    public func delete() throws {
        let status = SecItemDelete(baseQuery as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw DesktopKeychainError(status: status)
        }
    }

    private var baseQuery: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Self.service,
            kSecAttrAccount as String: Self.account,
        ]
    }
}

private enum DesktopAuthJSON {
    static func decodeExpiration<Key: CodingKey>(
        from container: KeyedDecodingContainer<Key>,
        forKey key: Key
    ) throws -> Double {
        if let value = try? container.decode(Double.self, forKey: key) {
            return value
        }
        if let text = try? container.decode(String.self, forKey: key) {
            if let value = Double(text) {
                return value
            }
            if let date = ISO8601DateFormatter().date(from: text) {
                return date.timeIntervalSince1970 * 1_000
            }
        }
        throw DecodingError.dataCorruptedError(
            forKey: key,
            in: container,
            debugDescription: "expiresAt must be a number or an ISO-8601 date."
        )
    }
}

private enum DesktopAuthHTTP {
    static func request(
        url: URL,
        bearerToken: String? = nil
    ) -> URLRequest {
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let bearerToken {
            request.setValue(
                "Bearer \(bearerToken)",
                forHTTPHeaderField: "Authorization"
            )
        }
        return request
    }

    static func data(
        for request: URLRequest,
        session: URLSession
    ) async throws -> (Data, HTTPURLResponse) {
        let (data, response) = try await session.data(for: request)
        let body = bodyString(data)
        guard let response = response as? HTTPURLResponse else {
            throw DesktopAuthAPIError(
                statusCode: nil,
                body: body,
                message: "The server returned an invalid response."
            )
        }
        guard (200..<300).contains(response.statusCode) else {
            throw DesktopAuthAPIError(
                statusCode: response.statusCode,
                body: body
            )
        }
        return (data, response)
    }

    static func decode<Value: Decodable>(
        _ type: Value.Type,
        from data: Data,
        response: HTTPURLResponse
    ) throws -> Value {
        do {
            return try JSONDecoder().decode(type, from: data)
        } catch {
            throw DesktopAuthAPIError(
                statusCode: response.statusCode,
                body: bodyString(data),
                message: "The server response could not be read."
            )
        }
    }

    static func bodyString(_ data: Data) -> String? {
        guard
            let body = String(data: data, encoding: .utf8),
            !body.isEmpty
        else {
            return nil
        }
        return body
    }
}

private struct DesktopSessionExchangeRequest: Encodable {
    let code: String
    let codeVerifier: String
    let redirectURI: String

    enum CodingKeys: String, CodingKey {
        case code
        case codeVerifier = "code_verifier"
        case redirectURI = "redirect_uri"
    }
}

private struct DesktopTransitionRequest: Encodable {
    let type: String
}

private struct DesktopSessionExchangeResponse: Decodable {
    struct Payload: Decodable {
        let user: DesktopAuthUser
        let token: String
        let expiresAt: Double

        enum CodingKeys: String, CodingKey {
            case user
            case token
            case expiresAt
        }

        init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            user = try container.decode(DesktopAuthUser.self, forKey: .user)
            token = try container.decode(String.self, forKey: .token)
            expiresAt = try DesktopAuthJSON.decodeExpiration(
                from: container,
                forKey: .expiresAt
            )
        }
    }

    let type: String
    let payload: Payload
}

private struct DesktopSessionReadResponse: Decodable {
    struct Payload: Decodable {
        let user: DesktopAuthUser
    }

    let type: String
    let payload: Payload
}

private struct DesktopTransitionTypeResponse: Decodable {
    let type: String
}

@MainActor
@Observable
public final class DesktopAuthMachine {
    public enum State: Equatable, Sendable {
        case loading
        case signedOut
        case openingBrowser(state: String, verifier: String)
        case exchangingCode
        case authenticated(DesktopAuthUser)
        case failed(String)
    }

    public enum Event: Equatable, Sendable {
        case appeared
        case signInRequested
        case authorizationPrepared(pkce: DesktopPKCE, url: URL)
        case browserCallbackReceived(URL)
        case browserFailed(String)
        case browserCancelled
        case exchangeSucceeded(DesktopAuthSession)
        case exchangeFailed(String)
        case storedSessionLoaded(DesktopAuthCredentials?)
        case storedSessionLoadFailed(String)
        case sessionRestored(DesktopAuthUser)
        case sessionRestoreFailed(String)
        case signOutRequested
        case signOutSucceeded
        case signOutFailed(String)
        case keychainWriteSucceeded
        case keychainWriteFailed(String)
        case retryRequested
    }

    public enum Effect: Equatable, Sendable {
        case openBrowser(URL)
        case exchangeCode(code: String, verifier: String)
        case restoreSession(DesktopAuthCredentials)
        case signOut(userID: String)
        case readKeychain
        case writeKeychain(DesktopAuthCredentials)
        case deleteKeychain
    }

    public struct Transition: Equatable, Sendable {
        public let state: State
        public let effect: Effect?

        public init(state: State, effect: Effect? = nil) {
            self.state = state
            self.effect = effect
        }
    }

    public struct Actors: Sendable {
        public var openBrowser: @MainActor (URL) async throws -> URL
        public var exchangeCode: @MainActor (String, String) async throws
            -> DesktopAuthSession
        public var restoreSession: @MainActor (DesktopAuthCredentials) async throws
            -> DesktopAuthUser
        public var signOut: @MainActor (String) async throws -> Void
        public var readKeychain: @MainActor () async throws -> DesktopAuthCredentials?
        public var writeKeychain: @MainActor (DesktopAuthCredentials) async throws
            -> Void
        public var deleteKeychain: @MainActor () async throws -> Void

        public init(
            openBrowser: @escaping @MainActor (URL) async throws -> URL,
            exchangeCode: @escaping @MainActor (String, String) async throws
                -> DesktopAuthSession,
            restoreSession: @escaping @MainActor (DesktopAuthCredentials) async throws
                -> DesktopAuthUser,
            signOut: @escaping @MainActor (String) async throws -> Void,
            readKeychain: @escaping @MainActor () async throws -> DesktopAuthCredentials?,
            writeKeychain: @escaping @MainActor (DesktopAuthCredentials) async throws
                -> Void,
            deleteKeychain: @escaping @MainActor () async throws -> Void
        ) {
            self.openBrowser = openBrowser
            self.exchangeCode = exchangeCode
            self.restoreSession = restoreSession
            self.signOut = signOut
            self.readKeychain = readKeychain
            self.writeKeychain = writeKeychain
            self.deleteKeychain = deleteKeychain
        }
    }

    public enum CallbackValidation: Equatable, Sendable {
        case valid(code: String)
        case invalid(String)
    }

    public private(set) var state: State

    private let actors: Actors
    private let configuration: DesktopAuthConfiguration
    private let pkceGenerator: @MainActor () -> DesktopPKCE

    public init(
        state: State = .loading,
        configuration: DesktopAuthConfiguration = .live(),
        actors: Actors? = nil,
        pkceGenerator: @escaping @MainActor () -> DesktopPKCE = {
            DesktopPKCE.generate()
        }
    ) {
        self.state = state
        self.configuration = configuration
        self.actors = actors ?? .live(
            configuration: configuration,
            browserAuthenticate: {
                _ in throw DesktopAuthError.browserUnavailable
            }
        )
        self.pkceGenerator = pkceGenerator
    }

    public func send(_ event: Event) {
        let resolvedEvent = resolve(event)
        let transition = Self.transition(from: state, on: resolvedEvent)
        state = transition.state
        if let effect = transition.effect {
            Task { [weak self] in
                await self?.run(effect)
            }
        }
    }

    public static func transition(from state: State, on event: Event) -> Transition {
        switch (state, event) {
        case (.loading, .appeared):
            Transition(state: .loading, effect: .readKeychain)
        case (.loading, .storedSessionLoaded(nil)):
            Transition(state: .signedOut)
        case let (.loading, .storedSessionLoaded(credentials?)):
            Transition(
                state: .loading,
                effect: .restoreSession(credentials)
            )
        case let (.loading, .sessionRestored(user)):
            Transition(state: .authenticated(user))
        case (.loading, .sessionRestoreFailed):
            Transition(state: .signedOut, effect: .deleteKeychain)
        case (.loading, .storedSessionLoadFailed):
            Transition(state: .signedOut)
        case let (.signedOut, .authorizationPrepared(pkce, url)),
             let (.failed, .authorizationPrepared(pkce, url)):
            Transition(
                state: .openingBrowser(
                    state: pkce.state,
                    verifier: pkce.verifier
                ),
                effect: .openBrowser(url)
            )
        case let (.openingBrowser(expectedState, verifier), .browserCallbackReceived(url)):
            switch validateCallback(url, expectedState: expectedState) {
            case let .valid(code):
                Transition(
                    state: .exchangingCode,
                    effect: .exchangeCode(code: code, verifier: verifier)
                )
            case let .invalid(message):
                Transition(state: .failed(message))
            }
        case (.openingBrowser, .browserCancelled):
            Transition(state: .signedOut)
        case let (.openingBrowser, .browserFailed(message)):
            Transition(state: .failed(message))
        case let (.exchangingCode, .exchangeSucceeded(session)):
            Transition(
                state: .authenticated(session.user),
                effect: .writeKeychain(session.credentials)
            )
        case let (.exchangingCode, .exchangeFailed(message)):
            Transition(state: .failed(message))
        case let (.authenticated(user), .signOutRequested):
            Transition(
                state: .authenticated(user),
                effect: .signOut(userID: user.id)
            )
        case (.authenticated, .signOutSucceeded),
             (.authenticated, .signOutFailed):
            Transition(state: .signedOut, effect: .deleteKeychain)
        case (.authenticated, .keychainWriteSucceeded):
            Transition(state: state)
        case let (.authenticated, .keychainWriteFailed(message)):
            Transition(state: .failed(message))
        case (.failed, .retryRequested):
            Transition(state: .signedOut)
        default:
            Transition(state: state)
        }
    }

    public static func validateCallback(
        _ url: URL,
        expectedState: String
    ) -> CallbackValidation {
        guard
            url.scheme?.lowercased() == "agentplease",
            url.host?.lowercased() == "auth",
            url.path == "/callback"
        else {
            return .invalid("The sign-in callback URL was not recognized.")
        }

        let queryItems = URLComponents(
            url: url,
            resolvingAgainstBaseURL: false
        )?.queryItems ?? []
        let values = Dictionary(
            queryItems.compactMap { item in
                item.value.map { (item.name, $0) }
            },
            uniquingKeysWith: { first, _ in first }
        )

        guard let state = values["state"], state == expectedState else {
            return .invalid("The sign-in response state did not match.")
        }
        guard let code = values["code"], !code.isEmpty else {
            return .invalid("The sign-in response did not include a code.")
        }
        return .valid(code: code)
    }

    private func resolve(_ event: Event) -> Event {
        switch event {
        case .signInRequested:
            let pkce = pkceGenerator()
            let url = configuration.signInURL(
                state: pkce.state,
                codeChallenge: pkce.codeChallenge
            )
            return .authorizationPrepared(pkce: pkce, url: url)
        default:
            return event
        }
    }

    private func run(_ effect: Effect) async {
        switch effect {
        case let .openBrowser(url):
            do {
                send(.browserCallbackReceived(try await actors.openBrowser(url)))
            } catch DesktopAuthError.cancelled {
                send(.browserCancelled)
            } catch {
                send(.browserFailed(errorMessage(from: error)))
            }
        case let .exchangeCode(code, verifier):
            do {
                send(
                    .exchangeSucceeded(
                        try await actors.exchangeCode(code, verifier)
                    )
                )
            } catch {
                send(.exchangeFailed(errorMessage(from: error)))
            }
        case let .restoreSession(credentials):
            do {
                send(
                    .sessionRestored(
                        try await actors.restoreSession(credentials)
                    )
                )
            } catch {
                send(.sessionRestoreFailed(errorMessage(from: error)))
            }
        case let .signOut(userID):
            do {
                try await actors.signOut(userID)
                send(.signOutSucceeded)
            } catch {
                send(.signOutFailed(errorMessage(from: error)))
            }
        case .readKeychain:
            do {
                send(.storedSessionLoaded(try await actors.readKeychain()))
            } catch {
                send(.storedSessionLoadFailed(errorMessage(from: error)))
            }
        case let .writeKeychain(credentials):
            do {
                try await actors.writeKeychain(credentials)
                send(.keychainWriteSucceeded)
            } catch {
                send(.keychainWriteFailed(errorMessage(from: error)))
            }
        case .deleteKeychain:
            try? await actors.deleteKeychain()
        }
    }

    private func errorMessage(from error: Error) -> String {
        (error as? LocalizedError)?.errorDescription ?? error.localizedDescription
    }
}

extension DesktopAuthMachine.Actors {
    @MainActor
    public static func live(
        configuration: DesktopAuthConfiguration,
        browserAuthenticate: @escaping @MainActor (URL) async throws -> URL,
        urlSession: URLSession = .shared,
        keychain: DesktopKeychainStore = DesktopKeychainStore()
    ) -> DesktopAuthMachine.Actors {
        DesktopAuthMachine.Actors(
            openBrowser: browserAuthenticate,
            exchangeCode: { code, verifier in
                var request = DesktopAuthHTTP.request(
                    url: configuration.exchangeURL
                )
                request.httpBody = try JSONEncoder().encode(
                    DesktopSessionExchangeRequest(
                        code: code,
                        codeVerifier: verifier,
                        redirectURI: DesktopAuthConfiguration.redirectURI
                    )
                )
                let (data, response) = try await DesktopAuthHTTP.data(
                    for: request,
                    session: urlSession
                )
                let envelope = try DesktopAuthHTTP.decode(
                    DesktopSessionExchangeResponse.self,
                    from: data,
                    response: response
                )
                guard envelope.type == "desktop.session.created" else {
                    throw DesktopAuthAPIError(
                        statusCode: response.statusCode,
                        body: DesktopAuthHTTP.bodyString(data),
                        message: "The session exchange response was unexpected."
                    )
                }
                return DesktopAuthSession(
                    user: envelope.payload.user,
                    token: envelope.payload.token,
                    expiresAt: envelope.payload.expiresAt
                )
            },
            restoreSession: { credentials in
                var request = DesktopAuthHTTP.request(
                    url: configuration.transitionURL(
                        userID: credentials.userId
                    ),
                    bearerToken: credentials.token
                )
                request.httpBody = try JSONEncoder().encode(
                    DesktopTransitionRequest(type: "session.read")
                )
                let (data, response) = try await DesktopAuthHTTP.data(
                    for: request,
                    session: urlSession
                )
                let envelope = try DesktopAuthHTTP.decode(
                    DesktopSessionReadResponse.self,
                    from: data,
                    response: response
                )
                guard envelope.type == "session.read" else {
                    throw DesktopAuthAPIError(
                        statusCode: response.statusCode,
                        body: DesktopAuthHTTP.bodyString(data),
                        message: "The session restore response was unexpected."
                    )
                }
                return envelope.payload.user
            },
            signOut: { userID in
                guard let credentials = try keychain.read() else {
                    return
                }
                guard credentials.userId == userID else {
                    throw DesktopAuthError.invalidResponse(
                        "The stored session does not belong to the signed-in user."
                    )
                }
                var request = DesktopAuthHTTP.request(
                    url: configuration.transitionURL(
                        userID: credentials.userId
                    ),
                    bearerToken: credentials.token
                )
                request.httpBody = try JSONEncoder().encode(
                    DesktopTransitionRequest(type: "session.ended")
                )
                let (data, response) = try await DesktopAuthHTTP.data(
                    for: request,
                    session: urlSession
                )
                if !data.isEmpty {
                    let envelope = try DesktopAuthHTTP.decode(
                        DesktopTransitionTypeResponse.self,
                        from: data,
                        response: response
                    )
                    guard envelope.type == "session.ended" else {
                        throw DesktopAuthAPIError(
                            statusCode: response.statusCode,
                            body: DesktopAuthHTTP.bodyString(data),
                            message: "The sign-out response was unexpected."
                        )
                    }
                }
            },
            readKeychain: {
                try keychain.read()
            },
            writeKeychain: { credentials in
                try keychain.write(credentials)
            },
            deleteKeychain: {
                try keychain.delete()
            }
        )
    }

    public static var preview: DesktopAuthMachine.Actors {
        let user = DesktopAuthUser(
            id: "preview-user",
            name: "preview-user",
            displayName: "Agent Please User"
        )
        let session = DesktopAuthSession(
            user: user,
            token: "preview-token",
            expiresAt: 0
        )
        return DesktopAuthMachine.Actors(
            openBrowser: {
                _ in URL(string: "agentplease://auth/callback?code=preview&state=preview")!
            },
            exchangeCode: { _, _ in session },
            restoreSession: { _ in user },
            signOut: { _ in },
            readKeychain: { nil },
            writeKeychain: { _ in },
            deleteKeychain: {}
        )
    }
}
