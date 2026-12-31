# Main Admin App — Architecture and Development Plan

## Product goal
Deliver a separate Android application used only by the Main Admin. The owner must be able to use it from an Android phone. The Player App must remain a separate application and must never expose admin source assets, admin screens, privileged configuration or administrative authority.

## Current verified baseline
The repository's current Expo entry point contains both player-facing and role-based admin UI sections. That is not equivalent to two separate installable apps. Separate app source/configuration, Android application IDs, build profiles and installable artifacts remain required. The target separation must be implemented and tested before the Main Admin App is called ready.

## Required security model
- Firebase Authentication identifies the signed-in user.
- The Cloudflare Worker verifies Firebase ID tokens on every protected request.
- Every admin endpoint independently checks the configured Main Admin UID (and any future server-managed admin role policy).
- Player endpoints never accept client-supplied role claims as authority.
- No admin secret, Firebase service-account private key, Cloudflare API token or signing key is included in either APK or repository.
- Database operations use least privilege, server-side validation, atomic balance changes and audit records.
- A modified Player APK must remain unable to call admin operations successfully.
- UI visibility is convenience only; backend authorization is the security boundary.

## Admin app modules
Keep each feature isolated behind a small screen/module and a documented API contract:
- Dashboard and service health
- Golden, Green Gift and Pink Referral wallet controls
- Main Admin wallet and audited self-credit
- Admin-to-player gifts and player-to-admin exchange review
- Referral offer enable/disable and fixed verified-referral reward
- Game catalogue, Trial/Coin mode, game limits and disclosed AI difficulty controls
- Live channel/event review, verification, publish/hide and audit history
- Sponsor and advertisement campaign management
- Player search/profile review and Player of the Month
- Settings, audit log, app version and update notices

Only implement a module when its server endpoint and tests exist. Do not expose a control that only changes local UI state.

## Wallet behavior that must remain intact
- Golden = normal playable virtual-coin wallet.
- Green = Admin Gift Coins wallet, with separate balance and admin-configured rules.
- Pink = Referral Coins wallet; never playable in games and only transferable to Main Admin under the configured exchange rules.
- No player-to-player transfer and no cash-out.
- Turning a wallet off blocks use/transfer but does not delete its stored balance.
- Referral rewards are paid only for verified successful referrals, only when Main Admin enables the offer, and must be funded from the Admin wallet.
- All wallet and exchange actions are server-authorized, atomic, idempotent and audited.

## Phone-first usability
Use responsive layouts for narrow Android screens, large touch targets, clear loading/error/success states, confirmation for high-impact actions, and a visible audit/history view. Never require a desktop computer for normal administration after the separate Admin APK is built and installed.

## Acceptance checklist
- [ ] Separate Player and Main Admin source roots/configurations.
- [ ] Distinct Android application IDs, app labels and build profiles.
- [ ] Player APK contains no Main Admin navigation or privileged admin modules.
- [ ] Admin APK sign-in is restricted by Worker-side Main Admin authorization.
- [ ] Player token receives 403 from every admin API route.
- [ ] Main Admin token can access only the intended admin APIs.
- [ ] No secrets in source, APK assets or logs.
- [ ] CI builds both APKs and runs backend security/migration tests.
- [ ] Install and test both APKs on Android phone.
- [ ] Document export/backup and future update procedure.
