import Foundation

func realtimeWebSocketURL(
    baseURL: URL,
    userID: String,
    ticket: String
) -> URL? {
    var components = URLComponents(
        url: baseURL.appending(path: "user/\(userID)/ws"),
        resolvingAgainstBaseURL: false
    )
    components?.queryItems = [
        URLQueryItem(name: "ticket", value: ticket)
    ]
    return components?.url
}

extension RealtimeMachine.Actors {
    @MainActor
    public static func live(
        transport: any TransitionTransport = LiveTransitionTransport(),
        baseURL: URL = URL(string: "https://api.agentp.lease")!,
        session: URLSession = .shared
    ) -> RealtimeMachine.Actors {
        RealtimeMachine.Actors(
            connect: {
                let result = try await transport.perform(
                    .realtimeTicketRequested,
                    userID: "anonymous"
                )
                guard
                    case let .realtimeTicket(ticket, userID, _) = result
                else {
                    throw unexpectedResult("realtime ticket", result)
                }
                guard
                    let url = realtimeWebSocketURL(
                        baseURL: baseURL,
                        userID: userID,
                        ticket: ticket
                    )
                else {
                    throw AgentPleaseAPIError(
                        statusCode: nil,
                        body: nil,
                        message: "The realtime URL could not be created."
                    )
                }
                return RealtimeConnection.open(url: url, session: session)
            },
            sleep: { attempt in
                let delaySeconds = min(30, 1 << min(attempt, 5))
                try await Task.sleep(for: .seconds(delaySeconds))
            }
        )
    }
}