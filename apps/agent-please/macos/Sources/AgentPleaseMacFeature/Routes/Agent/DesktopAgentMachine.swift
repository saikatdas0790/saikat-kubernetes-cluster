import CryptoKit
import Darwin
import Foundation
import HTTPTypes
import MCP
import Observation
import OpenAPIRuntime
import OpenAPIURLSession
import System

private let desktopAgentSystemPrompt = """
You are Agent Please, a desktop automation agent. Complete the user's task with the available tools. Prefer browser DOM and accessibility tools over raw coordinates. Never ask for or type passwords, OTPs, or payment credentials; stop and explain when the user must enter them. When the task is complete, respond with a concise summary of what happened.
"""

private let desktopAgentPerceptionPrompt = """
You are the perception system for a desktop automation agent. Analyze the provided screenshot and tool context. Return only JSON with this shape:
{"summary":"what is visible","visibleText":["important text"],"elements":[{"id":"stable-id","role":"button","label":"Save","bounds":[0,0,100,40],"confidence":0.95}],"confidence":0.9,"requiresVisualReasoning":false}
Use pixel coordinates relative to the image for bounds. Include only elements relevant to the current task. Set requiresVisualReasoning to true when the next action depends on visual details that cannot be represented confidently in this JSON.
"""

private struct DesktopAgentMCPServerConfiguration: Codable, Sendable {
    let name: String
    let command: String
    let arguments: [String]
    let environment: [String: String]?
}

private actor DesktopAgentMCPHost {
    static let shared = DesktopAgentMCPHost()

    private struct RunningServer {
        let client: MCP.Client
        let process: Process
    }

    private struct ToolRoute {
        let serverName: String
        let toolName: String
    }

    private var servers: [String: RunningServer] = [:]
    private var toolRoutes: [String: ToolRoute] = [:]
    private var tools: [AgentTool] = []
    private var started = false

    func start() async throws -> [AgentTool] {
        if started {
            return tools
        }
        let configurations = try loadConfigurations()
        var loadedTools: [AgentTool] = []
        do {
            for configuration in configurations {
                let serverName = exposedComponent(configuration.name)
                let process = Process()
                let inputPipe = Pipe()
                let outputPipe = Pipe()
                let environment = ProcessInfo.processInfo.environment.merging(
                    configuration.environment ?? [:]
                ) { _, new in new }
                let path = environment["PATH"] ?? ""
                var serverEnvironment = environment
                serverEnvironment["PATH"] =
                    "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:" + path
                if configuration.command.contains("/") {
                    process.executableURL = URL(
                        fileURLWithPath: configuration.command
                    )
                    process.arguments = configuration.arguments
                } else {
                    process.executableURL = URL(fileURLWithPath: "/usr/bin/env")
                    process.arguments =
                        [configuration.command] + configuration.arguments
                }
                process.environment = serverEnvironment
                process.standardInput = inputPipe
                process.standardOutput = outputPipe
                process.standardError = FileHandle.nullDevice
                try process.run()

                let transport = StdioTransport(
                    input: FileDescriptor(
                        rawValue: outputPipe.fileHandleForReading.fileDescriptor
                    ),
                    output: FileDescriptor(
                        rawValue: inputPipe.fileHandleForWriting.fileDescriptor
                    )
                )
                let client = MCP.Client(
                    name: "Agent Please",
                    version: "1.0.0"
                )
                do {
                    try await client.connect(transport: transport)
                } catch {
                    process.terminate()
                    throw error
                }
                let (serverTools, _) = try await client.listTools()
                var routes: [String: ToolRoute] = [:]
                for tool in serverTools {
                    let exposedName = exposedComponent(
                        "\(serverName)_\(tool.name)"
                    )
                    routes[exposedName] = ToolRoute(
                        serverName: serverName,
                        toolName: tool.name
                    )
                    loadedTools.append(
                        AgentTool(
                            name: exposedName,
                            description: tool.description ?? "",
                            inputSchema: try AgentJSONValue(tool.inputSchema)
                        )
                    )
                }
                servers[serverName] = RunningServer(
                    client: client,
                    process: process
                )
                for (exposedName, route) in routes {
                    toolRoutes[exposedName] = route
                }
            }
        } catch {
            await stop()
            throw error
        }
        tools = loadedTools
        started = true
        return tools
    }

    func callTool(_ call: AgentToolCall) async throws -> AgentToolResult {
        guard
            let route = toolRoutes[call.name],
            let server = servers[route.serverName]
        else {
            throw DesktopAgentError(
                message: "The tool \(call.name) is not available."
            )
        }
        let arguments: [String: MCP.Value]?
        if case let .object(object) = call.arguments {
            arguments = try object.mapValues { try $0.mcpValue() }
        } else {
            arguments = nil
        }
        let (content, isError) = try await server.client.callTool(
            name: route.toolName,
            arguments: arguments
        )
        return AgentToolResult(
            callID: call.id,
            name: call.name,
            content: content.map { item in
                switch item {
                case let .text(text, _, _):
                    .text(text)
                case let .image(data, mimeType, _, _):
                    .image(base64: data, mimeType: mimeType)
                case let .audio(_, mimeType, _, _):
                    .text("Audio output (\(mimeType)) is not displayed.")
                case let .resource(resource, _, _):
                    .text(String(describing: resource))
                case let .resourceLink(uri, name, _, _, _, _):
                    .text("\(name): \(uri)")
                }
            },
            isError: isError ?? false
        )
    }

    func stop() async {
        for server in servers.values {
            await server.client.disconnect()
            terminateProcessTree(server.process)
        }
        servers.removeAll()
        toolRoutes.removeAll()
        tools.removeAll()
        started = false
    }

    private func loadConfigurations() throws
        -> [DesktopAgentMCPServerConfiguration]
    {
        let directory = FileManager.default.urls(
            for: .applicationSupportDirectory,
            in: .userDomainMask
        )[0].appendingPathComponent("agent-please", isDirectory: true)
        let configurationURL = directory.appendingPathComponent(
            "mcp-servers.json"
        )
        if FileManager.default.fileExists(atPath: configurationURL.path) {
            let data = try Data(contentsOf: configurationURL)
            return try JSONDecoder().decode(
                [DesktopAgentMCPServerConfiguration].self,
                from: data
            )
        }
        return [
            DesktopAgentMCPServerConfiguration(
                name: "chrome-devtools",
                command: "npx",
                arguments: [
                    "-y",
                    "chrome-devtools-mcp@latest",
                    "--no-usage-statistics"
                ],
                environment: nil
            )
        ]
    }

    private func descendantIdentifiers(of processIdentifier: pid_t) -> [pid_t] {
        var childIdentifiers = [pid_t](repeating: 0, count: 64)
        let childCount = proc_listchildpids(
            processIdentifier,
            &childIdentifiers,
            Int32(childIdentifiers.count * MemoryLayout<pid_t>.size)
        )
        guard childCount > 0 else {
            return []
        }
        return childIdentifiers.prefix(Int(childCount)).flatMap { child in
            child > 0
                ? [child] + descendantIdentifiers(of: child)
                : []
        }
    }

    private func terminateProcessTree(_ process: Process) {
        for identifier in descendantIdentifiers(
            of: process.processIdentifier
        ) {
            kill(identifier, SIGTERM)
        }
        if process.isRunning {
            process.terminate()
        }
    }

    private func exposedComponent(_ value: String) -> String {
        let allowed = CharacterSet.alphanumerics.union(
            CharacterSet(charactersIn: "_-")
        )
        return value.unicodeScalars.map { scalar in
            allowed.contains(scalar) ? String(scalar) : "_"
        }.joined()
    }
}

