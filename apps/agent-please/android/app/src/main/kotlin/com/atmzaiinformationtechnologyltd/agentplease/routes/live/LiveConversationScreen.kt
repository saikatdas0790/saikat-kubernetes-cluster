package com.atmzaiinformationtechnologyltd.agentplease.routes.live

import android.Manifest
import android.app.Activity
import android.media.projection.MediaProjectionManager
import androidx.activity.compose.BackHandler
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.Preview as CameraPreview
import androidx.camera.view.PreviewView
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.tooling.preview.PreviewParameter
import androidx.compose.ui.tooling.preview.PreviewParameterProvider
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.atmzaiinformationtechnologyltd.agentplease.components.atoms.AgentPFace
import com.atmzaiinformationtechnologyltd.agentplease.components.atoms.BrandPrimaryButton
import com.atmzaiinformationtechnologyltd.agentplease.components.atoms.BrandSecondaryButton
import com.atmzaiinformationtechnologyltd.agentplease.components.atoms.StatusIndicator
import com.atmzaiinformationtechnologyltd.agentplease.shared.theme.AgentPleaseTheme
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.LiveProvider
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.LiveRelayWebSocketTransport
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.LiveSessionResponse
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.LiveRelayWebSocketTransport as GeneratedLiveRelayWebSocketTransport
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.LiveTransport
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.TransportActors
import okhttp3.OkHttpClient

