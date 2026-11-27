import type { Response } from 'express';
import type { AuthenticatedRequest } from '../middleware/auth.ts';
import { ADMIN_BOOTSTRAP_SECRET, loadFirebaseConfig } from '../utils/config.ts';
import { timingSafeSecretEqual } from '../utils/crypto.ts';
import { verifyBootstrapBodySchema } from '../validators/authValidators.ts';

export async function verifyBootstrap(req: AuthenticatedRequest, res: Response) {
  const cfg = loadFirebaseConfig();
  if (!cfg) {
    return res.status(503).json({ error: 'Firebase project is not provisioned yet.' });
  }
  if (!ADMIN_BOOTSTRAP_SECRET) {
    return res.status(503).json({
      error: 'ADMIN_BOOTSTRAP_SECRET is not configured in server environment secrets.',
    });
  }

  const decoded = req.firebaseUser;
  if (!decoded) {
    return res.status(401).json({ error: 'Firebase authentication token required.' });
  }

  const parsed = verifyBootstrapBodySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Setup secret is required.' });
  }

  if (!decoded.email_verified) {
    return res.status(403).json({ error: 'Your email must be verified before claiming Super Admin.' });
  }
  if (!timingSafeSecretEqual(parsed.data.setupSecret, ADMIN_BOOTSTRAP_SECRET)) {
    return res.status(403).json({ error: 'Invalid ADMIN_BOOTSTRAP_SECRET.' });
  }

  return res.json({
    verified: true,
    uid: decoded.uid,
    email: decoded.email || null,
  });
}
