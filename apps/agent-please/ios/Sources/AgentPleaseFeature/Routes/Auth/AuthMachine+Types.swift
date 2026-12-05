import CryptoKit
import Foundation

extension AuthMachine {
    public nonisolated struct User: Codable, Hashable, Sendable, Identifiable {
        public let id: String
        public let name: String
        public let displayName: String

        public init(id: String, name: String, displayName: String) {
            self.id = id
            self.name = name
            self.displayName = displayName
        }
    }

    public nonisolated struct RegistrationOptions: Hashable, Sendable {
        public let challenge: String
        public let relyingPartyIdentifier: String
        public let userID: String
        public let userName: String
        public let userDisplayName: String

        public init(
            challenge: String,
            relyingPartyIdentifier: String,
            userID: String,
            userName: String,
            userDisplayName: String
        ) {
            self.challenge = challenge
            self.relyingPartyIdentifier = relyingPartyIdentifier
            self.userID = userID
            self.userName = userName
            self.userDisplayName = userDisplayName
        }
    }

    public nonisolated struct AuthenticationOptions: Hashable, Sendable {
        public let challenge: String
        public let relyingPartyIdentifier: String
        public let allowedCredentialIDs: [String]

        public init(
            challenge: String,
            relyingPartyIdentifier: String,
            allowedCredentialIDs: [String]
        ) {
            self.challenge = challenge
            self.relyingPartyIdentifier = relyingPartyIdentifier
            self.allowedCredentialIDs = allowedCredentialIDs
        }
    }

    public nonisolated struct RegistrationCredential: Codable, Hashable, Sendable {
        public nonisolated struct Response: Codable, Hashable, Sendable {
            public let clientDataJSON: String
            public let attestationObject: String
            public let transports: [String]?

            public init(
                clientDataJSON: String,
                attestationObject: String,
                transports: [String]?
            ) {
                self.clientDataJSON = clientDataJSON
                self.attestationObject = attestationObject
                self.transports = transports
            }
        }

        public let id: String
        public let rawId: String
        public let response: Response
        public let type: String
        public let clientExtensionResults: [String: String]
        public let authenticatorAttachment: String?

        public init(
            id: String,
            rawId: String,
            response: Response,
            type: String = "public-key",
            clientExtensionResults: [String: String] = [:],
            authenticatorAttachment: String? = "platform"
        ) {
            self.id = id
            self.rawId = rawId
            self.response = response
            self.type = type
            self.clientExtensionResults = clientExtensionResults
            self.authenticatorAttachment = authenticatorAttachment
        }
    }

    public nonisolated struct AuthenticationCredential: Codable, Hashable, Sendable {
        public nonisolated struct Response: Codable, Hashable, Sendable {
            public let clientDataJSON: String
            public let authenticatorData: String
            public let signature: String
            public let userHandle: String?

            public init(
                clientDataJSON: String,
                authenticatorData: String,
                signature: String,
                userHandle: String?
            ) {
                self.clientDataJSON = clientDataJSON
                self.authenticatorData = authenticatorData
                self.signature = signature
                self.userHandle = userHandle
            }
        }

        public let id: String
        public let rawId: String
        public let response: Response
        public let type: String
        public let clientExtensionResults: [String: String]
        public let authenticatorAttachment: String?

        public init(
            id: String,
            rawId: String,
            response: Response,
            type: String = "public-key",
            clientExtensionResults: [String: String] = [:],
            authenticatorAttachment: String? = "platform"
        ) {
            self.id = id
            self.rawId = rawId
            self.response = response
            self.type = type
            self.clientExtensionResults = clientExtensionResults
            self.authenticatorAttachment = authenticatorAttachment
        }
    }

    public nonisolated struct PairingClaim: Hashable, Sendable {
        public let userID: String
        public let pairingID: String
        public let claimID: String
        public let claimSecret: String
        public let expiresAt: Double

        public init(
            userID: String,
            pairingID: String,
            claimID: String,
            claimSecret: String,
            expiresAt: Double
        ) {
            self.userID = userID
            self.pairingID = pairingID
            self.claimID = claimID
            self.claimSecret = claimSecret
            self.expiresAt = expiresAt
        }
    }

    public nonisolated enum Base64URL {
        public static func encode(_ data: Data) -> String {
            data.base64EncodedString()
                .replacingOccurrences(of: "+", with: "-")
                .replacingOccurrences(of: "/", with: "_")
                .replacingOccurrences(of: "=", with: "")
        }

        public static func decode(_ string: String) -> Data? {
            var base64 = string
                .replacingOccurrences(of: "-", with: "+")
                .replacingOccurrences(of: "_", with: "/")
            let remainder = base64.count % 4
            if remainder > 0 {
                base64 += String(repeating: "=", count: 4 - remainder)
            }
            return Data(base64Encoded: base64)
        }
    }

    public nonisolated enum PairingCode {
        public static func normalize(_ input: String) -> String {
            var code = input.trimmingCharacters(in: .whitespacesAndNewlines)
            if let components = URLComponents(string: code),
               components.scheme != nil,
               let fragment = components.fragment,
               let fragmentCode = URLComponents(
                   string: "?" + fragment
               )?.queryItems?.first(where: { $0.name == "code" })?.value {
                code = fragmentCode
            }
            return code
                .trimmingCharacters(in: .whitespacesAndNewlines)
                .lowercased()
                .split(whereSeparator: \.isWhitespace)
                .joined(separator: " ")
        }

        public static func identifier(for input: String) -> String {
            let normalizedCode = normalize(input)
            let digest = SHA256.hash(
                data: Data("agent-please-pairing-v1:\(normalizedCode)".utf8)
            )
            return Base64URL.encode(Data(digest))
        }
    }
}