private struct DesktopAgentBearerAuthenticationMiddleware: ClientMiddleware {
    let token: String

    @concurrent
    func intercept(
        _ request: HTTPTypes.HTTPRequest,
        body: OpenAPIRuntime.HTTPBody?,
        baseURL: URL,
        operationID: String,
        next: @concurrent @Sendable (
            HTTPTypes.HTTPRequest,
            OpenAPIRuntime.HTTPBody?,
            URL
        ) async throws -> (
            HTTPTypes.HTTPResponse,
            OpenAPIRuntime.HTTPBody?
        )
    ) async throws -> (HTTPTypes.HTTPResponse, OpenAPIRuntime.HTTPBody?) {
        var request = request
        request.headerFields[.authorization] = "Bearer \(token)"
        return try await next(request, body, baseURL)
    }
}

private struct DesktopAgentThinkingSessionClient: Sendable {
    let configuration: DesktopAuthConfiguration

    func createSession(
        provider: AgentProvider? = nil,
        excludedProviders: [AgentProvider] = []
    ) async throws -> AgentProviderSession {
        guard let credentials = try DesktopKeychainStore().read() else {
            throw DesktopAgentError(
                message: "Sign in before starting an agent task."
            )
        }
        let client = Client(
            serverURL: configuration.apiBaseURL,
            transport: URLSessionTransport(
                configuration: .init(session: .shared)
            ),
            middlewares: [
                DesktopAgentBearerAuthenticationMiddleware(
                    token: credentials.token
                )
            ]
        )
        let excluded: [Components.Schemas.ThinkingProvider]?
        if let provider {
            excluded = Components.Schemas.ThinkingProvider.allCases.filter {
                $0.rawValue != provider.rawValue
            }
        } else if !excludedProviders.isEmpty {
            excluded = excludedProviders.compactMap {
                Components.Schemas.ThinkingProvider(rawValue: $0.rawValue)
            }
        } else {
            excluded = nil
        }
        let request = Components.Schemas.ThinkingSessionRequestedRequest(
            _type: .thinking_period_session_period_requested,
            payload: .init(excludedProviders: excluded)
        )
        let output = try await client.postUserTransition(
            Operations.postUserTransition.Input(
                path: .init(userId: credentials.userId),
                body: .json(
                    .thinking_period_session_period_requested(request)
                )
            )
        )
        switch output {
        case let .ok(ok):
            let envelope = try ok.body.json
            switch envelope {
            case let .thinking_period_session_period_created(created):
                return try AgentProviderSession(created.payload)
            case let .thinking_period_session_period_failed(failed):
                let error = failed.payload.error
                throw DesktopAgentError(
                    statusCode: nil,
                    body: "",
                    message: error.message
                )
            default:
                throw DesktopAgentError(
                    message: "The thinking session response was unexpected."
                )
            }
        case let .default(statusCode, response):
            let body = try? response.body.json
            throw DesktopAgentError(
                statusCode: statusCode,
                body: "",
                message:
                    body?.payload.error.message
                    ?? "The thinking session request failed."
            )
        }
    }
}

extension AgentProviderSession {
    fileprivate init(_ response: Components.Schemas.ThinkingSessionResponse)
        throws
    {
        guard let provider = AgentProvider(rawValue: response.provider.rawValue)
        else {
            throw DesktopAgentError(
                message: "The thinking provider is not supported."
            )
        }
        switch response.transport {
        case let .aws_period_bedrock(transport):
            self.init(
                provider: provider,
                transport: .aws(
                    region: transport.region,
                    modelId: transport.modelId,
                    accessKeyId: transport.credentials.accessKeyId,
                    secretAccessKey: transport.credentials.secretAccessKey,
                    sessionToken: transport.credentials.sessionToken,
                    expiresAt: transport.credentials.expiresAt
                )
            )
        case let .google_period_vertex(transport):
            self.init(
                provider: provider,
                transport: .google(
                    projectId: transport.projectId,
                    location: transport.location,
                    modelId: transport.modelId,
                    accessToken: transport.accessToken,
                    expiresAt: transport.expiresAt
                )
            )
        case let .azure_period_responses(transport):
            guard let endpoint = URL(string: transport.endpoint) else {
                throw DesktopAgentError(
                    message: "The Azure endpoint is invalid."
                )
            }
            self.init(
                provider: provider,
                transport: .azure(
                    endpoint: endpoint,
                    deployment: transport.deployment,
                    accessToken: transport.accessToken,
                    expiresAt: transport.expiresAt
                )
            )
        }
    }
}

