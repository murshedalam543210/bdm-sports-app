# Project Structure and Engineering Conventions

## Canonical source
The Git repository is the source of truth. APKs are generated artifacts. Keep all source, migrations, tests, build configuration and documentation in version control. Never use an APK as the only editable backup.

## Target layout
The current repository is being evolved toward this layout. Do not move existing files in a bulk refactor without updating imports, CI and deployment paths.

```text
apps/
  player/                 # Player-only Android app source and configuration
  admin/                  # Main Admin-only Android app source and configuration
backend/
  worker.js               # Cloudflare Worker API
  migrations/             # Ordered, forward-only D1 migrations
  tests/                  # Migration, API and security regression tests
shared/
  contracts/              # API request/response types and validation schemas
  theme/                  # Shared design tokens only; no privileged logic
docs/
  requirements/           # Approved product requirements
  architecture/           # Architecture and security decisions
  operations/              # Deployment and recovery runbooks
.github/workflows/         # CI, validation, build and deployment workflows
```

## Rules
1. Keep Player and Main Admin application IDs, app names, icons and build profiles distinct.
2. Do not bundle Main Admin screens, routes or credentials in the Player build.
3. Shared code may contain neutral UI primitives and API contracts; never share admin authorization by client-side flags.
4. The Worker is authoritative for roles, wallet balances, coin transfers, referral rewards, publishing controls and all admin actions.
5. D1 migrations are append-only. Never edit a migration that may already have been applied in any environment; add a new migration instead.
6. Use integer coin amounts, positive-value validation, idempotency keys, atomic database operations and immutable transaction history.
7. Every admin setting mutation must record actor, action, before state, after state and timestamp.
8. Add or update tests and documentation with every feature.
9. Avoid secrets in code, logs, screenshots and generated archives. Keep local secrets in ignored environment files or platform secret stores.
10. Do not claim a feature is complete based only on UI code or a green APK build.

## Completion states
Track each feature as: specified → implemented → tested → merged → deployed → live-tested. State exactly which stages have evidence.
