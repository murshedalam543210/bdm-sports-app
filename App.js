import React, { useEffect, useState } from 'react';
import { SafeAreaView, View, Text, ScrollView, Pressable, StyleSheet, StatusBar, Linking, TextInput, ActivityIndicator } from 'react-native';
import { onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { auth, WALLET_API } from './firebase';

const GOLD = '#E8B84B';
const games = ['Ludo', 'Pool', 'Jhandi Munda', 'Aviator', '777', 'Jackpot', 'Bingo Dice', 'Wonder Blast Jackpot', 'Bingo Spark'];
const tabs = ['Home', 'Games', 'Scores', 'Watch', 'Wallet', 'Referral'];
function Tile({ title, subtitle, onPress }) { return <Pressable onPress={onPress} style={styles.tile}><Text style={styles.tileTitle}>{title}</Text>{!!subtitle && <Text style={styles.muted}>{subtitle}</Text>}</Pressable>; }

const LUDO_COLORS = { RED:'#D94B4B', GREEN:'#36A66A', YELLOW:'#E8B84B', BLUE:'#4388D8' };
const LUDO_TRACK = Array.from({length:52},(_,i)=> {
  const side=Math.floor(i/13), step=i%13;
  if(side===0)return [0,1+step];
  if(side===1)return [1+step,14];
  if(side===2)return [14,13-step];
  return [13-step,0];
});
function LudoBoard({game,userUid,onTokenPress}) {
  if(!game?.players?.length)return null;
  const cells=Array.from({length:15},()=>Array.from({length:15},()=>[]));
  LUDO_TRACK.forEach(([r,c],i)=>cells[r][c].push({label:'',color:i%13===0?LUDO_COLORS.RED:'#777'}));
  const homes=[[0,0],[0,9],[9,9],[9,0]];
  const colorOrder=['RED','GREEN','YELLOW','BLUE'];
  game.players.forEach((p,pi)=>{
    const color=LUDO_COLORS[p.color]||LUDO_COLORS[colorOrder[pi]];
    p.tokens.forEach((pos,ti)=>{
      let r,c;
      if(pos===-1){const h=homes[colorOrder.indexOf(p.color)]||homes[pi];r=h[0]+1+(ti>>1)*2;c=h[1]+1+(ti%2)*2;}
      else if(pos>=58){r=7;c=7;}
      else {const idx=(p.startOffset+pos)%52;[r,c]=LUDO_TRACK[idx];}
      cells[r][c].push({player:p,pi,ti,color,active:p.uid===userUid&&game.currentPlayer===pi&&game.phase==='MOVE'});
    });
  });
  return <View style={{backgroundColor:'#171717',padding:4,borderRadius:12}}>
    {cells.map((row,r)=><View key={r} style={{flexDirection:'row'}}>
      {row.map((items,c)=><View key={c} style={{width:'6.666%',aspectRatio:1,backgroundColor:items[0]?.color||'#292929',borderWidth:0.5,borderColor:'#555',alignItems:'center',justifyContent:'center'}}>
        {items.map((item,k)=>item.player?<Pressable key={k} disabled={!item.active} onPress={()=>onTokenPress(item.ti)} style={{width:'90%',height:'90%',borderRadius:20,backgroundColor:item.color,borderWidth:item.active?2:0,borderColor:'#fff',alignItems:'center',justifyContent:'center'}}><Text style={{fontSize:8,color:'#111',fontWeight:'bold'}}>{item.ti+1}</Text></Pressable>:null)}
      </View>)}
    </View>)}
  </View>;
}

export default function App() {
  const [tab, setTab] = useState('Home');
  const [selectedGame, setSelectedGame] = useState('');
  const [gameStake, setGameStake] = useState('10');
  const [gameBusy, setGameBusy] = useState(false);
  const [gameRounds, setGameRounds] = useState([]);
  const [lastGameRound, setLastGameRound] = useState(null);
  const [user, setUser] = useState(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [wallet, setWallet] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [transferUserId, setTransferUserId] = useState('');
  const [transferAmount, setTransferAmount] = useState('');
  const [adminCreditAmount, setAdminCreditAmount] = useState('');
  const [creditBusy, setCreditBusy] = useState(false);
  const [seedBusy, setSeedBusy] = useState(false);
  const [referral, setReferral] = useState(null);
  const [referralAdmin, setReferralAdmin] = useState(null);
  const [referralBonusAmount, setReferralBonusAmount] = useState('0');
  const [referralPlayerEnabled, setReferralPlayerEnabled] = useState(false);
  const [referralBonusEnabled, setReferralBonusEnabled] = useState(false);
  const [referralCodeInput, setReferralCodeInput] = useState('');
  const [liveItems, setLiveItems] = useState([]);
  const [liveAudit, setLiveAudit] = useState([]);
  const [liveTitle, setLiveTitle] = useState('');
  const [liveCategory, setLiveCategory] = useState('CRICKET');
  const [liveSourceName, setLiveSourceName] = useState('');
  const [liveSourceUrl, setLiveSourceUrl] = useState('');
  const [liveNotes, setLiveNotes] = useState('');
  const [ludoCode, setLudoCode] = useState('');
  const [ludoMatchSize, setLudoMatchSize] = useState(2);
  const [ludoRoom, setLudoRoom] = useState(null);
  const [ludoOnline, setLudoOnline] = useState([]);
  const [ludoRooms, setLudoRooms] = useState([]);
  const [ludoChat, setLudoChat] = useState([]);
  const [ludoMessage, setLudoMessage] = useState('');
  const [ludoBusy, setLudoBusy] = useState(false);
  const [ludoInvites, setLudoInvites] = useState([]);

  const [liveBusy, setLiveBusy] = useState(false);
  useEffect(() => onAuthStateChanged(auth, setUser), []);
  useEffect(() => { if (user && WALLET_API) loadReferral(); else setReferral(null); }, [user]);
  useEffect(() => {
    let active = true;
    async function loadWallet() {
      if (!user) { setWallet(null); return; }
      try {
        if (!WALLET_API) throw new Error('Wallet API URL is not configured in the build.');
        const token = await user.getIdToken();
        const response = await fetch(WALLET_API + '/wallet', { headers: { Authorization: 'Bearer ' + token } });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Wallet request failed');
        if (active) { setWallet(data); setMessage(''); }
      } catch (e) { if (active) setMessage(e.message); }
    }
    loadWallet();
    return () => { active = false; };
  }, [user]);

  async function api(path, options = {}) {
    const token = await user.getIdToken();
    const response = await fetch(WALLET_API + path, { ...options, headers: { Authorization: 'Bearer ' + token, ...(options.headers || {}) } });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  useEffect(() => {
    if (!user || !WALLET_API) { setLiveItems([]); setLiveAudit([]); return; }
    if (wallet?.isMainAdmin) loadAdminLive(); else loadPlayerLive();
  }, [user, wallet?.isMainAdmin]);
  async function loadPlayerLive() {
    try {
      const response = await fetch(WALLET_API + '/live-broadcasts');
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Live broadcasts unavailable');
      setLiveItems(data.items || []);
    } catch (e) { setMessage(e.message); }
  }
  async function loadAdminLive() {
    try { const data = await api('/admin/live-broadcasts'); setLiveItems(data.items || []); setLiveAudit(data.audit || []); }
    catch (e) { setMessage(e.message); }
  }
  async function addLiveBroadcast() {
    setLiveBusy(true); setMessage('');
    try {
      await api('/admin/live-broadcasts', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({title:liveTitle,category:liveCategory,sourceName:liveSourceName,sourceUrl:liveSourceUrl,notes:liveNotes}) });
      setLiveTitle(''); setLiveSourceName(''); setLiveSourceUrl(''); setLiveNotes('');
      setMessage('Added for review. It stays hidden until verified and published.');
      await loadAdminLive();
    } catch(e) { setMessage(e.message); } finally { setLiveBusy(false); }
  }
  async function reviewLive(id, reviewStatus) {
    setLiveBusy(true); setMessage('');
    try { await api('/admin/live-broadcasts/'+encodeURIComponent(id)+'/review',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({reviewStatus})}); await loadAdminLive(); }
    catch(e) { setMessage(e.message); } finally { setLiveBusy(false); }
  }
  async function publishLive(item, published, active) {
    setLiveBusy(true); setMessage('');
    try { await api('/admin/live-broadcasts/'+encodeURIComponent(item.id)+'/publish',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({published,active})}); await loadAdminLive(); }
    catch(e) { setMessage(e.message); } finally { setLiveBusy(false); }
  }
  async function loadReferral() {
    try {
      const data = await api('/referrals');
      setReferral(data);
      if (data.isMainAdmin) {
        const admin = await api('/admin/referral-settings');
        setReferralAdmin(admin);
        setReferralPlayerEnabled(admin.playerReferralEnabled);
        setReferralBonusEnabled(admin.bonusEnabled);
        setReferralBonusAmount(String(admin.bonusAmount));
      }
    } catch (e) { setMessage(e.message); }
  }
  async function saveReferralSettings() {
    setBusy(true); setMessage('');
    try {
      const data = await api('/admin/referral-settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ playerReferralEnabled: referralPlayerEnabled, bonusEnabled: referralBonusEnabled, bonusAmount: Number(referralBonusAmount) }) });
      setMessage('Referral settings saved.');
      await loadReferral();
    } catch (e) { setMessage(e.message); }
    finally { setBusy(false); }
  }
  async function claimReferral() {
    setBusy(true); setMessage('');
    try {
      await api('/referrals/claim', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ referralCode: referralCodeInput }) });
      setReferralCodeInput('');
      setMessage('Referral code successfully linked to your account.');
      await loadReferral();
    } catch (e) { setMessage(e.message); }
    finally { setBusy(false); }
  }
  async function shareReferral() {
    if (!referral?.referralCode) return;
    const text = 'Join BDM Sports App! My referral ID: ' + referral.referralCode + '. Open BDM Sports App and enter this ID in Referral.';
    try { await Linking.openURL('whatsapp://send?text=' + encodeURIComponent(text)); }
    catch { await Linking.openURL('https://wa.me/?text=' + encodeURIComponent(text)); }
  }
  async function initializeAdminWallet() {
    setSeedBusy(true); setMessage('');
    try {
      const token = await user.getIdToken();
      const requestId = 'bdm_admin_seed_30000';
      const response = await fetch(WALLET_API + '/admin/initialize-wallet', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: 30000, requestId })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Wallet initialization failed');
      setMessage('Main Admin wallet initialized: ' + Number(data.amount).toLocaleString() + ' coins.');
      const refreshed = await fetch(WALLET_API + '/wallet', { headers: { Authorization: 'Bearer ' + token } });
      if (refreshed.ok) setWallet(await refreshed.json());
    } catch (e) { setMessage(e.message); }
    finally { setSeedBusy(false); }
  }

  async function creditAdminWallet() {
    const amount = Number(adminCreditAmount);
    if (!Number.isSafeInteger(amount) || amount < 1) { setMessage('Enter a positive whole coin amount.'); return; }
    setCreditBusy(true); setMessage('');
    try {
      const data = await api('/admin/wallet/credit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'bdm_admin_credit_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10) },
        body: JSON.stringify({ amount })
      });
      setAdminCreditAmount('');
      setMessage('Admin wallet increased by ' + Number(data.amount).toLocaleString() + ' coins.');
      const refreshed = await api('/wallet');
      setWallet(refreshed);
    } catch (e) { setMessage(e.message); }
    finally { setCreditBusy(false); }
  }

  async function transferCoins() {
    const amount = Number(transferAmount);
    if (!transferUserId.trim() || !Number.isSafeInteger(amount) || amount < 1) { setMessage('Enter a valid player UID and whole coin amount.'); return; }
    setBusy(true); setMessage('');
    try {
      const token = await user.getIdToken();
      const response = await fetch(WALLET_API + '/admin/transfer', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'Idempotency-Key': 'bdm_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10) }, body: JSON.stringify({ userId: transferUserId.trim(), amount }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Transfer failed');
      setMessage('Transfer completed. Transaction: ' + data.transactionId);
      setTransferAmount('');
      const refreshed = await fetch(WALLET_API + '/wallet', { headers: { Authorization: 'Bearer ' + token } });
      if (refreshed.ok) setWallet(await refreshed.json());
    } catch (e) { setMessage(e.message); }
    finally { setBusy(false); }
  }

  async function loadGameHistory() {
    try {
      const data = await api('/games/history');
      setGameRounds(data.rounds || []);
    } catch (e) { setMessage(e.message); }
  }

  async function play777() {
    const stake = Number(gameStake);
    if (!Number.isSafeInteger(stake) || stake < 10 || stake > 1000) {
      setMessage('Stake must be a whole number from 10 to 1,000 coins.');
      return;
    }
    setGameBusy(true); setMessage(''); setLastGameRound(null);
    try {
      const data = await api('/games/777/play', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'reels_' + user.uid + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 9)
        },
        body: JSON.stringify({ stake })
      });
      setLastGameRound({ ...data.round, dice: data.round.reels });
      setWallet(current => current ? { ...current, balance: data.round.balance } : current);
      await loadGameHistory();
      setMessage(data.round.outcome === 'JACKPOT_777' ? '777 JACKPOT! 12× gross payout.' : data.round.outcome === 'TRIPLE' ? 'TRIPLE! 5× gross payout.' : data.round.outcome === 'PAIR' ? 'PAIR! 2× gross payout.' : 'No match this round.');
    } catch (e) { setMessage(e.message); }
    finally { setGameBusy(false); }
  }

  async function playBingoDice() {
    const stake = Number(gameStake);
    if (!Number.isSafeInteger(stake) || stake < 10 || stake > 1000) {
      setMessage('Stake must be a whole number from 10 to 1,000 coins.');
      return;
    }
    setGameBusy(true); setMessage(''); setLastGameRound(null);
    try {
      const data = await api('/games/bingo-dice/play', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': 'bingo_' + user.uid + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 9)
        },
        body: JSON.stringify({ stake })
      });
      setLastGameRound(data.round);
      setWallet(current => current ? { ...current, balance: data.round.balance } : current);
      await loadGameHistory();
      setMessage(data.round.outcome === 'TRIPLE' ? 'TRIPLE! You won 6× your stake.' : data.round.outcome === 'PAIR' ? 'PAIR! You won 2× your stake.' : 'No match this round. Try again when ready.');
    } catch (e) { setMessage(e.message); }
    finally { setGameBusy(false); }
  }



  useEffect(() => {
    if (!user || selectedGame !== 'Ludo') return;
    const beat = () => api('/ludo/presence', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({displayName:user.displayName || user.email?.split('@')[0] || 'Player',availability:ludoRoom ? 'BUSY' : 'AVAILABLE',roomCode:ludoRoom?.code || null}) }).catch(() => {});
    beat();
    const timer = setInterval(beat, 30000);
    return () => clearInterval(timer);
  }, [user, selectedGame, ludoRoom?.code]);

  useEffect(() => {
    if (!user || selectedGame !== 'Ludo') return;
    const heartbeat = async () => { try { await api('/ludo/presence',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({displayName:user.displayName||user.email?.split('@')[0]||'Player',availability:ludoRoom?.game?'BUSY':'AVAILABLE',roomCode:ludoCode||null})}); } catch(e) {} };
    heartbeat();
    const presenceTimer=setInterval(heartbeat,30000);
    return ()=>clearInterval(presenceTimer);
  }, [user, selectedGame, ludoCode, !!ludoRoom?.game]);
  useEffect(() => {
    if (!user || selectedGame !== 'Ludo') return;
    loadLudoInvites();
    const inviteTimer=setInterval(loadLudoInvites,10000);
    return ()=>clearInterval(inviteTimer);
  }, [user, selectedGame]);
  async function loadLudoInvites(){try{const d=await api('/ludo/invites');setLudoInvites(d.invites||[]);}catch(e){}}
  async function ludoInvite(targetUid){if(!ludoCode){setMessage('Create or join a room first.');return;}try{await api('/ludo/invites',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({roomCode:ludoCode,targetUid})});setMessage('Invitation sent.');await loadLudoInvites();}catch(e){setMessage(e.message);}}
  async function ludoRespondInvite(id,accept){setLudoBusy(true);try{const d=await api('/ludo/invites/'+id+'/'+(accept?'accept':'reject'),{method:'POST'});if(accept){setLudoCode(d.code);setLudoRoom(await api('/ludo/rooms/'+d.code));}await loadLudoInvites();await refreshLudoLobby();}catch(e){setMessage(e.message);}finally{setLudoBusy(false);}}
  useEffect(() => {
    if (!user || selectedGame !== 'Ludo') return;
    refreshLudoLobby();
    const lobbyTimer = setInterval(refreshLudoLobby, 15000);
    return () => clearInterval(lobbyTimer);
  }, [user, selectedGame]);

  useEffect(() => {
    if (!user || selectedGame !== 'Ludo' || !ludoCode || !ludoRoom) return;
    const refresh = () => {
      ludoRefreshRoom();
      if (ludoRoom.game) ludoLoadChat();
    };
    const roomTimer = setInterval(refresh, 5000);
    return () => clearInterval(roomTimer);
  }, [user, selectedGame, ludoCode, !!ludoRoom?.game]);
  async function refreshLudoLobby() {
    try { const [online,rooms]=await Promise.all([api('/ludo/online'),api('/ludo/rooms')]);setLudoOnline(online.players||[]);setLudoRooms(rooms.rooms||[]); }
    catch(e){setMessage(e.message);}
  }
  async function ludoCreate(mode,maxPlayers=2,visibility='PUBLIC') {
    setLudoBusy(true);setMessage('');
    try {
      const data=await api('/ludo/rooms',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({mode,maxPlayers,displayName:user?.displayName||user?.email?.split('@')[0]||'Player',visibility:mode==='AI'?'PRIVATE':visibility})});
      setLudoCode(data.code);
      if(mode==='AI'){const started=await api('/ludo/rooms/'+data.code+'/start',{method:'POST'});setLudoRoom({code:data.code,...started});}
      else setLudoRoom({code:data.code,lobby:data.room});
      await refreshLudoLobby();
    }catch(e){setMessage(e.message);}finally{setLudoBusy(false);}
  }
  async function ludoJoin(code=ludoCode,matchmaking=false) {
    const clean=String(code||'').trim().toUpperCase();setLudoBusy(true);setMessage('');
    try {
      const data=matchmaking?await api('/ludo/matchmaking',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({maxPlayers:ludoMatchSize,displayName:user?.displayName||user?.email?.split('@')[0]||'Player'})}):await api('/ludo/rooms/'+clean+'/join',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({displayName:user?.displayName||user?.email?.split('@')[0]||'Player'})});
      const joinedCode=data.code||clean;setLudoCode(joinedCode);setLudoRoom(await api('/ludo/rooms/'+joinedCode));await refreshLudoLobby();
    }catch(e){setMessage(e.message);}finally{setLudoBusy(false);}
  }
  async function ludoRefreshRoom(){if(!ludoCode)return;try{setLudoRoom(await api('/ludo/rooms/'+ludoCode));}catch(e){setMessage(e.message);}}
  async function ludoStart(){setLudoBusy(true);try{const d=await api('/ludo/rooms/'+ludoCode+'/start',{method:'POST'});setLudoRoom({code:ludoCode,...d});}catch(e){setMessage(e.message);}finally{setLudoBusy(false);}}
  async function ludoRoll(){setLudoBusy(true);try{const d=await api('/ludo/rooms/'+ludoCode+'/roll',{method:'POST'});setLudoRoom(v=>({...v,game:d.game}));}catch(e){setMessage(e.message);await ludoRefreshRoom();}finally{setLudoBusy(false);}}
  async function ludoMove(tokenIndex){setLudoBusy(true);try{const d=await api('/ludo/rooms/'+ludoCode+'/move',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tokenIndex})});setLudoRoom(v=>({...v,game:d.game}));}catch(e){setMessage(e.message);await ludoRefreshRoom();}finally{setLudoBusy(false);}}
  async function ludoLoadChat(){if(!ludoCode)return;try{const d=await api('/ludo/rooms/'+ludoCode+'/chat');setLudoChat(d.messages||[]);}catch(e){setMessage(e.message);}}
  async function ludoSendChat(){const message=ludoMessage.trim();if(!message||!ludoCode)return;try{await api('/ludo/rooms/'+ludoCode+'/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message})});setLudoMessage('');await ludoLoadChat();}catch(e){setMessage(e.message);}}
  async function authenticate(create) {
    setBusy(true); setMessage('');
    try {
      if (create) await createUserWithEmailAndPassword(auth, email.trim(), password);
      else await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (e) { setMessage(e.message); }
    finally { setBusy(false); }
  }
  const heading = tab === 'Home' ? 'Welcome to BDM' : tab;
  return <SafeAreaView style={styles.safe}>
    <StatusBar barStyle="light-content" backgroundColor="#080808" />
    <View style={styles.header}><View><Text style={styles.brand}>BDM <Text style={styles.gold}>SPORTS</Text></Text><Text style={styles.muted}>SPORTS • GAMES • COMMUNITY</Text></View><View style={styles.coin}><Text style={styles.coinText}>VIRTUAL COINS</Text></View></View>
    <ScrollView contentContainerStyle={styles.content}>
      {!user ? <View style={styles.panel}>
        <Text style={styles.heading}>Sign in to BDM</Text><Text style={styles.muted}>Use your BDM account to access your secure virtual wallet.</Text>
        <TextInput value={email} onChangeText={setEmail} placeholder="Email address" placeholderTextColor="#888" autoCapitalize="none" keyboardType="email-address" style={styles.field}/>
        <TextInput value={password} onChangeText={setPassword} placeholder="Password" placeholderTextColor="#888" secureTextEntry style={styles.field}/>
        <Pressable disabled={busy || !email.trim() || password.length < 6} onPress={() => authenticate(false)} style={styles.action}>{busy ? <ActivityIndicator color="#080808"/> : <Text style={styles.actionText}>Sign in</Text>}</Pressable>
        <Pressable disabled={busy || !email.trim() || password.length < 6} onPress={() => authenticate(true)}><Text style={styles.gold}>Create account</Text></Pressable>
        {!!message && <Text style={styles.error}>{message}</Text>}
        <Text style={styles.muted}>Firebase Email/Password sign-in must be enabled in Firebase Authentication.</Text>
      </View> : <>
        <Text style={styles.muted}>Signed in: {user.email || user.uid}</Text>
        <Pressable onPress={() => signOut(auth)}><Text style={styles.gold}>Sign out</Text></Pressable>
        <Text style={styles.heading}>{heading}</Text>
        {tab === 'Home' && <><View style={styles.hero}><Text style={styles.heroEyebrow}>YOUR DAILY SPORTS HUB</Text><Text style={styles.heroTitle}>Play smart. Follow every match.</Text><Text style={styles.muted}>Scores, games and community in one place.</Text></View><Text style={styles.section}>Explore</Text><View style={styles.grid}><Tile title="Gaming Lounge" subtitle="9 games" onPress={() => setTab('Games')} /><Tile title="Live Scores" subtitle="Cricket & Football" onPress={() => setTab('Scores')} /><Tile title="Watch Hub" subtitle="Official links only" onPress={() => setTab('Watch')} /><Tile title="Virtual Wallet" subtitle="Coin activity" onPress={() => setTab('Wallet')} /></View><Text style={styles.notice}>Virtual coins only • No real money • No cash-out</Text></>}
        {tab === 'Games' && <>
          <Text style={styles.muted}>Choose a game. Ludo rooms and Bingo Dice/777 server games are connected; other games are being developed.</Text>
          <View style={styles.grid}>{games.map(g => <Tile key={g} title={g} subtitle={g === 'Bingo Dice' || g === '777' ? 'PLAYABLE • Virtual coins' : g === 'Ludo' ? 'ROOMS • MULTIPLAYER + AI' : 'Coming soon'} onPress={() => { setSelectedGame(g); if (g === 'Bingo Dice' || g === '777') loadGameHistory(); if (g === 'Ludo') { setLudoRoom(null); refreshLudoLobby(); } }} />)}</View>
          {selectedGame === 'Ludo' && <View style={styles.panel}>
            <Text style={styles.tileTitle}>Ludo Royale</Text>
            <Text style={styles.muted}>2 or 4 player rooms, public matchmaking and a computer practice room. Server validates dice and moves. No coins are wagered in this first room build.</Text>
            <Pressable disabled={ludoBusy} onPress={()=>ludoCreate('AI',2)} style={styles.action}><Text style={styles.actionText}>PLAY VS COMPUTER</Text></Pressable>
            <Pressable disabled={ludoBusy} onPress={()=>ludoCreate('HUMAN',2)} style={styles.action}><Text style={styles.actionText}>CREATE PUBLIC 2 PLAYER ROOM</Text></Pressable>
            <Pressable disabled={ludoBusy} onPress={()=>ludoCreate('HUMAN',4)} style={styles.action}><Text style={styles.actionText}>CREATE PUBLIC 4 PLAYER ROOM</Text></Pressable>
            <Pressable disabled={ludoBusy} onPress={()=>ludoCreate('HUMAN',2,'PRIVATE')} style={styles.action}><Text style={styles.actionText}>CREATE PRIVATE 2 PLAYER ROOM</Text></Pressable>
            <Pressable disabled={ludoBusy} onPress={()=>ludoCreate('HUMAN',4,'PRIVATE')} style={styles.action}><Text style={styles.actionText}>CREATE PRIVATE 4 PLAYER ROOM</Text></Pressable>
            <Text style={styles.section}>Matchmaking size</Text>
            <View style={styles.row}>
              <Pressable onPress={()=>setLudoMatchSize(2)} style={styles.tile}><Text style={styles.tileTitle}>{ludoMatchSize===2?'✓ ':''}2 PLAYERS</Text></Pressable>
              <Pressable onPress={()=>setLudoMatchSize(4)} style={styles.tile}><Text style={styles.tileTitle}>{ludoMatchSize===4?'✓ ':''}4 PLAYERS</Text></Pressable>
            </View>
            <Pressable disabled={ludoBusy} onPress={()=>ludoJoin('',true)} style={styles.action}><Text style={styles.actionText}>FIND {ludoMatchSize} PLAYER PUBLIC MATCH</Text></Pressable>
            <Text style={styles.section}>Join with room code</Text>
            <TextInput value={ludoCode} onChangeText={setLudoCode} autoCapitalize="characters" placeholder="6-character room code" placeholderTextColor="#888" style={styles.field}/>
            <Pressable disabled={ludoBusy} onPress={()=>ludoJoin()} style={styles.action}><Text style={styles.actionText}>JOIN ROOM</Text></Pressable>
            <View style={styles.row}><Text style={styles.section}>Online players ({ludoOnline.length})</Text><Pressable onPress={refreshLudoLobby}><Text style={styles.gold}>Refresh</Text></Pressable></View>
            {ludoOnline.map(p=><View key={p.userId} style={styles.row}><Text style={styles.muted}>{p.displayName} • {p.availability}</Text>{!!ludoRoom?.lobby && ludoRoom.lobby.status==='WAITING' && <Pressable onPress={()=>ludoInvite(p.userId)}><Text style={styles.gold}>INVITE</Text></Pressable>}</View>)}
            <Text style={styles.section}>Friend invitations</Text>
            {ludoInvites.map(inv=><View key={inv.id} style={styles.tile}><Text style={styles.tileTitle}>{inv.inviterName} invited you • Room {inv.roomCode}</Text>{inv.targetUid===user?.uid && <View style={styles.row}><Pressable onPress={()=>ludoRespondInvite(inv.id,true)}><Text style={styles.gold}>ACCEPT</Text></Pressable><Pressable onPress={()=>ludoRespondInvite(inv.id,false)}><Text style={styles.error}>REJECT</Text></Pressable></View>}</View>)}
            <Text style={styles.section}>Public rooms</Text>
            {ludoRooms.map(r=><Pressable key={r.code} onPress={()=>ludoJoin(r.code)} style={styles.tile}><Text style={styles.tileTitle}>{r.code} • {r.players}/{r.maxPlayers}</Text><Text style={styles.muted}>{r.status}</Text></Pressable>)}
            {!!ludoRoom && <View style={styles.panel}>
              <Text style={styles.tileTitle}>Room {ludoCode}</Text>
              <Text style={styles.muted}>{ludoRoom.game?'Match in progress':'Waiting room'} • Share this code with friends</Text>
              <Pressable onPress={ludoRefreshRoom} style={styles.action}><Text style={styles.actionText}>REFRESH ROOM</Text></Pressable>
              {!ludoRoom.game && <>
                {(ludoRoom.lobby?.players||[]).map(p=><Text key={p.uid} style={styles.muted}>{p.displayName} • {p.kind}</Text>)}
                <Pressable disabled={ludoBusy} onPress={ludoStart} style={styles.action}><Text style={styles.actionText}>START MATCH</Text></Pressable>
              </>}
              {!!ludoRoom.game && <>
                <Text style={styles.section}>{ludoRoom.game.status} • {ludoRoom.game.phase}</Text>
                {(ludoRoom.game.players||[]).map((p,i)=><View key={p.uid} style={styles.tile}><Text style={styles.tileTitle}>{p.displayName} • {p.color}</Text><Text style={styles.muted}>Tokens: {p.tokens.map(v=>v===-1?'Y':v===58?'✓':String(v)).join(' • ')}</Text>{p.uid===user?.uid&&ludoRoom.game.currentPlayer===i&&<Text style={styles.gold}>YOUR TURN</Text>}</View>)}
                <LudoBoard game={ludoRoom.game} userUid={user?.uid} onTokenPress={ludoMove}/>
                {ludoRoom.game.status==='COMPLETED' ? <Text style={styles.balance}>Winner: {ludoRoom.game.players.find(p=>p.uid===ludoRoom.game.winnerUid)?.displayName}</Text> : ludoRoom.game.players[ludoRoom.game.currentPlayer]?.uid===user?.uid ? <>
                  {ludoRoom.game.phase==='ROLL' ? <Pressable disabled={ludoBusy} onPress={ludoRoll} style={styles.action}><Text style={styles.actionText}>ROLL DICE</Text></Pressable> : <>
                    <Text style={styles.gold}>Dice: {ludoRoom.game.diceValue} • Choose token</Text>
                    {ludoRoom.game.players[ludoRoom.game.currentPlayer].tokens.map((v,i)=><Pressable key={i} onPress={()=>ludoMove(i)} style={styles.tile}><Text style={styles.tileTitle}>Move token {i+1} ({v===-1?'Yard':v})</Text></Pressable>)}
                  </>}
                </> : <Text style={styles.muted}>Waiting for {ludoRoom.game.players[ludoRoom.game.currentPlayer]?.displayName}.</Text>}
                <Text style={styles.section}>Room chat</Text>
                <Pressable onPress={ludoLoadChat}><Text style={styles.gold}>Refresh chat</Text></Pressable>
                {ludoChat.map(m=><Text key={m.id} style={styles.muted}>{m.displayName}: {m.message}</Text>)}
                <TextInput value={ludoMessage} onChangeText={setLudoMessage} placeholder="Room message (max 500)" placeholderTextColor="#888" style={styles.field}/>
                <Pressable onPress={ludoSendChat} style={styles.action}><Text style={styles.actionText}>SEND MESSAGE</Text></Pressable>
              </>}
            </View>}
          </View>}
          {!!selectedGame && selectedGame !== 'Ludo' && <View style={styles.panel}>
            <Text style={styles.tileTitle}>{selectedGame}</Text>
            {selectedGame === '777' ? <>
              <Text style={styles.muted}>Three server-rolled symbols (1–7). Gross payouts: 777 = 12×; any other triple = 5×; exactly one matching pair = 2×; all different = 0. Gross payout includes returned stake. All coins are virtual and have no cash value.</Text>
              <Text style={styles.muted}>Available wallet: {Number(wallet?.balance || 0).toLocaleString()} coins</Text>
              <TextInput value={gameStake} onChangeText={setGameStake} placeholder="Stake (10–1,000 coins)" placeholderTextColor="#888" keyboardType="number-pad" style={styles.field}/>
              <Pressable disabled={gameBusy} onPress={play777} style={styles.action}><Text style={styles.actionText}>{gameBusy ? 'Spinning…' : 'SPIN 777'}</Text></Pressable>
              {!!lastGameRound && <View style={styles.panel}>
                <Text style={styles.tileTitle}>Reels: {lastGameRound.dice.join('  •  ')}</Text>
                <Text style={styles.muted}>Result: {lastGameRound.outcome} • Stake: {lastGameRound.stake} • Gross payout: {lastGameRound.payout}</Text>
                <Text style={styles.balance}>Balance: {Number(lastGameRound.balance).toLocaleString()}</Text>
              </View>}
              <Text style={styles.section}>Your recent rounds</Text>
              {gameRounds.length ? gameRounds.slice(0,10).map(round => <Text key={round.id} style={styles.muted}>{round.gameKey} • {round.outcome} • Stake {round.stake} • Payout {round.payout} • {round.createdAt}</Text>) : <Text style={styles.muted}>No rounds played yet.</Text>}
            </> : selectedGame === 'Bingo Dice' ? <>
              <Text style={styles.muted}>Three dice are rolled by the secure server using unbiased cryptographic sampling. Gross payout: Triple (3 matching) = 6× stake; Pair (exactly 2 matching) = 2×; all different = 0. Odds: Triple 6/216 (2.78%); Pair 90/216 (41.67%); all different 120/216 (55.56%). Gross payout includes the returned stake. All coins are virtual; no cash value.</Text>
              <Text style={styles.muted}>Available wallet: {Number(wallet?.balance || 0).toLocaleString()} coins</Text>
              <TextInput value={gameStake} onChangeText={setGameStake} placeholder="Stake (10–1,000 coins)" placeholderTextColor="#888" keyboardType="number-pad" style={styles.field}/>
              <Pressable disabled={gameBusy} onPress={playBingoDice} style={styles.action}><Text style={styles.actionText}>{gameBusy ? 'Rolling…' : 'ROLL DICE'}</Text></Pressable>
              {!!lastGameRound && <View style={styles.panel}>
                <Text style={styles.tileTitle}>Dice: {lastGameRound.dice.join('  •  ')}</Text>
                <Text style={styles.muted}>Result: {lastGameRound.outcome} • Stake: {lastGameRound.stake} • Payout: {lastGameRound.payout}</Text>
                <Text style={styles.balance}>Balance: {Number(lastGameRound.balance).toLocaleString()}</Text>
              </View>}
              <Text style={styles.section}>Your recent rounds</Text>
              {gameRounds.length ? gameRounds.slice(0,10).map(round => <Text key={round.id} style={styles.muted}>{round.gameKey} • {round.outcome} • Result {round.result.join('-')} • Stake {round.stake} • Payout {round.payout} • {round.createdAt}</Text>) : <Text style={styles.muted}>No rounds played yet.</Text>}
            </> : <Text style={styles.muted}>This game is not playable yet. It will be enabled after its gameplay and server-side wallet tests are complete.</Text>}
            <Pressable onPress={() => setSelectedGame('')}><Text style={styles.gold}>Close</Text></Pressable>
          </View>}
          {!!message && <Text style={styles.error}>{message}</Text>}
        </>}
        {tab === 'Scores' && <><View style={styles.panel}><Text style={styles.tileTitle}>Cricket Live Hub</Text><Text style={styles.muted}>Live score provider is not connected yet.</Text></View><View style={styles.panel}><Text style={styles.tileTitle}>Football Live Hub</Text><Text style={styles.muted}>Live score provider is not connected yet.</Text></View><Tile title="Cricbuzz" subtitle="Open official scores website" onPress={() => Linking.openURL('https://www.cricbuzz.com/')} /></>}
        {tab === 'Watch' && <View>
          <View style={styles.hero}><Text style={styles.heroEyebrow}>BDM SPORTS • OFFICIAL WATCH HUB</Text><Text style={styles.heroTitle}>Live Sports, the right way.</Text><Text style={styles.muted}>Only broadcasts reviewed and explicitly published by Main Admin appear here.</Text></View>
          {wallet?.isMainAdmin ? <View style={styles.panel}>
            <Text style={styles.tileTitle}>Main Admin • Live Telecast Control</Text>
            <Text style={styles.muted}>New entries stay hidden until reviewed, verified and published.</Text>
            <TextInput value={liveTitle} onChangeText={setLiveTitle} placeholder="Channel or event title" placeholderTextColor="#888" style={styles.field}/>
            <View style={styles.grid}>{['CRICKET','FOOTBALL','OTHER'].map(c => <Pressable key={c} onPress={() => setLiveCategory(c)} style={styles.tile}><Text style={styles.tileTitle}>{liveCategory===c?'✓ ':''}{c}</Text></Pressable>)}</View>
            <TextInput value={liveSourceName} onChangeText={setLiveSourceName} placeholder="Official broadcaster name" placeholderTextColor="#888" style={styles.field}/>
            <TextInput value={liveSourceUrl} onChangeText={setLiveSourceUrl} placeholder="Official HTTPS broadcaster URL" placeholderTextColor="#888" autoCapitalize="none" style={styles.field}/>
            <TextInput value={liveNotes} onChangeText={setLiveNotes} placeholder="Rights / country / review notes" placeholderTextColor="#888" style={styles.field}/>
            <Pressable disabled={liveBusy||!liveTitle.trim()||!liveSourceName.trim()||!liveSourceUrl.trim()} onPress={addLiveBroadcast} style={styles.action}><Text style={styles.actionText}>Add for Admin Review</Text></Pressable>
            <Text style={styles.section}>Review and publishing</Text>
            {liveItems.map(item => <View key={item.id} style={styles.panel}>
              <Text style={styles.tileTitle}>{item.title} • {item.category}</Text><Text style={styles.muted}>{item.sourceName} • {item.sourceUrl}</Text>
              <Text style={styles.muted}>Review: {item.reviewStatus} • Published: {item.isPublished?'YES':'NO'} • Active: {item.isActive?'YES':'NO'}</Text>
              {item.reviewStatus!=='VERIFIED' && <Pressable disabled={liveBusy} onPress={()=>reviewLive(item.id,'VERIFIED')} style={styles.action}><Text style={styles.actionText}>Verify Official Source / Rights</Text></Pressable>}
              <Pressable disabled={liveBusy||item.reviewStatus!=='VERIFIED'} onPress={()=>publishLive(item,!item.isPublished,item.isActive)} style={styles.action}><Text style={styles.actionText}>{item.isPublished?'Hide from Player App':'Publish to Player App'}</Text></Pressable>
              <Pressable disabled={liveBusy} onPress={()=>publishLive(item,false,false)}><Text style={styles.gold}>Turn Off</Text></Pressable>
              {item.reviewStatus!=='REJECTED' && <Pressable disabled={liveBusy} onPress={()=>reviewLive(item.id,'REJECTED')}><Text style={styles.error}>Reject / Keep Hidden</Text></Pressable>}
            </View>)}
            <Text style={styles.section}>Admin audit history</Text>{liveAudit.slice(0,20).map(a=><Text key={a.id} style={styles.muted}>{a.action} • {a.broadcastId} • {a.actorUid} • {a.createdAt}</Text>)}
          </View> : <View style={styles.panel}>
            <Text style={styles.tileTitle}>Published Live Channels & Events</Text>
            {liveItems.length===0?<Text style={styles.muted}>No live channels or events have been published by Main Admin yet.</Text>:liveItems.map(item=><View key={item.id} style={styles.panel}><Text style={styles.tileTitle}>{item.title}</Text><Text style={styles.muted}>{item.category} • {item.sourceName}</Text>{!!item.notes&&<Text style={styles.muted}>{item.notes}</Text>}<Pressable style={styles.action} onPress={()=>Linking.openURL(item.sourceUrl)}><Text style={styles.actionText}>Open Official Broadcast</Text></Pressable></View>)}
          </View>}
          <Text style={styles.notice}>BDM Sports does not host or rebroadcast third-party TV. Only official HTTPS broadcaster destinations can be added. Main Admin must verify rights and publish each item.</Text>
          {!!message && <Text style={styles.error}>{message}</Text>}
        </View>}
        {tab === 'Referral' && <View style={styles.panel}>
          <Text style={styles.tileTitle}>Your Referral</Text>
          {referral ? <>
            <Text style={styles.muted}>Your Referral ID</Text><Text style={styles.balance}>{referral.referralCode}</Text>
            <Text style={styles.muted}>Successful referrals: {referral.successfulReferrals || 0}</Text>
            {(referral.isMainAdmin || referral.playerReferralEnabled) ? <Pressable onPress={shareReferral} style={styles.action}><Text style={styles.actionText}>Share on WhatsApp</Text></Pressable> : <Text style={styles.muted}>Player referrals are currently disabled by Main Admin.</Text>}
            {!referral.isMainAdmin && <><Text style={styles.section}>Have a referral ID?</Text><TextInput value={referralCodeInput} onChangeText={setReferralCodeInput} placeholder="Enter referral ID" placeholderTextColor="#888" autoCapitalize="characters" style={styles.field}/><Pressable disabled={busy || !referralCodeInput.trim()} onPress={claimReferral} style={styles.action}><Text style={styles.actionText}>Apply referral ID</Text></Pressable></>}
            {referral.isMainAdmin && <><Text style={styles.section}>Main Admin Referral Controls</Text>
              <Pressable onPress={() => setReferralPlayerEnabled(v => !v)} style={styles.action}><Text style={styles.actionText}>Player Referral: {referralPlayerEnabled ? 'ON' : 'OFF'}</Text></Pressable>
              <Pressable onPress={() => setReferralBonusEnabled(v => !v)} style={styles.action}><Text style={styles.actionText}>Referral Bonus: {referralBonusEnabled ? 'ON' : 'OFF'}</Text></Pressable>
              <TextInput value={referralBonusAmount} onChangeText={setReferralBonusAmount} placeholder="Bonus coins per referral" placeholderTextColor="#888" keyboardType="number-pad" style={styles.field}/>
              <Pressable disabled={busy} onPress={saveReferralSettings} style={styles.action}><Text style={styles.actionText}>Save Referral Settings</Text></Pressable>
              <Text style={styles.muted}>Total successful referrals: {referralAdmin?.totalSuccessfulReferrals ?? 0}</Text>
              <Text style={styles.section}>Referral Bonus History</Text>
              {(referralAdmin?.history || []).map(item => <Text key={item.id} style={styles.muted}>{item.referrer_uid} → {item.referred_uid} • {item.bonus_amount} coins • {item.created_at}</Text>)}
            </>}
          </> : <Text style={styles.muted}>Loading referral details…</Text>}
          {!!message && <Text style={styles.error}>{message}</Text>}
        </View>}
        {tab === 'Wallet' && <View style={styles.panel}><Text style={styles.tileTitle}>Virtual Wallet</Text>{wallet ? <><Text style={styles.balance}>{Number(wallet.balance).toLocaleString()} coins</Text><Text style={styles.muted}>Latest transactions</Text>{(wallet.transactions || []).map(tx => <Text key={tx.id} style={styles.muted}>{tx.type} • {tx.amount} • {tx.created_at}</Text>)}</> : <Text style={styles.muted}>Loading wallet…</Text>}{!!message && <Text style={styles.error}>{message}</Text>}{wallet?.isMainAdmin && <><Text style={styles.section}>Main Admin: add coins to own wallet</Text><Text style={styles.muted}>No fixed business cap. Every increase is recorded in the admin credit history.</Text><TextInput value={adminCreditAmount} onChangeText={setAdminCreditAmount} placeholder="Amount of coins to add" placeholderTextColor="#888" keyboardType="number-pad" style={styles.field}/><Pressable disabled={creditBusy || busy || !adminCreditAmount.trim()} onPress={creditAdminWallet} style={styles.action}><Text style={styles.actionText}>{creditBusy ? 'Adding coins…' : 'Add coins to Admin Wallet'}</Text></Pressable><Text style={styles.section}>Admin wallet credit history</Text>{(wallet.adminCredits || []).map(item => <Text key={item.id} style={styles.muted}>+{Number(item.amount).toLocaleString()} coins • {item.created_at}</Text>)}<Text style={styles.section}>Main Admin wallet setup</Text><Text style={styles.muted}>One-time initialization: 30,000 virtual coins. This action is permanently limited to one initialization.</Text><Pressable disabled={busy || seedBusy} onPress={initializeAdminWallet} style={styles.action}><Text style={styles.actionText}>{seedBusy ? 'Initializing…' : 'Initialize Main Admin Wallet (30,000)'}</Text></Pressable><Text style={styles.section}>Main Admin: transfer coins</Text><TextInput value={transferUserId} onChangeText={setTransferUserId} placeholder="Player Firebase UID" placeholderTextColor="#888" autoCapitalize="none" style={styles.field}/><TextInput value={transferAmount} onChangeText={setTransferAmount} placeholder="Whole coin amount" placeholderTextColor="#888" keyboardType="number-pad" style={styles.field}/><Pressable disabled={busy} onPress={transferCoins} style={styles.action}><Text style={styles.actionText}>Transfer virtual coins</Text></Pressable></>}<Text style={styles.notice}>Main Admin transfers only • No player-to-player transfers • No cash-out</Text></View>}
      </>}
    </ScrollView>
    {!!user && <View style={styles.nav}>{tabs.map(t => <Pressable key={t} onPress={() => { setTab(t); setSelectedGame(''); }} style={styles.navItem}><Text style={[styles.navText, tab === t && styles.navActive]}>{t}</Text></Pressable>)}</View>}
  </SafeAreaView>;
}
const styles = StyleSheet.create({
 safe:{flex:1,backgroundColor:'#080808'},header:{paddingHorizontal:18,paddingVertical:16,borderBottomWidth:1,borderBottomColor:'#29231A',flexDirection:'row',justifyContent:'space-between',alignItems:'center'},brand:{color:'#FFF',fontSize:22,fontWeight:'900',letterSpacing:1},gold:{color:GOLD,fontWeight:'800'},muted:{color:'#A6A6A6',fontSize:12,marginTop:5,lineHeight:18},coin:{borderWidth:1,borderColor:GOLD,borderRadius:20,paddingHorizontal:10,paddingVertical:7},coinText:{color:GOLD,fontSize:9,fontWeight:'800'},content:{padding:18,paddingBottom:28},heading:{color:'#FFF',fontSize:26,fontWeight:'800',marginBottom:16},hero:{backgroundColor:'#17130B',borderColor:'#57421C',borderWidth:1,borderRadius:18,padding:20,marginBottom:22},heroEyebrow:{color:GOLD,fontSize:10,fontWeight:'800',letterSpacing:1},heroTitle:{color:'#FFF',fontSize:24,fontWeight:'900',marginTop:12,lineHeight:31},section:{color:'#FFF',fontSize:18,fontWeight:'800',marginBottom:12},grid:{flexDirection:'row',flexWrap:'wrap',justifyContent:'space-between'},tile:{width:'48%',backgroundColor:'#151515',borderColor:'#30291C',borderWidth:1,borderRadius:14,padding:14,marginBottom:12,minHeight:76,justifyContent:'center'},tileTitle:{color:'#FFF',fontSize:15,fontWeight:'800'},row:{flexDirection:'row',justifyContent:'space-between',alignItems:'center'},notice:{color:GOLD,backgroundColor:'#19150D',borderRadius:10,padding:12,marginTop:14,fontSize:12,lineHeight:18},panel:{backgroundColor:'#151515',borderColor:'#30291C',borderWidth:1,borderRadius:14,padding:16,marginBottom:14,gap:10},nav:{flexDirection:'row',borderTopWidth:1,borderTopColor:'#29231A',paddingTop:10,paddingBottom:34,backgroundColor:'#0D0D0D'},navItem:{flex:1,alignItems:'center',paddingVertical:8},navText:{color:'#777',fontSize:11,fontWeight:'700'},navActive:{color:GOLD},field:{backgroundColor:'#222',borderRadius:10,padding:13,color:'#FFF',marginTop:10},action:{backgroundColor:GOLD,borderRadius:10,padding:14,alignItems:'center',marginTop:12},actionText:{color:'#080808',fontWeight:'900'},error:{color:'#FF7777',fontSize:12},balance:{color:GOLD,fontSize:26,fontWeight:'900'}
});
