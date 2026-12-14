# Android release signing

`upload-keystore.jks.sops` is the SOPS-encrypted upload keystore for Play App
Signing. Google owns the app-signing key for Play distribution; this upload key
only authenticates the developer when uploading an AAB.

The private keystore and its password must never be committed in plaintext.
`upload-keystore.jks` is ignored and lives outside the repository at
`~/.config/agent-please/android-upload.jks`. The keystore password is the native
mise age secret `AGENT_PLEASE_ANDROID_UPLOAD_KEYSTORE_PASSWORD` in the root
`mise.toml`.

Restore the keystore on a machine with access to the repository's SOPS age key:

```sh
mise run agent-please-android-signing-restore
mise run agent-please-android-release
```

The release task builds both `app-release.aab` and `app-release.apk`. If the
upload key is lost or compromised, use Play Console's upload-key reset flow
rather than creating a new application identity.

The upload certificate SHA-256 is:

```text
5E:B9:B0:4A:5B:A4:69:BD:4B:47:44:3F:7B:EB:08:C7:95:55:1E:F6:9C:A9:32:97:DB:B0:46:F9:AC:70:4E:19
```

Play's app-signing certificates are different. Add the upload fingerprint and
all of Play's active app-signing fingerprints (legacy, quantum classical, and
post-quantum) to the web `assetlinks.json` route, and add every matching
`android:apk-key-hash` origin to `WEBAUTHN_ANDROID_ORIGINS`, so direct release
installs and Play-delivered installs can complete passkey ceremonies.