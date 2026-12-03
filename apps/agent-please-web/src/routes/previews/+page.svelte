<script lang="ts">
  import DeviceEnrollmentScreen from '../_components/DeviceEnrollmentScreen.svelte';
  import AuthLayout from '../(auth)/+layout.svelte';
  import HomePage from '../+page.svelte';
  import {
    createInitialPasskeyContext,
    passkeyMachine
  } from '../(auth)/_components/PasskeyMachine.js';

  const previewUser = {
    id: 'preview-user-id',
    name: 'user-preview-user-id',
    displayName: 'Agent Please user'
  };
  const authenticatedData = {
    authenticated: true as const,
    user: previewUser,
    counter: 42,
    loadErrorMessage: null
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
