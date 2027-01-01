# BDM Sports Main Admin App

Independent Expo Android app, separate from the Player App.

- Android application ID: `com.bdmsports.admin`
- Player App ID: `com.bdmsports.app`
- Firebase Email/Password sign-in.
- Main Admin identity is checked by the authenticated backend `/wallet` endpoint.
- Set `EXPO_PUBLIC_WALLET_API_URL` at build time to the deployed Worker URL.
- Never commit service-account keys, Cloudflare secrets, signing keys or privileged tokens.

## Current milestone

Separate package identity, app entry point, sign-in and server-verified Main Admin gate are scaffolded. Management modules are intentionally not exposed until each API and audit path is wired and tested. This is not yet a complete Admin app or release APK.

## Validate

From this directory run `npm install`, set the API URL, then `npx expo export --platform android`.

## Future Google Play support

Keep the package ID stable, increment Android versionCode for releases, protect signing credentials, generate a signed AAB, and complete current privacy/Data safety/policy requirements before publication. No Play Store submission is being performed now.
