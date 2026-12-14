package com.atmzaiinformationtechnologyltd.agentplease.shared.transport

import android.content.Context
import androidx.core.content.edit
import kotlinx.serialization.Serializable
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl

@Serializable
internal data class CookieRecord(
    val name: String,
    val value: String,
    val expiresAt: Long,
    val domain: String,
    val path: String,
    val secure: Boolean,
    val httpOnly: Boolean,
    val hostOnly: Boolean
) {
    fun toCookie(): Cookie =
        Cookie.Builder()
            .name(name)
            .value(value)
            .expiresAt(expiresAt)
            .apply {
                if (hostOnly) hostOnlyDomain(domain) else domain(domain)
                path(path)
                if (secure) secure()
                if (httpOnly) httpOnly()
            }
            .build()

    companion object {
        fun fromCookie(cookie: Cookie): CookieRecord =
            CookieRecord(
                name = cookie.name,
                value = cookie.value,
                expiresAt = cookie.expiresAt,
                domain = cookie.domain,
                path = cookie.path,
                secure = cookie.secure,
                httpOnly = cookie.httpOnly,
                hostOnly = cookie.hostOnly
            )
    }
}

internal class CookieJarMachine(
    initialState: State,
    private val actors: Actors
) {
    sealed interface State {
        data object Restoring : State
        data class Ready(val cookies: List<CookieRecord>) : State
    }

    sealed interface Event {
        data object RestoreRequested : Event
        data class Restored(val cookies: List<CookieRecord>) : Event
        data object Cleared : Event
        data class ResponseReceived(
            val url: HttpUrl,
            val cookies: List<CookieRecord>,
            val now: Long
        ) : Event
        data class RequestPrepared(
            val url: HttpUrl,
            val now: Long
        ) : Event
    }

    sealed interface Effect {
        data object Restore : Effect
        data class Persist(val cookies: List<CookieRecord>) : Effect
        data class Deliver(val cookies: List<CookieRecord>) : Effect
    }

    data class Transition(
        val state: State,
        val effects: List<Effect> = emptyList()
    )

    data class Actors(
        val load: () -> List<CookieRecord>,
        val persist: (List<CookieRecord>) -> Unit,
        val deliver: (List<CookieRecord>) -> Unit
    )

    var state: State = initialState
        private set

    init {
        send(Event.RestoreRequested)
    }

    fun send(event: Event) {
        val transition = transition(state, event)
        state = transition.state
        transition.effects.forEach(::run)
    }

    private fun run(effect: Effect) {
        when (effect) {
            Effect.Restore ->
                send(Event.Restored(actors.load()))
            is Effect.Persist ->
                actors.persist(effect.cookies)
            is Effect.Deliver ->
                actors.deliver(effect.cookies)
        }
    }

    companion object {
        fun transition(from: State, on: Event): Transition =
            when (from) {
                State.Restoring -> when (on) {
                    Event.RestoreRequested ->
                        Transition(from, effects = listOf(Effect.Restore))
                    is Event.Restored ->
                        Transition(State.Ready(on.cookies))
                    else -> Transition(from)
                }
                is State.Ready -> when (on) {
                    Event.RestoreRequested -> Transition(from)
                    is Event.Restored ->
                        Transition(State.Ready(on.cookies))
                    Event.Cleared ->
                        Transition(
                            State.Ready(emptyList()),
                            listOf(Effect.Persist(emptyList()))
                        )
                    is Event.ResponseReceived -> {
                        val merged = from.cookies
                            .filterNot { stored ->
                                on.cookies.any { received ->
                                    stored.name == received.name &&
                                        stored.domain == received.domain &&
                                        stored.path == received.path
                                }
                            }
                            .plus(
                                on.cookies.filter { it.expiresAt > on.now }
                            )
                        Transition(
                            State.Ready(merged),
                            effects = listOf(Effect.Persist(merged))
                        )
                    }
                    is Event.RequestPrepared -> {
                        val unexpired = from.cookies.filter { cookie ->
                            cookie.expiresAt > on.now
                        }
                        val matching = unexpired.filter { record ->
                            record.toCookie().matches(on.url)
                        }
                        val effects = buildList {
                            if (unexpired.size != from.cookies.size) {
                                add(Effect.Persist(unexpired))
                            }
                            add(Effect.Deliver(matching))
                        }
                        Transition(State.Ready(unexpired), effects)
                    }
                }
            }
    }
}

class SessionCookieJar(context: Context) : CookieJar {
    private val preferences = context.getSharedPreferences(
        "agent_please_session",
        Context.MODE_PRIVATE
    )
    private val json = Json { ignoreUnknownKeys = true }
    private var deliveredCookies: List<Cookie> = emptyList()
    private val machine = CookieJarMachine(
        initialState = CookieJarMachine.State.Restoring,
        actors = CookieJarMachine.Actors(
            load = {
                val stored = preferences
                    .getStringSet(KEY_COOKIES, emptySet())
                    .orEmpty()
                stored.mapNotNull { serialized ->
                    runCatching {
                        json.decodeFromString<CookieRecord>(serialized)
                    }.getOrNull()
                }
            },
            persist = { cookies ->
                val serialized = cookies
                    .map { json.encodeToString(it) }
                    .toSet()
                preferences.edit {
                    putStringSet(KEY_COOKIES, serialized)
                }
            },
            deliver = { cookies ->
                deliveredCookies = cookies.map(CookieRecord::toCookie)
            }
        )
    )

    @Synchronized
    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
        machine.send(
            CookieJarMachine.Event.ResponseReceived(
                url = url,
                cookies = cookies.map(CookieRecord::fromCookie),
                now = System.currentTimeMillis()
            )
        )
    }

    @Synchronized
    override fun loadForRequest(url: HttpUrl): List<Cookie> {
        machine.send(
            CookieJarMachine.Event.RequestPrepared(
                url = url,
                now = System.currentTimeMillis()
            )
        )
        return deliveredCookies
    }

    @Synchronized
    fun clear() {
        machine.send(CookieJarMachine.Event.Cleared)
        deliveredCookies = emptyList()
    }

    private companion object {
        const val KEY_COOKIES = "cookies"
    }
}