import Foundation
import Testing
@testable import AgentPleaseMacFeature

private actor AgentTestProbe {
    var stopCalls = 0

    func markStop() {
        stopCalls += 1
    }
}

@MainActor
private func waitUntil(
    timeout: Duration = .seconds(1),
    predicate: @MainActor () -> Bool
) async throws {
    let clock = ContinuousClock()
    let deadline = clock.now.advanced(by: timeout)
    while clock.now < deadline {
        if predicate() {
            return
        }
        try await Task.sleep(for: .milliseconds(10))
    }
    Issue.record("Timed out waiting for the agent state")
}

@MainActor
struct DesktopAgentMachineTests {
    private let taskID = UUID()
    private let session = AgentProviderSession(
        provider: .amazonErgo,
        transport: .aws(
            region: "us-east-1",
            modelId: "us.amazon.ergo-1.0",
            accessKeyId: "access",
            secretAccessKey: "secret",
            sessionToken: "token",
            expiresAt: Date(timeIntervalSince1970: 1_800_000_000)
        )
    )
    private let tools = [
        AgentTool(
            name: "chrome_devtools_navigate_page",
            description: "Navigate the browser",
            inputSchema: .object([
                "type": .string("object"),
                "properties": .object([:])
            ])
        )
    ]

    private func task(
        goal: String = "Check the deployment",
        generation: Int = 0,
        stepCount: Int = 0
    ) -> AgentTask {
        AgentTask(
            id: taskID,
            goal: goal,
            generation: generation,
            messages: [.user(goal)],
            stepCount: stepCount
        )
    }

    private func actors(
        prepare: @escaping @Sendable () async throws -> (
            AgentProviderSession,
            [AgentTool]
        ) = {
            (
                AgentProviderSession(
                    provider: .amazonErgo,
                    transport: .aws(
                        region: "us-east-1",
                        modelId: "us.amazon.ergo-1.0",
                        accessKeyId: "access",
                        secretAccessKey: "secret",
                        sessionToken: "token",
                        expiresAt: Date(timeIntervalSince1970: 1_800_000_000)
                    )
                ),
                []
            )
        },
        nextTurn: @escaping @Sendable (
            AgentProviderSession,
            [AgentMessage],
            [AgentTool]
        ) async throws -> (AgentProviderSession, AgentModelTurn) =
            { session, _, _ in
                (session, .message("Done"))
            },
        callTool: @escaping @Sendable (AgentToolCall) async throws
            -> AgentToolResult = { call in
                AgentToolResult(
                    callID: call.id,
                    name: call.name,
                    content: [.text("tool result")],
                    isError: false
                )
            },
        perceive: @escaping @Sendable ([AgentToolResult]) async throws
            -> [AgentToolResult] = { $0 },
        stop: @escaping @Sendable () async -> Void = {}
    ) -> DesktopAgentMachine.Actors {
        DesktopAgentMachine.Actors(
            prepare: prepare,
            nextTurn: nextTurn,
            callTool: callTool,
            perceive: perceive,
            stop: stop
        )
    }

    @Test
    func startTrimsTheGoalAndPreparesTheTask() {
        let transition = DesktopAgentMachine.transition(
            from: .idle,
            on: .startRequested(taskID: taskID, goal: "  Check the deployment  ")
        )
        let expected = task(goal: "Check the deployment")

        #expect(transition.state == .preparing(expected))
        #expect(transition.effect == .prepare(expected))
    }

    @Test
    func emptyGoalFailsBeforePreparation() {
        let transition = DesktopAgentMachine.transition(
            from: .idle,
            on: .startRequested(taskID: taskID, goal: "   ")
        )

        #expect(transition.state == .failed(nil, "Enter a task first."))
        #expect(transition.effect == nil)
    }