extension DesktopAgentMachine.Actors {
    public static func live(
        configuration: DesktopAuthConfiguration = .live()
    ) -> DesktopAgentMachine.Actors {
        let sessionClient = DesktopAgentThinkingSessionClient(
            configuration: configuration
        )
        return DesktopAgentMachine.Actors(
            prepare: {
                let session = try await sessionClient.createSession()
                let tools = try await DesktopAgentMCPHost.shared.start()
                return (session, tools)
            },
            nextTurn: { session, messages, tools in
                func respond(
                    using activeSession: AgentProviderSession
                ) async throws -> AgentModelTurn {
                    switch activeSession.transport {
                    case let .aws(
                        region,
                        modelId,
                        accessKeyId,
                        secretAccessKey,
                        sessionToken,
                        _
                    ):
                        return try await DesktopAgentAWSProviderClient(
                            region: region,
                            modelId: modelId,
                            accessKeyId: accessKeyId,
                            secretAccessKey: secretAccessKey,
                            sessionToken: sessionToken
                        ).respond(messages: messages, tools: tools)
                    case let .google(
                        projectId,
                        location,
                        modelId,
                        accessToken,
                        _
                    ):
                        return try await DesktopAgentGoogleProviderClient(
                            projectId: projectId,
                            location: location,
                            modelId: modelId,
                            accessToken: accessToken
                        ).respond(messages: messages, tools: tools)
                    case let .azure(
                        endpoint,
                        deployment,
                        accessToken,
                        _
                    ):
                        return try await DesktopAgentAzureProviderClient(
                            endpoint: endpoint,
                            deployment: deployment,
                            accessToken: accessToken
                        ).respond(messages: messages, tools: tools)
                    }
                }

                var activeSession = session
                if activeSession.expiresAt.timeIntervalSinceNow < 60 {
                    activeSession = try await sessionClient.createSession(
                        provider: activeSession.provider
                    )
                }
                do {
                    let turn = try await respond(using: activeSession)
                    return (activeSession, turn)
                } catch is CancellationError {
                    throw CancellationError()
                } catch {
                    let fallbackSession = try await sessionClient.createSession(
                        excludedProviders: [activeSession.provider]
                    )
                    let turn = try await respond(using: fallbackSession)
                    return (fallbackSession, turn)
                }
            },
            callTool: { call in
                try await DesktopAgentMCPHost.shared.callTool(call)
            },
            perceive: { results in
                let perceptionSession = try await sessionClient.createSession(
                    excludedProviders: [.amazonErgo]
                )
                let client = DesktopAgentPerceptionClient(
                    session: perceptionSession
                )
                var perceivedResults: [AgentToolResult] = []
                for result in results {
                    let hasImages = result.content.contains { content in
                        if case .image = content {
                            return true
                        }
                        return false
                    }
                    if hasImages {
                        perceivedResults.append(try await client.perceive(result))
                    } else {
                        perceivedResults.append(result)
                    }
                }
                return perceivedResults
            },
            stop: {
                await DesktopAgentMCPHost.shared.stop()
            }
        )
    }
}

struct DesktopAgentProviderHTTP: Sendable {
    func send(_ request: URLRequest) async throws -> Data {
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let httpResponse = response as? HTTPURLResponse else {
            throw DesktopAgentError(
                message: "The provider returned an invalid response."
            )
        }
        guard (200..<300).contains(httpResponse.statusCode) else {
            throw DesktopAgentError(
                statusCode: httpResponse.statusCode,
                body: String(data: data, encoding: .utf8) ?? "",
                message: "The provider request failed with HTTP \(httpResponse.statusCode)."
            )
        }
        return data
    }

    func decodeJSON(_ data: Data) throws -> AgentJSONValue {
        do {
            return try JSONDecoder().decode(AgentJSONValue.self, from: data)
        } catch {
            throw DesktopAgentError(
                body: String(data: data, encoding: .utf8) ?? "",
                message: "The provider returned invalid JSON."
            )
        }
    }
}

struct DesktopAgentAWSProviderClient: Sendable {
    let region: String
    let modelId: String
    let accessKeyId: String
    let secretAccessKey: String
    let sessionToken: String

    let http = DesktopAgentProviderHTTP()

    func respond(
        messages: [AgentMessage],
        tools: [AgentTool],
        systemPrompt: String = desktopAgentSystemPrompt
    ) async throws -> AgentModelTurn {
        var body: [String: AgentJSONValue] = [
            "system": .array([
                .object(["text": .string(systemPrompt)])
            ]),
            "messages": .array(messages.map(converseMessage))
        ]
        if !tools.isEmpty {
            body["toolConfig"] = .object([
                "tools": .array(
                    tools.map { tool in
                        .object([
                            "toolSpec": .object([
                                "name": .string(tool.name),
                                "description": .string(tool.description),
                                "inputSchema": .object([
                                    "json": tool.inputSchema
                                ])
                            ])
                        ])
                    }
                )
            ])
        }
        let payload = try JSONEncoder().encode(AgentJSONValue.object(body))
        let allowed = CharacterSet(
            charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~"
        )
        let encodedModelId =
            modelId.addingPercentEncoding(withAllowedCharacters: allowed)
            ?? modelId
        guard
            let url = URL(
                string: "https://bedrock-runtime.\(region).amazonaws.com/model/\(encodedModelId)/converse"
            )
        else {
            throw DesktopAgentError(message: "The Bedrock URL is invalid.")
        }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 300
        request.httpBody = payload
        let host = "bedrock-runtime.\(region).amazonaws.com"
        let amzDate = Self.timestamp(Date())
        let headers = [
            "content-type": "application/json",
            "host": host,
            "x-amz-date": amzDate,
            "x-amz-security-token": sessionToken
        ]
        try sign(
            &request,
            payload: payload,
            headers: headers,
            canonicalURI: "/model/\(encodedModelId)/converse",
            amzDate: amzDate,
            host: host
        )
        let data = try await http.send(request)
        return try parseResponse(data)
    }

    private func converseMessage(_ message: AgentMessage) -> AgentJSONValue {
        switch message {
        case let .user(text):
            return .object([
                "role": .string("user"),
                "content": .array([.object(["text": .string(text)])])
            ])
        case let .assistant(text):
            return .object([
                "role": .string("assistant"),
                "content": .array([.object(["text": .string(text)])])
            ])
        case let .toolCalls(calls):
            return .object([
                "role": .string("assistant"),
                "content": .array(
                    calls.map { call in
                        .object([
                            "toolUse": .object([
                                "toolUseId": .string(call.id),
                                "name": .string(call.name),
                                "input": call.arguments
                            ])
                        ])
                    }
                )
            ])
        case let .toolResults(results):
            return .object([
                "role": .string("user"),
                "content": .array(
                    results.map { result in
                        .object([
                            "toolResult": .object([
                                "toolUseId": .string(result.callID),
                                "status": .string(
                                    result.isError ? "error" : "success"
                                ),
                                "content": .array(
                                    result.content.map(toolResultContent)
                                )
                            ])
                        ])
                    }
                )
            ])
        }
    }

    private func toolResultContent(
        _ content: AgentToolContent
    ) -> AgentJSONValue {
        switch content {
        case let .text(text):
            return .object(["text": .string(text)])
        case .image:
            return .object([
                "text": .string(
                    "Image output was omitted because Ergo 1.0 is text-only."
                )
            ])
        }
    }

