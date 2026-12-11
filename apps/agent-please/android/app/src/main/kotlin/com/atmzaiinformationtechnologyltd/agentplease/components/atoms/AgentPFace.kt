package com.atmzaiinformationtechnologyltd.agentplease.components.atoms

import android.animation.ValueAnimator
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.atmzaiinformationtechnologyltd.agentplease.R
import com.atmzaiinformationtechnologyltd.agentplease.shared.theme.AgentPleaseTheme
import kotlinx.coroutines.isActive
import kotlin.math.PI
import kotlin.math.sin

@Composable
fun AgentPFace(
    isSpeaking: Boolean,
    modifier: Modifier = Modifier,
    size: Dp = 128.dp
) {
    val reduceMotion = remember {
        !ValueAnimator.areAnimatorsEnabled()
    }
    val amplitude = remember {
        Animatable(0f)
    }
    LaunchedEffect(isSpeaking, reduceMotion) {
        val target = if (isSpeaking && !reduceMotion) 1f else 0f
        amplitude.animateTo(
            targetValue = target,
            animationSpec = tween(
                durationMillis = if (target > amplitude.value) 1100 else 700,
                easing = FastOutSlowInEasing
            )
        )
    }

    val bobTransition = rememberInfiniteTransition(
        label = "agentPBob"
    )
    val bobPhase by bobTransition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(
                durationMillis = 2400,
                easing = LinearEasing
            ),
            repeatMode = RepeatMode.Restart
        ),
        label = "agentPBobPhase"
    )
    val bobOffset = ((sin(bobPhase * 2 * PI).toFloat() - 1f) / 2f) *
        3f * amplitude.value

    var mouthStep by remember {
        mutableIntStateOf(0)
    }
    LaunchedEffect(isSpeaking, reduceMotion) {
        val startTime = withFrameNanos { it }
        while (isActive) {
            val now = withFrameNanos { it }
            val cycle = ((now - startTime) % 660_000_000L) /
                660_000_000f
            mouthStep = when {
                cycle < 0.34f -> 0
                cycle < 0.67f -> 1
                else -> 2
            }
        }
    }
    val visibleMouthStep = if (amplitude.value > 0.35f) mouthStep else 0
    val smallMouthAlpha by animateFloatAsState(
        targetValue = if (visibleMouthStep == 1) 1f else 0f,
        animationSpec = tween(durationMillis = 90),
        label = "agentPSmallMouth"
    )
    val wideMouthAlpha by animateFloatAsState(
        targetValue = if (visibleMouthStep == 2) 1f else 0f,
        animationSpec = tween(durationMillis = 90),
        label = "agentPWideMouth"
    )

    Box(
        modifier = modifier
            .size(size)
            .semantics {
                contentDescription = if (isSpeaking) {
                    "Agent P the panda, speaking"
                } else {
                    "Agent P the panda"
                }
                stateDescription = if (isSpeaking) {
                    "Speaking"
                } else {
                    "Listening"
                }
            }
    ) {
        Image(
            painter = painterResource(R.drawable.agent_p_head_closed),
            contentDescription = null,
            modifier = Modifier
                .fillMaxSize()
                .graphicsLayer {
                    translationY = bobOffset
                }
        )
        Image(
            painter = painterResource(R.drawable.agent_p_head_small),
            contentDescription = null,
            modifier = Modifier
                .fillMaxSize()
                .graphicsLayer {
                    translationY = bobOffset
                    alpha = smallMouthAlpha
                }
        )
        Image(
            painter = painterResource(R.drawable.agent_p_head_wide),
            contentDescription = null,
            modifier = Modifier
                .fillMaxSize()
                .graphicsLayer {
                    translationY = bobOffset
                    alpha = wideMouthAlpha
                }
        )
    }
}

@Preview(showBackground = true)
@Composable
private fun AgentPFaceListeningPreview() {
    AgentPleaseTheme {
        AgentPFace(isSpeaking = false)
    }
}

@Preview(showBackground = true)
@Composable
private fun AgentPFaceSpeakingPreview() {
    AgentPleaseTheme {
        AgentPFace(isSpeaking = true)
    }
}