@Composable
fun LiveConversationRoute(
    transportActors: TransportActors,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    isSignedIn: Boolean = true,
    userId: String = "anonymous",
    initialContext: String? = null,
    transportPreference: LiveTransportPreference =
        LiveTransportPreference.Automatic
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val permissionGateway = remember {
        MicrophonePermissionGateway(context)
    }
    val permissionLauncher = androidx.activity.compose
        .rememberLauncherForActivityResult(
            ActivityResultContracts.RequestPermission()
        ) { granted ->
            permissionGateway.onPermissionResult(granted)
        }
    SideEffect {
        permissionGateway.bind {
            permissionLauncher.launch(
                Manifest.permission.RECORD_AUDIO
            )
        }
    }
    val okHttpClient = remember { OkHttpClient() }
    val machine = remember(
        transportActors,
        transportPreference,
        scope,
        userId,
        initialContext
    ) {
        LiveConversationMachine(
            userId = userId,
            actors = liveConversationActors(
                context = context,
                transport = transportActors,
                okHttpClient = okHttpClient,
                permissionGateway = permissionGateway,
                scope = scope,
                userId = userId,
                transportPreference = transportPreference
            ),
            scope = scope,
            initialContext = initialContext
        )
    }
    val state by machine.state.collectAsStateWithLifecycle()

    val lifecycleOwner = LocalLifecycleOwner.current
    val visualEventHandler =
        remember {
            mutableStateOf<
                        (VisualCaptureMachine.Event) -> Unit
                    >({})
        }
    val mediaProjectionManager =
        remember {
            context.getSystemService(
                MediaProjectionManager::class.java
            )
        }
    val screenCapturePermissionLauncher =
        androidx.activity.compose
            .rememberLauncherForActivityResult(
                ActivityResultContracts.StartActivityForResult()
            ) { result ->
                visualEventHandler.value(
                    VisualCaptureMachine.Event
                        .ScreenPermissionResult(
                            granted =
                                result.resultCode ==
                                        Activity.RESULT_OK &&
                                        result.data != null,
                            resultCode = result.resultCode,
                            data = result.data
                        )
                )
            }
    val cameraPermissionLauncher =
        androidx.activity.compose
            .rememberLauncherForActivityResult(
                ActivityResultContracts.RequestPermission()
            ) { granted ->
                visualEventHandler.value(
                    VisualCaptureMachine.Event
                        .CameraPermissionResult(granted)
                )
            }
    val visualMachine =
        remember(
            lifecycleOwner,
            scope
        ) {
            VisualCaptureMachine(
                actors =
                    visualCaptureActors(
                        context = context,
                        lifecycleOwner = lifecycleOwner,
                        requestScreenCapturePermission = {
                            screenCapturePermissionLauncher.launch(
                                mediaProjectionManager
                                    .createScreenCaptureIntent()
                            )
                        },
                        requestCameraPermission = {
                            cameraPermissionLauncher.launch(
                                Manifest.permission.CAMERA
                            )
                        }
                    ),
                scope = scope
            )
        }
    val visualState by
    visualMachine.state.collectAsStateWithLifecycle()
    val cameraPreview by
    visualMachine.cameraPreview
        .collectAsStateWithLifecycle()
    SideEffect {
        visualEventHandler.value = visualMachine::send
    }
    LaunchedEffect(visualMachine, machine) {
        visualMachine.frames.collect { frame ->
            machine.send(
                LiveConversationMachine.Event
                    .VisualFrameCaptured(
                        frame.jpeg,
                        frame.mimeType
                    )
            )
        }
    }
    DisposableEffect(visualMachine) {
        onDispose { visualMachine.dispose() }
    }
    DisposableEffect(lifecycleOwner, visualMachine) {
        val observer =
            LifecycleEventObserver { _, event ->
                if (event == Lifecycle.Event.ON_STOP) {
                    visualMachine.send(
                        VisualCaptureMachine.Event.Backgrounded
                    )
                }
            }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
        }
    }
    LaunchedEffect(state, visualState) {
        val currentState = state
        val currentVisualState = visualState
        val conversationActive =
            currentState is LiveConversationMachine.State.Connecting ||
            currentState is LiveConversationMachine.State.Listening ||
            currentState is LiveConversationMachine.State.Thinking ||
            currentState is LiveConversationMachine.State.Speaking ||
            currentState is LiveConversationMachine.State.Reconnecting
        val visualProvider =
            when (currentState) {
                is LiveConversationMachine.State.Connecting ->
                    currentState.conversation.session.provider
                is LiveConversationMachine.State.Listening ->
                    currentState.conversation.session.provider
                is LiveConversationMachine.State.Thinking ->
                    currentState.conversation.session.provider
                is LiveConversationMachine.State.Speaking ->
                    currentState.conversation.session.provider
                is LiveConversationMachine.State.Reconnecting ->
                    currentState.conversation.session.provider
                else -> null
            }
        if (
            (!conversationActive ||
                visualProvider != LiveProvider.vertexMinusGemini) &&
            currentVisualState !is VisualCaptureMachine.State.Idle
        ) {
            visualMachine.send(
                VisualCaptureMachine.Event.VisualStopRequested
            )
        }
    }

    androidx.compose.runtime.LaunchedEffect(isSignedIn) {
        if (!isSignedIn) {
            machine.send(
                LiveConversationMachine.Event.SessionExpired
            )
        }
    }

    DisposableEffect(machine) {
        onDispose { machine.dispose() }
    }
    BackHandler {
        machine.send(LiveConversationMachine.Event.EndRequested)
        onBack()
    }

    LiveConversationScreen(
        state = state,
        onEvent = machine::send,
        onBack = onBack,
        modifier = modifier,
        continuationContext = initialContext,
        visualState = visualState,
        cameraPreview = cameraPreview,
        onVisualEvent = visualMachine::send,
        onAttachCameraPreview =
            visualMachine::attachCameraPreview
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LiveConversationScreen(
    state: LiveConversationMachine.State,
    onEvent: (LiveConversationMachine.Event) -> Unit,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    continuationContext: String? = null,
    visualState: VisualCaptureMachine.State =
        VisualCaptureMachine.State.Idle,
    cameraPreview: CameraPreview? = null,
    onVisualEvent: (VisualCaptureMachine.Event) -> Unit = {},
    onAttachCameraPreview: (PreviewView) -> Unit = {}
) {
    Scaffold(
        modifier = modifier.fillMaxSize(),
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = { Text("Live conversation") },
                navigationIcon = {
                    TextButton(onClick = onBack) {
                        Text("Back")
                    }
                }
            )
        }
    ) { contentPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(contentPadding)
                .padding(20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(18.dp)
        ) {
            Column(
                modifier = Modifier
                    .widthIn(max = 560.dp)
                    .fillMaxHeight(),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(16.dp)
            ) {
                if (!continuationContext.isNullOrBlank()) {
                    Text(
                        text =
                            "Continuing from your earlier " +
                                    "conversation. Agent P can use the " +
                                    "recent transcript as context.",
                        color = MaterialTheme
                            .colorScheme
                            .onSurfaceVariant,
                        textAlign = TextAlign.Center,
                        style = MaterialTheme.typography.bodySmall
                    )
                }
                val activePresentation =
                    when (state) {
                        is LiveConversationMachine.State.Connecting ->
                            ActiveConversationPresentation(
                                conversation = state.conversation,
                                status = "Connecting…",
                                isSpeaking = false,
                                showProgress = true,
                                interruptEnabled = false
                            )

                        is LiveConversationMachine.State.Listening ->
                            ActiveConversationPresentation(
                                conversation = state.conversation,
                                status = "Listening",
                                isSpeaking = false,
                                showProgress = false,
                                interruptEnabled = false
                            )

                        is LiveConversationMachine.State.Thinking ->
                            ActiveConversationPresentation(
                                conversation = state.conversation,
                                status = "Thinking…",
                                isSpeaking = false,
                                showProgress = true,
                                interruptEnabled = false
                            )

                        is LiveConversationMachine.State.Speaking ->
                            ActiveConversationPresentation(
                                conversation = state.conversation,
                                status = "Speaking",
                                isSpeaking = true,
                                showProgress = false,
                                interruptEnabled = true
                            )

                        is LiveConversationMachine.State.Reconnecting ->
                            ActiveConversationPresentation(
                                conversation = state.conversation,
                                status = "Reconnecting…",
                                isSpeaking = false,
                                showProgress = true,
                                interruptEnabled = false
                            )

                        else -> null
                    }
                if (activePresentation != null) {
                    ActiveConversationContent(
                        conversation =
                            activePresentation.conversation,
                        status = activePresentation.status,
                        isSpeaking = activePresentation.isSpeaking,
                        showProgress =
                            activePresentation.showProgress,
                        interruptEnabled =
                            activePresentation.interruptEnabled,
                        supportsVisualContext =
                            activePresentation.conversation
                                .session.provider ==
                                    LiveProvider.vertexMinusGemini,
                        visualState = visualState,
                        cameraPreview = cameraPreview,
                        onVisualEvent = onVisualEvent,
                        onAttachCameraPreview =
                            onAttachCameraPreview,
                        onEvent = onEvent
                    )
                } else {
                    when (state) {
                        LiveConversationMachine.State.Idle ->
                            IdleContent(onEvent = onEvent)

                        LiveConversationMachine.State
                            .RequestingPermission ->
                            WaitingContent(
                                status =
                                    "Requesting microphone permission…"
                            )

                        is LiveConversationMachine.State
                        .CreatingSession ->
                            WaitingContent(
                                status =
                                    "Creating the live session…"
                            )

                        is LiveConversationMachine.State.Failed ->
                            FailedContent(
                                state = state,
                                onEvent = onEvent,
                                onBack = onBack
                            )

                        is LiveConversationMachine.State.Ended ->
                            EndedContent(
                                state = state,
                                onEvent = onEvent,
                                onBack = onBack
                            )

                        LiveConversationMachine.State.SignedOut ->
                            SignedOutContent(onBack = onBack)

                        else -> Unit
                    }
                }
            }
        }
    }
}

