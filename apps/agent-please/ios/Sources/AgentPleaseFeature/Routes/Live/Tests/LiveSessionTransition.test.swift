import Foundation
import Testing
@testable import AgentPleaseFeature

private final class MockTransitionURLProtocol: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var responder:
        (@Sendable (URLRequest) throws -> (Int, Data))?

    override class func canInit(with request: URLRequest) -> Bool {
        true
    }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest {
        request
    }

    override func startLoading() {
        guard let responder = Self.responder else {
            client?.urlProtocol(
                self,
                didFailWithError: URLError(.badServerResponse)
            )
            return
        }
        do {
            let (statusCode, data) = try responder(request)
            let response = HTTPURLResponse(
                url: request.url ?? URL(string: "https://api.agentp.lease")!,
                statusCode: statusCode,
                httpVersion: "HTTP/1.1",
                headerFields: ["Content-Type": "application/json"]
            )!
            client?.urlProtocol(
                self,
                didReceive: response,
                cacheStoragePolicy: .notAllowed
            )
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}
}

private func requestBody(_ request: URLRequest) throws -> Data {
    if let body = request.httpBody {
        return body
    }
    guard let stream = request.httpBodyStream else {
        return Data()
    }
    stream.open()
    defer { stream.close() }
    var data = Data()
    var buffer = [UInt8](repeating: 0, count: 4_096)
    while stream.hasBytesAvailable {
        let count = stream.read(&buffer, maxLength: buffer.count)
        if count < 0 {
            throw stream.streamError ?? URLError(.cannotDecodeContentData)
        }
        if count == 0 {
            break
        }
        data.append(buffer, count: count)
    }
    return data
}

private func responseData(_ object: [String: Any]) throws -> Data {
    try JSONSerialization.data(withJSONObject: object)
}

private func makeSession() -> URLSession {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.protocolClasses = [MockTransitionURLProtocol.self]
    return URLSession(configuration: configuration)
}

@Suite(.serialized)
struct LiveSessionTransitionTests {
    @Test func pairingClaimUsesTheGeneratedEndpointAndReturnsTheClaim() async throws {
        MockTransitionURLProtocol.responder = { request in
            #expect(request.url?.path == "/pairing/pairing-id/transition")
            #expect(request.httpMethod == "POST")
            let body = try JSONSerialization.jsonObject(with: requestBody(request)) as? [String: Any]
            #expect(body?["type"] as? String == "pairing.claim")
            #expect((body?["payload"] as? [String: String]) == ["code": "amber-river"])
            return (200, try responseData([
                "type": "pairing.claimed",
                "payload": [
                    "userId": "user-id",
                    "pairingId": "pairing-id",
                    "claimId": "claim-id",
                    "claimSecret": "test-claim-secret",
                    "expiresAt": 1_797_271_200_000,
                ],
            ]))
        }
        let transport = TransitionTransportMachine(session: makeSession())
        let result = try await transport.perform(
            .claim(code: "amber-river"), pairingID: "pairing-id"
        )
        guard case let .claimed(claim) = result else {
            Issue.record("Expected the pairing claim")
            return
        }
        #expect(claim.userID == "user-id")
        #expect(claim.pairingID == "pairing-id")
        #expect(claim.claimID == "claim-id")
        #expect(claim.claimSecret == "test-claim-secret")
        #expect(claim.expiresAt == 1_797_271_200_000)
    }

    @Test func transitionTransportStatesCarryTheirRequestAndCompletion() {
        let userStart = TransitionTransportMachine.transition(
            from: .idle,
            on: .userRequested(.sessionRead, userID: "user-id")
        )
        guard case .sendingUser(.sessionRead) = userStart.state,
              case let .sendUser(input)? = userStart.effect,
              case .json(.session_period_read) = input.body else {
            Issue.record("Expected a generated session-read request")
            return
        }
        #expect(input.path.userId == "user-id")

        let response = Components.Schemas.UserTransitionResponse.session_period_read(.init(
            _type: .session_period_read,
            payload: .init(user: .init(id: "user-id", name: "agent", displayName: "Agent"))
        ))
        let sessionReadResponse = TransitionTransportMachine.Event.userResponded(
            .ok(.init(body: .json(response)))
        )
        let userCompletion = TransitionTransportMachine.transition(
            from: userStart.state,
            on: sessionReadResponse
        )
        guard case let .userSucceeded(.sessionRead(user)) = userCompletion.state else {
            Issue.record("Expected the terminal state to carry the user")
            return
        }
        #expect(user.id == "user-id")
        #expect(userCompletion.effect == nil)

        let pairingStart = TransitionTransportMachine.transition(
            from: .idle,
            on: .pairingRequested(
                .claim(code: "amber-river"),
                pairingID: "pairing-id"
            )
        )
        guard case .sendingPairing = pairingStart.state,
              case let .sendPairing(input)? = pairingStart.effect,
              case let .json(.pairing_period_claim(request)) = input.body else {
            Issue.record("Expected a generated pairing claim request")
            return
        }
        #expect(input.path.pairingId == "pairing-id")
        #expect(request.payload.code == "amber-river")
        let ignored = TransitionTransportMachine.transition(
            from: pairingStart.state,
            on: sessionReadResponse
        )
        guard case .sendingPairing = ignored.state else {
            Issue.record("A user completion must not finish a pairing request")
            return
        }
        #expect(ignored.effect == nil)
        let failed = TransitionTransportMachine.transition(
            from: pairingStart.state,
            on: .requestFailed(URLError(.notConnectedToInternet))
        )
        guard case let .failed(error) = failed.state else {
            Issue.record("Expected the terminal state to carry the network error")
            return
        }
        #expect((error as? URLError)?.code == .notConnectedToInternet)
        #expect(failed.effect == nil)
    }

