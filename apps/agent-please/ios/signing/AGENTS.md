# iOS release signing

`AuthKey_9HST3S269W.p8.sops` is the SOPS-encrypted App Store Connect API key
used by `xcodebuild` for TestFlight uploads. The private key and any downloaded
copy must never be committed in plaintext. The local copy lives at
`~/.config/agent-please/AuthKey_9HST3S269W.p8`.

- Key ID: `9HST3S269W`
- Issuer ID: `0dd957d2-ba66-40a7-99a2-fd8eaade0ce5`
- Role: Admin (required for cloud-managed distribution signing)

Restore the key on a machine with access to the repository's SOPS age key:

```sh
mise run agent-please-ios-signing-restore
mise run agent-please-ios-release
```

The release task archives with automatic signing, uploads to App Store
Connect, and leaves TestFlight group assignment to App Store Connect. The
archive and upload use the API key, so no interactive Apple Account session is
required. Rotate the key in App Store Connect and replace the encrypted file
if it is ever exposed.