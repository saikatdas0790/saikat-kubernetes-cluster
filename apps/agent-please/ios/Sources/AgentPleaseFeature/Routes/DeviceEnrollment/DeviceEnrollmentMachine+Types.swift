import Foundation

extension DeviceEnrollmentMachine {
    public nonisolated struct StartedPairing: Hashable, Sendable {
        public let code: String
        public let pairingID: String
        public let expiresAt: Double

        public init(code: String, pairingID: String, expiresAt: Double) {
            self.code = code
            self.pairingID = pairingID
            self.expiresAt = expiresAt
        }
    }

    public nonisolated enum Status: String, Sendable {
        case pending
        case claimed
        case consumed
        case cancelled
        case expired
        case failed
    }
}