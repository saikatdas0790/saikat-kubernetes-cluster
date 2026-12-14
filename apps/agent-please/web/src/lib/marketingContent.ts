import type { AgentPArtKey } from './agentPArt.js';

export type CapabilityStatus = 'available' | 'preview' | 'principle';

export type Capability = {
  slug: string;
  shortTitle: string;
  title: string;
  summary: string;
  metaDescription: string;
  status: CapabilityStatus;
  art: AgentPArtKey;
  updatedAt: string;
  highlights: {
    title: string;
    description: string;
  }[];
  sections: {
    title: string;
    body: string;
  }[];
};

export const capabilityStatusLabels = {
  available: 'Available today',
  preview: 'In development',
  principle: 'Product principle'
} as const;

export const marketingSite = {
  name: 'Agent Please',
  url: 'https://agentp.lease',
  title: 'Agent Please — Your personal agent, on your side',
  description:
    'A private, cross-platform personal agent for live conversation, shared visual context, and everyday help, designed around your interests rather than an engagement feed.',
  updatedAt: '2026-12-14'
} as const;

export const legalPages = {
  privacy: {
    path: '/privacy',
    title: 'Privacy Policy — Agent Please',
    description:
      'How Agent Please handles passkeys, sessions, live audio and visual context, local transcripts, AI providers, retention, and account deletion.',
    updatedAt: '2026-12-14'
  },
  terms: {
    path: '/terms',
    title: 'Terms of Service — Agent Please',
    description:
      'The terms for using Agent Please, including passkey accounts, AI limitations, live sharing, acceptable use, and account deletion.',
    updatedAt: '2026-12-14'
  },
  support: {
    path: '/support',
    title: 'Support — Agent Please',
    description:
      'Get help with Agent Please accounts, passkeys, microphone, camera, screen sharing, conversation history, privacy, and account deletion.',
    updatedAt: '2026-12-14'
  },
  accountDeletion: {
    path: '/account-deletion',
    title: 'Delete your account — Agent Please',
    description:
      'Delete your Agent Please account and associated data from the app or the web, with instructions for users who have uninstalled the app.',
    updatedAt: '2026-12-14'
  }
} as const;

export const agentPStory = {
  eyebrow: 'The name is part of the fun',
  title: 'P is for panda. P is for please. P is for personal.',
  paragraphs: [
    'Agent P is an agent in every sense: an AI agent that gets things done, a secret agent with impeccable timing, and your agent—on your side.',
    'AP on the business card. Turn it around and it reads PA: personal assistant. The tuxedo is mostly panda. The bow tie is a choice.'
  ]
} as const;

