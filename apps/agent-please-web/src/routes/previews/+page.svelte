<script lang="ts">
  import PasskeyLoginScreen from '#lib/shared-components/organisms/PasskeyLoginScreen.svelte';
  import RegistrationScreen from '#lib/shared-components/organisms/RegistrationScreen.svelte';
  import UserCounterScreen, {
    previewUser
  } from '#lib/shared-components/organisms/UserCounterScreen.svelte';
</script>

<h1>Offline fixture previews</h1>

<h2>Passkey: checking support</h2>
<PasskeyLoginScreen previewState="checkingSupport" />

<h2>Passkey: unsupported</h2>
<PasskeyLoginScreen previewState="unsupported" />

<h2>Passkey: ready</h2>
<PasskeyLoginScreen previewState="idle" />

<h2>Passkey: requesting options</h2>
<PasskeyLoginScreen previewState="requestingOptions" />

<h2>Passkey: awaiting passkey</h2>
<PasskeyLoginScreen previewState="awaitingPasskey" />

<h2>Passkey: verifying</h2>
<PasskeyLoginScreen previewState="verifying" />

<h2>Passkey: authenticated</h2>
<PasskeyLoginScreen previewState="authenticated" />

<h2>Passkey: failed</h2>
<PasskeyLoginScreen previewState="failed" />

<h2>Registration: ready</h2>
<RegistrationScreen previewState="idle" />

<h2>Registration: requesting options</h2>
<RegistrationScreen previewState="requestingOptions" />

<h2>Registration: awaiting passkey</h2>
<RegistrationScreen previewState="awaitingPasskey" />

<h2>Registration: submitting</h2>
<RegistrationScreen previewState="submitting" />

<h2>Registration: complete</h2>
<RegistrationScreen previewState="registered" />

<h2>Registration: failed</h2>
<RegistrationScreen previewState="failed" />

<h2>User counter: ready</h2>
<UserCounterScreen previewState="ready" user={previewUser} counter={42} />

<h2>User counter: incrementing</h2>
<UserCounterScreen previewState="incrementing" user={previewUser} counter={42} />

<h2>User counter: failed</h2>
<UserCounterScreen
  previewState="failed"
  user={previewUser}
  counter={42}
  errorMessage="The counter could not be incremented."
/>

<h2>User counter: signed out</h2>
<UserCounterScreen previewState="signedOut" user={previewUser} counter={42} />
