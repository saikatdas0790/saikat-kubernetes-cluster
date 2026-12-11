package com.atmzaiinformationtechnologyltd.agentplease.components.atoms

import android.animation.ValueAnimator
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.atmzaiinformationtechnologyltd.agentplease.R
import com.atmzaiinformationtechnologyltd.agentplease.shared.theme.AgentPleaseTheme

@Composable
fun AgentPFace(
    isSpeaking: Boolean,
    modifier: Modifier = Modifier,
    size: Dp = 128.dp
) {
    val reduceMotion = remember {
        !ValueAnimator.areAnimatorsEnabled()
    }
    val imageResource = if (isSpeaking && !reduceMotion) {
        val transition = rememberInfiniteTransition(
            label = "agentPFace"
        )
        val mouthPhase by transition.animateFloat(
            initialValue = 0f,
            targetValue = 1f,
            animationSpec = infiniteRepeatable(
                animation = tween(
                    durationMillis = 180,
                    easing = LinearEasing
                ),
                repeatMode = RepeatMode.Reverse
            ),
            label = "agentPMouth"
        )
        if (mouthPhase > 0.5f) {
            R.drawable.agent_p_face_speaking
        } else {
            R.drawable.agent_p_face_closed
        }
    } else {
        R.drawable.agent_p_face_closed
    }
    Image(
        painter = painterResource(imageResource),
        contentDescription = if (isSpeaking) {
            "Agent P the panda, speaking"
        } else {
            "Agent P the panda"
        },
        modifier = modifier
            .size(size)
            .clip(CircleShape)
    )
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