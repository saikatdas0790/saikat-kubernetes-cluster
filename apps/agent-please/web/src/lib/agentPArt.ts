export const agentPArt = {
  headClosed: {
    src: '/agent-p/agent-p-head-closed.webp',
    alt: 'Agent P the panda with a closed smiling mouth'
  },
  headSmall: {
    src: '/agent-p/agent-p-head-small.webp',
    alt: 'Agent P the panda with a slightly open speaking mouth'
  },
  headWide: {
    src: '/agent-p/agent-p-head-wide.webp',
    alt: 'Agent P the panda with an open speaking mouth'
  },
  welcome: {
    src: '/agent-p/agent-p-3d-welcome.webp',
    alt: 'Agent P the panda waving hello'
  },
  security: {
    src: '/agent-p/agent-p-3d-security.webp',
    alt: 'Agent P holding a shield and a key'
  },
  building: {
    src: '/agent-p/agent-p-3d-building.webp',
    alt: 'Agent P building with colorful blocks'
  },
  listening: {
    src: '/agent-p/agent-p-3d-listening.webp',
    alt: 'Agent P listening attentively'
  },
  mediaOrb: {
    src: '/agent-p/agent-p-3d-media-orb.webp',
    alt: 'Agent P holding a glowing orb'
  },
  approval: {
    src: '/agent-p/agent-p-3d-approval.webp',
    alt: 'Agent P presenting an approval card'
  },
  devices: {
    src: '/agent-p/agent-p-3d-devices.webp',
    alt: 'Agent P with a phone and a laptop'
  },
  desktopCompanions: {
    src: '/agent-p/agent-p-3d-desktop-companions.webp',
    alt: 'Agent P working at a laptop and desktop computer'
  },
  directDesktopControl: {
    src: '/agent-p/agent-p-3d-direct-desktop-control.webp',
    alt: 'Agent P controlling a laptop from a phone'
  },
  visualContext: {
    src: '/agent-p/agent-p-3d-visual-context.webp',
    alt: 'Agent P exploring camera and window context with a magnifier'
  },
  accountSettings: {
    src: '/agent-p/agent-p-3d-account-settings.webp',
    alt: 'Agent P presenting an account card and a key'
  },
  accountDeletion: {
    src: '/agent-p/agent-p-3d-account-deletion.webp',
    alt: 'Agent P erasing the details from an account card'
  },
  fixingServer: {
    src: '/agent-p/agent-p-3d-fixing-server.webp',
    alt: 'Agent P repairing a small server'
  },
  playingBots: {
    src: '/agent-p/agent-p-3d-playing-bots.webp',
    alt: 'Agent P playing with two small friendly robots'
  },
  success: {
    src: '/agent-p/agent-p-3d-success.webp',
    alt: 'Agent P celebrating a completed task'
  },
  sleeping: {
    src: '/agent-p/agent-p-3d-sleeping.webp',
    alt: 'Agent P sleeping peacefully'
  },
  research: {
    src: '/agent-p/agent-p-3d-research.webp',
    alt: 'Agent P researching with a magnifier and notebook'
  },
  pawsForApproval: {
    src: '/agent-p/agent-p-3d-paws-for-approval.webp',
    alt: 'Agent P pausing for approval with both paws raised'
  },
  spyAtTheDesk: {
    src: '/agent-p/agent-p-3d-spy-at-the-desk.webp',
    alt: 'Agent P doing secret-agent work at a tiny desk'
  },
  bowTieAdjustment: {
    src: '/agent-p/agent-p-3d-bow-tie-adjustment.webp',
    alt: 'Agent P adjusting a very small bow tie'
  },
  upsideDownMap: {
    src: '/agent-p/agent-p-3d-upside-down-map.webp',
    alt: 'Agent P turning a map the right way up'
  }
} as const;

export type AgentPArtKey = keyof typeof agentPArt;