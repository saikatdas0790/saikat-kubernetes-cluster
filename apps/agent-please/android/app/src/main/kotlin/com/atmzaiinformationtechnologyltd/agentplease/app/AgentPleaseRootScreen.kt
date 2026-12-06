package com.atmzaiinformationtechnologyltd.agentplease.app

import androidx.activity.compose.LocalActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.tooling.preview.Preview
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.atmzaiinformationtechnologyltd.agentplease.routes.auth.AuthMachine
import com.atmzaiinformationtechnologyltd.agentplease.routes.auth.AuthScreen
import com.atmzaiinformationtechnologyltd.agentplease.routes.auth.liveAuthActors
import com.atmzaiinformationtechnologyltd.agentplease.routes.counter.CounterDatabase
import com.atmzaiinformationtechnologyltd.agentplease.routes.counter.CounterMachine
import com.atmzaiinformationtechnologyltd.agentplease.routes.counter.CounterProjection
import com.atmzaiinformationtechnologyltd.agentplease.routes.counter.CounterScreen
import com.atmzaiinformationtechnologyltd.agentplease.routes.counter.RealtimeMachine
import com.atmzaiinformationtechnologyltd.agentplease.routes.counter.RoomCounterLocalStoreActor
import com.atmzaiinformationtechnologyltd.agentplease.routes.counter.deviceenrollment.DeviceEnrollmentRoute
import com.atmzaiinformationtechnologyltd.agentplease.routes.counter.liveCounterActors
import com.atmzaiinformationtechnologyltd.agentplease.shared.theme.AgentPleaseTheme
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.PasskeyUser
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.SessionCookieJar
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.TransportActors
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.TransitionTransportMachine
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.apis.DefaultApi
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.infrastructure.ApiClient
import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient

@Composable
fun AgentPleaseRootRoute(
    deepLink: String?,
    onDeepLinkConsumed: () -> Unit
) {
    val context = LocalContext.current
    val activity = LocalActivity.current
    val scope = rememberCoroutineScope()
    val transportActors = remember(context) {
        val clientBuilder = OkHttpClient.Builder()
            .cookieJar(SessionCookieJar(context.applicationContext))
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(15, TimeUnit.SECONDS)
            .writeTimeout(15, TimeUnit.SECONDS)
        val api = ApiClient(
            baseUrl = "https://api.agentp.lease",
            okHttpClientBuilder = clientBuilder
        ).createService(DefaultApi::class.java)
        TransitionTransportMachine.Actors { request ->
            when (request) {
                is TransitionTransportMachine.HttpRequest.User -> {
                    val response = api.postUserTransition(
                        request.userId,
                        request.request
                    )
                    when {
                        !response.isSuccessful ->
                            TransitionTransportMachine.HttpResponse.HttpError(
                                response.code(),
                                response.errorBody()?.string()
                            )
                        else ->
                            response.body()
                                ?.let(
                                    TransitionTransportMachine
                                        .HttpResponse::UserSuccess
                                )
                                ?: TransitionTransportMachine
                                    .HttpResponse
                                    .EmptyBody(response.code())
                    }
                }
                is TransitionTransportMachine.HttpRequest.Pairing -> {
                    val response = api.postPairingTransition(
                        request.pairingId,
                        request.request
                    )
                    when {
                        !response.isSuccessful ->
                            TransitionTransportMachine.HttpResponse.HttpError(
                                response.code(),
                                response.errorBody()?.string()
                            )
                        else ->
                            response.body()
                                ?.let(
                                    TransitionTransportMachine
                                        .HttpResponse::PairingSuccess
                                )
                                ?: TransitionTransportMachine
                                    .HttpResponse
                                    .EmptyBody(response.code())
                    }
                }
            }
        }
    }
    val authMachine = remember(activity) {
        AuthMachine(
            actors = liveAuthActors(
                transport = transportActors,
                activityProvider = {
                    activity ?: error("The sign-in screen is not available.")
                }
            ),
            scope = scope
        )
    }
    val authState by authMachine.state.collectAsStateWithLifecycle()
    val navController = rememberNavController()

    LaunchedEffect(authMachine) {
        authMachine.send(AuthMachine.Event.Appeared)
    }

    LaunchedEffect(authMachine, deepLink) {
        if (deepLink != null) {
            authMachine.send(AuthMachine.Event.LinkRequested(deepLink))
            onDeepLinkConsumed()
        }
    }

    NavHost(
        navController = navController,
        startDestination = "root"
    ) {
        composable("root") {
            AgentPleaseRootScreen(
                authState = authState,
                transportActors = transportActors,
                onAuthEvent = authMachine::send,
                onLinkDevice = { userId ->
                    navController.navigate("device-enrollment/$userId")
                },
                onSignedOut = {
                    authMachine.send(AuthMachine.Event.SessionCleared)
                }
            )
        }
        composable(
            route = "device-enrollment/{userId}",
            arguments = listOf(
                navArgument("userId") { type = NavType.StringType }
            )
        ) { backStackEntry ->
            val userId = backStackEntry.arguments
                ?.getString("userId")
                .orEmpty()
            DeviceEnrollmentRoute(
                userId = userId,
                transportActors = transportActors,
                onBack = { navController.popBackStack() }
            )
        }
    }
}

