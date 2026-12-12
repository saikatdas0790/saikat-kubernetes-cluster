package com.atmzaiinformationtechnologyltd.agentplease.routes.auth

import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.AuthenticationCredential
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.AuthenticationOptions
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.PairingClaim
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.PasskeyUser
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.RegistrationCredential as GeneratedRegistrationCredential
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.RegistrationCredentialResponse
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.RegistrationOptionsRp
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.generated.models.RegistrationOptionsUser
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.RegistrationCredential
import com.atmzaiinformationtechnologyltd.agentplease.shared.transport.RegistrationOptions
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

private class TestActorError : Exception("unused actor")

private fun testActors(
    requestLoginOptions: suspend () -> AuthenticationOptions =
        { throw TestActorError() },
    authenticate: suspend (AuthenticationOptions) -> AuthenticationCredential =
        { throw TestActorError() },
    verifyLogin: suspend (AuthenticationCredential) -> PasskeyUser =
        { throw TestActorError() },
    requestRegistrationOptions: suspend (String) -> RegistrationOptions =
        { throw TestActorError() },
    createPasskey: suspend (RegistrationOptions) -> RegistrationCredential =
        { throw TestActorError() },
    submitRegistration: suspend (String, RegistrationCredential) -> PasskeyUser =
        { _, _ -> throw TestActorError() },
    claimPairing: suspend (String) -> PairingClaim =
        { throw TestActorError() },
    requestPairingOptions: suspend (PairingClaim) -> RegistrationOptions =
        { throw TestActorError() },
    submitPairing: suspend (PairingClaim, RegistrationCredential) -> PasskeyUser =
        { _, _ -> throw TestActorError() }
): AuthMachine.Actors =
    AuthMachine.Actors(
        checkSupport = { true },
        requestLoginOptions = requestLoginOptions,
        authenticate = authenticate,
        verifyLogin = verifyLogin,
        requestRegistrationOptions = requestRegistrationOptions,
        createPasskey = createPasskey,
        submitRegistration = submitRegistration,
        claimPairing = claimPairing,
        requestPairingOptions = requestPairingOptions,
        submitPairing = submitPairing
    )

class AuthMachineTest {
    private val user = PasskeyUser(
        id = "user-id",
        name = "user-user-id",
        displayName = "Agent Please user"
    )

    @Test
    fun continueRequestsLoginOptions() {
        val transition = AuthMachine.transition(
            AuthMachine.State.Idle,
            AuthMachine.Event.ContinueRequested
        )

        assertEquals(
            AuthMachine.State.RequestingLoginOptions,
            transition.state
        )
        assertEquals(
            AuthMachine.Effect.RequestLoginOptions,
            transition.effect
        )
    }

    @Test
    fun accountCreationStartsDirectlyFromIdle() {
        val transition = AuthMachine.transition(
            AuthMachine.State.Idle,
            AuthMachine.Event.CreateRequestedWithUserId("new-user-id")
        )

        assertEquals(
            AuthMachine.State.CreatingAccount(
                AuthMachine.CreatingAccountState.RequestingOptions(
                    "new-user-id"
                )
            ),
            transition.state
        )
        assertEquals(
            AuthMachine.Effect.RequestRegistrationOptions("new-user-id"),
            transition.effect
        )
    }

    @Test
    fun cancelledLoginOffersAccountAndDevicePaths() {
        val transition = AuthMachine.transition(
            AuthMachine.State.AwaitingLoginPasskey(
                AuthenticationOptions(
                    challenge = "challenge",
                    rpId = "agentp.lease",
                    allowCredentials = null,
                    timeout = null,
                    userVerification = null
                )
            ),
            AuthMachine.Event.LoginAssertionCancelled
        )

        assertEquals(AuthMachine.State.ChoosingPath, transition.state)
        assertNull(transition.effect)
    }

    @Test
    fun pairingWordsStartAClaim() {
        val transition = AuthMachine.transition(
            AuthMachine.State.LinkingDevice(
                AuthMachine.LinkingDeviceState.EnteringCode(
                    "  Alpha   Bravo "
                )
            ),
            AuthMachine.Event.CodeSubmitted
        )

        assertEquals(
            AuthMachine.State.LinkingDevice(
                AuthMachine.LinkingDeviceState.Claiming("alpha bravo")
            ),
            transition.state
        )
        assertEquals(
            AuthMachine.Effect.ClaimPairing("alpha bravo"),
            transition.effect
        )
    }

    @Test
    fun backFromDeviceLinkingReturnsToSignInChoices() {
        val states = listOf(
            AuthMachine.LinkingDeviceState.EnteringCode("alpha bravo"),
            AuthMachine.LinkingDeviceState.Scanning("alpha bravo"),
            AuthMachine.LinkingDeviceState.ReadingQrCode("alpha bravo"),
            AuthMachine.LinkingDeviceState.ScannerFailed(
                "alpha bravo",
                "Camera access was denied."
            )
        )

        for (state in states) {
            val transition = AuthMachine.transition(
                AuthMachine.State.LinkingDevice(state),
                AuthMachine.Event.LinkBackRequested
            )
            assertEquals(AuthMachine.State.ChoosingPath, transition.state)
        }
    }

