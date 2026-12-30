const corsHeaders = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "authorization, content-type, idempotency-key, x-wallet-seed-secret",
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
  if (!claims.sub || claims.sub !== claims.user_id && claims.user_id) throw new Error("Invalid subject");
  if (!claims.exp || claims.exp <= now || !claims.iat || claims.iat > now + 60) throw new Error("Expired token");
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

async function handle(request, env) {
  const url = new URL(request.url);
  if (request.method === "GET" && url.pathname === "/health") {
    return json({ service: "BDM Sports wallet API", status: "online", stage: "wallet-api-ready", databaseConfigured: !!env.DB, firebaseConfigured: !!env.FIREBASE_PROJECT_ID, adminConfigured: !!env.MAIN_ADMIN_UID });
  }
  if (!env.DB) return json({ error: "Wallet database is not configured" }, 503);
  if (request.method === "GET" && url.pathname === "/wallet") {
    const user = await authenticate(request, env);
    await env.DB.prepare("INSERT OR IGNORE INTO wallets (user_id, balance) VALUES (?, 0)").bind(user.sub).run();
    const wallet = await env.DB.prepare("SELECT balance FROM wallets WHERE user_id = ?").bind(user.sub).first();
    const tx = await env.DB.prepare("SELECT id, type, from_user_id, to_user_id, amount, created_at FROM wallet_transactions WHERE from_user_id = ? OR to_user_id = ? ORDER BY created_at DESC LIMIT 50").bind(user.sub, user.sub).all();
    return json({ balance: wallet.balance, transactions: tx.results || [], isMainAdmin: !!env.MAIN_ADMIN_UID && user.sub === env.MAIN_ADMIN_UID });
  }
  if (request.method === "POST" && url.pathname === "/admin/initialize-wallet") {
    const user = await authenticate(request, env);
    if (!env.MAIN_ADMIN_UID || user.sub !== env.MAIN_ADMIN_UID) return json({ error: "Only the Main Admin can initialize this wallet" }, 403);
    if (!env.ADMIN_WALLET_SEED_SECRET) return json({ error: "One-time wallet initialization is not configured" }, 503);
    const suppliedSecret = request.headers.get("x-wallet-seed-secret") || "";
    if (suppliedSecret.length !== env.ADMIN_WALLET_SEED_SECRET.length || suppliedSecret !== env.ADMIN_WALLET_SEED_SECRET) return json({ error: "Invalid initialization authorization" }, 403);
    let body;
    try { body = await request.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }
    const amount = Number(body.amount);
    const requestId = typeof body.requestId === "string" ? body.requestId : "";
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > 100000000) return json({ error: "Amount must be a whole number between 1 and 100,000,000" }, 400);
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
