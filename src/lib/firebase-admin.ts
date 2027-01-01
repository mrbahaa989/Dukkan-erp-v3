import fs from 'node:fs';
import path from 'node:path';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';

function resolveFirebaseProjectId(env: NodeJS.ProcessEnv = process.env): string {
  const fromEnv = String(
    env['FIREBASE_PROJECT_ID'] || env['GOOGLE_CLOUD_PROJECT'] || env['GCLOUD_PROJECT'] || ''
  ).trim();
  if (fromEnv) return fromEnv;
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      return String(parsed?.projectId || '').trim();
    }
  } catch {
    // Ignore optional local config read failures in standalone VPS deployments.
  }
  return '';
}

let cachedAuth: Auth | null = null;

function getAdminAuth(): Auth | null {
  if (cachedAuth) return cachedAuth;
  const projectId = resolveFirebaseProjectId();
  if (!projectId && !getApps().length) return null;
  const adminApp = getApps().length ? getApp() : initializeApp({ projectId });
  cachedAuth = getAuth(adminApp);
  return cachedAuth;
}

export async function verifyBearerRequest(authorizationHeader = '') {
  if (!authorizationHeader || !authorizationHeader.startsWith('Bearer ')) {
    return null;
  }
  const auth = getAdminAuth();
  if (!auth) return null;
  const token = authorizationHeader.slice('Bearer '.length).trim();
  if (!token) return null;
  try {
    return await auth.verifyIdToken(token);
  } catch (error) {
    console.error('Error verifying Firebase ID token:', error);
    return null;
  }
}
