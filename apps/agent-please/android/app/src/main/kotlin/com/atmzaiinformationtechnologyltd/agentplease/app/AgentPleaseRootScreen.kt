package com.atmzaiinformationtechnologyltd.agentplease.app

import android.net.Uri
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
import com.atmzaiinformationtechnologyltd.agentplease.routes.deviceenrollment.DeviceEnrollmentRoute
import com.atmzaiinformationtechnologyltd.agentplease.routes.home.HomeMachine
import com.atmzaiinformationtechnologyltd.agentplease.routes.home.HomeScreen
import com.atmzaiinformationtechnologyltd.agentplease.routes.home.liveHomeActors
import com.atmzaiinformationtechnologyltd.agentplease.routes.live.ConversationDetailRoute
import com.atmzaiinformationtechnologyltd.agentplease.routes.live.ConversationHistoryRoute
import com.atmzaiinformationtechnologyltd.agentplease.routes.live.ConversationRecord
import com.atmzaiinformationtechnologyltd.agentplease.routes.live.LiveConversationRoute
import com.atmzaiinformationtechnologyltd.agentplease.routes.settings.AccountSettingsRoute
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
    val sessionCookieJar = remember(context) {
        SessionCookieJar(context.applicationContext)
    }
    val transportActors = remember(context) {
        val clientBuilder = OkHttpClient.Builder()
            .cookieJar(sessionCookieJar)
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
                onStartLiveConversation = {
                    navController.navigate("live")
                },
                onOpenSettings = {
                    navController.navigate("settings")
                },
                onOpenHistory = { userId ->
                    navController.navigate("history/$userId")
                },
                onOpenConversation = { userId, conversation ->
                    navController.navigate(
                        "conversation/$userId/${conversation.id}"
                    )
                },
                onSignedOut = {
                    authMachine.send(AuthMachine.Event.SessionCleared)
                }
            )
        }
        composable(
            route = "live?context={context}",
            arguments = listOf(
                navArgument("context") {
                    type = NavType.StringType
                    nullable = true
                    defaultValue = null
                }
            )
        ) { backStackEntry ->
            LiveConversationRoute(
                transportActors = transportActors,
                onBack = { navController.popBackStack() },
                isSignedIn =
                    authState is AuthMachine.State.Authenticated,
                userId = (authState as?
                    AuthMachine.State.Authenticated)?.user?.id
                    ?: "anonymous",
                initialContext = backStackEntry.arguments
                    ?.getString("context")
            )
        }
        composable(
            route = "history/{userId}",
            arguments = listOf(
                navArgument("userId") {
                    type = NavType.StringType
                }
            )
        ) { backStackEntry ->
            val userId = backStackEntry.arguments
                ?.getString("userId")
                .orEmpty()
            ConversationHistoryRoute(
                userId = userId,
                onBack = { navController.popBackStack() },
                onOpenConversation = { conversation ->
                    navController.navigate(
                        "conversation/$userId/${conversation.id}"
                    )
                }
            )
        }
        composable(
            route = "conversation/{userId}/{conversationId}",
            arguments = listOf(
                navArgument("userId") {
                    type = NavType.StringType
                },
                navArgument("conversationId") {
                    type = NavType.StringType
                }
            )
        ) { backStackEntry ->
            val userId = backStackEntry.arguments
                ?.getString("userId")
                .orEmpty()
            val conversationId = backStackEntry.arguments
                ?.getString("conversationId")
                .orEmpty()
            ConversationDetailRoute(
                userId = userId,
                conversationId = conversationId,
                onBack = { navController.popBackStack() },
                onContinue = { context ->
                    navController.navigate(
                        "live?context=${Uri.encode(context)}"
                    )
                }
            )
        }
        composable("settings") {
            val authenticatedUser =
                (authState as? AuthMachine.State.Authenticated)?.user
            if (authenticatedUser != null) {
                AccountSettingsRoute(
                    user = authenticatedUser,
                    transportActors = transportActors,
                    onBack = { navController.popBackStack() },
                    onUserUpdated = { updatedUser ->
                        authMachine.send(
                            AuthMachine.Event.UserUpdated(updatedUser)
                        )
                    },
                    onAccountDeleted = {
                        sessionCookieJar.clear()
                        authMachine.send(
                            AuthMachine.Event.SessionCleared
                        )
                        navController.popBackStack()
                    }
                )
            }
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
    onStartLiveConversation: () -> Unit,
    onOpenSettings: () -> Unit,
    onSignedOut: () -> Unit,
    modifier: Modifier = Modifier,
    onOpenHistory: (String) -> Unit = {},
    onOpenConversation: (
        String,
        ConversationRecord
    ) -> Unit = { _, _ -> },
    previewHomeState: HomeMachine.State? = null
) {
    if (previewHomeState != null) {
        HomeScreen(
            state = previewHomeState,
            onEvent = {},
            onLinkDevice = onLinkDevice,
            onStartLiveConversation = onStartLiveConversation,
            onOpenSettings = onOpenSettings,
            onOpenHistory = onOpenHistory,
            onOpenConversation = onOpenConversation,
            modifier = modifier
        )
    } else if (authState is AuthMachine.State.Authenticated) {
        val scope = rememberCoroutineScope()
        val homeMachine = remember(
            authState.user,
            transportActors,
            scope
        ) {
            HomeMachine(
                user = authState.user,
                actors = liveHomeActors(transportActors),
                scope = scope
            )
        }
        val homeState by homeMachine.state
            .collectAsStateWithLifecycle()

        LaunchedEffect(homeState) {
            if (homeState is HomeMachine.State.SignedOut) {
                onSignedOut()
            }
        }

        HomeScreen(
            state = homeState,
            onEvent = homeMachine::send,
            onLinkDevice = onLinkDevice,
            onStartLiveConversation = onStartLiveConversation,
            onOpenSettings = onOpenSettings,
            onOpenHistory = onOpenHistory,
            onOpenConversation = onOpenConversation,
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

@Preview(showBackground = true)
@Composable
private fun AgentPleaseRootScreenSignedOutPreview() {
    AgentPleaseTheme {
        AgentPleaseRootScreen(
            authState = AuthMachine.State.Idle,
            transportActors = previewTransportActors,
            onAuthEvent = {},
            onLinkDevice = {},
            onStartLiveConversation = {},
            onOpenSettings = {},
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
            onStartLiveConversation = {},
            onOpenSettings = {},
            onSignedOut = {},
            previewHomeState = HomeMachine.State.SignedIn(previewUser)
        )
    }
}