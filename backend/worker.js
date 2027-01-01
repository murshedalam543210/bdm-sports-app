import { createMatch, startMatch, rollDice, legalMoves, applyMove } from "./ludo-engine.js";
const corsHeaders = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "authorization, content-type, idempotency-key",
  "access-control-max-age": "86400"
};
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { ...corsHeaders, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});

async function verifyFirebaseToken(token, projectId) {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Invalid token");
  const decode = (value) => JSON.parse(atob(value.replace(/-/g, "+").replace(/_/g, "/")));
  const header = decode(parts[0]);
  const claims = decode(parts[1]);
  const now = Math.floor(Date.now() / 1000);
  if (header.alg !== "RS256" || !header.kid) throw new Error("Invalid token header");
  if (claims.aud !== projectId || claims.iss !== `https://securetoken.google.com/${projectId}`) throw new Error("Wrong token audience");
  if (typeof claims.sub !== "string" || claims.sub.length < 1 || (claims.user_id && claims.sub !== claims.user_id)) throw new Error("Invalid subject");
  if (!Number.isInteger(claims.exp) || claims.exp <= now || !Number.isInteger(claims.iat) || claims.iat > now + 60 || claims.iat < now - 3600) throw new Error("Expired or invalid token timestamps");
  const response = await fetch("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com");
  if (!response.ok) throw new Error("Unable to verify token");
  const jwks = await response.json();
  const jwk = jwks.keys.find((key) => key.kid === header.kid);
  if (!jwk) throw new Error("Unknown signing key");
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, Uint8Array.from(atob(parts[2].replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0)), new TextEncoder().encode(parts[0] + "." + parts[1]));
  if (!valid) throw new Error("Invalid token signature");
  return claims;
}

async function authenticate(request, env) {
  const auth = request.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) throw new Error("Sign in is required");
  if (!env.FIREBASE_PROJECT_ID) throw new Error("Backend setup incomplete: FIREBASE_PROJECT_ID is missing");
  return verifyFirebaseToken(token, env.FIREBASE_PROJECT_ID);
}


async function ensureLudoSchema(db) {
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS ludo_rooms (code TEXT PRIMARY KEY, host_uid TEXT NOT NULL, visibility TEXT NOT NULL CHECK (visibility IN ('PUBLIC','PRIVATE')), max_players INTEGER NOT NULL CHECK (max_players IN (2,4)), state_json TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, expires_at TEXT NOT NULL)"),
    db.prepare("CREATE INDEX IF NOT EXISTS idx_ludo_rooms_queue ON ludo_rooms(visibility, expires_at, updated_at)"),
    db.prepare("CREATE TABLE IF NOT EXISTS ludo_presence (user_id TEXT PRIMARY KEY, display_name TEXT NOT NULL, game_key TEXT NOT NULL, availability TEXT NOT NULL, room_code TEXT, last_seen TEXT NOT NULL)"),
    db.prepare("CREATE INDEX IF NOT EXISTS idx_ludo_presence_seen ON ludo_presence(last_seen)"),
    db.prepare("CREATE TABLE IF NOT EXISTS ludo_chat (id TEXT PRIMARY KEY, room_code TEXT NOT NULL, user_id TEXT NOT NULL, display_name TEXT NOT NULL, message TEXT NOT NULL, created_at TEXT NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS ludo_invites (id TEXT PRIMARY KEY, room_code TEXT NOT NULL, inviter_uid TEXT NOT NULL, inviter_name TEXT NOT NULL, target_uid TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('PENDING','ACCEPTED','REJECTED','EXPIRED')), created_at TEXT NOT NULL, expires_at TEXT NOT NULL)"),
    db.prepare("CREATE INDEX IF NOT EXISTS idx_ludo_invites_target ON ludo_invites(target_uid,status,created_at)"),
    db.prepare("CREATE INDEX IF NOT EXISTS idx_ludo_chat_room ON ludo_chat(room_code, created_at)")
  ]);
}
function ludoCode() {
  const alphabet="ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes=crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes,b=>alphabet[b%alphabet.length]).join("");
}
function ludoDie() {
  let value=255;
  while(value>=252){const sample=new Uint8Array(1);crypto.getRandomValues(sample);value=sample[0];}
  return (value%6)+1;
}

