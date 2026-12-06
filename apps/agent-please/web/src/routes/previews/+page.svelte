<script lang="ts">
  import DeviceEnrollmentScreen from '../_components/DeviceEnrollmentScreen.svelte';
  import AuthLayout from '../(auth)/+layout.svelte';
  import HomePage from '../+page.svelte';
  import agentPExpressions from '../../../../brand/agent-p/agent-p-expressions.svg';
  import {
    createInitialPasskeyContext,
    passkeyMachine
  } from '../(auth)/_components/PasskeyMachine.js';

  const paletteOptions = [
    { name: 'Panda Jade (default)', className: 'panda-jade', description: 'Pale sage in light mode; neutral charcoal with jade accents inspired by P’s eyes in dark mode.' },
    { name: 'Plum', className: 'plum', description: 'Soft lilac in light mode; neutral charcoal with violet accents in dark mode.' }
  ] as const;
  const colorSchemes = ['light', 'dark'] as const;

  const previewUser = {
    id: 'preview-user-id',
    name: 'user-preview-user-id',
    displayName: 'Agent Please user'
  };
  const authenticatedData = {
    authenticated: true as const,
    user: previewUser,
    counter: 42,
    version: 42,
    loadErrorMessage: null,
    serverUnavailable: false as const
  };
  const passkeyContext = (
    overrides: Partial<ReturnType<typeof createInitialPasskeyContext>> = {}
  ) => ({
    ...createInitialPasskeyContext({}),
    ...overrides
  });
  const idleSnapshot = passkeyMachine.resolveState({
    value: 'idle',
    context: passkeyContext()
  });
  const choosingPathSnapshot = passkeyMachine.resolveState({
    value: 'choosingPath',
    context: passkeyContext()
  });
  const authenticatedSnapshot = passkeyMachine.resolveState({
    value: 'authenticated',
    context: passkeyContext({ user: previewUser })
  });
  const failedSnapshot = passkeyMachine.resolveState({
    value: 'failed',
    context: passkeyContext({
      errorMessage: 'The passkey request could not be completed.'
    })
  });
</script>

<h1>Offline fixture previews</h1>

<section class="brand-previews" aria-labelledby="palette-heading">
  <h2 id="palette-heading">Agent Please palette options</h2>
  <p>Compare the same passkey screen and native typography in Plum and Panda Jade.</p>
  <div class="palette-grid">
    {#each colorSchemes as colorScheme (colorScheme)}
      {#each paletteOptions as option (option.name)}
        <article class="palette-preview {option.className} {colorScheme}">
          <h3>{option.name} · {colorScheme}</h3>
          <p>{option.description}</p>
          <AuthLayout initialSnapshot={idleSnapshot} interactive={false} />
        </article>
      {/each}
    {/each}
  </div>

  <h2>Agent P expressions</h2>
  <img
    class="expression-sheet"
    src={agentPExpressions}
    width="768"
    height="800"
    alt="Agent P looking attentive, happy, thoughtful, and concerned"
  />
</section>

<h2>Passkey: idle</h2>
<AuthLayout initialSnapshot={idleSnapshot} interactive={false} />

<h2>Passkey: choose path</h2>
<AuthLayout initialSnapshot={choosingPathSnapshot} interactive={false} />

<h2>Passkey: authenticated</h2>
<AuthLayout initialSnapshot={authenticatedSnapshot} interactive={false} />

<h2>Passkey: failed</h2>
<AuthLayout initialSnapshot={failedSnapshot} interactive={false} />

<h2>Device enrollment: idle</h2>
<DeviceEnrollmentScreen userId="preview-user-id" previewState="idle" />

<h2>Device enrollment: showing code</h2>
<DeviceEnrollmentScreen userId="preview-user-id" previewState="showing" />

<h2>Device enrollment: linked</h2>
<DeviceEnrollmentScreen userId="preview-user-id" previewState="consumed" />

<h2>User counter: ready</h2>
<HomePage data={authenticatedData} params={{}} form={null} previewState="ready" />

<h2>User counter: incrementing</h2>
<HomePage data={authenticatedData} params={{}} form={null} previewState="incrementing" />

<h2>User counter: failed</h2>
<HomePage
  data={authenticatedData}
  params={{}}
  form={null}
  previewState="failed"
  previewErrorMessage="The counter could not be incremented."
/>

<h2>User counter: signed out</h2>
<HomePage data={authenticatedData} params={{}} form={null} previewState="signedOut" />

<style>
  .brand-previews {
    max-width: 64rem;
    margin-inline: auto;
    padding: 1rem;
  }

  .palette-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 22rem), 1fr));
    gap: 1rem;
  }

  .palette-preview {
    background: var(--page-background);
    color: var(--text-color);
    border: 1px solid var(--border-color);
    border-radius: 1rem;
  }

  .palette-preview h3,
  .palette-preview > p {
    margin: 1rem 1rem 0;
  }

  .palette-preview :global(.page-shell) {
    min-height: auto;
    padding: 1rem;
  }

  .palette-preview :global(.primary-button:disabled) {
    opacity: 1;
  }

  .palette-preview.light {
    color-scheme: light;
  }

  .palette-preview.dark {
    color-scheme: dark;
  }

  .plum {
    --page-background: light-dark(#f0eaf5, #141414);
    --card-background: light-dark(#fdf9ff, #212121);
    --text-color: light-dark(#281d31, #f4f4f4);
    --muted-text-color: light-dark(#62536b, #bcbcbc);
    --border-color: light-dark(#dcd0e4, #3b3b3b);
    --accent-color: light-dark(#64388e, #dbb8ff);
    --focus-color: var(--accent-color);
  }

  .expression-sheet {
    display: block;
    width: min(100%, 28rem);
    height: auto;
    border-radius: 1rem;
    background: #fffaf3;
  }
</style>
