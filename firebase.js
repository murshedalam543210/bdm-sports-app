import { initializeApp, getApp, getApps } from 'firebase/app';
import { initializeAuth, getAuth, getReactNativePersistence } from 'firebase/auth';
import AsyncStorage from '@react-native-async-storage/async-storage';

const firebaseConfig = {
  apiKey: 'AIzaSyCoyB-9UPuSshJNpmCyKRLKKU2qr0pUTOo',
  authDomain: 'bdm-sports.firebaseapp.com',
  projectId: 'bdm-sports',
  storageBucket: 'bdm-sports.firebasestorage.app',
  messagingSenderId: '518650054571',
  appId: '1:518650054571:android:089728c8b8c9fc9f8df4ee'
};
const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
let auth;
try {
  auth = initializeAuth(app, { persistence: getReactNativePersistence(AsyncStorage) });
} catch {
  auth = getAuth(app);
}
export { auth };
export const WALLET_API = process.env.EXPO_PUBLIC_WALLET_API_URL || '';
