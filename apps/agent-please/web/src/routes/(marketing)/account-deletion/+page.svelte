<script lang="ts">
  import LegalDocument, {
    type LegalSection
  } from '#lib/shared-components/organisms/LegalDocument.svelte';
  import { legalPages } from '#lib/marketingContent.js';

  const page = legalPages.accountDeletion;
  const sections: LegalSection[] = [
    {
      title: 'Delete from the app',
      paragraphs: [
        'Open Agent Please on web, iOS, or Android, go to Settings, choose Delete account, and confirm. The app signs you out and deletes the account’s server-side records. On that same device or browser, it also deletes the local conversation history associated with the account.',
        'Deletion is permanent and cannot be undone. You can create a new account later, but the old account, passkeys, sessions, and server-side records are not restored.'
      ],
      links: [
        {
          label: 'Open Agent Please settings',
          href: '/settings'
        },
        {
          label: 'Open the web app',
          href: '/'
        }
      ]
    },
    {
      title: 'Delete from the web if you uninstalled the app',
      paragraphs: [
        'You do not need to reinstall the mobile app. Visit this page in a browser, sign in with a passkey that still controls the account, and open Settings. Choose Delete account and confirm the request.',
        'If you cannot sign in because you no longer have a device with the account’s passkey, email agent-please@atmz.ai. We will explain the available verification options. We may not be able to delete an account until we can verify that the requester controls it.'
      ],
      links: [
        {
          label: 'Sign in to Agent Please',
          href: '/login'
        },
        {
          label: 'Email a deletion request',
          href: 'mailto:agent-please@atmz.ai?subject=Agent%20Please%20account%20deletion'
        }
      ]
    },
    {
      title: 'What is deleted',
      bullets: [
        'Your account profile, stable account identifiers, and chosen account name.',
        'All passkeys registered to the account and all active sessions.',
        'Device-pairing records and associated pairing-rendezvous data.',
        'Desktop handoff records, live relay tickets, and account-scoped command records.',
        'Conversation transcripts stored by the specific web browser or app installation where you complete deletion.'
      ]
    },
    {
      title: 'What is not automatically deleted',
      bullets: [
        'Local transcripts stored on other devices or browsers. Delete them from each device’s conversations screen, clear that app or browser’s storage, or uninstall the app.',
        'Content already transmitted to an AI provider under that provider’s retention policy. The Privacy Policy identifies the possible providers and links their notices.',
        'Support emails or records we must retain for a limited period to meet legal, security, or fraud-prevention obligations.',
        'An account on a third-party passkey provider. Removing Agent Please does not delete your iCloud Keychain, Google Password Manager, or other provider account.'
      ],
      links: [
        {
          label: 'Read the retention and provider details',
          href: '/privacy'
        }
      ]
    },
    {
      title: 'Need help?',
      paragraphs: [
        'Email agent-please@atmz.ai with the platform and the step where you are stuck. Never send your passkey, screen-lock credential, session cookie, or pairing code. We will never ask for them to verify a deletion request.'
      ],
      links: [
        {
          label: 'Contact support',
          href: '/support'
        }
      ]
    }
  ];
</script>

<LegalDocument
  title={page.title}
  description={page.description}
  path={page.path}
  heading="Delete your account and your data."
  eyebrow="Account deletion"
  introduction="You can delete Agent Please from the app or through the web. No subscription cancellation or support ticket is required before you start."
  updatedAt={page.updatedAt}
  {sections}
/>