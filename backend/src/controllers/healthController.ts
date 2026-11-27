import type { Request, Response } from 'express';
import { ADMIN_BOOTSTRAP_SECRET, AUTH_LOOKUP_SECRET, loadFirebaseConfig } from '../utils/config.ts';

export function getHealthStatus(_req: Request, res: Response) {
  const cfg = loadFirebaseConfig();
  return res.json({
    backend: 'firebase',
    configured: Boolean(cfg),
    projectId: cfg?.projectId || null,
    firestoreDatabaseId: cfg?.firestoreDatabaseId || null,
    storageBucket: cfg?.storageBucket || null,
    bootstrapSecretConfigured: Boolean(ADMIN_BOOTSTRAP_SECRET),
    authLookupConfigured: Boolean(AUTH_LOOKUP_SECRET),
    securityHeadersEnabled: true,
    rateLimitingEnabled: true,
    environment: process.env.NODE_ENV || 'development',
  });
}
