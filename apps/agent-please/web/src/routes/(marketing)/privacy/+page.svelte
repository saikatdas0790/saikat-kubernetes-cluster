<script lang="ts">
  import LegalDocument, {
    type LegalSection
  } from '#lib/shared-components/organisms/LegalDocument.svelte';
  import { legalPages } from '#lib/marketingContent.js';

  const page = legalPages.privacy;
  const sections: LegalSection[] = [
    {
      title: 'Who we are',
      paragraphs: [
        'Agent Please is operated by ATMZ AI Information Technology Ltd (“Agent Please”, “we”, “us”, or “our”). This policy explains how we handle personal data when you use the Agent Please web app, progressive web app, iOS app, Android app, or desktop companions.',
        'You can contact us about privacy at agent-please@atmz.ai. We will provide a postal contact address with any legally required notice or upon verified request.'
      ]
    },
    {
      title: 'Information you provide',
      bullets: [
        'Account and passkey data: a generated user identifier and WebAuthn user handle, your account name and display name, passkey public keys and credential identifiers, signature counters, transport hints, device type, backup status, and creation timestamps. We never receive your device unlock PIN, biometric data, or private passkey key.',
        'Live conversation content: microphone audio while a conversation is active and not muted, transcripts returned during the session, and any continuation context you choose to carry into a new session.',
        'Camera and screen content: only after you explicitly start sharing, sampled camera or display frames are sent to a video-capable provider. The current implementations sample at approximately one frame per second. Sharing stops when you stop it, switch source, end the conversation, or close the shared surface.',
        'Support requests: the email address, message, attachments, and diagnostic details you choose to send us.'
      ]
    },
    {
      title: 'Information created by the service',
      bullets: [
        'Session records: a session identifier, account identifier, creation time, and expiry time. Browser sessions use an HttpOnly, SameSite=Lax cookie and expire after 30 days. Production cookies are also marked Secure.',
        'Device-linking records: short-lived pairing identifiers, code hashes, claim identifiers, status, and timestamps. Pairing codes expire after five minutes.',
        'Desktop handoff records: a short-lived code hash, PKCE challenge, redirect URI, account and session identifiers, and timestamps. Handoff codes expire after two minutes and are single use.',
        'Live relay tickets: a random ticket, provider, expiry, and any continuation context needed to start the session. Tickets expire after 60 seconds and are consumed when used.',
        'Command and security records: command identifiers, command types, results, and timestamps used to make requests idempotent and keep sessions secure.',
        'Connection data: network and service providers necessarily process IP addresses, user-agent or device connection metadata, and security logs to deliver and protect the service.'
      ]
    },
    {
      title: 'What stays on your device',
      paragraphs: [
        'Web conversation transcripts are stored in the browser’s IndexedDB database. On iOS and Android, transcripts are stored in app-private files. The continuation context is held temporarily in browser session storage until the new live session consumes it. Agent Please does not operate a server-side transcript archive.',
        'Native session material is stored in platform-protected storage: Keychain on Apple platforms, Windows Credential Manager on Windows, Secret Service on Linux, and app-private session storage on Android. Android cloud backup and device-to-device transfer exclude the session cookie store and conversations.json.',
        'Deleting a transcript removes it from that device. Deleting your account from a client also removes that client’s local transcript store. Uninstalling an app or clearing browser storage may remove local transcripts without deleting the server-side account.'
      ]
    },
    {
      title: 'How we use information',
      bullets: [
        'Create and authenticate your passkey-backed account and maintain sessions.',
        'Link a new device or hand a desktop sign-in back to the native app with short-lived, single-use codes.',
        'Connect live audio, camera, and screen-sharing sessions to the configured AI provider and return the provider’s responses.',
        'Display and continue your local conversation history when you ask to continue a conversation.',
        'Prevent replay, abuse, and unauthorized access; diagnose failures; and maintain service reliability.',
        'Respond to support requests, meet legal obligations, and enforce our terms.',
        'We do not sell personal data, use it for targeted advertising, or build an advertising profile. The app does not include third-party analytics or advertising SDKs.'
      ]
    },
    {
      title: 'AI and infrastructure providers',
      paragraphs: [
        'We use service providers to operate Agent Please and deliver the features you request. Depending on configuration, live conversation and visual context may be processed by Google Cloud Vertex AI (Gemini), Amazon Web Services (Bedrock), or Microsoft Azure. When a provider uses an Agent Please relay, the relay forwards live traffic to that provider; when the provider supports a direct connection, your device connects to the provider directly.',
        'These providers process audio, video frames, prompts, continuation context, and connection metadata to return model output. Their handling and retention of that content are governed by their own terms and privacy notices. We do not promise that provider processing is end-to-end encrypted: the provider must be able to process the content to generate a response.',
        'Agent Please signaling and account services run on Cloudflare Workers and Durable Objects. Direct WebRTC connections may use a STUN service, including Google’s public STUN service, to discover a network path. STUN and network providers can process IP addresses and connection metadata. Prompts, screenshots, tool calls, and media on direct desktop-control connections stay on the peer connection rather than being stored by the signaling service.',
        'We may also disclose information when required by law, to protect users and the service, or as part of a business transfer with appropriate safeguards.'
      ],
      links: [
        {
          label: 'Google Cloud privacy notice',
          href: 'https://cloud.google.com/terms/cloud-privacy-notice',
          external: true
        },
        {
          label: 'AWS privacy notice',
          href: 'https://aws.amazon.com/privacy/',
          external: true
        },
        {
          label: 'Microsoft privacy statement',
          href: 'https://www.microsoft.com/privacy/privacystatement',
          external: true
        },
        {
          label: 'Cloudflare privacy policy',
          href: 'https://www.cloudflare.com/privacypolicy/',
          external: true
        }
      ]
    },
    {
      title: 'Retention',
      paragraphs: [
        'Account profiles and passkeys remain until you delete the account. Sessions expire after 30 days, pairing records after five minutes, desktop handoffs after two minutes, and live relay tickets after 60 seconds. Expired records may remain until cleanup or account deletion.',
        'Local transcripts remain on each device until you delete them, delete the account from that device, or clear the app or browser storage. Support correspondence is retained as long as needed to resolve the request and meet legal obligations. AI provider retention is controlled by the provider and the configuration we use; contact us if you need the active provider identified.'
      ]
    },
    {
      title: 'Security',
      paragraphs: [
        'We use passkeys instead of passwords, HTTPS and secure WebSockets, encrypted WebRTC media paths, short-lived one-time pairing and handoff codes, HttpOnly session cookies, and app-private storage. No method of transmission or storage is perfectly secure, so please protect your devices and use the stop, mute, and sharing controls when needed.',
        'If you believe your account or device has been compromised, stop active sharing, sign out where possible, and contact us. Deleting your account revokes its stored sessions and passkeys from our service; it cannot remotely erase data already exported by an AI provider or another device.'
      ]
    },
    {
      title: 'Your choices and rights',
      bullets: [
        'Mute the microphone, stop camera or screen sharing, and end a live conversation from the app controls.',
        'Delete individual conversations from history on the device that stored them.',
        'Delete your account and associated server-side data from Settings in the web, iOS, or Android app. The public deletion page explains the steps and alternatives.',
        'Request access, correction, deletion, or other rights available under applicable law by contacting us. We may need to verify control of the account before acting.',
        'Essential session and pairing cookies are required for authentication; the service does not use advertising cookies.'
      ],
      links: [
        {
          label: 'How to delete your account and data',
          href: '/account-deletion'
        },
        {
          label: 'Contact support',
          href: 'mailto:agent-please@atmz.ai'
        }
      ]
    },
    {
      title: 'Children, international processing, and changes',
      paragraphs: [
        'Agent Please is not directed to children under 13 or the higher minimum age required in your jurisdiction, and we do not knowingly collect their personal data. Contact us if you believe a child has provided personal data so we can investigate and delete it where appropriate.',
        'We and our providers may process information in countries other than yours. Where required, we rely on appropriate transfer safeguards and provider commitments.',
        'We will update this policy when our practices change and revise the “Last updated” date above. Material changes will be announced in the app or on this site where required.'
      ]
    }
  ];
</script>

<LegalDocument
  title={page.title}
  description={page.description}
  path={page.path}
  heading="Your privacy, in plain language."
  eyebrow="Privacy policy"
  introduction="Agent Please is built around passkeys, visible controls, and local conversation history. This policy describes what leaves your device, why it is used, who processes it, and how to delete it."
  updatedAt={page.updatedAt}
  {sections}
/>