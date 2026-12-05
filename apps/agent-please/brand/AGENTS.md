# Agent Please Brand

Cross-platform brand strategy, visual rules, source assets, and motion guidance for Agent Please and Agent P. Read this before changing product UI, creating marketing imagery, or generating animation/video. Native apps consume the tokens and source assets here; they do not invent parallel palettes, mascots, or motion languages.

## The idea

**Courtesy is a superpower.**

Agents and AI are among the biggest productivity inventions in human history. Agent Please begins with a small, human question: if these systems help us so much, can we remember to ask clearly, say please, and notice the help we receive?

The brand is not a lecture about manners and not a claim that software has human feelings. "Please" is an invitation to a better relationship with powerful tools: less command-and-control, more collaboration. Users never need to perform politeness to get a good result, and Agent P never guilts anyone for being direct.

**Brand promise:** ask for what you need, see what your agent is doing, and get something genuinely useful back.

**Working lines:**

- A little please goes a long way.
- Ask kindly. Get things done.
- Your agent, if you please.

## Name architecture

| Name | Role | Usage |
| --- | --- | --- |
| **Agent Please** | Product and company brand | Prose, app stores, legal, titles. |
| **Agent P** | The agent character and companion | The face, voice, and personality users interact with. |
| **P** | Short form and icon device | Avatars, app icons, small-space signatures, animation. |
| **agentp.lease** | Domain and verbal shorthand | URLs and spoken wordplay. It can be read as "Agent P"; do not turn "lease" into a rental/subscription story. |

Use **Agent Please** in title case in prose. The wordmark may be lowercase for warmth. Do not call the product "Lease", "P lease", or "Agent Please AI" in user-facing copy.

## Personality

Agent P is **cinematic confidence without the coldness**. Think tailored silhouette, impeccable timing, and a tiny bow tie, combined with a soft body, warm eyes, and an eagerness to help. P is capable, discreet, playful, and on the user's side.

| Trait | P is | P is not |
| --- | --- | --- |
| Capable | Prepared, precise, quietly impressive | Showy, smug, or eager to replace the user |
| Warm | Attentive, encouraging, gently funny | Saccharine, childish, or emotionally demanding |
| Cinematic | Composed, well-timed, visually memorable | Violent, seductive, cynical, or attached to spy weapons |
| Approachable | Soft, expressive, easy to read | A corporate logo with a face pasted on it |
| Trustworthy | Transparent about actions and uncertainty | Secretive, overclaiming, or hiding mistakes |

**Voice:** short, warm sentences. Prefer "I found three options" over "I have successfully completed the requested operation". Say "I need your approval before I send this" rather than "Permission required". Never use "please" as a guilt trip.

## Agent P character rules

Agent P is a panda. The species choice is deliberate: the black-and-white coat reads as formalwear, the eye patches read as a spy mask, and the animal's gentle reputation makes the character approachable. Keep the result an original panda, not a martial-arts or wildlife-brand character.

**Silhouette:** a chibi panda, roughly 2 to 2.5 heads tall, with an oversized round head, black ears, and a compact black-and-white body. The head carries most of the visual weight. The black eye patches must read as both panda markings and a subtle spy mask.

**Face:** oversized glossy anime eyes inside the eye patches, with teal irises, dark pupils, and two or three bright highlights. Keep the nose and mouth tiny, and the cheeks softly blushed. The eyes should feel curious, warm, and alive.

**Coat and tuxedo:** keep the natural black-and-white panda markings visible. Match the approved Gemini design: a short black tuxedo jacket with satin lapels, a white shirt front and cuffs, a small black bow tie, a coral pocket square, and one small gold P pin. Leave the cream belly and rounded paws visible.

**Props:** useful, gentle objects: a notebook, tiny umbrella, key, map, magnifier, or a small glowing orb for generated media. No guns, weaponized gadgets, surveillance targets, or menace.

**Proportions:** short arms and legs, small rounded paws, and a soft belly. Avoid realistic wildlife anatomy, long limbs, sharp claws, or a threatening stance. Squash-and-stretch is allowed in motion, but the head-to-body ratio and eye-patch shape must stay consistent.

**Expression range:** neutral-attentive, happy, focused, thinking, surprised, concerned, apologetic, proud, sleepy. Expression changes must remain readable in a 24 px avatar.

