import React, { useEffect, useState } from 'react';
import { SafeAreaView, View, Text, ScrollView, Pressable, StyleSheet, StatusBar, Linking, TextInput, ActivityIndicator } from 'react-native';
import { onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { auth, WALLET_API } from './firebase';

const GOLD = '#E8B84B';
const games = ['Ludo', 'Pool', 'Jhandi Munda', 'Aviator', '777', 'Jackpot', 'Bingo Dice', 'Wonder Blast Jackpot', 'Bingo Spark'];
const tabs = ['Home', 'Games', 'Scores', 'Watch', 'Wallet', 'Referral'];
function Tile({ title, subtitle, onPress }) { return <Pressable onPress={onPress} style={styles.tile}><Text style={styles.tileTitle}>{title}</Text>{!!subtitle && <Text style={styles.muted}>{subtitle}</Text>}</Pressable>; }

export default function App() {
  const [tab, setTab] = useState('Home');
  const [selectedGame, setSelectedGame] = useState('');
  const [user, setUser] = useState(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [wallet, setWallet] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [transferUserId, setTransferUserId] = useState('');
  const [transferAmount, setTransferAmount] = useState('');
  const [seedBusy, setSeedBusy] = useState(false);
  const [referral, setReferral] = useState(null);
  const [referralAdmin, setReferralAdmin] = useState(null);
  const [referralBonusAmount, setReferralBonusAmount] = useState('0');
  const [referralPlayerEnabled, setReferralPlayerEnabled] = useState(false);
  const [referralBonusEnabled, setReferralBonusEnabled] = useState(false);
  const [referralCodeInput, setReferralCodeInput] = useState('');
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
        {tab === 'Games' && <><Text style={styles.muted}>Game catalogue only; gameplay is not connected yet.</Text><View style={styles.grid}>{games.map(g => <Tile key={g} title={g} subtitle="Virtual coins only" onPress={() => setSelectedGame(g)} />)}</View>{!!selectedGame && <View style={styles.panel}><Text style={styles.tileTitle}>{selectedGame}</Text><Text style={styles.muted}>Gameplay is not available yet.</Text><Pressable onPress={() => setSelectedGame('')}><Text style={styles.gold}>Close</Text></Pressable></View>}</>}
        {tab === 'Scores' && <><View style={styles.panel}><Text style={styles.tileTitle}>Cricket Live Hub</Text><Text style={styles.muted}>Live score provider is not connected yet.</Text></View><View style={styles.panel}><Text style={styles.tileTitle}>Football Live Hub</Text><Text style={styles.muted}>Live score provider is not connected yet.</Text></View><Tile title="Cricbuzz" subtitle="Open official scores website" onPress={() => Linking.openURL('https://www.cricbuzz.com/')} /></>}
        {tab === 'Watch' && <View>
          <View style={styles.hero}>
            <Text style={styles.heroEyebrow}>BDM SPORTS • OFFICIAL WATCH HUB</Text>
            <Text style={styles.heroTitle}>Live Sports, the right way.</Text>
            <Text style={styles.muted}>Find official broadcasters for cricket and football. Playback, subscriptions and regional availability are controlled by each broadcaster.</Text>
          </View>
          <View style={styles.panel}>
            <Text style={styles.tileTitle}>🏏 Cricket</Text>
            <Text style={styles.muted}>Official destinations for live matches, highlights and schedules.</Text>
            <Pressable style={styles.action} onPress={() => Linking.openURL('https://www.tsports.com/')}><Text style={styles.actionText}>T Sports • Official website</Text></Pressable>
            <Pressable style={styles.action} onPress={() => Linking.openURL('https://www.youtube.com/@gtvhdbd')}><Text style={styles.actionText}>GTV • Verified YouTube channel</Text></Pressable>
            <Pressable style={styles.action} onPress={() => Linking.openURL('https://www.hotstar.com/in')}><Text style={styles.actionText}>Star Sports digital partner • JioHotstar (India)</Text></Pressable>
            <Text style={styles.muted}>JioHotstar availability depends on country, event rights and subscription. T Sports may also require a paid account for live streams.</Text>
          </View>
          <View style={styles.panel}>
            <Text style={styles.tileTitle}>⚽ Football</Text>
            <Text style={styles.muted}>Choose an official broadcaster for the specific league or match. Rights vary by tournament and country.</Text>
            <Pressable style={styles.action} onPress={() => Linking.openURL('https://www.tsports.com/')}><Text style={styles.actionText}>Check T Sports official coverage</Text></Pressable>
            <Pressable style={styles.action} onPress={() => Linking.openURL('https://www.hotstar.com/in')}><Text style={styles.actionText}>Check JioHotstar official coverage</Text></Pressable>
          </View>
          <View style={styles.panel}>
            <Text style={styles.tileTitle}>More channels coming</Text>
            <Text style={styles.muted}>G Sports and Star Max are not activated yet. Their official streaming destinations and permission must be verified first.</Text>
          </View>
          <Text style={styles.notice}>BDM Sports does not host, record or rebroadcast third-party TV channels. Only broadcaster-authorized streams and official links are listed. Data charges and broadcaster subscriptions may apply.</Text>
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
        {tab === 'Wallet' && <View style={styles.panel}><Text style={styles.tileTitle}>Virtual Wallet</Text>{wallet ? <><Text style={styles.balance}>{Number(wallet.balance).toLocaleString()} coins</Text><Text style={styles.muted}>Latest transactions</Text>{(wallet.transactions || []).map(tx => <Text key={tx.id} style={styles.muted}>{tx.type} • {tx.amount} • {tx.created_at}</Text>)}</> : <Text style={styles.muted}>Loading wallet…</Text>}{!!message && <Text style={styles.error}>{message}</Text>}{wallet?.isMainAdmin && <><Text style={styles.section}>Main Admin wallet setup</Text><Text style={styles.muted}>One-time initialization: 30,000 virtual coins. This action is permanently limited to one initialization.</Text><Pressable disabled={busy || seedBusy} onPress={initializeAdminWallet} style={styles.action}><Text style={styles.actionText}>{seedBusy ? 'Initializing…' : 'Initialize Main Admin Wallet (30,000)'}</Text></Pressable><Text style={styles.section}>Main Admin: transfer coins</Text><TextInput value={transferUserId} onChangeText={setTransferUserId} placeholder="Player Firebase UID" placeholderTextColor="#888" autoCapitalize="none" style={styles.field}/><TextInput value={transferAmount} onChangeText={setTransferAmount} placeholder="Whole coin amount" placeholderTextColor="#888" keyboardType="number-pad" style={styles.field}/><Pressable disabled={busy} onPress={transferCoins} style={styles.action}><Text style={styles.actionText}>Transfer virtual coins</Text></Pressable></>}<Text style={styles.notice}>Main Admin transfers only • No player-to-player transfers • No cash-out</Text></View>}
      </>}
    </ScrollView>
    {!!user && <View style={styles.nav}>{tabs.map(t => <Pressable key={t} onPress={() => { setTab(t); setSelectedGame(''); }} style={styles.navItem}><Text style={[styles.navText, tab === t && styles.navActive]}>{t}</Text></Pressable>)}</View>}
  </SafeAreaView>;
}
const styles = StyleSheet.create({
 safe:{flex:1,backgroundColor:'#080808'},header:{paddingHorizontal:18,paddingVertical:16,borderBottomWidth:1,borderBottomColor:'#29231A',flexDirection:'row',justifyContent:'space-between',alignItems:'center'},brand:{color:'#FFF',fontSize:22,fontWeight:'900',letterSpacing:1},gold:{color:GOLD,fontWeight:'800'},muted:{color:'#A6A6A6',fontSize:12,marginTop:5,lineHeight:18},coin:{borderWidth:1,borderColor:GOLD,borderRadius:20,paddingHorizontal:10,paddingVertical:7},coinText:{color:GOLD,fontSize:9,fontWeight:'800'},content:{padding:18,paddingBottom:28},heading:{color:'#FFF',fontSize:26,fontWeight:'800',marginBottom:16},hero:{backgroundColor:'#17130B',borderColor:'#57421C',borderWidth:1,borderRadius:18,padding:20,marginBottom:22},heroEyebrow:{color:GOLD,fontSize:10,fontWeight:'800',letterSpacing:1},heroTitle:{color:'#FFF',fontSize:24,fontWeight:'900',marginTop:12,lineHeight:31},section:{color:'#FFF',fontSize:18,fontWeight:'800',marginBottom:12},grid:{flexDirection:'row',flexWrap:'wrap',justifyContent:'space-between'},tile:{width:'48%',backgroundColor:'#151515',borderColor:'#30291C',borderWidth:1,borderRadius:14,padding:14,marginBottom:12,minHeight:76,justifyContent:'center'},tileTitle:{color:'#FFF',fontSize:15,fontWeight:'800'},notice:{color:GOLD,backgroundColor:'#19150D',borderRadius:10,padding:12,marginTop:14,fontSize:12,lineHeight:18},panel:{backgroundColor:'#151515',borderColor:'#30291C',borderWidth:1,borderRadius:14,padding:16,marginBottom:14,gap:10},nav:{flexDirection:'row',borderTopWidth:1,borderTopColor:'#29231A',paddingTop:10,paddingBottom:34,backgroundColor:'#0D0D0D'},navItem:{flex:1,alignItems:'center',paddingVertical:8},navText:{color:'#777',fontSize:11,fontWeight:'700'},navActive:{color:GOLD},field:{backgroundColor:'#222',borderRadius:10,padding:13,color:'#FFF',marginTop:10},action:{backgroundColor:GOLD,borderRadius:10,padding:14,alignItems:'center',marginTop:12},actionText:{color:'#080808',fontWeight:'900'},error:{color:'#FF7777',fontSize:12},balance:{color:GOLD,fontSize:26,fontWeight:'900'}
});
