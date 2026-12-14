<script lang="ts">
  import LegalDocument, {
    type LegalSection
  } from '#lib/shared-components/organisms/LegalDocument.svelte';
  import { legalPages } from '#lib/marketingContent.js';

  const page = legalPages.terms;
  const sections: LegalSection[] = [
    {
      title: 'Agreement to these terms',
      paragraphs: [
        'These terms are an agreement between you and ATMZ AI Information Technology Ltd for your use of Agent Please. By creating an account or using the service, you agree to these terms and the Privacy Policy. If you do not agree, do not use the service.',
        'You must be at least 13 years old, or the higher minimum age required where you live, and able to form a binding agreement. If you use Agent Please for an organization, you represent that you have authority to bind that organization.'
      ],
      links: [
        {
          label: 'Read the Privacy Policy',
          href: '/privacy'
        }
      ]
    },
    {
      title: 'Your account and devices',
      bullets: [
        'You are responsible for access to the devices, passkeys, password managers, and platform accounts used to sign in.',
        'Keep your account name accurate enough for you to recognize it. Do not impersonate another person or create an account using stolen credentials.',
        'Link only devices you control or are authorized to use. Pairing codes, handoff codes, session cookies, and provider credentials are confidential and must not be shared.',
        'Tell us promptly if you suspect unauthorized access. We may suspend sessions or access when reasonably necessary to protect users, the service, or third parties.'
      ]
    },
    {
      title: 'Using the agent',
      paragraphs: [
        'Agent Please helps you hold live conversations, optionally share camera or screen context, save local transcripts, and control connected desktop agents. Features marked preview or described as roadmap items may be incomplete, change, or be withdrawn.',
        'You choose when to start and stop the microphone, camera, screen sharing, and desktop tasks. You are responsible for having the rights and permissions needed for content you share and for complying with workplace, confidentiality, recording, and privacy obligations that apply to you.'
      ]
    },
    {
      title: 'AI output and third-party services',
      paragraphs: [
        'AI output can be incomplete, incorrect, delayed, or inappropriate for your situation. Review important results before acting on them. Agent Please is not a substitute for professional medical, legal, financial, safety, or other expert advice.',
        'The service depends on third-party AI, hosting, network, passkey, and operating-system providers. Their availability and handling of data are also governed by their terms. We do not control provider model behavior or guarantee that every provider supports every feature.'
      ]
    },
    {
      title: 'Your content',
      paragraphs: [
        'You retain your rights in the audio, images, transcripts, prompts, and other content you provide. You give us and our service providers only the permission needed to transmit, process, and return that content to operate the features you request, maintain security, and comply with law.',
        'Transcripts are stored locally on the device that created them unless you delete them or clear app or browser storage. You are responsible for exporting or retaining anything you need before deletion. We do not claim ownership of your content.'
      ]
    },
    {
      title: 'Acceptable use',
      bullets: [
        'Do not use Agent Please to violate law, infringe rights, harass others, distribute malware, or gain unauthorized access to systems or accounts.',
        'Do not interfere with the service, bypass authentication or rate limits, probe infrastructure without authorization, or use pairing and handoff mechanisms for accounts you do not control.',
        'Do not use live audio, camera, or screen sharing to capture people or information without the consent or authority required by applicable law.',
        'Do not rely on the agent for emergency response or for autonomous operation of safety-critical systems.'
      ]
    },
    {
      title: 'Availability, changes, and fees',
      paragraphs: [
        'We may modify, suspend, or discontinue features as the product evolves. We aim to make material changes visible, but we do not guarantee uninterrupted availability or that a particular AI model, provider, or platform feature will remain available.',
        'If we introduce paid features, we will present the price and billing terms before you choose to use them. Any app-store purchase will also be subject to the store’s terms.'
      ]
    },
    {
      title: 'Deletion and termination',
      paragraphs: [
        'You can stop using Agent Please at any time and can delete your account from Settings. Account deletion removes the account’s server-side records described in the Privacy Policy and clears local transcripts on the client where you complete deletion. Local transcripts on other devices must be removed there.',
        'We may suspend or terminate access for a material breach, security risk, legal requirement, or discontinuation of the service. Where reasonable, we will provide notice and an opportunity to export or delete local information.'
      ],
      links: [
        {
          label: 'Account deletion instructions',
          href: '/account-deletion'
        }
      ]
    },
    {
      title: 'Disclaimers and liability',
      paragraphs: [
        'To the extent permitted by law, Agent Please is provided “as is” and “as available”, without warranties of uninterrupted operation, accuracy, or fitness for a particular purpose. This does not exclude rights or warranties that cannot lawfully be excluded.',
        'To the extent permitted by law, ATMZ AI Information Technology Ltd and its suppliers will not be liable for indirect, incidental, special, consequential, or exemplary damages, or for lost profits, data, or goodwill. Nothing in these terms limits liability that cannot lawfully be limited.'
      ]
    },
    {
      title: 'Changes and contact',
      paragraphs: [
        'We may update these terms as the service changes. The “Last updated” date shows the current version, and material changes will be announced where required. Continued use after the effective date means you accept the updated terms.',
        'Questions about these terms can be sent to agent-please@atmz.ai.'
      ],
      links: [
        {
          label: 'Contact support',
          href: 'mailto:agent-please@atmz.ai'
        }
      ]
    }
  ];
</script>

<LegalDocument
  title={page.title}
  description={page.description}
  path={page.path}
  heading="Terms for using Agent Please."
  eyebrow="Terms of service"
  introduction="These terms explain the account, the controls that remain yours, and the responsibilities that come with using an AI agent and sharing live audio, camera, screen, or desktop context."
  updatedAt={page.updatedAt}
  {sections}
/>