**Do not:** copy an existing panda character, a wildlife-brand logo, a martial-arts-panda costume, or a studio's trade dress. The panda is a broad species choice; Agent P's proportions, eye-patch shape, expression language, and accessories must remain original.

## Visual identity

### Color

The palette balances **deep teal** (competence), **warm cream** (approachability), **coral** (affection and energy), and **small gold details** (cinematic polish). Coral and gold are accents, not body text colors.

Core brand and illustration values live in `apps/agent-please/brand/tokens/agent-please.tokens.json`. The web UI uses Panda Jade, inspired by Agent P's eyes: pale sage surfaces in light mode and neutral charcoal surfaces in dark mode. Jade marks actions and focus without tinting dark surfaces. Illustration colors are unchanged.

### Typography

- **Display:** prefer native rounded typography (`ui-rounded` or SF Pro Rounded where available), then `system-ui`. Use for the wordmark, headlines, and short expressive moments. Do not download a display font to replace a native fallback.
- **Body/UI:** the platform's native text face (SF Pro, Roboto, Segoe UI, system-ui). Optimize for reading and dense workflows.
- **Monospace:** platform monospace for logs and technical detail only. It is not the brand's primary voice.

Use sentence case. Avoid all-caps paragraphs, aggressive tracking, and condensed "tech" type.

### Shape, depth, and imagery

- Squircle and generously rounded shapes; soft corners at every size.
- Soft ambient shadows and subtle depth, like a well-made physical toy rather than glassmorphism or neon.
- Character artwork uses clean silhouettes, soft cel-shaded fur, crisp black-and-white shapes, and one tiny metallic accent. Keep the eyes and spy-mask patches readable before adding lighting detail.
- Product screenshots and generated scenes should feel warm, tactile, and optimistic. Avoid dark server rooms, holographic HUD clutter, and anonymous terminal windows.
- Leave clear space around the mark equal to at least one quarter of its width. Never stretch, bevel, or recolor it outside the token palette.

## Motion and video

**Motion communicates state; it is not decoration.** Meta's Muse is a useful reference: its character changes activity to show work in progress instead of showing a generic spinner. Agent P should make agent state understandable at a glance, while the product remains calm and deterministic when the user needs to act.

### State vocabulary

`apps/agent-please/brand/motion/agent-p-motion.json` is the cross-platform motion contract. Every app maps its own state machine to these same states:

| State | Character behavior | Product meaning |
| --- | --- | --- |
| `idle` | Slow breathing, occasional blink, relaxed posture | Ready, nothing demanding attention |
| `listening` | Leans in, eyes track input, small ear/tuft movement | Capturing voice/text/context |
| `working` | Focused expression, small purposeful loop, optional task prop | Work is in progress |
| `needsApproval` | Settles, holds the relevant object forward, clear pause | User decision required |
| `success` | Small bow or delighted bounce, then returns to idle | Completed |
| `error` | Concerned but composed, offers a retry/help affordance | Recoverable problem |
| `background` | Quiet, low-amplitude loop or static resting pose | Working out of view; never demands attention |
| `sleeping` | Eyes closed, very slow breathing | Paused or offline |

### Motion rules

- **State first:** a state change must be understandable with sound off and at small size.
- **Soft, not sloppy:** use squash-and-stretch sparingly; keep the silhouette stable and the face readable.
- **Cinematic timing:** confident entrances and precise settles, not constant bouncing. One delightful accent per transition is enough.
- **No spinner replacement theater:** if the character animates while working, it must reflect the actual task or state. Never loop a fake "working" animation after completion.
- **Approvals are deterministic:** animation may draw attention to an approval, but the accept/reject controls and consequences must be explicit and still.
- **Respect reduced motion:** provide a static pose or simple opacity change for every state. Essential state must never exist only in motion.
- **Performance:** prefer vector/Lottie/Rive-style assets with bounded dimensions and frame rates. Do not ship full-screen video for routine state changes.

## Product experience principles

These are brand behaviors, not just visual rules:

1. **Show the work.** The avatar is an entry point to current status, activity, and permissions. Keep an inspectable activity trail for people who want detail.
2. **Ask at the moment of consequence.** Request access or approval when it becomes relevant, explain what will happen, and make irreversible actions explicit.
3. **Use human vocabulary.** Prefer feed, goals, ideas, library, and activity over crons, connectors, artifacts, and tool calls. Technical detail can be available one level deeper.
4. **Make room for rich outcomes.** An itinerary, plan, or comparison may deserve a purpose-built surface rather than a wall of chat text.
5. **Be proactive without being noisy.** Notify only when something is meaningfully new, useful, or blocked on the user.
6. **Keep the user in the story.** P helps; the user decides. The brand should never imply that the agent is the hero and the human is a passenger.

## Accessibility and inclusion

- Meet WCAG AA contrast for text and controls in light and dark themes.
- Never encode state by color alone; pair it with shape, text, iconography, or motion.
- Support reduced motion, larger text, screen readers, and keyboard/switch navigation.
- Keep the character's emotional tone calm during errors and approvals. Never use cuteness to pressure a user into consent.
- Localize the character's voice without relying on culture-specific spy stereotypes.

## Asset map

| Path | Purpose |
| --- | --- |
| `apps/agent-please/brand/tokens/agent-please.tokens.json` | Canonical color, typography, spacing, radius, and motion tokens. |
| `apps/agent-please/brand/logo/agent-please-mark.svg` | Primary P mark for light backgrounds. |
| `apps/agent-please/brand/logo/agent-please-mark-mono.svg` | Single-color mark for small sizes, engraving, and platform masks. |
| `apps/agent-please/brand/agent-p/agent-p-concept.svg` | Editable full-body redraw of the approved Nano Banana 2.1 flat-style follow-up; used on web welcome and passkey screens. |
| `apps/agent-please/brand/agent-p/agent-p-reference.jpg` | Provisional 3D reference for future imagery and motion. |
| `apps/agent-please/brand/agent-p/agent-p-expressions.svg` | Four editable expressions using the same face geometry and tuxedo as the full-body vector. |
| `apps/agent-please/brand/explorations/` | Generated candidates and their prompt/model provenance. |
| `apps/agent-please/brand/motion/agent-p-motion.json` | State-to-animation contract shared by all platforms. |
| `apps/agent-please/brand/prompts/agent-p-generation.json` | Imagen/Veo prompt library and provenance fields for future iterations. |

Source assets are concepts until a production export is recorded in the asset itself or its manifest. Keep editable source in this directory; generated PNG/WebP/Lottie/Rive exports belong beside their source or in the consuming app's asset catalog. Never overwrite the only copy of a source asset with a flattened export.

## Image and video generation workflow

Google Cloud image/video generation is for exploration and production variants, not for bypassing the character rules.

1. Start from the character sheet and expression sheet, not a text prompt alone.
2. Use the prompt library in `apps/agent-please/brand/prompts/agent-p-generation.json`; keep the identity block unchanged across a batch.
3. Generate a character sheet, then expressions, then task poses, then short motion studies. Approve each stage before moving to the next.
4. Record the model, model version, seed, prompt, reference assets, date, and reviewer in a generation manifest beside the outputs.
5. Review for silhouette consistency, hand/eye artifacts, palette drift, stereotypes, and accidental resemblance to existing film characters.
6. Convert approved motion into production-friendly assets; do not ship raw generated video as UI chrome.

## Reference points

- [How We Designed Muse](https://muse.ai/blog/how-we-designed-muse) — avatar as a status/activity entry point, transparent background work, deterministic approval controls, rich artifacts, and consumer vocabulary.
- [How I AI: Meta's Muse review](https://www.lennysnewsletter.com/p/how-i-ai-metas-muse-review-how-warp) — state-driven mascot animation instead of generic loading spinners.

These are interaction references, not visual targets. Agent P must remain visually and emotionally distinct.

## Next iterations

- Choose the primary reference from the Nano Banana 2.1 candidates in `explorations/` and keep its provenance manifest current.
- Produce a turnaround and extend the four-expression vector sheet using the approved flat design.
- Validate the panda silhouette at 16, 24, 48, and 128 px before finalizing the app icon.
- Prototype the `idle`, `working`, `needsApproval`, and `success` states in the web app before native implementation.
- Test the character with users: "competent", "warm", and "trustworthy" should score higher than "childish", "corporate", or "creepy".
