import { initializeApp, getApp, getApps } from 'firebase/app';
import { getAuth } from 'firebase/auth';

// Client configuration copied from this app's google-services.json.
const firebaseConfig = {
  apiKey: 'AIzaSyCoyB-9UPuSshJNpmCyKRLKKU2qr0pUTOo',
  authDomain: 'bdm-sports.firebaseapp.com',
  projectId: 'bdm-sports',
  storageBucket: 'bdm-sports.firebasestorage.app',
  messagingSenderId: '518650054571',
  appId: '1:518650054571:android:089728c8b8c9fc9f8df4ee'
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

// Set EXPO_PUBLIC_WALLET_API_URL to the deployed Cloudflare Worker URL
// before building. No unverified deployment URL is hard-coded here.
export const auth = getAuth(app);
export const WALLET_API = process.env.EXPO_PUBLIC_WALLET_API_URL || '';