    @Test
    fun scannedPairingLinkStartsAClaim() {
        val transition = AuthMachine.transition(
            AuthMachine.State.LinkingDevice(
                AuthMachine.LinkingDeviceState.ReadingQrCode("")
            ),
            AuthMachine.Event.QrCodeDetected(
                "https://agentp.lease/link#code=Alpha%20Bravo"
            )
        )

        assertEquals(
            AuthMachine.State.LinkingDevice(
                AuthMachine.LinkingDeviceState.Claiming("alpha bravo")
            ),
            transition.state
        )
        assertEquals(
            AuthMachine.Effect.ClaimPairing("alpha bravo"),
            transition.effect
        )
    }

    @Test
    fun deepLinkWaitsForSupportCheck() {
        val waiting = AuthMachine.transition(
            AuthMachine.State.CheckingSupport(),
            AuthMachine.Event.LinkRequested(
                "https://agentp.lease/link#code=Alpha%20Bravo"
            )
        )
        assertEquals(
            AuthMachine.State.CheckingSupport(
                pendingLinkCode = "https://agentp.lease/link#code=Alpha%20Bravo"
            ),
            waiting.state
        )

        val resolved = AuthMachine.transition(
            waiting.state,
            AuthMachine.Event.SupportChecked(true)
        )
        assertEquals(
            AuthMachine.State.LinkingDevice(
                AuthMachine.LinkingDeviceState.Claiming("alpha bravo")
            ),
            resolved.state
        )
        assertEquals(
            AuthMachine.Effect.ClaimPairing("alpha bravo"),
            resolved.effect
        )
    }

    @Test
    fun clearingTheSessionReturnsToIdle() {
        val transition = AuthMachine.transition(
            AuthMachine.State.Authenticated(user),
            AuthMachine.Event.SessionCleared
        )

        assertEquals(AuthMachine.State.Idle, transition.state)
    }

    @Test
    fun accountMetadataUpdatesTheAuthenticatedUser() {
        val updatedUser = user.copy(
            name = "ada@example.com",
            displayName = "Ada Lovelace"
        )
        val transition = AuthMachine.transition(
            AuthMachine.State.Authenticated(user),
            AuthMachine.Event.UserUpdated(updatedUser)
        )

        assertEquals(
            AuthMachine.State.Authenticated(updatedUser),
            transition.state
        )
    }

    @Test
    fun pairingCodeNormalizationMatchesTheWebContract() {
        assertEquals(
            "alpha bravo delta",
            PairingCode("  Alpha   Bravo\nDelta ").normalized
        )
        assertEquals(
            "alpha bravo",
            PairingCode(
                "https://agentp.lease/link#code=Alpha%20Bravo"
            ).normalized
        )
    }

    @Test
    fun pairingCodeIdentifierMatchesTheWebContract() {
        assertEquals(
            "IGPkjoogSUURc0KYWux7ejJDeYOb4lac2ehiLQSKwnY",
            PairingCode("Alpha Bravo").identifier
        )
    }

    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    @Test
    fun directAccountCreationRunsTheActors() = runTest {
        val options = RegistrationOptions(
            challenge = "challenge",
            rp = RegistrationOptionsRp(
                name = "Agent Please",
                id = "agentp.lease"
            ),
            user = RegistrationOptionsUser(
                id = "new-user-id",
                name = "user-new-user-id",
                displayName = "Agent Please user"
            ),
            pubKeyCredParams = emptyList(),
            timeout = null,
            attestation = null,
            excludeCredentials = null,
            authenticatorSelection = null,
            extensions = null,
            hints = null
        )
        val credential = RegistrationCredential(
            id = "credential-id",
            rawId = "credential-id",
            response = RegistrationCredentialResponse(
                clientDataJSON = "client-data",
                attestationObject = "attestation",
                transports = listOf("internal")
            ),
            type = GeneratedRegistrationCredential.Type.publicMinusKey,
            clientExtensionResults = null,
            authenticatorAttachment = "platform"
        )
        val machine = AuthMachine(
            initialState = AuthMachine.State.Idle,
            actors = testActors(
                requestRegistrationOptions = { userId ->
                    assertEquals("new-user-id", userId)
                    options
                },
                createPasskey = { receivedOptions ->
                    assertEquals(options, receivedOptions)
                    credential
                },
                submitRegistration = { userId, receivedCredential ->
                    assertEquals("new-user-id", userId)
                    assertEquals(credential, receivedCredential)
                    user
                }
            ),
            scope = this,
            idGenerator = { "new-user-id" }
        )

        machine.send(AuthMachine.Event.CreateRequested)
        advanceUntilIdle()

        assertEquals(
            AuthMachine.State.Authenticated(user),
            machine.state.value
        )
    }
}