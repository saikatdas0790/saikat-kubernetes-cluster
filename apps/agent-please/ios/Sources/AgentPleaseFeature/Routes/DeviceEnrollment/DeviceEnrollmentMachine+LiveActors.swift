import Foundation

extension DeviceEnrollmentMachine.Actors {
    @MainActor
    public static func live(
        transport: any TransitionTransport = LiveTransitionTransport()
    ) -> DeviceEnrollmentMachine.Actors {
        DeviceEnrollmentMachine.Actors(
            startPairing: { userID in
                let result = try await transport.perform(
                    .pairingStarted,
                    userID: userID
                )
                guard case let .pairingStarted(pairing) = result else {
                    throw unexpectedResult("pairing start", result)
                }
                return pairing
            },
            pairingStatus: { userID, pairingID in
                let result = try await transport.perform(
                    .pairingStatus(pairingID: pairingID),
                    userID: userID
                )
                guard case let .pairingStatus(status) = result else {
                    throw unexpectedResult("pairing status", result)
                }
                return status
            },
            cancelPairing: { userID, pairingID in
                let result = try await transport.perform(
                    .pairingCancelled(pairingID: pairingID),
                    userID: userID
                )
                guard case let .pairingCancelled(status) = result else {
                    throw unexpectedResult("pairing cancellation", result)
                }
                return status
            }
        )
    }
}