    func parseResponse(_ data: Data) throws -> AgentModelTurn {
        let root = try http.decodeJSON(data)
        guard
            let output = root.objectValue?["output"]?.objectValue,
            let message = output["message"]?.objectValue,
            let content = message["content"]?.arrayValue
        else {
            throw DesktopAgentError(
                body: String(data: data, encoding: .utf8) ?? "",
                message: "Bedrock returned an unexpected response."
            )
        }
        var texts: [String] = []
        var calls: [AgentToolCall] = []
        for block in content {
            guard let object = block.objectValue else { continue }
            if let text = object["text"]?.stringValue {
                texts.append(text)
            }
            if
                let toolUse = object["toolUse"]?.objectValue,
                let id = toolUse["toolUseId"]?.stringValue,
                let name = toolUse["name"]?.stringValue
            {
                calls.append(
                    AgentToolCall(
                        id: id,
                        name: name,
                        arguments: toolUse["input"] ?? .object([:])
                    )
                )
            }
        }
        if !calls.isEmpty {
            return .toolCalls(calls)
        }
        return .message(texts.joined(separator: "\n"))
    }

    private func sign(
        _ request: inout URLRequest,
        payload: Data,
        headers: [String: String],
        canonicalURI: String,
        amzDate: String,
        host: String
    ) throws {
        let sortedHeaders = headers
            .map { ($0.key.lowercased(), $0.value) }
            .sorted { $0.0 < $1.0 }
        let signedHeaders = sortedHeaders.map(\.0).joined(separator: ";")
        let canonicalHeaders = sortedHeaders
            .map { "\($0.0):\($0.1)\n" }
            .joined()
        let payloadHash = Self.hex(SHA256.hash(data: payload))
        let canonicalRequest = [
            "POST",
            canonicalURI,
            "",
            canonicalHeaders,
            signedHeaders,
            payloadHash
        ].joined(separator: "\n")
        let dateStamp = String(amzDate.prefix(8))
        let credentialScope =
            "\(dateStamp)/\(region)/bedrock/aws4_request"
        let stringToSign = [
            "AWS4-HMAC-SHA256",
            amzDate,
            credentialScope,
            Self.hex(SHA256.hash(data: Data(canonicalRequest.utf8)))
        ].joined(separator: "\n")
        let dateKey = Self.hmac(
            Data("AWS4\(secretAccessKey)".utf8),
            dateStamp
        )
        let regionKey = Self.hmac(dateKey, region)
        let serviceKey = Self.hmac(regionKey, "bedrock")
        let signingKey = Self.hmac(serviceKey, "aws4_request")
        let signature = Self.hex(Self.hmac(signingKey, stringToSign))
        request.setValue("application/json", forHTTPHeaderField: "content-type")
        request.setValue(host, forHTTPHeaderField: "host")
        request.setValue(amzDate, forHTTPHeaderField: "x-amz-date")
        request.setValue(
            sessionToken,
            forHTTPHeaderField: "x-amz-security-token"
        )
        request.setValue(
            "AWS4-HMAC-SHA256 Credential=\(accessKeyId)/\(credentialScope), SignedHeaders=\(signedHeaders), Signature=\(signature)",
            forHTTPHeaderField: "Authorization"
        )
    }

    private static func timestamp(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(secondsFromGMT: 0)
        formatter.dateFormat = "yyyyMMdd'T'HHmmss'Z'"
        return formatter.string(from: date)
    }

    private static func hex(_ digest: SHA256.Digest) -> String {
        digest.map { String(format: "%02x", $0) }.joined()
    }

    private static func hex(_ data: Data) -> String {
        data.map { String(format: "%02x", $0) }.joined()
    }

    private static func hmac(_ key: Data, _ value: String) -> Data {
        let authenticationCode = HMAC<SHA256>.authenticationCode(
            for: Data(value.utf8),
            using: SymmetricKey(data: key)
        )
        return Data(authenticationCode)
    }
}

struct DesktopAgentGoogleProviderClient: Sendable {
    let projectId: String
    let location: String
    let modelId: String
    let accessToken: String

    let http = DesktopAgentProviderHTTP()

    func respond(
        messages: [AgentMessage],
        tools: [AgentTool],
        systemPrompt: String = desktopAgentSystemPrompt
    ) async throws -> AgentModelTurn {
        var body: [String: AgentJSONValue] = [
            "systemInstruction": .object([
                "parts": .array([
                    .object(["text": .string(systemPrompt)])
                ])
            ]),
            "contents": .array(messages.map(geminiContent))
        ]
        if !tools.isEmpty {
            body["tools"] = .array([
                .object([
                    "functionDeclarations": .array(
                        tools.map { tool in
                            .object([
                                "name": .string(tool.name),
                                "description": .string(tool.description),
                                "parameters": tool.inputSchema
                            ])
                        }
                    )
                ])
            ])
        }
        let endpoint =
            location == "us" || location == "eu"
            ? "https://aiplatform.\(location).rep.googleapis.com"
            : "https://\(location)-aiplatform.googleapis.com"
        guard
            let url = URL(
                string: "\(endpoint)/v1beta1/projects/\(projectId)/locations/\(location)/publishers/google/models/\(modelId):generateContent"
            )
        else {
            throw DesktopAgentError(message: "The Vertex URL is invalid.")
        }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 300
        request.httpBody = try JSONEncoder().encode(
            AgentJSONValue.object(body)
        )
        request.setValue(
            "application/json",
            forHTTPHeaderField: "content-type"
        )
        request.setValue(
            "Bearer \(accessToken)",
            forHTTPHeaderField: "authorization"
        )
        let data = try await http.send(request)
        return try parseResponse(data)
    }

    private func geminiContent(_ message: AgentMessage) -> AgentJSONValue {
        switch message {
        case let .user(text):
            return .object([
                "role": .string("user"),
                "parts": .array([.object(["text": .string(text)])])
            ])
        case let .assistant(text):
            return .object([
                "role": .string("model"),
                "parts": .array([.object(["text": .string(text)])])
            ])
        case let .toolCalls(calls):
            return .object([
                "role": .string("model"),
                "parts": .array(
                    calls.map { call in
                        var part: [String: AgentJSONValue] = [
                            "functionCall": .object([
                                "id": .string(call.id),
                                "name": .string(call.name),
                                "args": call.arguments
                            ])
                        ]
                        if let thoughtSignature = call.thoughtSignature {
                            part["thoughtSignature"] =
                                .string(thoughtSignature)
                        }
                        return .object(part)
                    }
                )
            ])
        case let .toolResults(results):
            return .object([
                "role": .string("user"),
                "parts": .array(
                    results.map(geminiFunctionResponse)
                )
            ])
        }
    }

