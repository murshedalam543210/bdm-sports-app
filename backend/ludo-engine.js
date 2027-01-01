// BDM Sports Ludo Royale rules engine (server-side pure logic).
// Positions: -1 = yard, 0..51 = shared track, 52..57 = home lane, 58 = finished.
export const TRACK_LENGTH = 52;
export const HOME_START = 52;
export const FINISHED = 58;
export const SAFE_SQUARES = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

const START_OFFSETS = [0, 13, 26, 39];
const COLORS = ["RED", "GREEN", "YELLOW", "BLUE"];

export function createMatch({ roomId, players, now = new Date().toISOString() }) {
  if (!Array.isArray(players) || ![2, 4].includes(players.length)) {
    throw new Error("Ludo supports exactly 2 or 4 players");
  }
  if (new Set(players.map(p => p.uid)).size !== players.length || players.some(p => !p.uid)) {
    throw new Error("Each player must have a unique uid");
  }
  return {
    roomId,
    status: "WAITING",
    mode: players.length === 2 ? "TWO_PLAYER" : "FOUR_PLAYER",
    players: players.map((p, index) => ({
      uid: p.uid,
      displayName: String(p.displayName || "Player").slice(0, 32),
      kind: p.kind === "BOT" ? "BOT" : "HUMAN",
      color: COLORS[index],
      startOffset: START_OFFSETS[index],
      tokens: [-1, -1, -1, -1],
      sixesInRow: 0
    })),
    currentPlayer: 0,
    diceValue: null,
    phase: "ROLL",
    winnerUid: null,
    createdAt: now,
    updatedAt: now,
    version: 1
  };
}

export function rollDice(match, uid, value, now = new Date().toISOString()) {
  assertTurn(match, uid, "ROLL");
  if (!Number.isInteger(value) || value < 1 || value > 6) throw new Error("Invalid dice value");
  const next = structuredClone(match);
  next.diceValue = value;
  const player = next.players[next.currentPlayer];
  player.sixesInRow = value === 6 ? player.sixesInRow + 1 : 0;
  if (player.sixesInRow >= 3) {
    player.sixesInRow = 0;
    next.diceValue = null;
    next.currentPlayer = (next.currentPlayer + 1) % next.players.length;
    next.phase = "ROLL";
  } else {
    next.phase = legalMoves(next, uid).length ? "MOVE" : "ROLL";
    if (next.phase === "ROLL" && value !== 6) next.currentPlayer = (next.currentPlayer + 1) % next.players.length;
    if (next.phase === "ROLL") next.diceValue = null;
  }
  next.version++;
  next.updatedAt = now;
  return next;
}

export function legalMoves(match, uid) {
  const player = match.players.find(p => p.uid === uid);
  if (!player || match.players[match.currentPlayer].uid !== uid || match.phase !== "MOVE" || !match.diceValue) return [];
  return player.tokens.flatMap((position, tokenIndex) => {
    if (position === FINISHED) return [];
    if (position === -1) return match.diceValue === 6 ? [tokenIndex] : [];
    return position + match.diceValue <= FINISHED ? [tokenIndex] : [];
  });
}

export function applyMove(match, uid, tokenIndex, now = new Date().toISOString()) {
  assertTurn(match, uid, "MOVE");
  if (!Number.isInteger(tokenIndex) || !legalMoves(match, uid).includes(tokenIndex)) throw new Error("Illegal token move");
  const next = structuredClone(match);
  const player = next.players[next.currentPlayer];
  const oldPosition = player.tokens[tokenIndex];
  const newPosition = oldPosition === -1 ? 0 : oldPosition + next.diceValue;
  player.tokens[tokenIndex] = newPosition;

  let captured = [];
  if (newPosition < HOME_START) {
    const landing = (player.startOffset + newPosition) % TRACK_LENGTH;
    if (!SAFE_SQUARES.has(landing)) {
      next.players.forEach((opponent, opponentIndex) => {
        if (opponentIndex === next.currentPlayer) return;
        opponent.tokens = opponent.tokens.map((pos, idx) => {
          if (pos < 0 || pos >= HOME_START) return pos;
          const opponentSquare = (opponent.startOffset + pos) % TRACK_LENGTH;
          if (opponentSquare === landing) {
            captured.push({ uid: opponent.uid, tokenIndex: idx });
            return -1;
          }
          return pos;
        });
      });
    }
  }
  const won = player.tokens.every(position => position === FINISHED);
  next.winnerUid = won ? uid : null;
  next.status = won ? "COMPLETED" : "ACTIVE";
  const extraTurn = next.diceValue === 6 || captured.length > 0 || newPosition === FINISHED;
  if (!won && !extraTurn) {
    next.currentPlayer = (next.currentPlayer + 1) % next.players.length;
    next.players.forEach(p => { p.sixesInRow = 0; });
  }
  next.phase = "ROLL";
  next.diceValue = null;
  next.version++;
  next.updatedAt = now;
  return { match: next, captured };
}

function assertTurn(match, uid, phase) {
  if (!match || match.status === "COMPLETED") throw new Error("Match is not active");
  if (match.status !== "ACTIVE") throw new Error("Match has not started");
  if (match.players[match.currentPlayer]?.uid !== uid) throw new Error("Not your turn");
  if (match.phase !== phase) throw new Error("Invalid game phase");
}
