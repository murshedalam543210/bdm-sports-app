# BDM Sports

BDM Sports is maintained as a source-first Android project. The repository is the canonical editable source; APK files are build outputs and must never be treated as the only project backup.

## Project principles
- Keep the Player App and Main Admin App as separate installable applications with separate Android application IDs and build outputs.
- Enforce every privileged operation in the Cloudflare Worker using verified Firebase identity and the configured Main Admin UID. Hiding a button in the app is not authorization.
- Keep secrets, service-account keys, signing credentials and private configuration out of source control and APK assets.
- Keep virtual-coin wallet changes server-side, transactional, idempotent and auditable.
- Preserve the free-tier deployment constraint unless the project owner explicitly approves a paid service.
- Maintain feature documentation, migration notes, tests and a changelog with every material change.

## Current implementation status
This repository currently contains an Expo React Native app and a Cloudflare Worker backend. The existing app has role-based sections in a shared app entry point; separate Player and Main Admin installable apps are a required architecture target, not yet verified as completed. Do not describe the two-app separation as live until separate package IDs, builds, backend authorization and install tests have passed.

The three-wallet work is under review in a feature branch/PR. Do not deploy wallet migrations or mark wallet controls live until the migration, API, authorization and regression tests pass and the change is merged and deployed.

## Where to start
- [Project structure and conventions](docs/PROJECT_STRUCTURE.md)
- [Main Admin app architecture and development](docs/MAIN_ADMIN_APP.md)
- [Build, release and future updates](docs/RELEASE_AND_UPDATES.md)
- [Changelog](CHANGELOG.md)

## Future ChatGPT-assisted changes
When requesting a new feature, provide this repository (or a ZIP of the complete source), the requested behavior, and any relevant screenshots. Preserve existing requirements and tests. Ask for a source change + tests + documentation + build validation; do not send only an APK.
