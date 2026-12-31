# Build, Backup and Future Update Procedure

## Source backup
1. Keep the complete project in the GitHub repository.
2. Before a feature update, create a branch from the latest validated main commit.
3. Make a focused change; preserve existing behavior unless the requirement explicitly changes it.
4. Add/update tests, migration notes, API documentation and CHANGELOG.md.
5. Run backend tests, app validation and both Android build workflows.
6. Review the diff and security implications before merging.
7. Deploy backend migrations/Worker only after tests and an explicit release decision.
8. Install the resulting APK on an Android phone and verify the changed flow.

## Future ChatGPT-assisted feature request
Share a ZIP of the complete repository (or connect the repository), not only an APK. Include:
- the feature request and acceptance criteria;
- relevant screenshots or sample data with personal information removed;
- the current app version/commit, if known;
- whether the change affects Player App, Main Admin App, backend or all three.

Ask for:
- a brief impact analysis;
- source-code changes in a separate branch;
- backend authorization and data migration review;
- regression tests;
- updated documentation and changelog;
- CI/build validation;
- a list of anything still requiring owner action.

## Android package and release safety
- Player and Main Admin must use different Android application IDs.
- Keep signing keys and passwords outside GitHub source and APK assets.
- Do not publish a release until the correct app identity, signing configuration, backend compatibility and install/update behavior are verified.
- Preserve prior source tags/releases so a known-good version can be recovered.
- A release APK is not a substitute for the source archive.

## Status vocabulary
- Prepared: source files exist but are not validated.
- Tested: named automated tests passed.
- Merged: change is on the target branch.
- Deployed: production Worker/migration updated and health checks passed.
- Live-tested: real Android installation and relevant end-to-end flow verified.
