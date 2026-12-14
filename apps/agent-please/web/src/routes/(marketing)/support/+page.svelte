<script lang="ts">
  import LegalDocument, {
    type LegalSection
  } from '#lib/shared-components/organisms/LegalDocument.svelte';
  import { legalPages } from '#lib/marketingContent.js';

  const page = legalPages.support;
  const sections: LegalSection[] = [
    {
      title: 'Contact us',
      paragraphs: [
        'Email agent-please@atmz.ai for help with your account, privacy, app review, or a problem you cannot resolve in the product. Please include the platform, app version, device model, operating-system version, and the steps that led to the problem.',
        'Do not send your passkey, device unlock credential, session cookie, pairing code, provider credential, or private keys. Agent Please support will never ask for them. Remove private content from screenshots or recordings before sending.'
      ],
      links: [
        {
          label: 'Email Agent Please support',
          href: 'mailto:agent-please@atmz.ai'
        }
      ]
    },
    {
      title: 'Account and passkey help',
      bullets: [
        'Create an account with a passkey on the sign-in page. Agent Please does not use a reusable account password.',
        'To add another device, open Link a device on an already signed-in device and use the short-lived QR code or word code.',
        'If you lose every device with a passkey, contact support. Recovery options depend on whether you can still prove control of the account.',
        'You can change the account name or delete the account from Settings. Account deletion is permanent.'
      ],
      links: [
        {
          label: 'Sign in',
          href: '/login'
        },
        {
          label: 'Link a device',
          href: '/link'
        },
        {
          label: 'Account deletion instructions',
          href: '/account-deletion'
        }
      ]
    },
    {
      title: 'Microphone, camera, and screen sharing',
      bullets: [
        'Microphone access starts only when you start a live conversation. Use mute to stop sending audio while keeping the session open.',
        'Camera and screen sharing require a separate system or browser permission. Use the app’s visual-source control to stop sharing or switch cameras.',
        'On iOS, full-screen sharing continues while the app is in the background after you approve the system broadcast. Camera sharing is foreground-only.',
        'On Android, live conversation and approved screen sharing use foreground services so they can continue while you view another app. Camera sharing is foreground-only.',
        'On the web, capture is best-effort while the tab is active. Browser and operating-system controls can end a shared surface at any time.'
      ]
    },
    {
      title: 'Conversation history',
      paragraphs: [
        'Transcripts are stored on the device that held the conversation, not in a server-side transcript archive. Use the conversations screen to reopen or delete them. Continuing a conversation sends a bounded recent transcript as context for a new session.',
        'Deleting a conversation on one device does not delete copies on another device. Clearing browser storage or uninstalling an app can remove local transcripts without deleting your account.'
      ],
      links: [
        {
          label: 'Read how conversation data is handled',
          href: '/privacy'
        }
      ]
    },
    {
      title: 'Privacy and legal',
      paragraphs: [
        'The Privacy Policy explains what is collected, which providers process it, retention periods, and your choices. The Terms of Service describe acceptable use, AI limitations, and account responsibilities.'
      ],
      links: [
        {
          label: 'Privacy Policy',
          href: '/privacy'
        },
        {
          label: 'Terms of Service',
          href: '/terms'
        },
        {
          label: 'Delete your account and data',
          href: '/account-deletion'
        }
      ]
    }
  ];
</script>

<LegalDocument
  title={page.title}
  description={page.description}
  path={page.path}
  heading="Help, without the runaround."
  eyebrow="Support"
  introduction="Find the account, permission, privacy, and conversation-history answers that matter, or email the team directly when you need a person."
  updatedAt={page.updatedAt}
  {sections}
/>