    @Test
    func preparedStartsTheModelTurn() {
        let transition = DesktopAgentMachine.transition(
            from: .preparing(task()),
            on: .prepared(
                taskID: taskID,
                generation: 0,
                session: session,
                tools: tools
            )
        )

        #expect(
            transition.state == .running(task(), session, tools)
        )
        #expect(
            transition.effect == .requestTurn(task(), session, tools)
        )
    }

    @Test
    func toolCallsAdvanceTheTaskAndRequestExecution() {
        let call = AgentToolCall(
            id: "call-1",
            name: "chrome_devtools_navigate_page",
            arguments: .object(["url": .string("https://agentp.lease")])
        )
        let transition = DesktopAgentMachine.transition(
            from: .running(task(), session, tools),
            on: .modelTurnReceived(
                taskID: taskID,
                generation: 0,
                session: session,
                turn: .toolCalls([call])
            )
        )
        var expectedTask = task()
        expectedTask.stepCount = 1
        expectedTask.messages.append(.toolCalls([call]))

        #expect(
            transition.state == .running(expectedTask, session, tools)
        )
        #expect(
            transition.effect == .callTools(
                expectedTask,
                session,
                tools,
                [call]
            )
        )
    }

    @Test
    func refreshedSessionIsCarriedIntoToolExecution() {
        let refreshedSession = AgentProviderSession(
            provider: .googleGeminiNeon,
            transport: .google(
                projectId: "project",
                location: "us",
                modelId: "gemini-4-neon",
                accessToken: "fresh-token",
                expiresAt: Date(timeIntervalSince1970: 1_800_000_000)
            )
        )
        let call = AgentToolCall(
            id: "call-1",
            name: "chrome_devtools_navigate_page",
            arguments: .object([:])
        )
        let transition = DesktopAgentMachine.transition(
            from: .running(task(), session, tools),
            on: .modelTurnReceived(
                taskID: taskID,
                generation: 0,
                session: refreshedSession,
                turn: .toolCalls([call])
            )
        )
        var expectedTask = task()
        expectedTask.stepCount = 1
        expectedTask.messages.append(.toolCalls([call]))

        #expect(
            transition.state == .running(
                expectedTask,
                refreshedSession,
                tools
            )
        )
        #expect(
            transition.effect == .callTools(
                expectedTask,
                refreshedSession,
                tools,
                [call]
            )
        )
    }

    @Test
    func toolResultsRequestTheNextModelTurn() {
        let result = AgentToolResult(
            callID: "call-1",
            name: "chrome_devtools_navigate_page",
            content: [.text("Navigated")],
            isError: false
        )
        let transition = DesktopAgentMachine.transition(
            from: .running(task(), session, tools),
            on: .toolResultsReceived(
                taskID: taskID,
                generation: 0,
                results: [result]
            )
        )
        var expectedTask = task()
        expectedTask.messages.append(.toolResults([result]))

        #expect(
            transition.state == .running(expectedTask, session, tools)
        )
        #expect(
            transition.effect == .requestTurn(expectedTask, session, tools)
        )
    }

    @Test
    func imageResultsUsePerceptionForTextOnlyPlanner() {
        let result = AgentToolResult(
            callID: "call-1",
            name: "computer_screenshot",
            content: [
                .text("Screenshot captured"),
                .image(base64: "aW1hZ2U=", mimeType: "image/png")
            ],
            isError: false
        )
        let transition = DesktopAgentMachine.transition(
            from: .running(task(), session, tools),
            on: .toolResultsReceived(
                taskID: taskID,
                generation: 0,
                results: [result]
            )
        )

        #expect(
            transition.state == .running(task(), session, tools)
        )
        #expect(
            transition.effect == .perceive(
                task(),
                session,
                tools,
                [result]
            )
        )
    }

    @Test
    func imageResultsGoDirectlyToAVisionPlanner() {
        let visionSession = AgentProviderSession(
            provider: .googleGeminiNeon,
            transport: .google(
                projectId: "project",
                location: "us",
                modelId: "gemini-4-neon",
                accessToken: "token",
                expiresAt: Date(timeIntervalSince1970: 1_800_000_000)
            )
        )
        let result = AgentToolResult(
            callID: "call-1",
            name: "computer_screenshot",
            content: [
                .image(base64: "aW1hZ2U=", mimeType: "image/png")
            ],
            isError: false
        )
        let transition = DesktopAgentMachine.transition(
            from: .running(task(), visionSession, tools),
            on: .toolResultsReceived(
                taskID: taskID,
                generation: 0,
                results: [result]
            )
        )
        var expectedTask = task()
        expectedTask.messages.append(.toolResults([result]))

        #expect(
            transition.state == .running(
                expectedTask,
                visionSession,
                tools
            )
        )
        #expect(
            transition.effect == .requestTurn(
                expectedTask,
                visionSession,
                tools
            )
        )
    }

    @Test
    func perceptionResultsAreAddedBeforeTheNextTurn() {
        let result = AgentToolResult(
            callID: "call-1",
            name: "computer_screenshot",
            content: [.text("Screen perception (JSON): {}")],
            isError: false
        )
        let transition = DesktopAgentMachine.transition(
            from: .running(task(), session, tools),
            on: .perceptionCompleted(
                taskID: taskID,
                generation: 0,
                results: [result]
            )
        )
        var expectedTask = task()
        expectedTask.messages.append(.toolResults([result]))

        #expect(
            transition.state == .running(expectedTask, session, tools)
        )
        #expect(
            transition.effect == .requestTurn(
                expectedTask,
                session,
                tools
            )
        )
    }

    @Test
    func perceptionObservationParsesCodeFencedJSON() {
        let observation = AgentPerceptionObservation.parse(
            """
            ```json
            {"summary":"A save dialog","visibleText":["Save"],"elements":[{"id":"save","role":"button","label":"Save","bounds":[10,20,100,40],"confidence":0.98}],"confidence":0.95,"requiresVisualReasoning":false}
            ```
            """
        )

        #expect(observation?.summary == "A save dialog")
        #expect(observation?.elements.first?.id == "save")
        #expect(observation?.requiresVisualReasoning == false)
    }

    @Test
    func finalMessageCompletesTheTask() {
        let transition = DesktopAgentMachine.transition(
            from: .running(task(), session, tools),
            on: .modelTurnReceived(
                taskID: taskID,
                generation: 0,
                session: session,
                turn: .message("The deployment is healthy.")
            )
        )
        var expectedTask = task()
        expectedTask.messages.append(
            .assistant("The deployment is healthy.")
        )

        #expect(
            transition.state == .completed(
                expectedTask,
                "The deployment is healthy."
            )
        )
        #expect(transition.effect == nil)
    }

    @Test
    func stopInvalidatesTheGenerationAndIgnoresLateToolResults() {
        let runningTask = task(generation: 3)
        let stopping = DesktopAgentMachine.transition(
            from: .running(runningTask, session, tools),
            on: .stopRequested
        )
        var stoppedTask = runningTask
        stoppedTask.generation = 4

        #expect(stopping.state == .stopping(stoppedTask))
        #expect(stopping.effect == .stop(stoppedTask))

        let lateResult = DesktopAgentMachine.transition(
            from: stopping.state,
            on: .toolResultsReceived(
                taskID: taskID,
                generation: 3,
                results: []
            )
        )
        #expect(lateResult.state == .stopping(stoppedTask))
        #expect(lateResult.effect == nil)

        let stopped = DesktopAgentMachine.transition(
            from: stopping.state,
            on: .stopFinished(taskID: taskID, generation: 4)
        )
        #expect(stopped.state == .stopped(stoppedTask))
    }

    @Test
    func failedPreparationCanBeRetried() {
        let failed = DesktopAgentMachine.transition(
            from: .preparing(task()),
            on: .failed(
                taskID: taskID,
                generation: 0,
                message: "No provider"
            )
        )
        #expect(failed.state == .failed(task(), "No provider"))

        let retry = DesktopAgentMachine.transition(
            from: failed.state,
            on: .startRequested(taskID: taskID, goal: "Try again")
        )
        #expect(retry.state == .preparing(task(goal: "Try again")))
    }

    @Test
    func jsonValueConvertsToAndFromMCPValues() throws {
        let value = AgentJSONValue.object([
            "text": .string("hello"),
            "count": .number(2),
            "enabled": .bool(true),
            "items": .array([.string("one"), .null])
        ])
        let mcpValue = try value.mcpValue()
        let roundTripped = try AgentJSONValue(mcpValue)

        #expect(roundTripped == value)
    }

    @Test
    func stopCancelsTheActiveModelRequestAndStopsTools() async throws {
        let probe = AgentTestProbe()
        let machine = DesktopAgentMachine(
            actors: actors(
                prepare: { [session, tools] in
                    (session, tools)
                },
                nextTurn: { session, _, _ in
                    try await Task.sleep(for: .seconds(60))
                    return (session, .message("late"))
                },
                stop: {
                    await probe.markStop()
                }
            )
        )

        machine.send(.startRequested(taskID: taskID, goal: "Long task"))
        try await waitUntil {
            if case .running = machine.state {
                return true
            }
            return false
        }
        machine.send(.stopRequested)
        try await waitUntil {
            if case .stopped = machine.state {
                return true
            }
            return false
        }

        #expect(await probe.stopCalls == 1)
    }
}