export const capabilities: Capability[] = [
  {
    slug: 'private-by-design',
    shortTitle: 'Private by design',
    title: 'Private by design, from the first sign-in',
    summary:
      'A personal agent should not begin by asking for a reusable password or an advertising profile. Agent Please starts with passkeys and keeps the product focused on you.',
    metaDescription:
      'Agent Please uses passkeys instead of passwords and has no advertising profile. See how privacy shapes the product from the first sign-in.',
    status: 'available',
    art: 'security',
    updatedAt: '2026-12-09',
    highlights: [
      {
        title: 'Passkeys, not passwords',
        description:
          'Your device or password manager holds the passkey. There is no reusable password for you to remember or for a phishing page to collect.'
      },
      {
        title: 'No advertising profile',
        description:
          'Agent Please has no advertising feed or engagement-based business model. The product is designed to help you, not to profile your attention.'
      },
      {
        title: 'A smaller secret surface',
        description:
          'Authentication uses public-key credentials. Sessions stay on the Agent Please origin, and the browser never calls the transition backend directly.'
      }
    ],
    sections: [
      {
        title: 'Available today',
        body: 'Passkey registration and sign-in work across the web app and native shells. Device linking uses short-lived, one-time pairing codes, so adding a device does not mean sending yourself a password.'
      },
      {
        title: 'Clear boundaries',
        body: 'Live audio is processed by the selected AI provider to deliver the conversation. We do not describe the service as end-to-end encrypted, and we will keep the privacy story as precise as the implementation.'
      }
    ]
  },
  {
    slug: 'your-interests-first',
    shortTitle: 'Your interests first',
    title: 'Built around your interests, not an engagement feed',
    summary:
      'Agent Please is being built to help you decide, create, and get things done. It is not trying to keep you scrolling, and it never needs to manufacture outrage to be useful.',
    metaDescription:
      'Agent Please is a personal agent designed around your interests, with no engagement feed, no attention quotas, and the person firmly in control.',
    status: 'principle',
    art: 'building',
    updatedAt: '2026-12-09',
    highlights: [
      {
        title: 'No feed to feed',
        description:
          'There is no infinite feed, advertising auction, or engagement quota shaping what Agent Please shows you.'
      },
      {
        title: 'Help, not attention',
        description:
          'The measure of a good interaction is a useful outcome, not another minute spent in the app.'
      },
      {
        title: 'You stay in the story',
        description:
          'Agent P helps; you decide. The product should make its actions and uncertainty visible rather than asking for blind trust.'
      }
    ],
    sections: [
      {
        title: 'A principle with a practical test',
        body: 'Every new capability must help a person decide, create, or complete something. If a feature depends on maximizing time in the app or hiding what the agent is doing, it does not belong.'
      },
      {
        title: 'Personal context needs permission',
        body: 'As Agent Please learns more about your goals and preferences, that context must be requested at the moment it becomes relevant, explained in plain language, and kept under your control.'
      }
    ]
  },
  {
    slug: 'live-conversation',
    shortTitle: 'Live conversation',
    title: 'A live conversation, not another form to fill in',
    summary:
      'Speak naturally with Agent P. Agent Please supports full-duplex voice, live transcripts, explicit microphone controls, and visible connection states across web, iOS, and Android.',
    metaDescription:
      'Talk with Agent P using full-duplex voice, live transcripts, mute and end controls, visible provider state, and automatic provider fallback.',
    status: 'available',
    art: 'listening',
    updatedAt: '2026-12-09',
    highlights: [
      {
        title: 'Full-duplex voice',
        description:
          'Start a real-time conversation instead of recording a prompt, waiting, and playing back a single answer.'
      },
      {
        title: 'A transcript you can inspect',
        description:
          'Follow what you said and what Agent P said while the conversation is happening.'
      },
      {
        title: 'Controls that stay visible',
        description:
          'The microphone is requested only when you start. Mute and end controls remain available throughout the session.'
      }
    ],
    sections: [
      {
        title: 'Recovery is part of the conversation',
        body: 'Connecting, listening, thinking, speaking, and reconnecting are explicit states. The active provider is visible, and the connection machine can try another configured provider when one fails.'
      },
      {
        title: 'The same capability across screens',
        body: 'The web, iOS, and Android implementations share the same session contract for live conversation. Each client uses its native audio and connection capabilities while presenting the same understandable states.'
      }
    ]
  },
  {
    slug: 'conversation-history',
    shortTitle: 'Conversation history',
    title: 'Pick up where you left off',
    summary:
      'Live conversations are saved on the device that held them, so you can revisit recent transcripts, continue with context, or delete them when you are done.',
    metaDescription:
      'Keep recent live conversations on your web, iOS, or Android device, reopen transcripts, continue with context, and delete local history.',
    status: 'available',
    art: 'research',
    updatedAt: '2026-12-12',
    highlights: [
      {
        title: 'Recent conversations first',
        description:
          'Open the app to a recent-first list of saved conversations on web, iOS, and Android, with the full transcript one tap away.'
      },
      {
        title: 'Continue with context',
        description:
          'Start a new live session seeded with the recent transcript, so the next conversation can build on the last one.'
      },
      {
        title: 'Local and deletable',
        description:
          'Transcripts stay in browser or app-private storage on the device that created them. Delete them from the same device at any time.'
      }
    ],
    sections: [
      {
        title: 'Local by default',
        body: 'Conversation history is stored in IndexedDB on the web and app-private files on iOS and Android. It is not a server-side transcript archive, and signing in on another device does not copy it.'
      },
      {
        title: 'A new session, not a resumed socket',
        body: 'Continuing creates a fresh live provider session with a bounded recent transcript supplied as context. The old audio connection stays closed, while the new conversation can refer back to what was said.'
      }
    ]
  },
  {
    slug: 'passkeys-and-device-linking',
    shortTitle: 'Passkeys and device linking',
    title: 'One account, without a password reset',
    summary:
      'Create an account with a passkey, then add your other devices with a short-lived QR code or word code. No password, email verification loop, or recovery maze.',
    metaDescription:
      'Create an Agent Please account with a passkey and add new devices using a short-lived QR code or word code. No passwords or recovery loops.',
    status: 'available',
    art: 'approval',
    updatedAt: '2026-12-09',
    highlights: [
      {
        title: 'Nothing to remember',
        description:
          'Use your fingerprint, face, screen lock, or security key through the platform authenticator you already trust.'
      },
      {
        title: 'Link with a QR or words',
        description:
          'An authenticated device creates a short-lived code. Scan it or enter the words on the new device.'
      },
      {
        title: 'A passkey on the new device',
        description:
          'Pairing creates a credential for the same account, then establishes the new session without exposing a reusable secret.'
      }
    ],
    sections: [
      {
        title: 'How linking works',
        body: 'The authenticated device creates a one-time pairing code. The new device claims it, completes a passkey ceremony for the same account, and receives its own session. The code expires quickly and cannot be reused after it is consumed.'
      },
      {
        title: 'Built on platform security',
        body: 'The web app uses WebAuthn. iOS uses AuthenticationServices and Android uses Credential Manager. Desktop companions open the system browser for the same passkey session instead of embedding a webview, keeping the credential ceremony in the browser you already trust.'
      }
    ]
  },
  {
    slug: 'account-settings',
    shortTitle: 'Account settings',
    title: 'Your account, under your control',
    summary:
      'Set one sign-in name used by your passkeys, then update it from settings. You can also permanently delete your account and its associated data.',
    metaDescription:
      'Update the account name used by Agent Please passkeys and delete your account and associated data from web, iOS, or Android settings.',
    status: 'available',
    art: 'accountSettings',
    updatedAt: '2026-12-14',
    highlights: [
      {
        title: 'No sign-up detour',
        description:
          'Create your account with a passkey first. Add a meaningful account name later from settings, when it is useful.'
      },
      {
        title: 'One value, both fields',
        description:
          'The same friendly name is written to WebAuthn user.name and displayName. It is not a uniqueness key or an individual passkey title.'
      },
      {
        title: 'Provider sync where supported',
        description:
          'Agent Please signals the updated metadata to supporting browsers and passkey providers. A provider can still keep its own edited title.'
      }
    ],
    sections: [
      {
        title: 'What changes',
        body: 'The account profile stores your chosen account name as both user.name and displayName. New passkeys use the same value, and supported providers receive a metadata update for the existing account.'
      },
      {
        title: 'What stays the same',
        body: 'Your stable WebAuthn user handle does not change, and this is not a per-passkey rename. Provider support is best-effort, so the settings screen does not promise that every native chooser will update.'
      },
      {
        title: 'Deletion is part of control',
        body: 'Settings includes a confirmed account-deletion flow on web, iOS, and Android. It removes the account profile, passkeys, sessions, pairings, handoffs, live tickets, and local transcripts on the device where deletion completes. A public web resource explains the same path for people who have uninstalled the app.'
      }
    ]
  },
  {
    slug: 'account-deletion',
    shortTitle: 'Account deletion',
    title: 'Leave with your data, not a support maze',
    summary:
      'Delete your Agent Please account from the app or the web. The flow removes server-side account records and the local transcripts on the device where you confirm deletion.',
    metaDescription:
      'Delete your Agent Please account and associated data from web, iOS, or Android, with a public web resource for users who have uninstalled the app.',
    status: 'available',
    art: 'accountDeletion',
    updatedAt: '2026-12-14',
    highlights: [
      {
        title: 'A real delete action',
        description:
          'A confirmed settings flow calls the account.delete transition and signs you out instead of merely hiding the profile.'
      },
      {
        title: 'Associated records removed',
        description:
          'The backend removes the profile, passkeys, sessions, device pairings, pairing-rendezvous objects, desktop handoffs, live tickets, and account-scoped command records.'
      },
      {
        title: 'A web path too',
        description:
          'The public account-deletion page explains how to sign in on the web, what is removed, and what remains local to other devices.'
      }
    ],
    sections: [
      {
        title: 'Available in the apps and on the web',
        body: 'Web, iOS, and Android each present the same confirmed deletion contract. The backend authenticates the request, deletes the account-scoped records, and clears the session cookie. The client then removes its local conversation store and returns to the signed-out state.'
      },
      {
        title: 'Clear boundaries',
        body: 'Local transcripts on other devices must be deleted there. AI providers may retain content under their own policies, and a third-party passkey provider is not deleted by removing Agent Please. The deletion page states those boundaries rather than implying that one button erases every copy everywhere.'
      }
    ]
  },
  {
    slug: 'web-ios-android',
    shortTitle: 'Web, iOS, and Android',
    title: 'One agent across web, iOS, and Android',
    summary:
      'Agent Please meets you on the device in front of you: an installable web app, a native iOS app, and a native Android app with a shared account and session contract.',
    metaDescription:
      'Agent Please spans an installable web app and native iOS and Android apps, with shared passkeys, device linking, and live conversation contracts.',
    status: 'available',
    art: 'devices',
    updatedAt: '2026-12-09',
    highlights: [
      {
        title: 'Web and installable PWA',
        description:
          'Use Agent Please in a current browser, install it as a standalone app, and keep a useful offline shell when the network drops.'
      },
      {
        title: 'Native iOS',
        description:
          'SwiftUI, AuthenticationServices, AVFoundation, and native navigation bring passkeys, device linking, and live conversation to Apple devices.'
      },
      {
        title: 'Native Android',
        description:
          'Kotlin, Jetpack Compose, Credential Manager, and native navigation bring the same product contract to Android phones and tablets.'
      }
    ],
    sections: [
      {
        title: 'One contract, native experiences',
        body: 'All clients use the same transition API and generated bindings. Shared behavior stays consistent while controls, navigation, media, and accessibility follow each platform rather than forcing one interface onto every screen.'
      },
      {
        title: 'Continuity without lock-in',
        body: 'A passkey can be added to another device you own, so moving between a browser, iPhone, and Android device does not mean starting over with a new account.'
      }
    ]
  },
  {
    slug: 'desktop-companions',
    shortTitle: 'Desktop companions',
    title: 'Native desktop apps, local by default',
    summary:
      'Agent Please is coming to macOS, Windows, and Linux with local-first storage, platform-native interfaces, and the same passkey-backed account.',
    metaDescription:
      'Agent Please desktop companions for macOS, Windows, and Linux are in development with local-first SQLite storage, native interfaces, and browser-based passkey sign-in.',
    status: 'preview',
    art: 'desktopCompanions',
    updatedAt: '2026-12-09',
    highlights: [
      {
        title: 'Local-first by default',
        description:
          'Desktop companions are being built around a local SQLite store and a dedicated agent-please folder, so everyday work does not depend on a network round trip.'
      },
      {
        title: 'Native where it matters',
        description:
          'SwiftUI on macOS, WinUI 3 on Windows, and egui on Linux let each app use the controls and conventions of its platform.'
      },
      {
        title: 'The browser you already trust',
        description:
          'Desktop sign-in opens the system browser with a PKCE-bound, one-time handoff. The app never sees your passkey and does not need an embedded webview.'
      }
    ],
    sections: [
      {
        title: 'In development',
        body: 'The macOS, Windows, and Linux implementations share the account and session contract while keeping their own native codebases and dependencies. They are active desktop companions, not a wrapped copy of the web app.'
      },
      {
        title: 'Updates without a download errand',
        body: 'The desktop direction includes in-app updates with an explicit update action and operating-system permission prompts where required, rather than sending you back to a website for every release.'
      }
    ]
  },
  {
    slug: 'direct-desktop-control',
    shortTitle: 'Direct desktop control',
    title: 'Your phone, running the desktop agent',
    summary:
      'On macOS, a signed-in iPhone or iPad can start and stop desktop tasks over a direct WebRTC connection. The Durable Object handles authenticated presence and signaling only.',
    metaDescription:
      'Agent Please direct desktop control lets an iPhone or iPad control a macOS agent over WebRTC while prompts, tool calls, screenshots, and media stay on the direct peer connection.',
    status: 'preview',
    art: 'directDesktopControl',
    updatedAt: '2026-12-11',
    highlights: [
      {
        title: 'Signaling without surveillance',
        description:
          'An authenticated per-user WebSocket exchanges presence and SDP offers and answers. The relay never sees prompts, tool calls, screenshots, or media.'
      },
      {
        title: 'A direct control channel',
        description:
          'WebRTC carries the same newline-delimited control protocol as the local listener, so the desktop state machine and task lifecycle do not change.'
      },
      {
        title: 'Stop means stop',
        description:
          'The stop command goes straight to the desktop task state machine. Losing the transport does not stop a task, and the UI never claims a stop succeeded before the desktop acknowledges it.'
      }
    ],
    sections: [
      {
        title: 'How the connection forms',
        body: 'The desktop and controller sign in to the same account. Presence tells the desktop when a controller is available, signaling exchanges the SDP offer and answer, and the direct peer connection takes over for control traffic. A loopback pipe keeps the existing client and server task machines unchanged.'
      },
      {
        title: 'Private by construction',
        body: 'The Durable Object is limited to identity and signaling. Prompts, screenshots, tool results, and media stay on the encrypted peer connection between your devices rather than passing through the backend.'
      },
      {
        title: 'macOS and iOS first',
        body: 'Direct desktop control is in preview on macOS with an iPhone or iPad controller. Windows and Linux companions follow the same account and transport model as they land.'
      }
    ]
  },
  {
    slug: 'visual-context',
    shortTitle: 'Visual context',
    title: 'Show Agent P what you are seeing',
    summary:
      'Share your full display or camera during a live conversation, with native iOS and Android controls and browser-based capture on the web.',
    metaDescription:
      'Agent Please visual context shares screen and camera frames with Gemini Live on iOS, Android, and the web during a live conversation.',
    status: 'preview',
    art: 'visualContext',
    updatedAt: '2026-12-13',
    highlights: [
      {
        title: 'Full screen when you want it',
        description:
          'Use the system picker to share the display so Agent P can see the same app, page, or window you are discussing.'
      },
      {
        title: 'Camera when you need it',
        description:
          'Share the rear or front camera with a live preview, and switch cameras without leaving the conversation.'
      },
      {
        title: 'Bounded, visible sharing',
        description:
          'Frames are sampled once per second, old frames are dropped rather than queued, and sharing stops when the conversation ends or you stop it.'
      }
    ],
    sections: [
      {
        title: 'Native and browser capture',
        body: 'ScreenCaptureKit provides full-display capture on iPhone and iPad, Android uses MediaProjection with a foreground service and CameraX, and the web uses getDisplayMedia() and getUserMedia() with the browser picker. Every path sends sampled JPEG frames to the configured video-capable Gemini Live provider while the conversation remains full duplex.'
      },
      {
        title: 'The person chooses the surface',
        body: 'The operating system or browser presents the sharing picker and recording indicator. Agent Please starts capture only from an explicit control and stops it when the conversation ends or the surface is closed.'
      },
      {
        title: 'Current scope',
        body: 'Visual sharing is in preview on iOS 27, Android, and the web. Web capture is best-effort while the tab is active; iOS and Android screen capture can continue in the background, while Android camera sharing is foreground-only. Provider routing for visual context will expand as the separate decision, vision, and reasoning pools are connected to the client orchestrator.'
      }
    ]
  },
  {
    slug: 'visible-and-resilient',
    shortTitle: 'Visible and resilient',
    title: 'Visible state. Deliberate control. Resilient by design.',
    summary:
      'Agent Please makes the agent lifecycle explicit. You can see when it is connecting, listening, thinking, speaking, or reconnecting, with deterministic controls instead of mystery automation.',
    metaDescription:
      'Agent Please uses explicit state machines, visible provider and conversation states, bounded fallback, and regression tests to make agent behavior inspectable.',
    status: 'available',
    art: 'fixingServer',
    updatedAt: '2026-12-09',
    highlights: [
      {
        title: 'See what is happening',
        description:
          'Connection, provider, transcript, and conversation state are visible in the interface rather than hidden behind a spinner.'
      },
      {
        title: 'Recovery has a state',
        description:
          'Failure, cancellation, and reconnection are modeled transitions, not exceptional paths that leave the UI guessing.'
      },
      {
        title: 'Deterministic at the core',
        description:
          'Explicit state machines own lifecycle decisions across web, iOS, Android, and desktop companions, with thin platform adapters for I/O.'
      }
    ],
    sections: [
      {
        title: 'Designed for provider choice',
        body: 'Live sessions can use configured providers and transport paths. The machine records failures, excludes a failed provider for the retry, and makes reconnection visible instead of silently pretending nothing happened.'
      },
      {
        title: 'Tested where state changes',
        body: 'Transitions, guards, and failure cases are regression-tested without requiring a live provider. That keeps recovery behavior reproducible when networks, credentials, or providers change.'
      }
    ]
  }
];

export const investorPage = {
  title: 'Agent Please — Investment overview',
  description:
    'The investment thesis for Agent Please: personal AI built around privacy, user interests, live visual context, web, mobile, and desktop reach, and dependable agent behavior.',
  updatedAt: '2026-12-13'
} as const;