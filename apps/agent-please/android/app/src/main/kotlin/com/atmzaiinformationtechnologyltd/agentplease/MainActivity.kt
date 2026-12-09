package com.atmzaiinformationtechnologyltd.agentplease

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.mutableStateOf
import com.atmzaiinformationtechnologyltd.agentplease.app.AgentPleaseRootRoute
import com.atmzaiinformationtechnologyltd.agentplease.shared.theme.AgentPleaseTheme

class MainActivity : ComponentActivity() {
    private val deepLink = mutableStateOf<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        deepLink.value = intent?.dataString
        setContent {
            AgentPleaseTheme {
                AgentPleaseRootRoute(
                    deepLink = deepLink.value,
                    onDeepLinkConsumed = { deepLink.value = null }
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        deepLink.value = intent.dataString
    }
}