    private func geminiFunctionResponse(
        _ result: AgentToolResult
    ) -> AgentJSONValue {
        let text = result.content.compactMap { content -> String? in
            if case let .text(value) = content {
                return value
            }
            return nil
        }.joined(separator: "\n")
        var response: [String: AgentJSONValue] = [
            "id": .string(result.callID),
            "name": .string(result.name),
            "response": .object(["content": .string(text)])
        ]
        let imageParts = result.content.compactMap { content
            -> AgentJSONValue? in
            guard case let .image(base64, mimeType) = content else {
                return nil
            }
            return .object([
                "inlineData": .object([
                    "mimeType": .string(mimeType),
                    "data": .string(base64)
                ])
            ])
        }
        if !imageParts.isEmpty {
            response["parts"] = .array(imageParts)
        }
        return .object([
            "functionResponse": .object(response)
        ])
    }

    func parseResponse(_ data: Data) throws -> AgentModelTurn {
        let root = try http.decodeJSON(data)
        guard
            let candidate = root.objectValue?["candidates"]?.arrayValue?.first,
            let content = candidate.objectValue?["content"]?.objectValue,
            let parts = content["parts"]?.arrayValue
        else {
            throw DesktopAgentError(
                body: String(data: data, encoding: .utf8) ?? "",
                message: "Vertex returned an unexpected response."
            )
        }
        var texts: [String] = []
        var calls: [AgentToolCall] = []
        for (index, part) in parts.enumerated() {
            guard let object = part.objectValue else { continue }
            if let text = object["text"]?.stringValue {
                texts.append(text)
            }
            if
                let functionCall = object["functionCall"]?.objectValue,
                let name = functionCall["name"]?.stringValue
            {
                calls.append(
                    AgentToolCall(
                        id:
                            functionCall["id"]?.stringValue
                            ?? "call_\(index)",
                        name: name,
                        arguments: functionCall["args"] ?? .object([:]),
                        thoughtSignature:
                            object["thoughtSignature"]?.stringValue
                            ?? object["thought_signature"]?.stringValue
                            ?? functionCall["thoughtSignature"]?.stringValue
                            ?? functionCall["thought_signature"]?.stringValue
                    )
                )
            }
        }
        if !calls.isEmpty {
            return .toolCalls(calls)
        }
        return .message(texts.joined(separator: "\n"))
    }
}

struct DesktopAgentAzureProviderClient: Sendable {
    let endpoint: URL
    let deployment: String
    let accessToken: String

    let http = DesktopAgentProviderHTTP()

    func respond(
        messages: [AgentMessage],
        tools: [AgentTool],
        systemPrompt: String = desktopAgentSystemPrompt
    ) async throws -> AgentModelTurn {
        var body: [String: AgentJSONValue] = [
            "model": .string(deployment),
            "instructions": .string(systemPrompt),
            "input": .array(messages.flatMap(responseInputItems))
        ]
        if !tools.isEmpty {
            body["tools"] = .array(
                tools.map { tool in
                    .object([
                        "type": .string("function"),
                        "name": .string(tool.name),
                        "description": .string(tool.description),
                        "parameters": tool.inputSchema
                    ])
                }
            )
        }
        guard
            let url = URL(
                string: endpoint.absoluteString
                    .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
                    + "/responses"
            )
        else {
            throw DesktopAgentError(message: "The Azure URL is invalid.")
        }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 300
        request.httpBody = try JSONEncoder().encode(
            AgentJSONValue.object(body)
        )
        request.setValue(
            "application/json",
            forHTTPHeaderField: "content-type"
        )
        request.setValue(
            "Bearer \(accessToken)",
            forHTTPHeaderField: "authorization"
        )
        let data = try await http.send(request)
        return try parseResponse(data)
    }

    private func responseInputItems(
        _ message: AgentMessage
    ) -> [AgentJSONValue] {
        switch message {
        case let .user(text):
            return [
                .object([
                    "role": .string("user"),
                    "content": .array([
                        .object([
                            "type": .string("input_text"),
                            "text": .string(text)
                        ])
                    ])
                ])
            ]
        case let .assistant(text):
            return [
                .object([
                    "role": .string("assistant"),
                    "content": .array([
                        .object([
                            "type": .string("output_text"),
                            "text": .string(text)
                        ])
                    ])
                ])
            ]
        case let .toolCalls(calls):
            return calls.map { call in
                let arguments =
                    (try? JSONEncoder().encode(call.arguments))
                    .flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
                return .object([
                    "type": .string("function_call"),
                    "call_id": .string(call.id),
                    "name": .string(call.name),
                    "arguments": .string(arguments)
                ])
            }
        case let .toolResults(results):
            return results.map { result in
                let text = result.content.compactMap { content -> String? in
                    if case let .text(value) = content {
                        return value
                    }
                    return nil
                }.joined(separator: "\n")
                let output: AgentJSONValue
                let hasImages = result.content.contains { content in
                    if case .image = content {
                        return true
                    }
                    return false
                }
                if hasImages {
                    var items: [AgentJSONValue] = []
                    if !text.isEmpty {
                        items.append(
                            .object([
                                "type": .string("input_text"),
                                "text": .string(text)
                            ])
                        )
                    }
                    for content in result.content {
                        if case let .image(base64, mimeType) = content {
                            items.append(
                                .object([
                                    "type": .string("input_image"),
                                    "image_url": .string(
                                        "data:\(mimeType);base64,\(base64)"
                                    )
                                ])
                            )
                        }
                    }
                    output = .array(items)
                } else {
                    output = .string(text)
                }
                return .object([
                    "type": .string("function_call_output"),
                    "call_id": .string(result.callID),
                    "output": output
                ])
            }
        }
    }

