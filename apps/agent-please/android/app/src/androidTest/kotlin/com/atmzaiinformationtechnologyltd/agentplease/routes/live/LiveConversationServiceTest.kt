package com.atmzaiinformationtechnologyltd.agentplease.routes.live

import android.Manifest
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.UiDevice
import com.atmzaiinformationtechnologyltd.agentplease.MainActivity
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class LiveConversationServiceTest {
    @Test
    fun foregroundServiceSurvivesBackgrounding() {
        val instrumentation =
            InstrumentationRegistry.getInstrumentation()
        instrumentation.uiAutomation.grantRuntimePermission(
            instrumentation.targetContext.packageName,
            Manifest.permission.RECORD_AUDIO
        )
        val scenario =
            ActivityScenario.launch(
                MainActivity::class.java
            )
        try {
            scenario.onActivity { activity ->
                LiveConversationService.start(activity)
            }
            runBlocking {
                withTimeout(10_000) {
                    LiveConversationService.running.first { it }
                }
            }

            UiDevice.getInstance(instrumentation).pressHome()

            assertTrue(
                LiveConversationService.running.value
            )
            scenario.onActivity { activity ->
                LiveConversationService.stop(activity)
            }
            runBlocking {
                withTimeout(10_000) {
                    LiveConversationService.running.first { !it }
                }
            }
            assertFalse(
                LiveConversationService.running.value
            )
        } finally {
            scenario.close()
        }
    }
}