function advanceLudoBot(game, now) {
  let next=game;
  for(let turn=0;turn<12 && next.status==="ACTIVE" && next.players[next.currentPlayer]?.kind==="BOT";turn++) {
    if(next.phase==="ROLL") next=rollDice(next,next.players[next.currentPlayer].uid,ludoDie(),now);
    if(next.phase==="MOVE") {
      const uid=next.players[next.currentPlayer].uid;
      const moves=legalMoves(next,uid);
      if(moves.length) next=applyMove(next,uid,moves[Math.floor(Math.random()*moves.length)],now).match;
    }
  }
  return next;
}
function safeName(value) {
  return String(value||"Player").replace(/[<>\u0000-\u001f]/g,"").trim().slice(0,32)||"Player";
}
function roomMember(state, uid) {
  const players=state.lobby?.players || state.game?.players || [];
  return players.some(player=>player.uid===uid);
}
async function handleLudo(request, env, url, user) {
  await ensureLudoSchema(env.DB);
  const path=url.pathname;
  const now=new Date().toISOString();
  // Opportunistic cleanup keeps presence and expired invite rooms bounded.
  await env.DB.batch([
    env.DB.prepare("DELETE FROM ludo_presence WHERE last_seen < ?").bind(new Date(Date.now()-120000).toISOString()),
    env.DB.prepare("DELETE FROM ludo_chat WHERE room_code IN (SELECT code FROM ludo_rooms WHERE expires_at < ?)").bind(now),
    env.DB.prepare("DELETE FROM ludo_rooms WHERE expires_at < ?").bind(now)
  ]);
  if(path==="/ludo/presence" && request.method==="POST") {
    let body;try{body=await request.json();}catch{return json({error:"Invalid JSON body"},400);}
    const displayName=safeName(body.displayName);
    const availability=body.availability==="BUSY"?"BUSY":"AVAILABLE";
    const roomCode=typeof body.roomCode==="string"&&/^[A-HJ-NP-Z2-9]{6}$/.test(body.roomCode)?body.roomCode:null;
    await env.DB.prepare("INSERT INTO ludo_presence(user_id,display_name,game_key,availability,room_code,last_seen) VALUES(?,?,'LUDO',?,?,?) ON CONFLICT(user_id) DO UPDATE SET display_name=excluded.display_name,availability=excluded.availability,room_code=excluded.room_code,last_seen=excluded.last_seen")
      .bind(user.sub,displayName,availability,roomCode,now).run();
    return json({ok:true,lastSeen:now});
  }
  if(path==="/ludo/online" && request.method==="GET") {
    const rows=await env.DB.prepare("SELECT user_id AS userId,display_name AS displayName,game_key AS gameKey,availability,room_code AS roomCode,last_seen AS lastSeen FROM ludo_presence WHERE user_id<>? AND last_seen>=? ORDER BY last_seen DESC LIMIT 100")
      .bind(user.sub,new Date(Date.now()-90000).toISOString()).all();
    return json({players:rows.results||[],onlineCount:(rows.results||[]).length});
  }
  if(path==="/ludo/rooms" && request.method==="GET") {
    const rows=await env.DB.prepare("SELECT code,host_uid AS hostUid,max_players AS maxPlayers,state_json AS stateJson,updated_at AS updatedAt FROM ludo_rooms WHERE visibility='PUBLIC' AND expires_at>? ORDER BY updated_at DESC LIMIT 50").bind(now).all();
    return json({rooms:(rows.results||[]).map(row=>{const state=JSON.parse(row.stateJson);return {code:row.code,hostUid:row.hostUid,maxPlayers:row.maxPlayers,players:state.lobby.players.length,status:state.lobby.status,updatedAt:row.updatedAt};})});
  }
  if(path==="/ludo/rooms" && request.method==="POST") {
    let body;try{body=await request.json();}catch{return json({error:"Invalid JSON body"},400);}
    const maxPlayers=Number(body.maxPlayers||2),visibility=body.visibility==="PUBLIC"?"PUBLIC":"PRIVATE";
    const againstBot=body.mode==="AI";
    if(![2,4].includes(maxPlayers)|| (againstBot&&maxPlayers!==2))return json({error:"Choose a 2 or 4 player room; AI mode uses 2 seats"},400);
    const code=ludoCode(),displayName=safeName(body.displayName);
    const players=[{uid:user.sub,displayName,kind:"HUMAN"}];
    if(againstBot)players.push({uid:"BOT:"+code,displayName:"BDM Computer",kind:"BOT"});
    const state={lobby:{status:"WAITING",mode:againstBot?"AI":maxPlayers===2?"TWO_PLAYER":"FOUR_PLAYER",players}};
    const expiresAt=new Date(Date.now()+12*60*60*1000).toISOString();
    await env.DB.prepare("INSERT INTO ludo_rooms(code,host_uid,visibility,max_players,state_json,version,created_at,updated_at,expires_at) VALUES(?,?,?,?,?,1,?,?,?)")
      .bind(code,user.sub,visibility,maxPlayers,JSON.stringify(state),now,now,expiresAt).run();
    await env.DB.prepare("INSERT INTO ludo_presence(user_id,display_name,game_key,availability,room_code,last_seen) VALUES(?,?,'LUDO','BUSY',?,?) ON CONFLICT(user_id) DO UPDATE SET display_name=excluded.display_name,availability='BUSY',room_code=excluded.room_code,last_seen=excluded.last_seen")
      .bind(user.sub,displayName,code,now).run();
    return json({ok:true,code,room:state.lobby},201);
  }
  if(path==="/ludo/matchmaking" && request.method==="POST") {
    let body;try{body=await request.json();}catch{return json({error:"Invalid JSON body"},400);}
    const maxPlayers=Number(body.maxPlayers||2);
    if(![2,4].includes(maxPlayers))return json({error:"Choose 2 or 4 players"},400);
    const candidates=await env.DB.prepare("SELECT code,host_uid,state_json,version FROM ludo_rooms WHERE visibility='PUBLIC' AND max_players=? AND expires_at>? ORDER BY created_at ASC LIMIT 20").bind(maxPlayers,now).all();
    for(const room of candidates.results||[]){
      const state=JSON.parse(room.state_json),players=state.lobby?.players||[];
      if(state.lobby?.status!=="WAITING"||players.length>=maxPlayers||players.some(p=>p.uid===user.sub))continue;
      players.push({uid:user.sub,displayName:safeName(body.displayName),kind:"HUMAN"});
      state.lobby.players=players;
      const changed=await env.DB.prepare("UPDATE ludo_rooms SET state_json=?,version=version+1,updated_at=? WHERE code=? AND version=? AND expires_at>?")
        .bind(JSON.stringify(state),now,room.code,room.version,now).run();
      if(changed.meta?.changes===1)return json({ok:true,code:room.code,room:state.lobby,joined:true});
    }
    const code=ludoCode(),state={lobby:{status:"WAITING",mode:maxPlayers===2?"TWO_PLAYER":"FOUR_PLAYER",players:[{uid:user.sub,displayName:safeName(body.displayName),kind:"HUMAN"}]}};
    const expiresAt=new Date(Date.now()+12*60*60*1000).toISOString();
    await env.DB.prepare("INSERT INTO ludo_rooms(code,host_uid,visibility,max_players,state_json,version,created_at,updated_at,expires_at) VALUES(?,?,'PUBLIC',?,?,1,?,?,?)")
      .bind(code,user.sub,maxPlayers,JSON.stringify(state),now,now,expiresAt).run();
    return json({ok:true,code,room:state.lobby,joined:false},201);
  }
  if(path==="/ludo/invites"&&request.method==="GET") {
    const rows=await env.DB.prepare("SELECT i.id,i.room_code AS roomCode,i.inviter_uid AS inviterUid,i.inviter_name AS inviterName,i.target_uid AS targetUid,i.status,i.created_at AS createdAt,i.expires_at AS expiresAt, r.max_players AS maxPlayers FROM ludo_invites i LEFT JOIN ludo_rooms r ON r.code=i.room_code WHERE (i.target_uid=? OR i.inviter_uid=?) AND i.status='PENDING' AND i.expires_at>? ORDER BY i.created_at DESC LIMIT 50").bind(user.sub,user.sub,now).all();
    return json({invites:rows.results||[]});
  }
  if(path==="/ludo/invites"&&request.method==="POST") {
    let body;try{body=await request.json();}catch{return json({error:"Invalid JSON body"},400);}
    const targetUid=typeof body.targetUid==="string"?body.targetUid.trim():"";
    const code=typeof body.roomCode==="string"?body.roomCode.trim().toUpperCase():"";
    if(!targetUid||targetUid.length>128||targetUid===user.sub||!/^[A-HJ-NP-Z2-9]{6}$/.test(code))return json({error:"Choose an online player and a valid room"},400);
    const row=await env.DB.prepare("SELECT host_uid,visibility,max_players,state_json,expires_at FROM ludo_rooms WHERE code=? AND expires_at>?").bind(code,now).first();
    if(!row)return json({error:"Room not found or expired"},404);
    const state=JSON.parse(row.state_json);
    if(state.lobby?.status!=="WAITING"||!roomMember(state,user.sub))return json({error:"Only a member can invite players to a waiting room"},403);
    if((state.lobby.players||[]).some(p=>p.uid===targetUid))return json({error:"This player is already in the room"},409);
    if((state.lobby.players||[]).length>=row.max_players)return json({error:"Room is full"},409);
    const target=await env.DB.prepare("SELECT display_name FROM ludo_presence WHERE user_id=? AND last_seen>=?").bind(targetUid,new Date(Date.now()-90000).toISOString()).first();
    if(!target)return json({error:"This player is no longer online"},404);
    const duplicate=await env.DB.prepare("SELECT id FROM ludo_invites WHERE room_code=? AND target_uid=? AND status='PENDING' AND expires_at>?").bind(code,targetUid,now).first();
    if(duplicate)return json({ok:true,id:duplicate.id,alreadyInvited:true});
    const id=crypto.randomUUID(),expiresAt=new Date(Date.now()+30*60*1000).toISOString();
    const inviter=(state.lobby.players||[]).find(p=>p.uid===user.sub);
    await env.DB.prepare("INSERT INTO ludo_invites(id,room_code,inviter_uid,inviter_name,target_uid,status,created_at,expires_at) VALUES(?,?,?,?,?,'PENDING',?,?)")
      .bind(id,code,user.sub,safeName(inviter?.displayName),targetUid,now,expiresAt).run();
    return json({ok:true,id,roomCode:code,targetName:safeName(target.display_name),expiresAt},201);
  }
  const inviteAction=path.match(/^\/ludo\/invites\/([0-9a-f-]{36})\/(accept|reject)$/i);
  if(inviteAction&&request.method==="POST") {
    const id=inviteAction[1],action=inviteAction[2].toLowerCase();
    const invite=await env.DB.prepare("SELECT id,room_code,inviter_uid,target_uid,status,expires_at FROM ludo_invites WHERE id=?").bind(id).first();
    if(!invite||invite.target_uid!==user.sub)return json({error:"Invitation not found"},404);
    if(invite.status!=="PENDING"||invite.expires_at<=now)return json({error:"Invitation has expired or was already handled"},409);
    if(action==="reject") {
      await env.DB.prepare("UPDATE ludo_invites SET status='REJECTED' WHERE id=? AND target_uid=? AND status='PENDING'").bind(id,user.sub).run();
      return json({ok:true,status:"REJECTED"});
    }
    const room=await env.DB.prepare("SELECT max_players,state_json,version,expires_at FROM ludo_rooms WHERE code=? AND expires_at>?").bind(invite.room_code,now).first();
    if(!room)return json({error:"The invited room has expired"},404);
    const state=JSON.parse(room.state_json),players=state.lobby?.players||[];
    if(state.lobby?.status!=="WAITING"||players.length>=room.max_players)return json({error:"The room is no longer available"},409);
    if(!players.some(p=>p.uid===user.sub)) {
      const presence=await env.DB.prepare("SELECT display_name FROM ludo_presence WHERE user_id=?").bind(user.sub).first();
      players.push({uid:user.sub,displayName:safeName(presence?.display_name),kind:"HUMAN"});
      state.lobby.players=players;
    }
    const results=await env.DB.batch([
      env.DB.prepare("UPDATE ludo_rooms SET state_json=?,version=version+1,updated_at=? WHERE code=? AND version=? AND expires_at>?").bind(JSON.stringify(state),now,invite.room_code,room.version,now),
      env.DB.prepare("UPDATE ludo_invites SET status='ACCEPTED' WHERE id=? AND target_uid=? AND status='PENDING' AND expires_at>?").bind(id,user.sub,now)
    ]);
    if(results[0]?.meta?.changes!==1||results[1]?.meta?.changes!==1)return json({error:"Room or invitation changed; refresh and try again"},409);
    await env.DB.prepare("INSERT INTO ludo_presence(user_id,display_name,game_key,availability,room_code,last_seen) VALUES(?,?,'LUDO','BUSY',?,?) ON CONFLICT(user_id) DO UPDATE SET availability='BUSY',room_code=excluded.room_code,last_seen=excluded.last_seen")
      .bind(user.sub,safeName((state.lobby.players||[]).find(p=>p.uid===user.sub)?.displayName),invite.room_code,now).run();
    return json({ok:true,status:"ACCEPTED",code:invite.room_code,room:state.lobby});
  }
  const match=path.match(/^\/ludo\/rooms\/([A-HJ-NP-Z2-9]{6})(?:\/(join|start|roll|move|chat))?$/);
  if(match) {
    const code=match[1],action=match[2]||"";
    const row=await env.DB.prepare("SELECT code,host_uid,visibility,max_players,state_json,version,expires_at FROM ludo_rooms WHERE code=? AND expires_at>?").bind(code,now).first();
    if(!row)return json({error:"Room not found or invite expired"},404);
    const state=JSON.parse(row.state_json);
    if(action==="join"&&request.method==="POST") {
      let body;try{body=await request.json();}catch{return json({error:"Invalid JSON body"},400);}
      const lobby=state.lobby;
      if(!lobby||lobby.status!=="WAITING")return json({error:"This room has already started"},409);
      if(lobby.players.some(p=>p.uid===user.sub))return json({ok:true,code,room:lobby,alreadyJoined:true});
      if(lobby.players.length>=row.max_players)return json({error:"Room is full"},409);
      lobby.players.push({uid:user.sub,displayName:safeName(body.displayName),kind:"HUMAN"});
      const changed=await env.DB.prepare("UPDATE ludo_rooms SET state_json=?,version=version+1,updated_at=? WHERE code=? AND version=?")
        .bind(JSON.stringify(state),now,code,row.version).run();
      if(changed.meta?.changes!==1)return json({error:"Room changed; refresh and try again"},409);
      return json({ok:true,code,room:lobby});
    }
    if(action==="start"&&request.method==="POST") {
      if(row.host_uid!==user.sub)return json({error:"Only the room host can start the match"},403);
      if(!state.lobby||state.lobby.players.length!==row.max_players)return json({error:"Room is not full yet"},409);
      let game;
      try{game=startMatch(createMatch({roomId:code,players:state.lobby.players,now}),now);}catch(error){return json({error:String(error.message||error)},400);}
      const next={game};
      const changed=await env.DB.prepare("UPDATE ludo_rooms SET state_json=?,version=version+1,updated_at=? WHERE code=? AND version=?")
        .bind(JSON.stringify(next),now,code,row.version).run();
      if(changed.meta?.changes!==1)return json({error:"Room changed; refresh and try again"},409);
      return json({ok:true,code,game});
    }
    if(action==="roll"&&request.method==="POST") {
      if(!state.game||!roomMember(state,user.sub))return json({error:"You are not a member of this active match"},403);
      let game;try{game=rollDice(state.game,user.sub,ludoDie(),now);}catch(error){return json({error:String(error.message||error)},409);}
      const changed=await env.DB.prepare("UPDATE ludo_rooms SET state_json=?,version=version+1,updated_at=? WHERE code=? AND version=?")
        .bind(JSON.stringify({game}),now,code,row.version).run();
      if(changed.meta?.changes!==1)return json({error:"Another move was saved first; refresh the match"},409);
      return json({ok:true,game,legalMoves:legalMoves(game,user.sub)});
    }
    if(action==="move"&&request.method==="POST") {
      if(!state.game||!roomMember(state,user.sub))return json({error:"You are not a member of this active match"},403);
      let body;try{body=await request.json();}catch{return json({error:"Invalid JSON body"},400);}
      let result;try{result=applyMove(state.game,user.sub,Number(body.tokenIndex),now);}catch(error){return json({error:String(error.message||error)},409);}
      // Apply the player's move and all immediate computer turns in memory,
      // then persist the complete state with one optimistic-lock update.
      const afterBot=advanceLudoBot(result.match,now);
      const changed=await env.DB.prepare("UPDATE ludo_rooms SET state_json=?,version=version+1,updated_at=? WHERE code=? AND version=?")
        .bind(JSON.stringify({game:afterBot}),now,code,row.version).run();
      if(changed.meta?.changes!==1)return json({error:"Match changed while the move was being saved; refresh the match"},409);
      return json({ok:true,game:afterBot,captured:result.captured});
    }
    if(action==="chat"&&request.method==="GET") {
      if(!roomMember(state,user.sub))return json({error:"You are not a member of this room"},403);
      const rows=await env.DB.prepare("SELECT id,user_id AS userId,display_name AS displayName,message,created_at AS createdAt FROM ludo_chat WHERE room_code=? ORDER BY created_at DESC LIMIT 50").bind(code).all();
      return json({messages:(rows.results||[]).reverse()});
    }
    if(action==="chat"&&request.method==="POST") {
      if(!roomMember(state,user.sub))return json({error:"You are not a member of this room"},403);
      let body;try{body=await request.json();}catch{return json({error:"Invalid JSON body"},400);}
      const message=typeof body.message==="string"?body.message.trim().replace(/[<>\u0000-\u001f]/g,"").slice(0,500):"";
      if(!message)return json({error:"Message must contain 1 to 500 safe characters"},400);
      const player=(state.lobby?.players||state.game?.players||[]).find(p=>p.uid===user.sub);
      const id=crypto.randomUUID();
      await env.DB.prepare("INSERT INTO ludo_chat(id,room_code,user_id,display_name,message,created_at) VALUES(?,?,?,?,?,?)")
        .bind(id,code,user.sub,safeName(player?.displayName),message,now).run();
      return json({ok:true,id,createdAt:now},201);
    }
    if(!action&&request.method==="GET") {
      if(!roomMember(state,user.sub))return json({error:"You are not a member of this room"},403);
      return json({code,hostUid:row.host_uid,visibility:row.visibility,maxPlayers:row.max_players,version:row.version,...state});
    }
  }
  return json({error:"Ludo route not found"},404);
}