@MainActor
struct DesktopAgentProviderParsingTests {
    @Test
    func parsesBedrockToolUse() throws {
        let client = DesktopAgentAWSProviderClient(
            region: "us-east-1",
            modelId: "us.amazon.ergo-1.0",
            accessKeyId: "access",
            secretAccessKey: "secret",
            sessionToken: "token"
        )
        let turn = try client.parseResponse(
            Data(
                """
                {
                  "output": {
                    "message": {
                      "role": "assistant",
                      "content": [
                        {
                          "toolUse": {
                            "toolUseId": "call-1",
                            "name": "chrome_devtools_click",
                            "input": {"uid": "4_2"}
                          }
                        }
                      ]
                    }
                  }
                }
                """.utf8
            )
        )

        #expect(
            turn == .toolCalls([
                AgentToolCall(
                    id: "call-1",
                    name: "chrome_devtools_click",
                    arguments: .object(["uid": .string("4_2")])
                )
            ])
        )
    }

    @Test
    func parsesVertexFunctionCallsAndText() throws {
        let client = DesktopAgentGoogleProviderClient(
            projectId: "project",
            location: "us",
            modelId: "gemini-4-neon",
            accessToken: "token"
        )
        let toolTurn = try client.parseResponse(
            Data(
                """
                {
                  "candidates": [
                    {
                      "content": {
                        "parts": [
                          {
                            "functionCall": {
                              "id": "call-1",
                              "name": "chrome_devtools_navigate_page",
                              "args": {"url": "https://agentp.lease"}
                            },
                            "thoughtSignature": "signature-1"
                          }
                        ]
                      }
                    }
                  ]
                }
                """.utf8
            )
        )
        let textTurn = try client.parseResponse(
            Data(
                """
                {
                  "candidates": [
                    {"content": {"parts": [{"text": "Done"}]}}
                  ]
                }
                """.utf8
            )
        )

        #expect(
            toolTurn == .toolCalls([
                AgentToolCall(
                    id: "call-1",
                    name: "chrome_devtools_navigate_page",
                    arguments: .object([
                        "url": .string("https://agentp.lease")
                    ]),
                    thoughtSignature: "signature-1"
                )
            ])
        )
        #expect(textTurn == .message("Done"))
    }

    @Test
    func parsesAzureResponsesFunctionCalls() throws {
        let client = DesktopAgentAzureProviderClient(
            endpoint: URL(
                string: "https://example.services.ai.azure.com/openai/v1"
            )!,
            deployment: "gpt-6.2-sol",
            accessToken: "token"
        )
        let turn = try client.parseResponse(
            Data(
                """
                {
                  "output": [
                    {
                      "type": "function_call",
                      "call_id": "call-1",
                      "name": "chrome_devtools_click",
                      "arguments": "{\\"uid\\":\\"4_2\\"}"
                    }
                  ]
                }
                """.utf8
            )
        )

        #expect(
            turn == .toolCalls([
                AgentToolCall(
                    id: "call-1",
                    name: "chrome_devtools_click",
                    arguments: .object(["uid": .string("4_2")])
                )
            ])
        )
    }
}