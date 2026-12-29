import React, { useState } from 'react';
import { SafeAreaView, View, Text, ScrollView, Pressable, StyleSheet, StatusBar, Linking } from 'react-native';

const GOLD = '#E8B84B';
const games = ['Ludo', 'Pool', 'Jhandi Munda', 'Aviator', '777', 'Jackpot', 'Bingo Dice', 'Wonder Blast Jackpot', 'Bingo Spark'];
const tabs = ['Home', 'Games', 'Scores', 'Watch', 'Wallet'];

function Tile({ title, subtitle, onPress }) {
  return <Pressable onPress={onPress} style={styles.tile}>
    <Text style={styles.tileTitle}>{title}</Text>
    {!!subtitle && <Text style={styles.muted}>{subtitle}</Text>}
  </Pressable>;
}

export default function App() {
  const [tab, setTab] = useState('Home');
  const [selectedGame, setSelectedGame] = useState('');
  const heading = tab === 'Home' ? 'Welcome to BDM' : tab;
  return <SafeAreaView style={styles.safe}>
    <StatusBar barStyle="light-content" backgroundColor="#080808" />
    <View style={styles.header}>
      <View><Text style={styles.brand}>BDM <Text style={styles.gold}>SPORTS</Text></Text><Text style={styles.muted}>SPORTS • GAMES • COMMUNITY</Text></View>
      <View style={styles.coin}><Text style={styles.coinText}>VIRTUAL COINS</Text></View>
    </View>
    <ScrollView contentContainerStyle={styles.content}>
      <Text style={styles.heading}>{heading}</Text>
      {tab === 'Home' && <>
        <View style={styles.hero}><Text style={styles.heroEyebrow}>YOUR DAILY SPORTS HUB</Text><Text style={styles.heroTitle}>Play smart. Follow every match.</Text><Text style={styles.muted}>Scores, games and community in one place.</Text></View>
        <Text style={styles.section}>Explore</Text>
        <View style={styles.grid}>
          <Tile title="Gaming Lounge" subtitle="9 games" onPress={() => setTab('Games')} />
          <Tile title="Live Scores" subtitle="Cricket & Football" onPress={() => setTab('Scores')} />
          <Tile title="Watch Hub" subtitle="Official links only" onPress={() => setTab('Watch')} />
          <Tile title="Virtual Wallet" subtitle="Coin activity" onPress={() => setTab('Wallet')} />
        </View>
        <Text style={styles.notice}>Virtual coins only • No real money • No cash-out</Text>
      </>}
      {tab === 'Games' && <>
        <Text style={styles.muted}>Choose a game. Gameplay and secure server-backed play are not connected in this MVP.</Text>
        <View style={styles.grid}>{games.map(g => <Tile key={g} title={g} subtitle="Virtual coins only" onPress={() => setSelectedGame(g)} />)}</View>
        {!!selectedGame && <View style={styles.panel}><Text style={styles.tileTitle}>{selectedGame}</Text><Text style={styles.muted}>Game catalogue entry only. Gameplay is not available yet.</Text><Pressable onPress={() => setSelectedGame('')}><Text style={styles.gold}>Close</Text></Pressable></View>}
      </>}
      {tab === 'Scores' && <>
        <View style={styles.panel}><Text style={styles.tileTitle}>Cricket Live Hub</Text><Text style={styles.muted}>Live score provider is not connected yet.</Text></View>
        <View style={styles.panel}><Text style={styles.tileTitle}>Football Live Hub</Text><Text style={styles.muted}>Live score provider is not connected yet.</Text></View>
        <Tile title="Cricbuzz" subtitle="Open official scores website" onPress={() => Linking.openURL('https://www.cricbuzz.com/')} />
      </>}
      {tab === 'Watch' && <View style={styles.panel}><Text style={styles.tileTitle}>Watch Hub</Text><Text style={styles.muted}>Only licensed or official broadcast links will be listed here. No streams are configured yet.</Text></View>}
      {tab === 'Wallet' && <View style={styles.panel}><Text style={styles.tileTitle}>Virtual Wallet</Text><Text style={styles.muted}>Wallet balance and transactions require authentication and a secure backend. No balance is displayed in this prototype.</Text><Text style={styles.notice}>Main Admin transfers only • No player-to-player transfers • No cash-out</Text></View>}
    </ScrollView>
    <View style={styles.nav}>{tabs.map(t => <Pressable key={t} onPress={() => { setTab(t); setSelectedGame(''); }} style={styles.navItem}><Text style={[styles.navText, tab === t && styles.navActive]}>{t}</Text></Pressable>)}</View>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#080808' },
  header: { paddingHorizontal: 18, paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: '#29231A', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  brand: { color: '#FFFFFF', fontSize: 22, fontWeight: '900', letterSpacing: 1 },
  gold: { color: GOLD, fontWeight: '800' },
  muted: { color: '#A6A6A6', fontSize: 12, marginTop: 5, lineHeight: 18 },
  coin: { borderWidth: 1, borderColor: GOLD, borderRadius: 20, paddingHorizontal: 10, paddingVertical: 7 },
  coinText: { color: GOLD, fontSize: 9, fontWeight: '800' },
  content: { padding: 18, paddingBottom: 28 },
  heading: { color: '#FFFFFF', fontSize: 26, fontWeight: '800', marginBottom: 16 },
  hero: { backgroundColor: '#17130B', borderColor: '#57421C', borderWidth: 1, borderRadius: 18, padding: 20, marginBottom: 22 },
  heroEyebrow: { color: GOLD, fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  heroTitle: { color: '#FFFFFF', fontSize: 24, fontWeight: '900', marginTop: 12, lineHeight: 31 },
  section: { color: '#FFFFFF', fontSize: 18, fontWeight: '800', marginBottom: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  tile: { width: '48%', backgroundColor: '#151515', borderColor: '#30291C', borderWidth: 1, borderRadius: 14, padding: 14, marginBottom: 12, minHeight: 76, justifyContent: 'center' },
  tileTitle: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  notice: { color: GOLD, backgroundColor: '#19150D', borderRadius: 10, padding: 12, marginTop: 14, fontSize: 12, lineHeight: 18 },
  panel: { backgroundColor: '#151515', borderColor: '#30291C', borderWidth: 1, borderRadius: 14, padding: 16, marginBottom: 14, gap: 10 },
  nav: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: '#29231A', paddingTop: 10, paddingBottom: 34, backgroundColor: '#0D0D0D' },
  navItem: { flex: 1, alignItems: 'center', paddingVertical: 8 },
  navText: { color: '#777777', fontSize: 11, fontWeight: '700' },
  navActive: { color: GOLD }
});