@Composable
private fun IdleContent(
    onEvent: (LiveConversationMachine.Event) -> Unit
) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        Text(
            text = "Talk with Agent Please",
            style = MaterialTheme.typography.headlineSmall,
            color = MaterialTheme.colorScheme.onBackground,
            textAlign = TextAlign.Center
        )
        Text(
            text = "Start a full-duplex voice conversation. The microphone is used only while the conversation is active.",
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center
        )
        BrandPrimaryButton(
            text = "Start conversation",
            onClick = {
                onEvent(
                    LiveConversationMachine.Event.StartRequested
                )
            }
        )
    }
}

@Composable
private fun WaitingContent(status: String) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        CircularProgressIndicator()
        StatusIndicator(text = status)
    }
}

private data class ActiveConversationPresentation(
    val conversation: LiveConversationMachine.State.Conversation,
    val status: String,
    val isSpeaking: Boolean,
    val showProgress: Boolean,
    val interruptEnabled: Boolean
)

@Composable
private fun ActiveConversationContent(
    conversation: LiveConversationMachine.State.Conversation,
    status: String,
    isSpeaking: Boolean,
    showProgress: Boolean,
    interruptEnabled: Boolean,
    supportsVisualContext: Boolean,
    visualState: VisualCaptureMachine.State,
    cameraPreview: CameraPreview?,
    onVisualEvent: (VisualCaptureMachine.Event) -> Unit,
    onAttachCameraPreview: (PreviewView) -> Unit,
    onEvent: (LiveConversationMachine.Event) -> Unit
) {
    Column(
        modifier = Modifier.fillMaxSize(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        Row(
            horizontalArrangement =
                Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            AgentPFace(
                isSpeaking = isSpeaking,
                size = 56.dp
            )
            StatusIndicator(text = status)
            if (showProgress) {
                CircularProgressIndicator(
                    modifier = Modifier.size(18.dp),
                    strokeWidth = 2.dp
                )
            }
        }
        if (supportsVisualContext) {
            VisualCapturePreview(
                state = visualState,
                cameraPreview = cameraPreview,
                onAttachCameraPreview = onAttachCameraPreview
            )
        }
        TranscriptList(
            conversation = conversation,
            modifier = Modifier.weight(1f)
        )
        if (supportsVisualContext) {
            VisualCaptureControls(
                state = visualState,
                onEvent = onVisualEvent
            )
        }
        BrandSecondaryButton(
            text = if (conversation.microphoneMuted) {
                "Unmute microphone"
            } else {
                "Mute microphone"
            },
            onClick = {
                onEvent(
                    LiveConversationMachine
                        .Event.MicrophoneMuteToggled
                )
            }
        )
        if (interruptEnabled) {
            BrandSecondaryButton(
                text = "Interrupt",
                onClick = {
                    onEvent(
                        LiveConversationMachine
                            .Event.InterruptRequested
                    )
                }
            )
        }
        BrandPrimaryButton(
            text = "End conversation",
            onClick = {
                onEvent(
                    LiveConversationMachine.Event.EndRequested
                )
            }
        )
    }
}

@Composable
private fun TranscriptList(
    conversation: LiveConversationMachine.State.Conversation,
    modifier: Modifier = Modifier
) {
    val listState = rememberLazyListState()
    LaunchedEffect(conversation.transcript) {
        if (conversation.transcript.isNotEmpty()) {
            listState.scrollToItem(
                conversation.transcript.lastIndex
            )
        }
    }
    LazyColumn(
        modifier = modifier.fillMaxWidth(),
        state = listState,
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        if (conversation.transcript.isEmpty()) {
            item {
                Text(
                    text = "Transcripts appear here as you speak.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth()
                )
            }
        } else {
            itemsIndexed(conversation.transcript) { _, entry ->
                val isUser =
                    entry.role ==
                            LiveConversationMachine.TranscriptRole.User
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    color = if (isUser) {
                        MaterialTheme.colorScheme.secondaryContainer
                    } else {
                        MaterialTheme.colorScheme.surfaceVariant
                    }
                ) {
                    Column(
                        modifier = Modifier.padding(12.dp),
                        verticalArrangement =
                            Arrangement.spacedBy(4.dp)
                    ) {
                        Text(
                            text = if (isUser) {
                                "You"
                            } else {
                                "Agent Please"
                            },
                            style =
                                MaterialTheme.typography.labelMedium,
                            color = if (isUser) {
                                MaterialTheme.colorScheme
                                    .onSecondaryContainer
                            } else {
                                MaterialTheme.colorScheme
                                    .onSurfaceVariant
                            }
                        )
                        Text(
                            text = entry.text,
                            style =
                                MaterialTheme.typography.bodyMedium,
                            color = if (isUser) {
                                MaterialTheme.colorScheme
                                    .onSecondaryContainer
                            } else {
                                MaterialTheme.colorScheme
                                    .onSurfaceVariant
                            }
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun FailedContent(
    state: LiveConversationMachine.State.Failed,
    onEvent: (LiveConversationMachine.Event) -> Unit,
    onBack: () -> Unit
) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        StatusIndicator(
            text = "Conversation failed",
            isError = true
        )
        Text(
            text = state.message,
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.error,
            textAlign = TextAlign.Center
        )
        state.conversation?.let { conversation ->
            TranscriptList(
                conversation = conversation,
                modifier = Modifier.heightIn(max = 320.dp)
            )
        }
        BrandPrimaryButton(
            text = "Try again",
            onClick = {
                onEvent(
                    LiveConversationMachine.Event.RetryRequested
                )
            }
        )
        BrandSecondaryButton(
            text = "Close",
            onClick = onBack
        )
    }
}

@Composable
private fun EndedContent(
    state: LiveConversationMachine.State.Ended,
    onEvent: (LiveConversationMachine.Event) -> Unit,
    onBack: () -> Unit
) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        StatusIndicator(text = "Conversation ended")
        if (state.reason != null) {
            Text(
                text = state.reason,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center
            )
        }
        state.conversation?.let { conversation ->
            TranscriptList(
                conversation = conversation,
                modifier = Modifier.heightIn(max = 320.dp)
            )
        }
        BrandPrimaryButton(
            text = "Start again",
            onClick = {
                onEvent(
                    LiveConversationMachine.Event.StartRequested
                )
            }
        )
        BrandSecondaryButton(
            text = "Close",
            onClick = onBack
        )
    }
}

@Composable
private fun SignedOutContent(onBack: () -> Unit) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        StatusIndicator(text = "Signed out")
        Text(
            text = "Sign in again to start a live conversation.",
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center
        )
        BrandPrimaryButton(
            text = "Close",
            onClick = onBack
        )
    }
}

private val previewSession = LiveSessionResponse(
    sessionId = "preview-session",
    provider = LiveProvider.vertexMinusGemini,
    transport = LiveTransport(
        actualInstance = LiveRelayWebSocketTransport(
            type = GeneratedLiveRelayWebSocketTransport.Type
                .relayPeriodWebsocket,
            url = "wss://preview.invalid/live"
        )
    )
)

private val previewConversation =
    LiveConversationMachine.State.Conversation(
        session = previewSession,
        transcript = listOf(
            LiveConversationMachine.TranscriptEntry(
                LiveConversationMachine.TranscriptRole.User,
                "What can you help me with?"
            ),
            LiveConversationMachine.TranscriptEntry(
                LiveConversationMachine.TranscriptRole.Assistant,
                "I can help you plan, write, and build."
            )
        )
    )

private class LiveConversationPreviewStateProvider :
    PreviewParameterProvider<LiveConversationMachine.State> {
    override val values =
        sequenceOf(
            LiveConversationMachine.State.Idle,
            LiveConversationMachine.State.RequestingPermission,
            LiveConversationMachine.State.CreatingSession(
                emptySet()
            ),
            LiveConversationMachine.State.Connecting(
                previewConversation
            ),
            LiveConversationMachine.State.Listening(
                previewConversation
            ),
            LiveConversationMachine.State.Thinking(
                previewConversation
            ),
            LiveConversationMachine.State.Speaking(
                previewConversation
            ),
            LiveConversationMachine.State.Reconnecting(
                previewConversation
            ),
            LiveConversationMachine.State.Failed(
                message = "The provider is rate limiting this session.",
                retryable = true,
                conversation = previewConversation
            ),
            LiveConversationMachine.State.Ended(
                reason = "The provider ended the session.",
                conversation = previewConversation
            ),
            LiveConversationMachine.State.SignedOut
        )
}

@Preview(showBackground = true)
@Composable
private fun LiveConversationScreenPreview(
    @PreviewParameter(
        LiveConversationPreviewStateProvider::class
    )
    state: LiveConversationMachine.State
) {
    AgentPleaseTheme {
        LiveConversationScreen(
            state = state,
            onEvent = {},
            onBack = {}
        )
    }
}

@Composable
fun ConversationHistoryRoute(
    userId: String,
    onBack: () -> Unit,
    onOpenConversation: (ConversationRecord) -> Unit,
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val machine = remember(userId, scope) {
        ConversationHistoryMachine(
            userId = userId,
            actors = liveConversationHistoryActors(
                context = context,
                userId = userId
            ),
            scope = scope
        )
    }
    val state by machine.state.collectAsStateWithLifecycle()

    LaunchedEffect(machine) {
        machine.send(
            ConversationHistoryMachine.Event.Appeared
        )
    }

    ConversationHistoryScreen(
        state = state,
        onEvent = machine::send,
        onBack = onBack,
        onOpenConversation = onOpenConversation,
        modifier = modifier
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ConversationHistoryScreen(
    state: ConversationHistoryMachine.State,
    onEvent: (ConversationHistoryMachine.Event) -> Unit,
    onBack: () -> Unit,
    onOpenConversation: (ConversationRecord) -> Unit,
    modifier: Modifier = Modifier
) {
    Scaffold(
        modifier = modifier.fillMaxSize(),
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = { Text("History") },
                navigationIcon = {
                    TextButton(onClick = onBack) {
                        Text("Back")
                    }
                }
            )
        }
    ) { contentPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(contentPadding)
                .padding(20.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Column(
                modifier = Modifier
                    .widthIn(max = 560.dp)
                    .fillMaxHeight()
            ) {
                when (state) {
                    ConversationHistoryMachine.State.Loading ->
                        CircularProgressIndicator(
                            modifier = Modifier.align(
                                Alignment.CenterHorizontally
                            )
                        )

                    is ConversationHistoryMachine.State.Failed ->
                        Column(
                            verticalArrangement =
                                Arrangement.spacedBy(16.dp)
                        ) {
                            Text(
                                text = state.message,
                                color =
                                    MaterialTheme.colorScheme.error,
                                textAlign = TextAlign.Center
                            )
                            BrandPrimaryButton(
                                text = "Try again",
                                onClick = {
                                    onEvent(
                                        ConversationHistoryMachine
                                            .Event.Appeared
                                    )
                                }
                            )
                        }

                    is ConversationHistoryMachine.State.Ready ->
                        if (state.conversations.isEmpty()) {
                            Text(
                                text =
                                    "Your saved conversations will " +
                                            "appear here.",
                                color = MaterialTheme
                                    .colorScheme
                                    .onSurfaceVariant,
                                textAlign = TextAlign.Center,
                                modifier = Modifier.fillMaxWidth()
                            )
                        } else {
                            LazyColumn(
                                verticalArrangement =
                                    Arrangement.spacedBy(8.dp)
                            ) {
                                items(
                                    state.conversations,
                                    key = { it.id }
                                ) { conversation ->
                                    ConversationRow(
                                        conversation = conversation,
                                        onOpen = {
                                            onOpenConversation(
                                                conversation
                                            )
                                        },
                                        onDelete = {
                                            onEvent(
                                                ConversationHistoryMachine
                                                    .Event
                                                    .DeleteRequested(
                                                        conversation.id
                                                    )
                                            )
                                        }
                                    )
                                }
                            }
                        }
                }
            }
        }
    }
}

@Composable
private fun ConversationRow(
    conversation: ConversationRecord,
    onOpen: () -> Unit,
    onDelete: () -> Unit
) {
    Surface(
        tonalElevation = 1.dp,
        shape = RoundedCornerShape(12.dp),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(
            modifier = Modifier.padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            TextButton(
                onClick = onOpen,
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(
                        text = conversation.title,
                        color =
                            MaterialTheme.colorScheme.onBackground
                    )
                    Text(
                        text =
                            java.text.DateFormat
                                .getDateTimeInstance(
                                    java.text.DateFormat.MEDIUM,
                                    java.text.DateFormat.SHORT
                                )
                                .format(
                                    java.util.Date(
                                        conversation.updatedAt
                                    )
                                ) +
                                    " · ${conversation.messageCount} " +
                                    "messages",
                        style =
                            MaterialTheme.typography.bodySmall,
                        color = MaterialTheme
                            .colorScheme
                            .onSurfaceVariant
                    )
                }
            }
            TextButton(onClick = onDelete) {
                Text(
                    text = "Delete",
                    color = MaterialTheme.colorScheme.error
                )
            }
        }
    }
}