    @Test func liveSessionUsesTheGeneratedTransitionEndpoint() async throws {
        let session = makeSession()
        MockTransitionURLProtocol.responder = { request in
            #expect(request.url?.path == "/user/user-id/transition")
            #expect(request.httpMethod == "POST")
            let body = try JSONSerialization.jsonObject(
                with: requestBody(request)
            ) as? [String: Any]
            #expect(body?["type"] as? String == "live.session.requested")
            let payload = body?["payload"] as? [String: Any]
            #expect(payload?["sdpOffer"] as? String == "offer-sdp")
            #expect(
                payload?["excludedProviders"] as? [String]
                    == ["vertex-gemini"]
            )
            #expect(payload?["requiresVideo"] as? Bool == true)

            return (
                200,
                try responseData([
                    "type": "live.session.created",
                    "payload": [
                        "sessionId": "session-id",
                        "provider": "amazon-nova-sonic",
                        "transport": [
                            "type": "aws.websocket",
                            "region": "us-east-1",
                            "modelId": "amazon.nova-2-sonic-v1:0",
                            "systemInstructions": "Be kind.",
                            "credentials": [
                                "accessKeyId": "access",
                                "secretAccessKey": "secret",
                                "sessionToken": "token",
                                "expiresAt": "2026-12-08T18:00:00Z",
                            ],
                        ],
                    ],
                ])
            )
        }

        let transport = TransitionTransportMachine(
            baseURL: URL(string: "https://api.agentp.lease")!,
            session: session
        )
        let result = try await transport.perform(
            .liveSessionRequested(
                LiveConversationMachine.SessionRequest(
                    excludedProviders: [.vertexGemini],
                    requiresVideo: true
                ),
                sdpOffer: "offer-sdp"
            ),
            userID: "user-id"
        )

        guard case let .liveSessionCreated(liveSession) = result else {
            Issue.record("Expected a live session")
            return
        }
        #expect(liveSession.id == "session-id")
        #expect(liveSession.provider == .amazonNovaSonic)
        #expect(liveSession.excludedProviders == [.vertexGemini])
        guard case let .awsWebSocket(
            region,
            modelID,
            credentials,
            systemInstructions
        ) = liveSession.transport else {
            Issue.record("Expected an AWS transport")
            return
        }
        #expect(region == "us-east-1")
        #expect(modelID == "amazon.nova-2-sonic-v1:0")
        #expect(credentials.accessKeyID == "access")
        #expect(credentials.secretAccessKey == "secret")
        #expect(credentials.sessionToken == "token")
        #expect(systemInstructions == "Be kind.")
    }

    @Test func liveSessionFailureUsesTheUpstreamError() async throws {
        let session = makeSession()
        MockTransitionURLProtocol.responder = { _ in
            (
                200,
                try responseData([
                    "type": "live.session.failed",
                    "payload": [
                        "error": [
                            "code": "rate_limit_exceeded",
                            "message": "The live provider is busy.",
                            "retryable": true,
                        ],
                    ],
                ])
            )
        }

        let transport = TransitionTransportMachine(
            baseURL: URL(string: "https://api.agentp.lease")!,
            session: session
        )
        let result = try await transport.perform(
            .liveSessionRequested(
                LiveConversationMachine.SessionRequest(),
                sdpOffer: nil
            ),
            userID: "user-id"
        )

        guard case let .liveSessionFailed(failure) = result else {
            Issue.record("Expected a live session failure")
            return
        }
        #expect(failure.code == "rate_limit_exceeded")
        #expect(failure.message == "The live provider is busy.")
        #expect(failure.retryable)
    }

    @Test func relayTransportUsesTheReturnedURL() async throws {
        let session = makeSession()
        MockTransitionURLProtocol.responder = { _ in
            (
                200,
                try responseData([
                    "type": "live.session.created",
                    "payload": [
                        "sessionId": "relay-session",
                        "provider": "vertex-gemini",
                        "transport": [
                            "type": "relay.websocket",
                            "url": "wss://relay.example/session",
                        ],
                    ],
                ])
            )
        }

        let transport = TransitionTransportMachine(
            baseURL: URL(string: "https://api.agentp.lease")!,
            session: session
        )
        let result = try await transport.perform(
            .liveSessionRequested(
                LiveConversationMachine.SessionRequest(),
                sdpOffer: nil
            ),
            userID: "user-id"
        )

        guard case let .liveSessionCreated(liveSession) = result else {
            Issue.record("Expected a live session")
            return
        }
        #expect(
            liveSession.transport
                == .relayWebSocket(
                    URL(string: "wss://relay.example/session")!
                )
        )
    }
}