import Foundation

extension CounterMachine.Actors {
    @MainActor
    public static func live(
        store: CounterStore,
        transport: any TransitionTransport = LiveTransitionTransport()
    ) -> CounterMachine.Actors {
        CounterMachine.Actors(
            loadLocalSnapshot: {
                try await store.loadSnapshot()
            },
            enqueueIncrement: { commandID in
                try await store.enqueueIncrement(commandID: commandID)
            },
            synchronize: {
                var rejectionMessage: String?
                while true {
                    while let command = try await store.nextPendingCommand() {
                        let remote: CounterMachine.Snapshot
                        do {
                            let result = try await transport.perform(
                                .counterIncrement(
                                    commandID: command.commandID
                                ),
                                userID: "anonymous"
                            )
                            guard
                                case let .counterIncremented(snapshot) = result
                            else {
                                throw unexpectedResult(
                                    "counter increment",
                                    result
                                )
                            }
                            remote = snapshot
                        } catch {
                            let apiError = error as? AgentPleaseAPIError
                            let isRetryable: Bool
                            if let statusCode = apiError?.statusCode {
                                isRetryable =
                                    statusCode == 408 ||
                                    statusCode == 429 ||
                                    (500...599).contains(statusCode)
                            } else {
                                isRetryable = true
                            }
                            let message = apiError?.message
                                ?? error.localizedDescription
                            if isRetryable {
                                throw CounterMachine.RetryableSyncError(
                                    message: message
                                )
                            }
                            _ = try await store.reject(
                                commandID: command.commandID
                            )
                            if rejectionMessage == nil {
                                rejectionMessage = message
                            }
                            continue
                        }
                        _ = try await store.acknowledge(
                            commandID: command.commandID,
                            remote: remote
                        )
                    }

                    let local = try await store.loadSnapshot()
                    if try await store.nextPendingCommand() != nil {
                        continue
                    }

                    let readResult: UserTransitionResult
                    do {
                        readResult = try await transport.perform(
                            .counterRead,
                            userID: "anonymous"
                        )
                    } catch {
                        let apiError = error as? AgentPleaseAPIError
                        let isRetryable: Bool
                        if let statusCode = apiError?.statusCode {
                            isRetryable =
                                statusCode == 408 ||
                                statusCode == 429 ||
                                (500...599).contains(statusCode)
                        } else {
                            isRetryable = true
                        }
                        let message = apiError?.message
                            ?? error.localizedDescription
                        if let local {
                            if let rejectionMessage {
                                return .rejected(
                                    local,
                                    message: rejectionMessage
                                )
                            }
                            if isRetryable {
                                throw CounterMachine.RetryableSyncError(
                                    message: message
                                )
                            }
                            return .rejected(local, message: message)
                        }
                        throw CounterMachine.RetryableSyncError(
                            message: message
                        )
                    }
                    guard case let .counterRead(remote) = readResult else {
                        let message = unexpectedResult(
                            "counter read",
                            readResult
                        ).message
                        if let local {
                            if let rejectionMessage {
                                return .rejected(
                                    local,
                                    message: rejectionMessage
                                )
                            }
                            return .rejected(local, message: message)
                        }
                        throw CounterMachine.RetryableSyncError(
                            message: message
                        )
                    }
                    let snapshot =
                        try await store.applyAuthoritativeSnapshotIfDrained(
                            remote
                        )
                    let hasPendingCommand =
                        try await store.nextPendingCommand() != nil
                    if snapshot.pendingIncrementCount > 0 || hasPendingCommand {
                        continue
                    }
                    if let rejectionMessage {
                        return .rejected(snapshot, message: rejectionMessage)
                    }
                    return .completed(snapshot)
                }
            },
            recordRealtimeVersion: { version in
                try await store.recordRealtimeVersion(version)
            },
            sleep: { attempt in
                let delaySeconds = min(30, 1 << min(attempt, 5))
                try await Task.sleep(for: .seconds(delaySeconds))
            },
            endSession: {
                let result = try await transport.perform(
                    .sessionEnded,
                    userID: "anonymous"
                )
                guard case .sessionEnded = result else {
                    throw unexpectedResult("session end", result)
                }
                try? await store.clear()
            }
        )
    }

    @MainActor
    public static func live(
        transport: any TransitionTransport = LiveTransitionTransport(),
        storeFactory: @MainActor () throws -> CounterStore = {
            try CounterStore.live()
        }
    ) -> CounterMachine.Actors {
        do {
            return try live(
                store: storeFactory(),
                transport: transport
            )
        } catch {
            let storeError = (error as? CounterStoreError)
                ?? CounterStoreError.unavailable(
                    "The counter store could not be opened: \(error.localizedDescription)"
                )
            return unavailable(storeError)
        }
    }

    @MainActor
    private static func unavailable(
        _ error: CounterStoreError
    ) -> CounterMachine.Actors {
        CounterMachine.Actors(
            loadLocalSnapshot: { throw error },
            enqueueIncrement: { _ in throw error },
            synchronize: { throw error },
            recordRealtimeVersion: { _ in throw error },
            sleep: { _ in },
            endSession: { throw error }
        )
    }
}