@Composable
fun AgentPleaseRootScreen(
    authState: AuthMachine.State,
    transportActors: TransportActors,
    onAuthEvent: (AuthMachine.Event) -> Unit,
    onLinkDevice: (String) -> Unit,
    onSignedOut: () -> Unit,
    modifier: Modifier = Modifier,
    previewCounterState: CounterMachine.State? = null,
    previewRealtimeState: RealtimeMachine.State = RealtimeMachine.State.Idle
) {
    if (previewCounterState != null) {
        CounterScreen(
            state = previewCounterState,
            realtimeState = previewRealtimeState,
            onEvent = {},
            onLinkDevice = onLinkDevice,
            modifier = modifier
        )
    } else if (authState is AuthMachine.State.Authenticated) {
        val context = LocalContext.current
        val scope = rememberCoroutineScope()
        val counterStore = remember(context) {
            RoomCounterLocalStoreActor(
                CounterDatabase.getInstance(context.applicationContext)
            )
        }
        val counterMachine = remember(
            authState.user.id,
            transportActors,
            counterStore
        ) {
            CounterMachine(
                userId = authState.user.id,
                actors = liveCounterActors(
                    transport = transportActors,
                    store = counterStore,
                    userId = authState.user.id
                ),
                realtime = RealtimeMachine(
                    transport = transportActors,
                    scope = scope
                ),
                scope = scope
            )
        }
        val counterState by counterMachine.state
            .collectAsStateWithLifecycle()
        val realtimeState by counterMachine.realtime.state
            .collectAsStateWithLifecycle()

        LaunchedEffect(counterMachine) {
            counterMachine.send(CounterMachine.Event.Appeared)
        }

        LaunchedEffect(counterState) {
            if (counterState is CounterMachine.State.SignedOut) {
                onSignedOut()
            }
        }

        CounterScreen(
            state = counterState,
            realtimeState = realtimeState,
            onEvent = counterMachine::send,
            onLinkDevice = onLinkDevice,
            modifier = modifier
        )
    } else {
        AuthScreen(
            state = authState,
            onEvent = onAuthEvent,
            modifier = modifier
        )
    }
}

private val previewTransportActors = TransitionTransportMachine.Actors {
    error("Transport is not available in previews.")
}

private val previewUser = PasskeyUser(
    id = "preview-user",
    name = "user-preview-user",
    displayName = "Agent Please user"
)

private val previewCounterProjection = CounterProjection(
    user = previewUser,
    acknowledgedCounter = 42,
    version = 42,
    pendingIncrements = 0
)

@Preview(showBackground = true)
@Composable
private fun AgentPleaseRootScreenSignedOutPreview() {
    AgentPleaseTheme {
        AgentPleaseRootScreen(
            authState = AuthMachine.State.Idle,
            transportActors = previewTransportActors,
            onAuthEvent = {},
            onLinkDevice = {},
            onSignedOut = {}
        )
    }
}

@Preview(showBackground = true)
@Composable
private fun AgentPleaseRootScreenSignedInPreview() {
    AgentPleaseTheme {
        AgentPleaseRootScreen(
            authState = AuthMachine.State.Authenticated(previewUser),
            transportActors = previewTransportActors,
            onAuthEvent = {},
            onLinkDevice = {},
            onSignedOut = {},
            previewCounterState = CounterMachine.State.Ready(
                previewCounterProjection
            ),
            previewRealtimeState = RealtimeMachine.State.Live
        )
    }
}