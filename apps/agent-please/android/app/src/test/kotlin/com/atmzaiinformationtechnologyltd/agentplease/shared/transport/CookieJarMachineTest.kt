package com.atmzaiinformationtechnologyltd.agentplease.shared.transport

import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CookieJarMachineTest {
    private val url = "https://api.agentp.lease/user/anonymous/transition".toHttpUrl()

    private fun cookie(
        name: String,
        value: String,
        expiresAt: Long,
        domain: String = "api.agentp.lease",
        path: String = "/"
    ): CookieRecord =
        CookieRecord(
            name = name,
            value = value,
            expiresAt = expiresAt,
            domain = domain,
            path = path,
            secure = true,
            httpOnly = true,
            hostOnly = true
        )

    private fun machine(
        stored: List<CookieRecord>,
        persisted: MutableList<List<CookieRecord>> = mutableListOf(),
        delivered: MutableList<List<CookieRecord>> = mutableListOf()
    ): CookieJarMachine =
        CookieJarMachine(
            initialState = CookieJarMachine.State.Restoring,
            actors = CookieJarMachine.Actors(
                load = { stored },
                persist = { persisted.add(it) },
                deliver = { delivered.add(it) }
            )
        )

    @Test
    fun restoreMovesToReady() {
        val stored = listOf(cookie("session", "value", expiresAt = 100))
        val machine = machine(stored)

        assertEquals(
            CookieJarMachine.State.Ready(stored),
            machine.state
        )
    }

    @Test
    fun responseReplacesMatchingCookiesAndPersists() {
        val existing = cookie("session", "old", expiresAt = 100)
        val incoming = cookie("session", "new", expiresAt = 200)
        val persisted = mutableListOf<List<CookieRecord>>()
        val machine = machine(listOf(existing), persisted)

        machine.send(
            CookieJarMachine.Event.ResponseReceived(
                url = url,
                cookies = listOf(incoming),
                now = 0
            )
        )

        val expected = listOf(incoming)
        assertEquals(
            CookieJarMachine.State.Ready(expected),
            machine.state
        )
        assertEquals(expected, persisted.last())
    }

    @Test
    fun expiredIncomingCookieIsNotStored() {
        val existing = cookie("session", "old", expiresAt = 100)
        val expired = cookie("session", "new", expiresAt = 50)
        val persisted = mutableListOf<List<CookieRecord>>()
        val machine = machine(listOf(existing), persisted)

        machine.send(
            CookieJarMachine.Event.ResponseReceived(
                url = url,
                cookies = listOf(expired),
                now = 100
            )
        )

        assertEquals(
            CookieJarMachine.State.Ready(emptyList()),
            machine.state
        )
        assertEquals(emptyList<CookieRecord>(), persisted.last())
    }

    @Test
    fun requestDropsExpiredCookiesAndDeliversMatches() {
        val valid = cookie("session", "value", expiresAt = 200)
        val expired = cookie("stale", "value", expiresAt = 50)
        val otherDomain = cookie(
            "other",
            "value",
            expiresAt = 200,
            domain = "example.com"
        )
        val persisted = mutableListOf<List<CookieRecord>>()
        val delivered = mutableListOf<List<CookieRecord>>()
        val machine = machine(
            listOf(valid, expired, otherDomain),
            persisted,
            delivered
        )

        machine.send(
            CookieJarMachine.Event.RequestPrepared(url = url, now = 100)
        )

        assertEquals(
            CookieJarMachine.State.Ready(listOf(valid, otherDomain)),
            machine.state
        )
        assertEquals(listOf(valid, otherDomain), persisted.last())
        assertEquals(listOf(valid), delivered.last())
    }

    @Test
    fun restoringIgnoresRequestsUntilCookiesAreRestored() {
        val transition = CookieJarMachine.transition(
            CookieJarMachine.State.Restoring,
            CookieJarMachine.Event.RequestPrepared(url = url, now = 0)
        )

        assertEquals(CookieJarMachine.State.Restoring, transition.state)
        assertTrue(transition.effects.isEmpty())
    }

    @Test
    fun cookieRecordRoundTripsThroughOkHttp() {
        val record = cookie("session", "value", expiresAt = 100)

        val restored = CookieRecord.fromCookie(record.toCookie())

        assertEquals(record, restored)
    }
}