async function handle(request, env) {
  const url = new URL(request.url);
  if (request.method === "GET" && url.pathname === "/health") {
    return json({ service: "BDM Sports wallet API", status: "online", stage: "wallet-api-ready", databaseConfigured: !!env.DB, firebaseConfigured: !!env.FIREBASE_PROJECT_ID, adminConfigured: !!env.MAIN_ADMIN_UID });
  }
  if (!env.DB) return json({ error: "Wallet database is not configured" }, 503);
  if (url.pathname.startsWith("/ludo/")) {
    const user = await authenticate(request, env);
    return handleLudo(request, env, url, user);
  }
  if (request.method === "GET" && url.pathname === "/games/history") {
    const user = await authenticate(request, env);
    const [diceRows, reelRows] = await Promise.all([
      env.DB.prepare("SELECT id, 'BINGO_DICE' AS gameKey, stake, dice_json AS resultJson, outcome, payout, created_at AS createdAt FROM game_rounds WHERE user_id = ?").bind(user.sub).all(),
      env.DB.prepare("SELECT id, '777' AS gameKey, stake, reels_json AS resultJson, outcome, payout, created_at AS createdAt FROM game_777_rounds WHERE user_id = ?").bind(user.sub).all()
    ]);
    const rounds = [...(diceRows.results || []), ...(reelRows.results || [])]
      .map(row => ({ id: row.id, gameKey: row.gameKey, stake: row.stake, outcome: row.outcome, payout: row.payout, createdAt: row.createdAt, result: JSON.parse(row.resultJson) }))
      .sort((a,b) => b.createdAt.localeCompare(a.createdAt)).slice(0,30);
    return json({ rounds });
  }
  if (request.method === "POST" && url.pathname === "/games/bingo-dice/play") {
    const user = await authenticate(request, env);
    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }
    const stake = Number(body.stake);
    const idempotencyKey = request.headers.get("idempotency-key") || "";
    if (!Number.isSafeInteger(stake) || stake < 10 || stake > 1000) return json({ error: "Stake must be a whole number from 10 to 1,000 virtual coins" }, 400);
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(idempotencyKey)) return json({ error: "A valid idempotency-key header is required" }, 400);
    const previous = await env.DB.prepare("SELECT id, user_id, stake, dice_json, outcome, payout, created_at FROM game_rounds WHERE idempotency_key = ?").bind(idempotencyKey).first();
    if (previous) {
      if (previous.user_id !== user.sub || previous.stake !== stake) return json({ error: "Idempotency key was already used for a different game round" }, 409);
      const wallet = await env.DB.prepare("SELECT balance FROM wallets WHERE user_id = ?").bind(user.sub).first();
      return json({ ok: true, replayed: true, round: { id: previous.id, stake, dice: JSON.parse(previous.dice_json), outcome: previous.outcome, payout: previous.payout, balance: wallet?.balance ?? 0, createdAt: previous.created_at } });
    }
    await env.DB.prepare("INSERT OR IGNORE INTO wallets (user_id, balance) VALUES (?, 0)").bind(user.sub).run();
    // Rejection sampling avoids the modulo bias of byte % 6 (256 is not divisible by 6).
    const secureDie = () => {
      let value = 255;
      while (value >= 252) {
        const sample = new Uint8Array(1);
        crypto.getRandomValues(sample);
        value = sample[0];
      }
      return (value % 6) + 1;
    };
    const dice = [secureDie(), secureDie(), secureDie()];
    const counts = dice.reduce((map, value) => { map[value] = (map[value] || 0) + 1; return map; }, {});
    const maxCount = Math.max(...Object.values(counts));
    const outcome = maxCount === 3 ? "TRIPLE" : maxCount === 2 ? "PAIR" : "MISS";
    const payout = outcome === "TRIPLE" ? stake * 6 : outcome === "PAIR" ? stake * 2 : 0;
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    try {
      await env.DB.prepare("INSERT INTO game_rounds (id, idempotency_key, user_id, game_key, stake, dice_json, outcome, payout, created_at) VALUES (?, ?, ?, 'BINGO_DICE', ?, ?, ?, ?, ?)")
        .bind(id, idempotencyKey, user.sub, stake, JSON.stringify(dice), outcome, payout, createdAt).run();
    } catch (error) {
      const message = String(error && error.message || error);
      if (message.includes("INSUFFICIENT_FUNDS")) return json({ error: "Not enough available virtual coins for this stake" }, 409);
      if (message.includes("UNIQUE")) return json({ error: "This game request was already processed; refresh your game history" }, 409);
      throw error;
    }
    const wallet = await env.DB.prepare("SELECT balance FROM wallets WHERE user_id = ?").bind(user.sub).first();
    return json({ ok: true, round: { id, stake, dice, outcome, payout, balance: wallet.balance, createdAt } });
  }
  if (request.method === "POST" && url.pathname === "/games/777/play") {
    const user = await authenticate(request, env);
    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }
    const stake = Number(body.stake);
    const idempotencyKey = request.headers.get("idempotency-key") || "";
    if (!Number.isSafeInteger(stake) || stake < 10 || stake > 1000) return json({ error: "Stake must be a whole number from 10 to 1,000 virtual coins" }, 400);
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(idempotencyKey)) return json({ error: "A valid idempotency-key header is required" }, 400);
    const previous = await env.DB.prepare("SELECT id,user_id,stake,reels_json,outcome,payout,created_at FROM game_777_rounds WHERE idempotency_key=?").bind(idempotencyKey).first();
    if (previous) {
      if (previous.user_id !== user.sub || previous.stake !== stake) return json({ error: "Idempotency key was already used for a different round" }, 409);
      const wallet = await env.DB.prepare("SELECT balance FROM wallets WHERE user_id=?").bind(user.sub).first();
      return json({ ok:true,replayed:true,round:{id:previous.id,stake,reels:JSON.parse(previous.reels_json),outcome:previous.outcome,payout:previous.payout,balance:wallet?.balance ?? 0,createdAt:previous.created_at} });
    }
    await env.DB.prepare("INSERT OR IGNORE INTO wallets(user_id,balance) VALUES(?,0)").bind(user.sub).run();
    const secureSymbol = () => {
      let value=255;
      while(value>=252){const sample=new Uint8Array(1);crypto.getRandomValues(sample);value=sample[0];}
      return (value%7)+1;
    };
    const reels=[secureSymbol(),secureSymbol(),secureSymbol()];
    const outcome=reels.every(v=>v===7)?"JACKPOT_777":reels[0]===reels[1]&&reels[1]===reels[2]?"TRIPLE":(reels[0]===reels[1]||reels[1]===reels[2]||reels[0]===reels[2])?"PAIR":"MISS";
    const payout=outcome==="JACKPOT_777"?stake*12:outcome==="TRIPLE"?stake*5:outcome==="PAIR"?stake*2:0;
    const id=crypto.randomUUID(),createdAt=new Date().toISOString();
    try {
      await env.DB.prepare("INSERT INTO game_777_rounds(id,idempotency_key,user_id,stake,reels_json,outcome,payout,created_at) VALUES(?,?,?,?,?,?,?,?)")
        .bind(id,idempotencyKey,user.sub,stake,JSON.stringify(reels),outcome,payout,createdAt).run();
    } catch(error) {
      const message=String(error&&error.message||error);
      if(message.includes("INSUFFICIENT_FUNDS")) return json({error:"Not enough available virtual coins for this stake"},409);
      if(message.includes("UNIQUE")) return json({error:"This round was already processed; refresh game history"},409);
      throw error;
    }
    const wallet=await env.DB.prepare("SELECT balance FROM wallets WHERE user_id=?").bind(user.sub).first();
    return json({ok:true,round:{id,stake,reels,outcome,payout,balance:wallet.balance,createdAt}});
  }
  if (request.method === "GET" && url.pathname === "/wallet") {
    const user = await authenticate(request, env);
    await env.DB.prepare("INSERT OR IGNORE INTO wallets (user_id, balance) VALUES (?, 0)").bind(user.sub).run();
    const wallet = await env.DB.prepare("SELECT balance FROM wallets WHERE user_id = ?").bind(user.sub).first();
    const tx = await env.DB.prepare("SELECT id, type, from_user_id, to_user_id, amount, created_at FROM wallet_transactions WHERE from_user_id = ? OR to_user_id = ? ORDER BY created_at DESC LIMIT 50").bind(user.sub, user.sub).all();
    const isMainAdmin = !!env.MAIN_ADMIN_UID && user.sub === env.MAIN_ADMIN_UID;
    const adminCredits = isMainAdmin
      ? await env.DB.prepare("SELECT id, amount, created_at FROM admin_wallet_credits WHERE admin_uid = ? ORDER BY created_at DESC LIMIT 50").bind(user.sub).all()
      : { results: [] };
    return json({ balance: wallet.balance, transactions: tx.results || [], adminCredits: adminCredits.results || [], isMainAdmin });
  }
  if (request.method === "POST" && url.pathname === "/admin/initialize-wallet") {
    const user = await authenticate(request, env);
    if (!env.MAIN_ADMIN_UID || user.sub !== env.MAIN_ADMIN_UID) return json({ error: "Only the Main Admin can initialize this wallet" }, 403);
    const configuredAmount = Number(env.ADMIN_WALLET_SEED_AMOUNT);
    if (!Number.isSafeInteger(configuredAmount) || configuredAmount < 1 || configuredAmount > 100000000) return json({ error: "One-time wallet initialization amount is not configured" }, 503);
    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }
    const amount = Number(body.amount);
    const requestId = typeof body.requestId === "string" ? body.requestId : "";
    if (amount !== configuredAmount) return json({ error: "Amount does not match the owner-approved initialization amount" }, 400);
    if (!/^[A-Za-z0-9_-]{16,80}$/.test(requestId)) return json({ error: "A valid unique requestId is required" }, 400);
    const existing = await env.DB.prepare("SELECT initialization_id, amount, applied_at FROM admin_wallet_initializations WHERE admin_uid = ?").bind(user.sub).first();
    if (existing) {
      if (existing.initialization_id === requestId && existing.amount === amount && existing.applied_at) return json({ ok: true, alreadyApplied: true, amount, appliedAt: existing.applied_at });
      return json({ error: "Main Admin wallet has already been initialized; no additional coins were added" }, 409);
    }
    const now = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare("INSERT OR IGNORE INTO wallets (user_id, balance) VALUES (?, 0)").bind(user.sub),
      env.DB.prepare("INSERT OR IGNORE INTO admin_wallet_initializations (admin_uid, initialization_id, amount, created_by, created_at, applied_at) VALUES (?, ?, ?, ?, ?, NULL)").bind(user.sub, requestId, amount, user.sub, now),
      env.DB.prepare("UPDATE wallets SET balance = balance + ? WHERE user_id = ? AND EXISTS (SELECT 1 FROM admin_wallet_initializations WHERE admin_uid = ? AND initialization_id = ? AND amount = ? AND applied_at IS NULL)").bind(amount, user.sub, user.sub, requestId, amount),
      env.DB.prepare("UPDATE admin_wallet_initializations SET applied_at = ? WHERE admin_uid = ? AND initialization_id = ? AND applied_at IS NULL").bind(now, user.sub, requestId)
    ]);
    const result = await env.DB.prepare("SELECT initialization_id, amount, applied_at FROM admin_wallet_initializations WHERE admin_uid = ?").bind(user.sub).first();
    if (!result || result.initialization_id !== requestId || !result.applied_at) return json({ error: "Initialization was not applied; check the wallet audit record" }, 409);
    return json({ ok: true, amount: result.amount, appliedAt: result.applied_at });
  }
  if (request.method === "POST" && url.pathname === "/admin/wallet/credit") {
    const user = await authenticate(request, env);
    if (!env.MAIN_ADMIN_UID || user.sub !== env.MAIN_ADMIN_UID) return json({ error: "Only the Main Admin can increase the admin wallet" }, 403);
    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }
    const amount = Number(body.amount);
    const idempotencyKey = request.headers.get("idempotency-key") || "";
    if (!Number.isSafeInteger(amount) || amount < 1) return json({ error: "Enter a positive whole coin amount within the supported integer range" }, 400);
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(idempotencyKey)) return json({ error: "A valid idempotency-key header is required" }, 400);
    const previous = await env.DB.prepare("SELECT id, amount FROM admin_wallet_credits WHERE idempotency_key = ?").bind(idempotencyKey).first();
    if (previous) {
      if (previous.amount !== amount) return json({ error: "Idempotency key was already used for a different amount" }, 409);
      const wallet = await env.DB.prepare("SELECT balance FROM wallets WHERE user_id = ?").bind(user.sub).first();
      return json({ ok: true, transactionId: previous.id, amount, balance: wallet?.balance ?? 0, replayed: true });
    }
    await env.DB.prepare("INSERT OR IGNORE INTO wallets (user_id, balance) VALUES (?, 0)").bind(user.sub).run();
    const id = crypto.randomUUID();
    try {
      await env.DB.prepare("INSERT INTO admin_wallet_credits (id, idempotency_key, admin_uid, amount, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(id, idempotencyKey, user.sub, amount, user.sub, new Date().toISOString()).run();
    } catch (error) {
      return json({ error: "Admin wallet credit was rejected; no coins were added" }, 409);
    }
    const wallet = await env.DB.prepare("SELECT balance FROM wallets WHERE user_id = ?").bind(user.sub).first();
    return json({ ok: true, transactionId: id, amount, balance: wallet.balance });
  }
  if (request.method === "GET" && url.pathname === "/referrals") {
    const user = await authenticate(request, env);
    const code = await env.DB.prepare("SELECT referral_code FROM referral_profiles WHERE user_id = ?").bind(user.sub).first();
    if (!code) {
      const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      let created = null;
      for (let attempt = 0; attempt < 5 && !created; attempt++) {
        const bytes = crypto.getRandomValues(new Uint8Array(8));
        const referralCode = Array.from(bytes, b => alphabet[b % alphabet.length]).join("");
        await env.DB.prepare("INSERT OR IGNORE INTO referral_profiles (user_id, referral_code, created_at) VALUES (?, ?, ?)").bind(user.sub, referralCode, new Date().toISOString()).run();
        created = await env.DB.prepare("SELECT referral_code FROM referral_profiles WHERE user_id = ?").bind(user.sub).first();
      }
      if (!created) return json({ error: "Could not create referral code" }, 503);
      const settings = await env.DB.prepare("SELECT player_referral_enabled, bonus_enabled, bonus_amount FROM referral_settings WHERE id = 1").first();
      const count = await env.DB.prepare("SELECT COUNT(*) AS total FROM referrals WHERE referrer_uid = ?").bind(user.sub).first();
      return json({ referralCode: created.referral_code, successfulReferrals: count.total || 0, playerReferralEnabled: user.sub === env.MAIN_ADMIN_UID || !!settings?.player_referral_enabled, bonusEnabled: !!settings?.bonus_enabled, bonusAmount: settings?.bonus_amount || 0, isMainAdmin: user.sub === env.MAIN_ADMIN_UID });
    }
    const settings = await env.DB.prepare("SELECT player_referral_enabled, bonus_enabled, bonus_amount FROM referral_settings WHERE id = 1").first();
    const count = await env.DB.prepare("SELECT COUNT(*) AS total FROM referrals WHERE referrer_uid = ?").bind(user.sub).first();
    return json({ referralCode: code.referral_code, successfulReferrals: count.total, playerReferralEnabled: !!settings?.player_referral_enabled || user.sub === env.MAIN_ADMIN_UID, bonusEnabled: !!settings?.bonus_enabled, bonusAmount: settings?.bonus_amount || 0, isMainAdmin: user.sub === env.MAIN_ADMIN_UID });
  }
  if (request.method === "POST" && url.pathname === "/referrals/claim") {
    const user = await authenticate(request, env);
    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }
    const code = typeof body.referralCode === "string" ? body.referralCode.trim().toUpperCase() : "";
    if (!/^[A-HJ-NP-Z2-9]{8}$/.test(code)) return json({ error: "Enter a valid referral code" }, 400);
    const settings = await env.DB.prepare("SELECT player_referral_enabled, bonus_enabled, bonus_amount FROM referral_settings WHERE id = 1").first();
    const inviter = await env.DB.prepare("SELECT user_id FROM referral_profiles WHERE referral_code = ?").bind(code).first();
    if (!inviter) return json({ error: "Referral code not found" }, 404);
    if (inviter.user_id === user.sub) return json({ error: "You cannot use your own referral code" }, 400);
    if (inviter.user_id !== env.MAIN_ADMIN_UID && !settings?.player_referral_enabled) return json({ error: "Player referrals are currently disabled" }, 403);
    await env.DB.prepare("INSERT OR IGNORE INTO wallets (user_id, balance) VALUES (?, 0)").bind(user.sub).run();
    const prior = await env.DB.prepare("SELECT id FROM referrals WHERE referred_uid = ?").bind(user.sub).first();
    if (prior) return json({ error: "This account has already used a referral code" }, 409);
    if (user.email_verified !== true) return json({ error: "Verify your email address before claiming a referral" }, 403);
    const bonus = settings?.bonus_enabled && inviter.user_id !== env.MAIN_ADMIN_UID ? Number(settings.bonus_amount) : 0;
    const referralId = crypto.randomUUID();
    const now = new Date().toISOString();
    let bonusTransactionId = null;
    try {
      if (bonus > 0) {
        if (!env.MAIN_ADMIN_UID) return json({ error: "Main Admin is not configured" }, 503);
        await env.DB.batch([
          env.DB.prepare("INSERT OR IGNORE INTO wallets (user_id, balance) VALUES (?, 0)").bind(env.MAIN_ADMIN_UID),
          env.DB.prepare("INSERT OR IGNORE INTO wallets (user_id, balance) VALUES (?, 0)").bind(inviter.user_id)
        ]);
        bonusTransactionId = crypto.randomUUID();
        await env.DB.batch([
          env.DB.prepare("INSERT INTO referrals (id, referrer_uid, referred_uid, referral_code, status, bonus_amount, bonus_transaction_id, created_at) VALUES (?, ?, ?, ?, 'SUCCESS', ?, ?, ?)").bind(referralId, inviter.user_id, user.sub, code, bonus, bonusTransactionId, now),
          env.DB.prepare("INSERT INTO wallet_transactions (id, idempotency_key, type, from_user_id, to_user_id, amount, created_by, created_at) VALUES (?, ?, 'REFERRAL_BONUS', ?, ?, ?, ?, ?)").bind(bonusTransactionId, "ref_bonus_" + referralId, env.MAIN_ADMIN_UID, inviter.user_id, bonus, env.MAIN_ADMIN_UID, now)
        ]);
      } else {
        await env.DB.prepare("INSERT INTO referrals (id, referrer_uid, referred_uid, referral_code, status, bonus_amount, bonus_transaction_id, created_at) VALUES (?, ?, ?, ?, 'SUCCESS', 0, NULL, ?)").bind(referralId, inviter.user_id, user.sub, code, now).run();
      }
    } catch (error) {
      const message = String(error && error.message || error);
      if (message.includes("INSUFFICIENT_FUNDS")) return json({ error: "Referral recorded only when Main Admin has enough coins; ask Admin to check the bonus wallet" }, 409);
      if (message.includes("UNIQUE")) return json({ error: "This account has already used a referral code" }, 409);
      throw error;
    }
    return json({ ok: true, referralId, bonusAmount: bonus, bonusPaid: bonus > 0 });
  }
  if (request.method === "GET" && url.pathname === "/admin/referral-settings") {
    const user = await authenticate(request, env);
    if (!env.MAIN_ADMIN_UID || user.sub !== env.MAIN_ADMIN_UID) return json({ error: "Only the Main Admin can view referral settings" }, 403);
    const settings = await env.DB.prepare("SELECT player_referral_enabled, bonus_enabled, bonus_amount FROM referral_settings WHERE id = 1").first();
    const total = await env.DB.prepare("SELECT COUNT(*) AS total FROM referrals").first();
    const history = await env.DB.prepare("SELECT id, referrer_uid, referred_uid, bonus_amount, bonus_transaction_id, created_at FROM referrals ORDER BY created_at DESC LIMIT 50").all();
    return json({ playerReferralEnabled: !!settings?.player_referral_enabled, bonusEnabled: !!settings?.bonus_enabled, bonusAmount: settings?.bonus_amount || 0, totalSuccessfulReferrals: total.total, history: history.results || [] });
  }
  if (request.method === "POST" && url.pathname === "/admin/referral-settings") {
    const user = await authenticate(request, env);
    if (!env.MAIN_ADMIN_UID || user.sub !== env.MAIN_ADMIN_UID) return json({ error: "Only the Main Admin can change referral settings" }, 403);
    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }
    const playerEnabled = body.playerReferralEnabled === true ? 1 : body.playerReferralEnabled === false ? 0 : null;
    const bonusEnabled = body.bonusEnabled === true ? 1 : body.bonusEnabled === false ? 0 : null;
    const amount = Number(body.bonusAmount);
    if (playerEnabled === null || bonusEnabled === null || !Number.isSafeInteger(amount) || amount < 0 || amount > 1000000 || (bonusEnabled && amount < 1)) return json({ error: "Provide both ON/OFF settings and a valid bonus amount" }, 400);
    await env.DB.prepare("UPDATE referral_settings SET player_referral_enabled = ?, bonus_enabled = ?, bonus_amount = ?, updated_by = ?, updated_at = ? WHERE id = 1").bind(playerEnabled, bonusEnabled, amount, user.sub, new Date().toISOString()).run();
    return json({ ok: true, playerReferralEnabled: !!playerEnabled, bonusEnabled: !!bonusEnabled, bonusAmount: amount });
  }
  if (request.method === "POST" && url.pathname === "/admin/transfer") {
    const user = await authenticate(request, env);
    if (!env.MAIN_ADMIN_UID || user.sub !== env.MAIN_ADMIN_UID) return json({ error: "Only the Main Admin can transfer coins" }, 403);
    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }
    const target = typeof body.userId === "string" ? body.userId.trim() : "";
    const amount = Number(body.amount);
    const idempotencyKey = request.headers.get("idempotency-key") || "";
    if (!target || target === user.sub) return json({ error: "A different player userId is required" }, 400);
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > 100000000) return json({ error: "Amount must be a whole number between 1 and 100,000,000" }, 400);
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(idempotencyKey)) return json({ error: "A valid idempotency-key header is required" }, 400);
    const previous = await env.DB.prepare("SELECT id, from_user_id, to_user_id, amount FROM wallet_transactions WHERE idempotency_key = ?").bind(idempotencyKey).first();
    if (previous) {
      if (previous.from_user_id !== user.sub || previous.to_user_id !== target || previous.amount !== amount) return json({ error: "Idempotency key was already used for a different transfer" }, 409);
      return json({ ok: true, transactionId: previous.id, replayed: true });
    }
    await env.DB.prepare("INSERT OR IGNORE INTO wallets (user_id, balance) VALUES (?, 0)").bind(target).run();
    const id = crypto.randomUUID();
    try {
      await env.DB.prepare("INSERT INTO wallet_transactions (id, idempotency_key, type, from_user_id, to_user_id, amount, created_by, created_at) VALUES (?, ?, 'ADMIN_TRANSFER', ?, ?, ?, ?, ?)")
        .bind(id, idempotencyKey, user.sub, target, amount, user.sub, new Date().toISOString()).run();
    } catch (error) {
      const message = String(error && error.message || error);
      if (message.includes("INSUFFICIENT_FUNDS")) return json({ error: "Main Admin wallet has insufficient coins" }, 409);
      return json({ error: "Transfer was rejected; no coins were transferred" }, 409);
    }
    return json({ ok: true, transactionId: id, amount, toUserId: target });
  }

  if (request.method === "GET" && url.pathname === "/live-broadcasts") {
    const rows = await env.DB.prepare("SELECT id, title, category, source_name AS sourceName, source_url AS sourceUrl, notes FROM live_broadcasts WHERE review_status = 'VERIFIED' AND is_published = 1 AND is_active = 1 ORDER BY category, title").all();
    return json({ items: rows.results || [] });
  }
  if (url.pathname === "/admin/live-broadcasts" && request.method === "GET") {
    const user = await authenticate(request, env);
    if (!env.MAIN_ADMIN_UID || user.sub !== env.MAIN_ADMIN_UID) return json({ error: "Only the Main Admin can manage live broadcasts" }, 403);
    const rows = await env.DB.prepare("SELECT id, title, category, source_name AS sourceName, source_url AS sourceUrl, notes, review_status AS reviewStatus, is_published AS isPublished, is_active AS isActive, created_at AS createdAt, updated_at AS updatedAt FROM live_broadcasts ORDER BY updated_at DESC").all();
    const audit = await env.DB.prepare("SELECT id, broadcast_id AS broadcastId, action, actor_uid AS actorUid, before_state AS beforeState, after_state AS afterState, created_at AS createdAt FROM live_broadcast_audit ORDER BY created_at DESC LIMIT 100").all();
    return json({ items: rows.results || [], audit: audit.results || [] });
  }
  if (url.pathname === "/admin/live-broadcasts" && request.method === "POST") {
    const user = await authenticate(request, env);
    if (!env.MAIN_ADMIN_UID || user.sub !== env.MAIN_ADMIN_UID) return json({ error: "Only the Main Admin can manage live broadcasts" }, 403);
    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }
    const title = typeof body.title === "string" ? body.title.trim() : "";
    const category = typeof body.category === "string" ? body.category.toUpperCase() : "";
    const sourceName = typeof body.sourceName === "string" ? body.sourceName.trim() : "";
    const sourceUrl = typeof body.sourceUrl === "string" ? body.sourceUrl.trim() : "";
    const notes = typeof body.notes === "string" ? body.notes.trim().slice(0, 1000) : "";
    let parsed;
    try { parsed = new URL(sourceUrl); } catch { return json({ error: "Enter a valid official HTTPS broadcaster URL" }, 400); }
    if (title.length < 2 || title.length > 120 || sourceName.length < 2 || sourceName.length > 120 || !["CRICKET","FOOTBALL","OTHER"].includes(category) || parsed.protocol !== "https:") return json({ error: "Title, category, broadcaster and an HTTPS official URL are required" }, 400);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const state = { id, title, category, sourceName, sourceUrl, notes, reviewStatus: "PENDING", isPublished: false, isActive: true };
    await env.DB.batch([
      env.DB.prepare("INSERT INTO live_broadcasts (id,title,category,source_name,source_url,notes,review_status,is_published,is_active,created_by,updated_by,created_at,updated_at) VALUES (?,?,?,?,?,?,'PENDING',0,1,?,?,?,?)").bind(id,title,category,sourceName,sourceUrl,notes,user.sub,user.sub,now,now),
      env.DB.prepare("INSERT INTO live_broadcast_audit (id,broadcast_id,action,actor_uid,before_state,after_state,created_at) VALUES (?,?, 'CREATED', ?, NULL, ?, ?)").bind(crypto.randomUUID(),id,user.sub,JSON.stringify(state),now)
    ]);
    return json({ ok: true, item: state }, 201);
  }
  if (url.pathname.startsWith("/admin/live-broadcasts/") && url.pathname.endsWith("/review") && request.method === "POST") {
    const user = await authenticate(request, env);
    if (!env.MAIN_ADMIN_UID || user.sub !== env.MAIN_ADMIN_UID) return json({ error: "Only the Main Admin can review live broadcasts" }, 403);
    const id = decodeURIComponent(url.pathname.slice("/admin/live-broadcasts/".length, -"/review".length));
    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }
    const reviewStatus = typeof body.reviewStatus === "string" ? body.reviewStatus.toUpperCase() : "";
    if (!["VERIFIED","REJECTED","PENDING"].includes(reviewStatus)) return json({ error: "Invalid review status" }, 400);
    const current = await env.DB.prepare("SELECT id,title,category,source_name AS sourceName,source_url AS sourceUrl,notes,review_status AS reviewStatus,is_published AS isPublished,is_active AS isActive FROM live_broadcasts WHERE id = ?").bind(id).first();
    if (!current) return json({ error: "Broadcast not found" }, 404);
    const next = { ...current, reviewStatus, isPublished: reviewStatus === "VERIFIED" ? !!current.isPublished : false };
    const now = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare("UPDATE live_broadcasts SET review_status=?, is_published=?, updated_by=?, updated_at=? WHERE id=?").bind(reviewStatus,next.isPublished?1:0,user.sub,now,id),
      env.DB.prepare("INSERT INTO live_broadcast_audit (id,broadcast_id,action,actor_uid,before_state,after_state,created_at) VALUES (?,?,?,?,?,?,?)").bind(crypto.randomUUID(),id,"REVIEWED",user.sub,JSON.stringify(current),JSON.stringify(next),now)
    ]);
    return json({ ok:true, item:next });
  }
  if (url.pathname.startsWith("/admin/live-broadcasts/") && url.pathname.endsWith("/publish") && request.method === "POST") {
    const user = await authenticate(request, env);
    if (!env.MAIN_ADMIN_UID || user.sub !== env.MAIN_ADMIN_UID) return json({ error: "Only the Main Admin can publish live broadcasts" }, 403);
    const id = decodeURIComponent(url.pathname.slice("/admin/live-broadcasts/".length, -"/publish".length));
    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }
    if (typeof body.published !== "boolean" || (body.active !== undefined && typeof body.active !== "boolean")) return json({ error: "published and optional active must be boolean" }, 400);
    const current = await env.DB.prepare("SELECT id,title,category,source_name AS sourceName,source_url AS sourceUrl,notes,review_status AS reviewStatus,is_published AS isPublished,is_active AS isActive FROM live_broadcasts WHERE id = ?").bind(id).first();
    if (!current) return json({ error: "Broadcast not found" }, 404);
    if (body.published && current.reviewStatus !== "VERIFIED") return json({ error: "Verify the official source and rights before publishing" }, 409);
    const active = body.active === undefined ? !!current.isActive : body.active;
    const next = { ...current, isPublished: body.published, isActive: active };
    const now = new Date().toISOString();
    const action = body.published ? "PUBLISHED" : (!active ? "DISABLED" : "UNPUBLISHED");
    await env.DB.batch([
      env.DB.prepare("UPDATE live_broadcasts SET is_published=?, is_active=?, updated_by=?, updated_at=? WHERE id=?").bind(body.published?1:0,active?1:0,user.sub,now,id),
      env.DB.prepare("INSERT INTO live_broadcast_audit (id,broadcast_id,action,actor_uid,before_state,after_state,created_at) VALUES (?,?,?,?,?,?,?)").bind(crypto.randomUUID(),id,action,user.sub,JSON.stringify(current),JSON.stringify(next),now)
    ]);
    return json({ ok:true, item:next });
  }
  return json({ error: "Not found" }, 404);
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
    try { return await handle(request, env); }
    catch (error) {
      const message = String(error && error.message || "Request failed");
      const status = message === "Sign in is required" || message.includes("token") || message.includes("Token") ? 401 : 500;
      return json({ error: message }, status);
    }
  }
};