    func parseResponse(_ data: Data) throws -> AgentModelTurn {
        let root = try http.decodeJSON(data)
        guard
            let output = root.objectValue?["output"]?.arrayValue
        else {
            throw DesktopAgentError(
                body: String(data: data, encoding: .utf8) ?? "",
                message: "Azure returned an unexpected response."
            )
        }
        var texts: [String] = []
        var calls: [AgentToolCall] = []
        for item in output {
            guard let object = item.objectValue else { continue }
            if
                object["type"]?.stringValue == "function_call",
                let callID = object["call_id"]?.stringValue,
                let name = object["name"]?.stringValue
            {
                let argumentsString =
                    object["arguments"]?.stringValue ?? "{}"
                let arguments =
                    (try? JSONDecoder().decode(
                        AgentJSONValue.self,
                        from: Data(argumentsString.utf8)
                    )) ?? .object([:])
                calls.append(
                    AgentToolCall(
                        id: callID,
                        name: name,
                        arguments: arguments
                    )
                )
            }
            if
                object["type"]?.stringValue == "message",
                let content = object["content"]?.arrayValue
            {
                for block in content {
                    guard let blockObject = block.objectValue else {
                        continue
                    }
                    if
                        blockObject["type"]?.stringValue == "output_text",
                        let text = blockObject["text"]?.stringValue
                    {
                        texts.append(text)
                    }
                }
            }
        }
        if !calls.isEmpty {
            return .toolCalls(calls)
        }
        if let outputText = root.objectValue?["output_text"]?.stringValue {
            return .message(outputText)
        }
        return .message(texts.joined(separator: "\n"))
    }
}

struct DesktopAgentPerceptionClient: Sendable {
    let session: AgentProviderSession

    func perceive(_ result: AgentToolResult) async throws -> AgentToolResult {
        let textContext = result.content.compactMap { content -> String? in
            guard case let .text(text) = content else {
                return nil
            }
            return text
        }.joined(separator: "\n")
        let images = result.content.filter { content in
            if case .image = content {
                return true
            }
            return false
        }
        let prompt = """
        Analyze the screenshot attached to tool result \(result.name).
        Tool context:
        \(textContext)
        """
        let request = AgentToolResult(
            callID: result.callID,
            name: result.name,
            content: [.text(prompt)] + images,
            isError: result.isError
        )
        let turn: AgentModelTurn
        switch session.transport {
        case .aws:
            throw DesktopAgentError(
                message: "Perception requires a multimodal provider."
            )
        case let .google(
            projectId,
            location,
            modelId,
            accessToken,
            _
        ):
            turn = try await DesktopAgentGoogleProviderClient(
                projectId: projectId,
                location: location,
                modelId: modelId,
                accessToken: accessToken
            ).respond(
                messages: [.toolResults([request])],
                tools: [],
                systemPrompt: desktopAgentPerceptionPrompt
            )
        case let .azure(
            endpoint,
            deployment,
            accessToken,
            _
        ):
            turn = try await DesktopAgentAzureProviderClient(
                endpoint: endpoint,
                deployment: deployment,
                accessToken: accessToken
            ).respond(
                messages: [.toolResults([request])],
                tools: [],
                systemPrompt: desktopAgentPerceptionPrompt
            )
        }
        guard case let .message(text) = turn else {
            throw DesktopAgentError(
                message: "The perception provider returned an unexpected response."
            )
        }
        let perceptionText: String
        if let observation = AgentPerceptionObservation.parse(text) {
            perceptionText = "Screen perception (JSON):\n\(observation.plannerText)"
        } else {
            perceptionText = "Screen perception:\n\(text)"
        }
        let preservedText = result.content.filter { content in
            if case .text = content {
                return true
            }
            return false
        }
        return AgentToolResult(
            callID: result.callID,
            name: result.name,
            content: preservedText + [.text(perceptionText)],
            isError: result.isError
        )
    }
}

public indirect enum AgentJSONValue: Codable, Equatable, Sendable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([AgentJSONValue])
    case object([String: AgentJSONValue])

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let value = try? container.decode(Bool.self) {
            self = .bool(value)
        } else if let value = try? container.decode(Int.self) {
            self = .number(Double(value))
        } else if let value = try? container.decode(Double.self) {
            self = .number(value)
        } else if let value = try? container.decode(String.self) {
            self = .string(value)
        } else if let value = try? container.decode([AgentJSONValue].self) {
            self = .array(value)
        } else if let value = try? container.decode([String: AgentJSONValue].self) {
            self = .object(value)
        } else {
            throw DecodingError.dataCorruptedError(
                in: container,
                debugDescription: "Unsupported JSON value"
            )
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .null:
            try container.encodeNil()
        case let .bool(value):
            try container.encode(value)
        case let .number(value):
            if value.rounded() == value {
                try container.encode(Int(value))
            } else {
                try container.encode(value)
            }
        case let .string(value):
            try container.encode(value)
        case let .array(value):
            try container.encode(value)
        case let .object(value):
            try container.encode(value)
        }
    }

    public var objectValue: [String: AgentJSONValue]? {
        guard case let .object(value) = self else { return nil }
        return value
    }

    public var arrayValue: [AgentJSONValue]? {
        guard case let .array(value) = self else { return nil }
        return value
    }

    public var stringValue: String? {
        guard case let .string(value) = self else { return nil }
        return value
    }

    public init(_ value: MCP.Value) throws {
        let data = try JSONEncoder().encode(value)
        self = try JSONDecoder().decode(AgentJSONValue.self, from: data)
    }

    public func mcpValue() throws -> MCP.Value {
        let data = try JSONEncoder().encode(self)
        return try JSONDecoder().decode(MCP.Value.self, from: data)
    }
}

public struct AgentTool: Equatable, Sendable {
    public let name: String
    public let description: String
    public let inputSchema: AgentJSONValue

    public init(name: String, description: String, inputSchema: AgentJSONValue) {
        self.name = name
        self.description = description
        self.inputSchema = inputSchema
    }
}

public struct AgentToolCall: Equatable, Sendable {
    public let id: String
    public let name: String
    public let arguments: AgentJSONValue
    public let thoughtSignature: String?

    public init(
        id: String,
        name: String,
        arguments: AgentJSONValue,
        thoughtSignature: String? = nil
    ) {
        self.id = id
        self.name = name
        self.arguments = arguments
        self.thoughtSignature = thoughtSignature
    }
}

public enum AgentToolContent: Equatable, Sendable {
    case text(String)
    case image(base64: String, mimeType: String)
}

public struct AgentPerceptionObservation: Codable, Equatable, Sendable {
    public struct Element: Codable, Equatable, Sendable {
        public let id: String
        public let role: String
        public let label: String
        public let bounds: [Double]
        public let confidence: Double
    }

    public let summary: String
    public let visibleText: [String]
    public let elements: [Element]
    public let confidence: Double
    public let requiresVisualReasoning: Bool

    public static func parse(_ text: String) -> AgentPerceptionObservation? {
        var json = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if json.hasPrefix("```"), let firstNewline = json.firstIndex(of: "\n") {
            json = String(json[json.index(after: firstNewline)...])
            if let closingFence = json.range(of: "```", options: .backwards) {
                json = String(json[..<closingFence.lowerBound])
            }
        }
        return try? JSONDecoder().decode(
            AgentPerceptionObservation.self,
            from: Data(json.utf8)
        )
    }

