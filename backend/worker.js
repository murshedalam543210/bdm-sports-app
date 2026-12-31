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

async function handle(request, env) {
  const url = new URL(request.url);
  if (request.method === "GET" && url.pathname === "/health") {
    return json({ service: "BDM Sports wallet API", status: "online", stage: "wallet-api-ready", databaseConfigured: !!env.DB, firebaseConfigured: !!env.FIREBASE_PROJECT_ID, adminConfigured: !!env.MAIN_ADMIN_UID });
  }
  if (!env.DB) return json({ error: "Wallet database is not configured" }, 503);
  if (request.method === "GET" && (url.pathname === "/wallet/statement" || url.pathname === "/admin/wallet/statement")) {
    const user = await authenticate(request, env);
    const adminView = url.pathname === "/admin/wallet/statement";
    if (adminView && (!env.MAIN_ADMIN_UID || user.sub !== env.MAIN_ADMIN_UID)) return json({ error: "Only Main Admin can view all player statements" }, 403);
    const params = url.searchParams;
    const walletType = params.get("walletType") || "";
    const playerId = params.get("playerId") || "";
    const txType = params.get("type") || "";
    const from = params.get("from") || "";
    const to = params.get("to") || "";
    const limit = Math.min(100, Math.max(1, Number(params.get("limit") || 50)));
    const offset = Math.max(0, Number(params.get("offset") || 0));
    if (walletType && !["GOLDEN","GIFT","REFERRAL"].includes(walletType)) return json({error:"Invalid walletType"},400);
    if (txType && !["ADMIN_TRANSFER","REFERRAL_BONUS","EXCHANGE_DEPOSIT","EXCHANGE_PAYOUT","GAME_STAKE","GAME_WIN","ADMIN_CREDIT"].includes(txType)) return json({error:"Invalid transaction type"},400);
    if (!Number.isSafeInteger(limit) || !Number.isSafeInteger(offset) || offset > 1000000) return json({error:"Invalid pagination"},400);
    const where = [];
    const binds = [];
    if (adminView) {
      if (playerId) { where.push("(from_user_id=? OR to_user_id=?)"); binds.push(playerId,playerId); }
    } else {
      where.push("(from_user_id=? OR to_user_id=?)"); binds.push(user.sub,user.sub);
    }
    if (walletType) { where.push("(from_wallet_type=? OR to_wallet_type=?)"); binds.push(walletType,walletType); }
    if (txType) { where.push("type=?"); binds.push(txType); }
    if (from) { where.push("created_at>=?"); binds.push(from); }
    if (to) { where.push("created_at<=?"); binds.push(to); }
    const clause = where.length ? " WHERE " + where.join(" AND ") : "";
    const rows = await env.DB.prepare("SELECT id,type,from_user_id,from_wallet_type,to_user_id,to_wallet_type,amount,created_by,created_at FROM coin_wallet_transactions" + clause + " ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?").bind(...binds,limit,offset).all();
    const count = await env.DB.prepare("SELECT COUNT(*) AS total FROM coin_wallet_transactions" + clause).bind(...binds).first();
    const totals = await env.DB.prepare("SELECT COALESCE(from_wallet_type,to_wallet_type) AS wallet_type, SUM(CASE WHEN " + (adminView ? "to_user_id=?" : "to_user_id=?") + " THEN amount ELSE 0 END) AS incoming, SUM(CASE WHEN from_user_id=? THEN amount ELSE 0 END) AS outgoing, COUNT(*) AS entries FROM coin_wallet_transactions" + clause + " GROUP BY COALESCE(from_wallet_type,to_wallet_type)").bind(user.sub,user.sub,...binds).all();
    return json({items:rows.results||[],total:count?.total||0,limit,offset,totals:totals.results||[],scope:adminView?"ALL_PLAYERS":"OWN_ACCOUNT"});
  }
  if (request.method === "GET" && url.pathname === "/wallet") {
    const user = await authenticate(request, env);
    await env.DB.batch(["GOLDEN","GIFT","REFERRAL"].map(type => env.DB.prepare("INSERT OR IGNORE INTO player_coin_wallets (user_id,wallet_type,balance) VALUES (?,?,0)").bind(user.sub,type)));
    const rows = await env.DB.prepare("SELECT wallet_type,balance FROM player_coin_wallets WHERE user_id = ?").bind(user.sub).all();
    const controls = await env.DB.prepare("SELECT golden_enabled,gift_enabled,referral_enabled,gift_game_enabled FROM wallet_controls WHERE id=1").first();
    const tx = await env.DB.prepare("SELECT id,type,from_user_id,from_wallet_type,to_user_id,to_wallet_type,amount,created_at FROM coin_wallet_transactions WHERE from_user_id=? OR to_user_id=? ORDER BY created_at DESC LIMIT 50").bind(user.sub,user.sub).all();
    const isMainAdmin = !!env.MAIN_ADMIN_UID && user.sub === env.MAIN_ADMIN_UID;
    const adminCredits = isMainAdmin ? await env.DB.prepare("SELECT id,amount,created_at FROM admin_wallet_credits WHERE admin_uid=? ORDER BY created_at DESC LIMIT 50").bind(user.sub).all() : {results:[]};
    const balances = Object.fromEntries((rows.results||[]).map(row => [row.wallet_type,row.balance]));
    return json({balance:balances.GOLDEN||0,balances,controls:{goldenEnabled:!!controls?.golden_enabled,giftEnabled:!!controls?.gift_enabled,referralEnabled:!!controls?.referral_enabled,giftGameEnabled:!!controls?.gift_game_enabled},transactions:tx.results||[],adminCredits:adminCredits.results||[],isMainAdmin});
  }
  if (request.method === "GET" && url.pathname === "/admin/wallet-controls") {
    const user=await authenticate(request,env);
    if(user.sub!==env.MAIN_ADMIN_UID) return json({error:"Only Main Admin can view wallet controls"},403);
    const c=await env.DB.prepare("SELECT golden_enabled,gift_enabled,referral_enabled,gift_game_enabled FROM wallet_controls WHERE id=1").first();
    const exchanges=await env.DB.prepare("SELECT source_wallet_type,enabled,source_amount,target_wallet_type,target_amount FROM wallet_exchange_settings ORDER BY source_wallet_type").all();
    return json({controls:{goldenEnabled:!!c.golden_enabled,giftEnabled:!!c.gift_enabled,referralEnabled:!!c.referral_enabled,giftGameEnabled:!!c.gift_game_enabled},exchanges:exchanges.results||[]});
  }
  if (request.method === "POST" && url.pathname === "/admin/wallet-controls") {
    const user=await authenticate(request,env);
    if(user.sub!==env.MAIN_ADMIN_UID) return json({error:"Only Main Admin can change wallet controls"},403);
    let b; try{b=await request.json();}catch{return json({error:"Invalid JSON body"},400);}
    for(const k of ["goldenEnabled","giftEnabled","referralEnabled","giftGameEnabled"]) if(typeof b[k]!=="boolean") return json({error:"All four wallet switches must be boolean"},400);
    const before=await env.DB.prepare("SELECT golden_enabled,gift_enabled,referral_enabled,gift_game_enabled FROM wallet_controls WHERE id=1").first();
    const now=new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare("UPDATE wallet_controls SET golden_enabled=?,gift_enabled=?,referral_enabled=?,gift_game_enabled=?,updated_by=?,updated_at=? WHERE id=1").bind(+b.goldenEnabled,+b.giftEnabled,+b.referralEnabled,+b.giftGameEnabled,user.sub,now),
      env.DB.prepare("INSERT INTO wallet_control_audit (id,actor_uid,action,before_state,after_state,created_at) VALUES (?,?,?,?,?,?)").bind(crypto.randomUUID(),user.sub,"WALLET_SWITCHES",JSON.stringify(before),JSON.stringify(b),now)
    ]);
    return json({ok:true,controls:b});
  }
  if (request.method === "POST" && url.pathname === "/admin/wallet-exchange-settings") {
    const user=await authenticate(request,env);
    if(user.sub!==env.MAIN_ADMIN_UID) return json({error:"Only Main Admin can change exchange rates"},403);
    let b; try{b=await request.json();}catch{return json({error:"Invalid JSON body"},400);}
    if(!["GIFT","REFERRAL"].includes(b.sourceWalletType)||typeof b.enabled!=="boolean"||!["GOLDEN","GIFT"].includes(b.targetWalletType)||!Number.isSafeInteger(Number(b.sourceAmount))||Number(b.sourceAmount)<1||!Number.isSafeInteger(Number(b.targetAmount))||Number(b.targetAmount)<1) return json({error:"Invalid exchange settings"},400);
    if(b.sourceWalletType==="GIFT"&&b.targetWalletType==="GIFT") return json({error:"Gift Coins cannot be exchanged back into Gift Coins"},400);
    const before=await env.DB.prepare("SELECT enabled,source_amount,target_wallet_type,target_amount FROM wallet_exchange_settings WHERE source_wallet_type=?").bind(b.sourceWalletType).first();
    if(!before) return json({error:"Exchange setting was not found"},404);
    const now=new Date().toISOString();
    const after={enabled:b.enabled,sourceAmount:Number(b.sourceAmount),targetWalletType:b.targetWalletType,targetAmount:Number(b.targetAmount)};
    await env.DB.batch([
      env.DB.prepare("UPDATE wallet_exchange_settings SET enabled=?,source_amount=?,target_wallet_type=?,target_amount=?,updated_by=?,updated_at=? WHERE source_wallet_type=?").bind(+b.enabled,after.sourceAmount,b.targetWalletType,after.targetAmount,user.sub,now,b.sourceWalletType),
      env.DB.prepare("INSERT INTO wallet_control_audit (id,actor_uid,action,before_state,after_state,created_at) VALUES (?,?,?,?,?,?)").bind(crypto.randomUUID(),user.sub,"WALLET_EXCHANGE_SETTINGS_"+b.sourceWalletType,JSON.stringify(before),JSON.stringify(after),now)
    ]);
    return json({ok:true,settings:after});
  }
  if (request.method === "POST" && url.pathname === "/wallet/exchange-requests") {
    const user=await authenticate(request,env);
    let b; try{b=await request.json();}catch{return json({error:"Invalid JSON body"},400);}
    const source=b.sourceWalletType, amount=Number(b.amount), key=request.headers.get("idempotency-key")||"";
    if(!["GIFT","REFERRAL"].includes(source)||!Number.isSafeInteger(amount)||amount<1||!/^[A-Za-z0-9_-]{8,128}$/.test(key)) return json({error:"Provide a valid wallet type, whole amount and idempotency key"},400);
    const prior=await env.DB.prepare("SELECT id,status FROM wallet_exchange_requests WHERE idempotency_key=?").bind(key).first();
    if(prior) return json({ok:true,requestId:prior.id,status:prior.status,replayed:true});
    const c=await env.DB.prepare("SELECT golden_enabled,gift_enabled,referral_enabled FROM wallet_controls WHERE id=1").first();
    const setting=await env.DB.prepare("SELECT enabled,source_amount,target_wallet_type,target_amount FROM wallet_exchange_settings WHERE source_wallet_type=?").bind(source).first();
    if(source==="GIFT"&&!c.gift_enabled||source==="REFERRAL"&&!c.referral_enabled) return json({error:"This wallet is currently disabled"},409);
    if(!setting?.enabled) return json({error:"Exchange is currently disabled by Main Admin"},409);
    const target=setting.target_wallet_type;
    if(target==="GOLDEN"&&!c.golden_enabled||target==="GIFT"&&!c.gift_enabled) return json({error:"The selected receiving wallet is disabled"},409);
    if(amount%setting.source_amount!==0) return json({error:"Amount must match a whole multiple of the current exchange unit"},400);
    const targetAmount=amount/setting.source_amount*setting.target_amount;
    if(!Number.isSafeInteger(targetAmount)||targetAmount<1) return json({error:"Exchange amount is out of range"},400);
    await env.DB.batch(["GOLDEN","GIFT","REFERRAL"].map(type=>env.DB.prepare("INSERT OR IGNORE INTO player_coin_wallets (user_id,wallet_type,balance) VALUES (?,?,0)").bind(user.sub,type)));
    await env.DB.batch(["GOLDEN","GIFT","REFERRAL"].map(type=>env.DB.prepare("INSERT OR IGNORE INTO player_coin_wallets (user_id,wallet_type,balance) VALUES (?,?,0)").bind(env.MAIN_ADMIN_UID,type)));
    const id=crypto.randomUUID(), depositId=crypto.randomUUID(), now=new Date().toISOString();
    try {
      await env.DB.batch([
        env.DB.prepare("INSERT INTO coin_wallet_transactions (id,idempotency_key,type,from_user_id,from_wallet_type,to_user_id,to_wallet_type,amount,created_by,created_at) VALUES (?,?, 'EXCHANGE_DEPOSIT',?,?,?,?,?,?,?)").bind(depositId,"exchange_deposit_"+id,""+user.sub,source,env.MAIN_ADMIN_UID,source,amount,user.sub,now),
        env.DB.prepare("INSERT INTO wallet_exchange_requests (id,idempotency_key,user_id,source_wallet_type,source_amount,target_wallet_type,target_amount,status,deposit_transaction_id,created_at) VALUES (?,?,?,?,?,?,?,'PENDING',?,?)").bind(id,key,user.sub,source,amount,target,targetAmount,depositId,now)
      ]);
    } catch(e){const m=String(e?.message||e);return json({error:m.includes("INSUFFICIENT_FUNDS")?"Not enough coins in this wallet":"Exchange request rejected"},409);}
    return json({ok:true,requestId:id,status:"PENDING",sourceAmount:amount,targetWalletType:target,targetAmount},201);
  }
  if (request.method === "GET" && url.pathname === "/admin/wallet/exchange-requests") {
    const user=await authenticate(request,env);
    if(user.sub!==env.MAIN_ADMIN_UID) return json({error:"Only Main Admin can review exchange requests"},403);
    const rows=await env.DB.prepare("SELECT id,user_id,source_wallet_type,source_amount,target_wallet_type,target_amount,status,created_at FROM wallet_exchange_requests ORDER BY created_at DESC LIMIT 100").all();
    return json({items:rows.results||[]});
  }
  if (url.pathname.startsWith("/admin/wallet/exchange-requests/") && url.pathname.endsWith("/review") && request.method==="POST") {
    const user=await authenticate(request,env);
    if(user.sub!==env.MAIN_ADMIN_UID) return json({error:"Only Main Admin can review exchange requests"},403);
    const id=decodeURIComponent(url.pathname.slice("/admin/wallet/exchange-requests/".length,-"/review".length));
    let b;try{b=await request.json();}catch{return json({error:"Invalid JSON body"},400);}
    if(!["APPROVE","REJECT"].includes(b.decision)) return json({error:"Decision must be APPROVE or REJECT"},400);
    const r=await env.DB.prepare("SELECT * FROM wallet_exchange_requests WHERE id=?").bind(id).first();
    if(!r)return json({error:"Request not found"},404);
    if(r.status!=="PENDING")return json({error:"Request has already been reviewed"},409);
    const c=await env.DB.prepare("SELECT golden_enabled,gift_enabled,referral_enabled FROM wallet_controls WHERE id=1").first();
    if(r.source_wallet_type==="REFERRAL"&&!c.referral_enabled||r.source_wallet_type==="GIFT"&&!c.gift_enabled) return json({error:"Source wallet is disabled"},409);
    if(b.decision==="APPROVE"&&(r.target_wallet_type==="GOLDEN"&&!c.golden_enabled||r.target_wallet_type==="GIFT"&&!c.gift_enabled)) return json({error:"Receiving wallet is disabled"},409);
    const now=new Date().toISOString(), payoutId=crypto.randomUUID(), refundId=crypto.randomUUID();
    try{
      // The migration trigger atomically marks the pending request APPROVED or REJECTED
      // in the same transaction as the payout/refund ledger insert.
      const statements=[env.DB.prepare("INSERT INTO coin_wallet_transactions (id,idempotency_key,type,from_user_id,from_wallet_type,to_user_id,to_wallet_type,amount,created_by,created_at) VALUES (?,?, 'EXCHANGE_PAYOUT',?,?,?,?,?,?,?)")
        .bind(b.decision==="APPROVE"?payoutId:refundId,(b.decision==="APPROVE"?"exchange_payout_":"exchange_refund_")+id,env.MAIN_ADMIN_UID,b.decision==="APPROVE"?r.target_wallet_type:r.source_wallet_type,r.user_id,b.decision==="APPROVE"?r.target_wallet_type:r.source_wallet_type,b.decision==="APPROVE"?r.target_amount:r.source_amount,user.sub,now)];
      await env.DB.batch(statements);
    }catch(e){return json({error:String(e?.message||e).includes("INSUFFICIENT_FUNDS")?"Admin wallet does not have enough coins for this payout":"Exchange review failed; no payout was made"},409);}
    return json({ok:true,status:b.decision==="APPROVE"?"APPROVED":"REJECTED"});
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
          env.DB.prepare("INSERT OR IGNORE INTO player_coin_wallets (user_id,wallet_type,balance) VALUES (?, 'REFERRAL', 0)").bind(inviter.user_id),
          env.DB.prepare("INSERT OR IGNORE INTO player_coin_wallets (user_id,wallet_type,balance) VALUES (?, 'GOLDEN', 0)").bind(env.MAIN_ADMIN_UID),
          env.DB.prepare("INSERT INTO coin_wallet_transactions (id,idempotency_key,type,from_user_id,from_wallet_type,to_user_id,to_wallet_type,amount,created_by,created_at) VALUES (?, ?, 'REFERRAL_BONUS', ?, 'GOLDEN', ?, 'REFERRAL', ?, ?, ?)").bind(bonusTransactionId, "ref_bonus_" + referralId, env.MAIN_ADMIN_UID, inviter.user_id, bonus, env.MAIN_ADMIN_UID, now)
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
    let body; try { body = await request.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }
    const target = typeof body.userId === "string" ? body.userId.trim() : "";
    const amount = Number(body.amount);
    if (body.walletType !== undefined && !["GOLDEN","GIFT"].includes(body.walletType)) return json({ error: "walletType must be GOLDEN or GIFT" }, 400);
    if (body.sourceWalletType !== undefined && !["GOLDEN","GIFT"].includes(body.sourceWalletType)) return json({ error: "sourceWalletType must be GOLDEN or GIFT" }, 400);
    const walletType = body.walletType || "GOLDEN";
    const sourceWalletType = body.sourceWalletType || "GOLDEN";
    const idempotencyKey = request.headers.get("idempotency-key") || "";
    if (!target || target === user.sub) return json({ error: "A different player userId is required" }, 400);
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > 100000000) return json({ error: "Amount must be a whole number between 1 and 100,000,000" }, 400);
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(idempotencyKey)) return json({ error: "A valid idempotency-key header is required" }, 400);
    const previous = await env.DB.prepare("SELECT id,from_user_id,to_user_id,from_wallet_type,to_wallet_type,amount FROM coin_wallet_transactions WHERE idempotency_key=?").bind(idempotencyKey).first();
    if (previous) {
      if (previous.from_user_id!==user.sub||previous.to_user_id!==target||previous.from_wallet_type!==sourceWalletType||previous.to_wallet_type!==walletType||previous.amount!==amount) return json({error:"Idempotency key was already used for a different transfer"},409);
      return json({ok:true,transactionId:previous.id,replayed:true});
    }
    await env.DB.batch(["GOLDEN","GIFT","REFERRAL"].map(type=>env.DB.prepare("INSERT OR IGNORE INTO player_coin_wallets (user_id,wallet_type,balance) VALUES (?,?,0)").bind(target,type)));
    const id=crypto.randomUUID(), now=new Date().toISOString();
    try {
      await env.DB.prepare("INSERT INTO coin_wallet_transactions (id,idempotency_key,type,from_user_id,from_wallet_type,to_user_id,to_wallet_type,amount,created_by,created_at) VALUES (?,?,'ADMIN_TRANSFER',?,?,?,?,?, ?,?)")
        .bind(id,idempotencyKey,user.sub,sourceWalletType,target,walletType,amount,user.sub,now).run();
    } catch(error) {
      const message=String(error?.message||error);
      if(message.includes("INSUFFICIENT_FUNDS")) return json({error:"Main Admin "+sourceWalletType+" Wallet has insufficient coins"},409);
      if(message.includes("GIFT_WALLET_DISABLED")) return json({error:"Gift Wallet is disabled by Main Admin"},409);
      if(message.includes("GOLDEN_WALLET_DISABLED")) return json({error:"Golden Wallet is disabled by Main Admin"},409);
      return json({error:"Transfer was rejected; no coins were transferred"},409);
    }
    return json({ok:true,transactionId:id,amount,toUserId:target,walletType});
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
