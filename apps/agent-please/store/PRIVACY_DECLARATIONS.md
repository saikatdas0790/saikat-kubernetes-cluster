# Agent Please store privacy declarations

Last reviewed: 2026-12-14

Use this as the source for the App Store Connect App Privacy answers and the
Google Play Data safety form. It describes the current implementation, not a
future roadmap. Re-check it before every submission and whenever a provider,
SDK, permission, retention setting, or data flow changes. The public source of
truth for users is <https://agentp.lease/privacy>.

## Public store URLs

| Field | Value |
| --- | --- |
| Privacy policy URL | `https://agentp.lease/privacy` |
| User privacy choices URL (App Store, optional) | `https://agentp.lease/account-deletion` |
| Account deletion web resource (Play, required) | `https://agentp.lease/account-deletion` |
| Support URL | `https://agentp.lease/support` |
| Marketing URL | `https://agentp.lease/` |
| Support email | `agent-please@atmz.ai` |
| Operator | ATMZ AI Information Technology Ltd |

## App Store Connect — App Privacy

Tracking: **No**. Do not mark any data as used for tracking. There are no
advertising SDKs, data-broker relationships, or cross-app advertising
identifiers.

Declare the following data as **linked to the user's identity** and used only
for **App Functionality**. Add **Other Purposes** only for the support email
entry if App Store Connect requires a purpose beyond App Functionality.

| Apple data type | Collected data in Agent Please | Collection notes |
| --- | --- | --- |
| Contact Info → Name | Account name and display name | Required for account creation; the user can change the friendly name in Settings. |
| Contact Info → Email Address | Email address and message when a user contacts support | Optional. Declare only if support correspondence is included in the label; Apple permits optional disclosure for qualifying support requests. |
| User Content → Audio Data | Microphone audio during an active, unmuted live conversation | Required only when the user starts a live conversation. Mute stops transmission. |
| User Content → Photos or Videos | Camera frames and full-display frames shared by the user | Optional. Collected only after the user starts camera or screen sharing and grants the system permission. |
| User Content → Other User Content | Prompts, transcripts returned by the provider, and bounded continuation context | Required to provide live conversation and optional continuation. Local transcript history is not uploaded except when the user continues a conversation. |
| Identifiers → User ID | Generated user UUID, WebAuthn user handle, and passkey credential identifiers | Required for account authentication and device linking. |
| Other Data → Other Data | Session, pairing, handoff, live-ticket, command, passkey, and connection records | Required for authentication, security, idempotency, and service delivery. |

Do not declare precise or coarse location on Apple unless the app begins using
location data. The app does not request location permission. Do not declare
Health, Financial Info, Contacts, Browsing History, Search History, Purchases,
Sensitive Info, Diagnostics, or Usage Data: there are no such app features,
analytics SDKs, or crash-reporting SDKs in the current implementation.

### Provider caveat

Audio, visual frames, prompts, and continuation context are processed by the
configured provider (Google Cloud Vertex AI, Amazon Bedrock, or Microsoft
Azure). The relay path is used for providers that require it and direct
WebRTC/WebSocket paths are used where supported. The provider may retain data
under its own contract and settings; do not claim that all provider processing
is ephemeral unless the production provider configuration has been verified
and recorded here.

## Google Play — Data safety

### Collection and sharing

- **Does the app collect or share user data?** Yes, it collects data.
- **Is data shared?** Answer **No** for service-provider transfers. Google Play
  excludes transfers to service providers acting on the developer's
  instructions from "sharing". Confirm this remains true for the production
  contracts with Cloudflare and the configured AI providers. User-initiated
  support email is also excluded.
- **Ephemeral processing:** Live audio, camera/screen frames, prompts, and
  continuation context may be processed in memory for the real-time request.
  Include them in the form even if the relay does not store a transcript
  archive; do not mark them as excluded from collection.
- **End-to-end encryption exclusion:** Do not claim it. The AI provider must be
  able to process live content.

Declare these types:

| Play data type | Collected | Optional | Purposes | Notes |
| --- | --- | --- | --- | --- |
| Personal info → Name | Yes | No | App functionality | Account name/display name. |
| Personal info → User IDs | Yes | No | App functionality, security | User UUID, WebAuthn handle, credential identifiers. |
| Personal info → Email address | Yes | Yes | App functionality | Only when the user emails support. |
| Location → Approximate location | Yes | No | App functionality, security | May be inferred from IP address by hosting/network providers; no location permission or GPS access. |
| Audio files → Voice or sound recordings | Yes | Yes | App functionality | Only while an unmuted live conversation is active. |
| Photos and videos → Photos | Yes | Yes | App functionality | Only camera frames the user explicitly shares. |
| Photos and videos → Videos | Yes | Yes | App functionality | Only screen-sharing frames the user explicitly shares; sampled frames are image frames, but declaring video is conservative. |
| App activity → Other user-generated content | Yes | No | App functionality | Prompts, provider transcripts, and bounded continuation context. |
| App activity → Other actions | Yes | No | App functionality, security | Session, pairing, handoff, live-ticket, command, and connection records needed to run and protect the service. |

Do not declare contacts, calendar, SMS, health, fitness, financial,
purchase, web-browsing, installed-app, precise-location, advertising-ID, or
analytics data. The app has no advertising ID, analytics SDK, crash-reporting
SDK, contacts permission, or location permission.

### Security and deletion answers

- **Data encrypted in transit:** Yes. Production uses HTTPS, secure
  WebSockets, and encrypted WebRTC media paths. STUN may exchange network
  metadata but does not carry prompts or media.
- **Users can request data deletion:** Yes.
- **Account deletion URL:** `https://agentp.lease/account-deletion`.
- **In-app deletion path:** Settings → Delete account on web, iOS, and Android.
- **Deletion behavior:** The backend deletes the profile, passkeys, sessions,
  device pairings and their rendezvous objects, desktop handoffs, live tickets,
  and account-scoped command records. The client deletes its local transcript
  store and continuation context. The page explains that transcripts on other
  devices and third-party-provider retention are separate.
- **Committed to Play Families Policy:** No; the app is not directed to
  children.
- **Independent security review:** No, unless a review is completed and its
  report is retained with this file.

## Permission and SDK evidence

| Capability | iOS | Android | Web |
| --- | --- | --- | --- |
| Microphone | `NSMicrophoneUsageDescription` | `RECORD_AUDIO` | `getUserMedia({ audio })` after user action |
| Camera | `NSCameraUsageDescription` | `CAMERA` | `getUserMedia({ video })` after user action |
| Screen | ScreenCaptureKit broadcast picker and replayd | `MediaProjection` foreground service | `getDisplayMedia()` browser picker |
| Background live audio | `UIBackgroundModes = audio` | `microphone|mediaPlayback` foreground service | Best effort while the tab remains active |
| Background screen | `UIBackgroundModes = screen-capture` | `mediaProjection` foreground service | Not guaranteed |
| Analytics/advertising SDKs | None | None | None |

Android session-cookie shared preferences and `conversations.json` are excluded
from cloud backup and device transfer. Web transcripts remain in IndexedDB and
continuation context in session storage. Native sessions use platform
credential storage.

## Reviewer access notes

No shared password or pre-created account is required. A reviewer can create an
account with a platform passkey, then use these paths:

1. **Create account:** Open the app or <https://agentp.lease>, choose the
   passkey action, and complete the system passkey prompt.
2. **Start conversation:** Start a live conversation and grant microphone
   access. Mute and End remain visible throughout.
3. **Visual context:** Start camera or screen sharing, approve the system
   picker, and verify the preview appears above the transcript. On Android and
   iOS, background the app while screen sharing to verify the foreground or
   background-mode behavior.
4. **Account deletion:** Open Settings → Delete account, review the
   confirmation, and cancel if the reviewer does not want to delete the test
   account. The public deletion resource is
   <https://agentp.lease/account-deletion>.
5. **Privacy:** Settings links the privacy policy, terms, support, and
   account-deletion instructions.

Keep a dedicated review account available if the store requires credentials.
Because the product is passkey-only, store review notes must explain how to use
a platform passkey or provide a device/passkey handoff procedure; never put a
session cookie in review notes.

## Submission checklist

- [ ] Verify `https://agentp.lease/privacy`, `/terms`, `/support`, and
      `/account-deletion` return HTTP 200 without authentication.
- [ ] Verify the sitemap includes all four public trust pages and the footer
      links work on a narrow mobile viewport.
- [ ] Confirm `agent-please@atmz.ai` receives support mail and that the
      distribution group has at least one monitored member.
- [ ] Confirm the active production AI providers and record their retention /
      zero-retention settings before finalizing provider-related answers.
- [ ] Complete the App Store privacy label with the data types above.
- [ ] Complete Play Data safety and the account-deletion questions with the
      same answers.
- [ ] Re-check the declarations against the signed release build, not only the
      debug build.
- [ ] Update this file and the public policy whenever a declaration changes.