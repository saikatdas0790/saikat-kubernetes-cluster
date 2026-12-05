package com.atmzaiinformationtechnologyltd.agentplease.shared.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable

private val LightColors = lightColorScheme(
    primary = BrandTheme.lightAccent,
    onPrimary = BrandTheme.lightAccentText,
    background = BrandTheme.lightPageBackground,
    onBackground = BrandTheme.lightPrimaryText,
    surface = BrandTheme.lightCardBackground,
    onSurface = BrandTheme.lightPrimaryText,
    onSurfaceVariant = BrandTheme.lightSecondaryText,
    outline = BrandTheme.lightBorder,
    error = BrandTheme.lightErrorText,
    onError = BrandTheme.lightAccentText,
    errorContainer = BrandTheme.lightErrorBackground,
    onErrorContainer = BrandTheme.lightErrorText
)

private val DarkColors = darkColorScheme(
    primary = BrandTheme.darkAccent,
    onPrimary = BrandTheme.darkAccentText,
    background = BrandTheme.darkPageBackground,
    onBackground = BrandTheme.darkPrimaryText,
    surface = BrandTheme.darkCardBackground,
    onSurface = BrandTheme.darkPrimaryText,
    onSurfaceVariant = BrandTheme.darkSecondaryText,
    outline = BrandTheme.darkBorder,
    error = BrandTheme.darkErrorText,
    onError = BrandTheme.darkAccentText,
    errorContainer = BrandTheme.darkErrorBackground,
    onErrorContainer = BrandTheme.darkErrorText
)

@Composable
fun AgentPleaseTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit
) {
    MaterialTheme(
        colorScheme = if (darkTheme) DarkColors else LightColors,
        content = content
    )
}