@Composable
fun ConversationDetailRoute(
    userId: String,
    conversationId: String,
    onBack: () -> Unit,
    onContinue: (String) -> Unit,
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val machine = remember(userId, conversationId, scope) {
        ConversationHistoryMachine(
            userId = userId,
            actors = liveConversationHistoryActors(
                context = context,
                userId = userId
            ),
            scope = scope
        )
    }
    val state by machine.state.collectAsStateWithLifecycle()

    LaunchedEffect(machine) {
        machine.send(
            ConversationHistoryMachine.Event.Appeared
        )
    }

    when (val currentState = state) {
        ConversationHistoryMachine.State.Loading ->
            CircularProgressIndicator()

        is ConversationHistoryMachine.State.Failed ->
            Text(
                text = currentState.message,
                color = MaterialTheme.colorScheme.error,
                modifier = modifier.padding(20.dp)
            )

        is ConversationHistoryMachine.State.Ready -> {
            val conversation =
                currentState.conversations.firstOrNull {
                    it.id == conversationId
                }
            if (conversation == null) {
                Text(
                    text = "This conversation is no longer saved.",
                    color =
                        MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = modifier.padding(20.dp)
                )
            } else {
                ConversationDetailScreen(
                    conversation = conversation,
                    onDelete = {
                        machine.send(
                            ConversationHistoryMachine.Event
                                .DeleteRequested(
                                    conversation.id
                                )
                        )
                        onBack()
                    },
                    onContinue = {
                        onContinue(conversation.contextText)
                    },
                    onBack = onBack,
                    modifier = modifier
                )
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ConversationDetailScreen(
    conversation: ConversationRecord,
    onDelete: () -> Unit,
    onContinue: () -> Unit,
    onBack: () -> Unit,
    modifier: Modifier = Modifier
) {
    Scaffold(
        modifier = modifier.fillMaxSize(),
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = { Text(conversation.title) },
                navigationIcon = {
                    TextButton(onClick = onBack) {
                        Text("Back")
                    }
                }
            )
        }
    ) { contentPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(contentPadding)
                .padding(20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            LazyColumn(
                modifier = Modifier
                    .widthIn(max = 560.dp)
                    .weight(1f),
                verticalArrangement =
                    Arrangement.spacedBy(12.dp)
            ) {
                items(conversation.messages) { message ->
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(12.dp)
                    ) {
                        Text(
                            text =
                                when (message.role) {
                                    "user" -> "You"
                                    "assistant" -> "Agent P"
                                    else -> "System"
                                },
                            style =
                                MaterialTheme.typography.labelMedium,
                            color = MaterialTheme
                                .colorScheme
                                .onSurfaceVariant
                        )
                        Text(
                            text = message.text,
                            color = MaterialTheme
                                .colorScheme
                                .onBackground
                        )
                    }
                }
            }
            Column(
                modifier = Modifier.widthIn(max = 560.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                BrandPrimaryButton(
                    text = "Continue with context",
                    onClick = onContinue
                )
                BrandSecondaryButton(
                    text = "Delete conversation",
                    onClick = onDelete
                )
            }
        }
    }
}

private val previewConversationRecord = ConversationRecord(
    id = "preview-conversation",
    userId = "preview-user",
    provider = "vertex-gemini",
    createdAt = 1,
    updatedAt = 2,
    messages = listOf(
        ConversationMessage(
            role = "user",
            text = "Plan my week"
        ),
        ConversationMessage(
            role = "assistant",
            text = "Here is a plan."
        )
    )
)

@Preview(showBackground = true)
@Composable
private fun ConversationHistoryScreenPreview() {
    AgentPleaseTheme {
        ConversationHistoryScreen(
            state = ConversationHistoryMachine.State.Ready(
                listOf(previewConversationRecord)
            ),
            onEvent = {},
            onBack = {},
            onOpenConversation = {}
        )
    }
}

@Preview(showBackground = true)
@Composable
private fun ConversationDetailScreenPreview() {
    AgentPleaseTheme {
        ConversationDetailScreen(
            conversation = previewConversationRecord,
            onDelete = {},
            onContinue = {},
            onBack = {}
        )
    }
}