    public var plannerText: String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        guard let data = try? encoder.encode(self),
              let json = String(data: data, encoding: .utf8)
        else {
            return summary
        }
        return json
    }
}

public struct AgentToolResult: Equatable, Sendable {
    public let callID: String
    public let name: String
    public let content: [AgentToolContent]
    public let isError: Bool

    public init(
        callID: String,
        name: String,
        content: [AgentToolContent],
        isError: Bool
    ) {
        self.callID = callID
        self.name = name
        self.content = content
        self.isError = isError
    }
}

public enum AgentModelTurn: Equatable, Sendable {
    case message(String)
    case toolCalls([AgentToolCall])
}

public enum AgentMessage: Equatable, Sendable {
    case user(String)
    case assistant(String)
    case toolCalls([AgentToolCall])
    case toolResults([AgentToolResult])
}

public enum AgentProvider: String, Codable, Equatable, Sendable {
    case amazonErgo = "amazon-ergo"
    case googleGeminiNeon = "google-gemini-neon"
    case azureGptSol = "azure-gpt-sol"
}

public struct AgentProviderSession: Equatable, Sendable {
    public enum Transport: Equatable, Sendable {
        case aws(
            region: String,
            modelId: String,
            accessKeyId: String,
            secretAccessKey: String,
            sessionToken: String,
            expiresAt: Date
        )
        case google(
            projectId: String,
            location: String,
            modelId: String,
            accessToken: String,
            expiresAt: Date
        )
        case azure(
            endpoint: URL,
            deployment: String,
            accessToken: String,
            expiresAt: Date
        )
    }

    public let provider: AgentProvider
    public let transport: Transport

    public init(provider: AgentProvider, transport: Transport) {
        self.provider = provider
        self.transport = transport
    }

    public var expiresAt: Date {
        switch transport {
        case let .aws(_, _, _, _, _, expiresAt),
             let .google(_, _, _, _, expiresAt),
             let .azure(_, _, _, expiresAt):
            expiresAt
        }
    }

    public var supportsVision: Bool {
        switch transport {
        case .aws:
            false
        case .google, .azure:
            true
        }
    }
}

public struct AgentTask: Equatable, Identifiable, Sendable {
    public let id: UUID
    public let goal: String
    public var generation: Int
    public var messages: [AgentMessage]
    public var stepCount: Int

    public init(
        id: UUID,
        goal: String,
        generation: Int = 0,
        messages: [AgentMessage],
        stepCount: Int = 0
    ) {
        self.id = id
        self.goal = goal
        self.generation = generation
        self.messages = messages
        self.stepCount = stepCount
    }
}

public struct DesktopAgentError: Error, Equatable, LocalizedError, Sendable {
    public let statusCode: Int?
    public let body: String
    public let message: String

    public init(statusCode: Int? = nil, body: String = "", message: String) {
        self.statusCode = statusCode
        self.body = body
        self.message = message
    }

    public var errorDescription: String? {
        if !body.isEmpty {
            return body
        }
        return message
    }
}

@MainActor
@Observable
public final class DesktopAgentMachine {
    public enum State: Equatable, Sendable {
        case idle
        case preparing(AgentTask)
        case running(AgentTask, AgentProviderSession, [AgentTool])
        case stopping(AgentTask)
        case stopped(AgentTask)
        case completed(AgentTask, String)
        case failed(AgentTask?, String)
    }

    public enum Event: Sendable {
        case startRequested(taskID: UUID, goal: String)
        case prepared(
            taskID: UUID,
            generation: Int,
            session: AgentProviderSession,
            tools: [AgentTool]
        )
        case modelTurnReceived(
            taskID: UUID,
            generation: Int,
            session: AgentProviderSession,
            turn: AgentModelTurn
        )
        case toolResultsReceived(
            taskID: UUID,
            generation: Int,
            results: [AgentToolResult]
        )
        case perceptionCompleted(
            taskID: UUID,
            generation: Int,
            results: [AgentToolResult]
        )
        case stopRequested
        case stopFinished(taskID: UUID, generation: Int)
        case failed(taskID: UUID?, generation: Int?, message: String)
        case reset
    }

    public enum Effect: Equatable, Sendable {
        case prepare(AgentTask)
        case requestTurn(AgentTask, AgentProviderSession, [AgentTool])
        case callTools(
            AgentTask,
            AgentProviderSession,
            [AgentTool],
            [AgentToolCall]
        )
        case perceive(
            AgentTask,
            AgentProviderSession,
            [AgentTool],
            [AgentToolResult]
        )
        case stop(AgentTask)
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
        public var prepare: @Sendable () async throws -> (
            AgentProviderSession,
            [AgentTool]
        )
        public var nextTurn: @Sendable (
            AgentProviderSession,
            [AgentMessage],
            [AgentTool]
        ) async throws -> (AgentProviderSession, AgentModelTurn)
        public var callTool: @Sendable (AgentToolCall) async throws
            -> AgentToolResult
        public var perceive: @Sendable ([AgentToolResult]) async throws
            -> [AgentToolResult]
        public var stop: @Sendable () async -> Void

        public init(
            prepare: @escaping @Sendable () async throws -> (
                AgentProviderSession,
                [AgentTool]
            ),
            nextTurn: @escaping @Sendable (
                AgentProviderSession,
                [AgentMessage],
                [AgentTool]
            ) async throws -> (AgentProviderSession, AgentModelTurn),
            callTool: @escaping @Sendable (AgentToolCall) async throws
                -> AgentToolResult,
            perceive: @escaping @Sendable ([AgentToolResult]) async throws
                -> [AgentToolResult] = { $0 },
            stop: @escaping @Sendable () async -> Void
        ) {
            self.prepare = prepare
            self.nextTurn = nextTurn
            self.callTool = callTool
            self.perceive = perceive
            self.stop = stop
        }
    }

    public private(set) var state: State

    private let actors: Actors
    private var activeEffectTask: Task<Void, Never>?

    public init(state: State = .idle, actors: Actors) {
        self.state = state
        self.actors = actors
    }

    public func send(_ event: Event) {
        let transition = Self.transition(from: state, on: event)
        state = transition.state
        run(transition.effect)
    }

