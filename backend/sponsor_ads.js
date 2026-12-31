const GAME_IDS = new Set(['LUDO','POOL','REVERSE','CHESS','CHECKERS','DOMINO','CARROM','2048_PUZZLE','WORD_PUZZLE','MEMORY_MATCH']);
const PLACEMENTS = new Set(['HOME','GAME_LOBBY','GAME_RESULT','LIVE_TV']);
const safeHttps = (value, optional = false) => {
  if (optional && !value) return true;
  try { const u = new URL(value); return u.protocol === 'https:' && !u.username && !u.password && !['localhost','127.0.0.1','::1'].includes(u.hostname); }
  catch { return false; }
};
const text = (v, max) => typeof v === 'string' ? v.trim().slice(0,max) : '';
function normalize(body, current = {}) {
  const companyName = text(body.companyName ?? current.companyName,120);
  const title = text(body.title ?? current.title,120);
  const adType = String(body.adType ?? current.adType ?? '').toUpperCase();
  const copy = text(body.body ?? current.body,1000);
  const mediaUrl = text(body.mediaUrl ?? current.mediaUrl,2048);
  const clickUrl = text(body.clickUrl ?? current.clickUrl,2048);
  const duration = adType === 'IMAGE' ? Number(body.imageDurationSeconds ?? current.imageDurationSeconds) : null;
  const games = body.games ?? current.games ?? [];
  const placements = body.placements ?? current.placements ?? [];
  const startsAt = body.startsAt === undefined ? (current.startsAt || null) : (body.startsAt || null);
  const endsAt = body.endsAt === undefined ? (current.endsAt || null) : (body.endsAt || null);
  if(companyName.length<2 || title.length<2 || !['IMAGE','VIDEO'].includes(adType) || !safeHttps(mediaUrl) || (clickUrl && !safeHttps(clickUrl))) throw new Error('Company, title, IMAGE/VIDEO type and valid HTTPS media/link URLs are required.');
  if(adType==='IMAGE' && ![16,30].includes(duration)) throw new Error('Image ads must be set to 16 or 30 seconds.');
  if(!Array.isArray(games) || games.length<1 || games.length>10 || games.some(g=>!GAME_IDS.has(g))) throw new Error('Choose at least one supported game.');
  if(!Array.isArray(placements) || placements.length<1 || placements.length>4 || placements.some(p=>!PLACEMENTS.has(p))) throw new Error('Choose a valid ad placement.');
  const validDate = v => v === null || (typeof v==='string' && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString()===v);
  if(!validDate(startsAt)||!validDate(endsAt)||(startsAt&&endsAt&&Date.parse(endsAt)<=Date.parse(startsAt))) throw new Error('Campaign dates must be valid ISO timestamps and end after start.');
  return {companyName,title,adType,body:copy,mediaUrl,clickUrl,imageDurationSeconds:duration,games,placements,startsAt,endsAt};
}
const selectCampaign = `SELECT id,company_name AS companyName,title,ad_type AS adType,body,media_url AS mediaUrl,click_url AS clickUrl,image_duration_seconds AS imageDurationSeconds,games_json AS gamesJson,placements_json AS placementsJson,is_active AS isActive,starts_at AS startsAt,ends_at AS endsAt,created_at AS createdAt,updated_at AS updatedAt FROM sponsor_campaigns`;
async function handleSponsorAds(request, env, authenticate, json) {
  const url = new URL(request.url), path = url.pathname;
  if(path !== '/sponsor-campaigns' && !path.startsWith('/admin/sponsor-campaigns')) return null;
  if(!env.DB) return json({error:'Sponsor campaign database is not configured.'},503);
  if(path === '/sponsor-campaigns' && request.method === 'GET') {
    const game = text(url.searchParams.get('game'),40).toUpperCase();
    const placement = text(url.searchParams.get('placement'),40).toUpperCase();
    if(game && !GAME_IDS.has(game)) return json({error:'Unsupported game filter.'},400);
    if(placement && !PLACEMENTS.has(placement)) return json({error:'Unsupported placement filter.'},400);
    const now = new Date().toISOString();
    let sql = selectCampaign + ' WHERE is_active=1 AND (starts_at IS NULL OR starts_at<=?) AND (ends_at IS NULL OR ends_at>?)';
    const args = [now,now];
    if(game){sql += ' AND EXISTS (SELECT 1 FROM json_each(sponsor_campaigns.games_json) WHERE value=?)';args.push(game);}
    if(placement){sql += ' AND EXISTS (SELECT 1 FROM json_each(sponsor_campaigns.placements_json) WHERE value=?)';args.push(placement);}
    sql += ' ORDER BY created_at DESC LIMIT 50';
    const rows = await env.DB.prepare(sql).bind(...args).all();
    return json({items:(rows.results||[]).map(r=>({...r,games:JSON.parse(r.gamesJson),placements:JSON.parse(r.placementsJson),isActive:!!r.isActive}))});
  }
  const user = await authenticate(request,env);
  if(!env.MAIN_ADMIN_UID || user.sub !== env.MAIN_ADMIN_UID) return json({error:'Only Main Admin can manage sponsor campaigns.'},403);
  if(path === '/admin/sponsor-campaigns' && request.method === 'GET') {
    const rows = await env.DB.prepare(selectCampaign+' ORDER BY updated_at DESC LIMIT 100').all();
    const audit = await env.DB.prepare('SELECT id,campaign_id AS campaignId,action,actor_uid AS actorUid,before_state AS beforeState,after_state AS afterState,created_at AS createdAt FROM sponsor_campaign_audit ORDER BY created_at DESC LIMIT 200').all();
    return json({items:(rows.results||[]).map(r=>({...r,games:JSON.parse(r.gamesJson),placements:JSON.parse(r.placementsJson),isActive:!!r.isActive})),audit:audit.results||[]});
  }
  if(path === '/admin/sponsor-campaigns' && request.method === 'POST') {
    let b;try{b=await request.json();}catch{return json({error:'Invalid JSON body.'},400);}
    let c;try{c=normalize(b);}catch(e){return json({error:e.message},400);}
    const id=crypto.randomUUID(),now=new Date().toISOString(),active=b.isActive===true;
    const state={id,...c,isActive:active};
    await env.DB.batch([
      env.DB.prepare('INSERT INTO sponsor_campaigns (id,company_name,title,ad_type,body,media_url,click_url,image_duration_seconds,games_json,placements_json,is_active,starts_at,ends_at,created_by,updated_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(id,c.companyName,c.title,c.adType,c.body,c.mediaUrl,c.clickUrl,c.imageDurationSeconds,JSON.stringify(c.games),JSON.stringify(c.placements),+active,c.startsAt,c.endsAt,user.sub,user.sub,now,now),
      env.DB.prepare('INSERT INTO sponsor_campaign_audit (id,campaign_id,action,actor_uid,before_state,after_state,created_at) VALUES (?,?,\'CREATED\',?,NULL,?,?)').bind(crypto.randomUUID(),id,user.sub,JSON.stringify(state),now)
    ]);
    return json({ok:true,item:state},201);
  }
  const match=path.match(/^\/admin\/sponsor-campaigns\/([^/]+)$/);
  if(match && request.method === 'PATCH') {
    const id=decodeURIComponent(match[1]);
    const row=await env.DB.prepare(selectCampaign+' WHERE id=?').bind(id).first();
    if(!row)return json({error:'Campaign not found.'},404);
    const current={...row,games:JSON.parse(row.gamesJson),placements:JSON.parse(row.placementsJson),isActive:!!row.isActive};
    let b;try{b=await request.json();}catch{return json({error:'Invalid JSON body.'},400);}
    let c;try{c=normalize(b,current);}catch(e){return json({error:e.message},400);}
    const active=typeof b.isActive==='boolean'?b.isActive:current.isActive,now=new Date().toISOString();
    const next={id,...c,isActive:active};
    await env.DB.batch([
      env.DB.prepare('UPDATE sponsor_campaigns SET company_name=?,title=?,ad_type=?,body=?,media_url=?,click_url=?,image_duration_seconds=?,games_json=?,placements_json=?,is_active=?,starts_at=?,ends_at=?,updated_by=?,updated_at=? WHERE id=?').bind(c.companyName,c.title,c.adType,c.body,c.mediaUrl,c.clickUrl,c.imageDurationSeconds,JSON.stringify(c.games),JSON.stringify(c.placements),+active,c.startsAt,c.endsAt,user.sub,now,id),
      env.DB.prepare('INSERT INTO sponsor_campaign_audit (id,campaign_id,action,actor_uid,before_state,after_state,created_at) VALUES (?,?,?,?,?,?,?)').bind(crypto.randomUUID(),id,'UPDATED',user.sub,JSON.stringify(current),JSON.stringify(next),now)
    ]);
    return json({ok:true,item:next});
  }
  if(match && path.endsWith('/status')) return json({error:'Use PATCH /admin/sponsor-campaigns/:id with isActive.'},405);
  return json({error:'Not found.'},404);
}
export { handleSponsorAds };
