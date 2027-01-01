# BDM Sports — Ludo Royale

## Existing verified implementation
- Server-authoritative dice rolls and token movement in `backend/ludo-engine.js`.
- 2-player and 4-player room engine, public matchmaking, private room visibility, room-code joining, online presence, room chat, and computer opponent in `backend/worker.js`.
- Optimistic version checks protect concurrent room updates.
- Existing unit tests cover room sizes, yard exit, sixes, turn validation, exact finish, and winner detection.

## Changes in this branch
- Player app exposes separate public and private 2-player and 4-player room creation.
- Matchmaking lets players select 2 or 4 seats.
- CI runs the Ludo engine unit tests on validation.

## Not yet implemented / not verified
- Direct player invite with accept/reject workflow.
- Full graphical Ludo board and animated pieces; current screen displays token positions as text.
- Production deployment and live two-device end-to-end testing.
- No real-money wagering or cash-out; this Ludo mode does not currently stake coins.