    public static func transition(from state: State, on event: Event) -> Transition {
        switch (state, event) {
        case let (.idle, .startRequested(taskID, goal)),
             let (.stopped, .startRequested(taskID, goal)),
             let (.completed, .startRequested(taskID, goal)),
             let (.failed, .startRequested(taskID, goal)):
            let trimmedGoal = goal.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmedGoal.isEmpty else {
                return Transition(state: .failed(nil, "Enter a task first."))
            }
            let task = AgentTask(
                id: taskID,
                goal: trimmedGoal,
                messages: [.user(trimmedGoal)]
            )
            return Transition(state: .preparing(task), effect: .prepare(task))

        case let (.preparing(task), .prepared(taskID, generation, session, tools)):
            guard task.id == taskID, task.generation == generation else {
                return Transition(state: state)
            }
            return Transition(
                state: .running(task, session, tools),
                effect: .requestTurn(task, session, tools)
            )

        case let (.preparing(task), .stopRequested):
            var stoppedTask = task
            stoppedTask.generation += 1
            return Transition(
                state: .stopping(stoppedTask),
                effect: .stop(stoppedTask)
            )

        case let (.running(task, _, tools), .modelTurnReceived(
            taskID,
            generation,
            session,
            turn
        )):
            guard task.id == taskID, task.generation == generation else {
                return Transition(state: state)
            }
            switch turn {
            case let .message(text):
                var completedTask = task
                completedTask.messages.append(.assistant(text))
                return Transition(
                    state: .completed(completedTask, text)
                )
            case let .toolCalls(calls):
                guard task.stepCount < 50 else {
                    return Transition(
                        state: .failed(
                            task,
                            "The agent reached the 50-step safety limit."
                        )
                    )
                }
                var runningTask = task
                runningTask.stepCount += 1
                runningTask.messages.append(.toolCalls(calls))
                return Transition(
                    state: .running(runningTask, session, tools),
                    effect: .callTools(runningTask, session, tools, calls)
                )
            }

        case let (.running(task, session, tools), .toolResultsReceived(
            taskID,
            generation,
            results
        )):
            guard task.id == taskID, task.generation == generation else {
                return Transition(state: state)
            }
            let hasImages = results.contains { result in
                result.content.contains { content in
                    if case .image = content {
                        return true
                    }
                    return false
                }
            }
            if !session.supportsVision && hasImages {
                return Transition(
                    state: state,
                    effect: .perceive(task, session, tools, results)
                )
            }
            var runningTask = task
            runningTask.messages.append(.toolResults(results))
            return Transition(
                state: .running(runningTask, session, tools),
                effect: .requestTurn(runningTask, session, tools)
            )

        case let (.running(task, session, tools), .perceptionCompleted(
            taskID,
            generation,
            results
        )):
            guard task.id == taskID, task.generation == generation else {
                return Transition(state: state)
            }
            var runningTask = task
            runningTask.messages.append(.toolResults(results))
            return Transition(
                state: .running(runningTask, session, tools),
                effect: .requestTurn(runningTask, session, tools)
            )

        case let (.running(task, _, _), .stopRequested):
            var stoppedTask = task
            stoppedTask.generation += 1
            return Transition(
                state: .stopping(stoppedTask),
                effect: .stop(stoppedTask)
            )

        case let (.stopping(task), .stopFinished(taskID, generation)):
            guard task.id == taskID, task.generation == generation else {
                return Transition(state: state)
            }
            return Transition(state: .stopped(task))

        case let (.preparing(task), .failed(taskID, generation, message)):
            guard
                taskID == nil || taskID == task.id,
                generation == nil || generation == task.generation
            else {
                return Transition(state: state)
            }
            return Transition(state: .failed(task, message))

        case let (.running(task, _, _), .failed(taskID, generation, message)):
            guard
                taskID == nil || taskID == task.id,
                generation == nil || generation == task.generation
            else {
                return Transition(state: state)
            }
            return Transition(state: .failed(task, message))

        case let (.stopping(task), .failed(taskID, generation, message)):
            guard
                taskID == nil || taskID == task.id,
                generation == nil || generation == task.generation
            else {
                return Transition(state: state)
            }
            return Transition(state: .failed(task, message))

        case (.idle, .reset),
             (.stopped, .reset),
             (.completed, .reset),
             (.failed, .reset):
            return Transition(state: .idle)

        default:
            return Transition(state: state)
        }
    }

    private func run(_ effect: Effect?) {
        activeEffectTask?.cancel()
        activeEffectTask = nil
        guard let effect else { return }
        activeEffectTask = Task { [weak self] in
            guard let self else { return }
            switch effect {
            case let .prepare(task):
                do {
                    let (session, tools) = try await actors.prepare()
                    try Task.checkCancellation()
                    send(
                        .prepared(
                            taskID: task.id,
                            generation: task.generation,
                            session: session,
                            tools: tools
                        )
                    )
                } catch is CancellationError {
                    return
                } catch {
                    send(
                        .failed(
                            taskID: task.id,
                            generation: task.generation,
                            message: error.localizedDescription
                        )
                    )
                }

            case let .requestTurn(task, session, tools):
                do {
                    let (activeSession, turn) = try await actors.nextTurn(
                        session,
                        task.messages,
                        tools
                    )
                    try Task.checkCancellation()
                    send(
                        .modelTurnReceived(
                            taskID: task.id,
                            generation: task.generation,
                            session: activeSession,
                            turn: turn
                        )
                    )
                } catch is CancellationError {
                    return
                } catch {
                    send(
                        .failed(
                            taskID: task.id,
                            generation: task.generation,
                            message: error.localizedDescription
                        )
                    )
                }

            case let .callTools(task, _, _, calls):
                do {
                    var results: [AgentToolResult] = []
                    for call in calls {
                        try Task.checkCancellation()
                        results.append(try await actors.callTool(call))
                    }
                    try Task.checkCancellation()
                    send(
                        .toolResultsReceived(
                            taskID: task.id,
                            generation: task.generation,
                            results: results
                        )
                    )
                } catch is CancellationError {
                    return
                } catch {
                    send(
                        .failed(
                            taskID: task.id,
                            generation: task.generation,
                            message: error.localizedDescription
                        )
                    )
                }

            case let .perceive(task, _, _, results):
                do {
                    let perceivedResults = try await actors.perceive(results)
                    try Task.checkCancellation()
                    send(
                        .perceptionCompleted(
                            taskID: task.id,
                            generation: task.generation,
                            results: perceivedResults
                        )
                    )
                } catch is CancellationError {
                    return
                } catch {
                    send(
                        .failed(
                            taskID: task.id,
                            generation: task.generation,
                            message: error.localizedDescription
                        )
                    )
                }

            case let .stop(task):
                await actors.stop()
                send(
                    .stopFinished(
                        taskID: task.id,
                        generation: task.generation
                    )
                )
            }
        }
    }
}