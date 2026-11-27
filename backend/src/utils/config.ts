import { getApps, initializeApp } from 'firebase-admin/app';
import fs from 'fs';
import path from 'path';

export interface FirebaseAppletConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId: string;
  storageBucket: string;
}

export const PORT = Number(process.env.PORT || 3000);
export const ADMIN_BOOTSTRAP_SECRET = (process.env.ADMIN_BOOTSTRAP_SECRET || '').trim();
export const AUTH_LOOKUP_SECRET = (process.env.AUTH_LOOKUP_SECRET || ADMIN_BOOTSTRAP_SECRET).trim();

export function loadFirebaseConfig(): FirebaseAppletConfig | null {
  try {
    const configPath = path.resolve('firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return null;
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as FirebaseAppletConfig;
    if (!raw.projectId || raw.projectId === 'remixed-project-id') return null;
    return raw;
  } catch {
    return null;
  }
}

export function ensureFirebaseAdminInitialized(): FirebaseAppletConfig | null {
  const cfg = loadFirebaseConfig();
  if (cfg && getApps().length === 0) {
    initializeApp({ projectId: cfg.projectId });
  }
  return cfg;
}
