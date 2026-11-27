import type { Request, Response } from 'express';
import type { AuthenticatedRequest } from '../middleware/auth.ts';
import {
  fetchAuthRegIndexDoc,
  sendPasswordResetWithFirebaseRest,
  verifyPasswordWithFirebaseRest,
} from '../services/firebaseRestService.ts';
import { AUTH_LOOKUP_SECRET, loadFirebaseConfig } from '../utils/config.ts';
import {
  computeRegisterIndexId,
  normalizeRegisterNumber,
  sealRegisterPayload,
  unsealRegisterPayload,
} from '../utils/crypto.ts';
import {
  forgotPasswordBodySchema,
  loginWithRegisterBodySchema,
  REGISTER_NUMBER_REGEX,
  registerNumberBodySchema,
} from '../validators/authValidators.ts';

export async function checkRegisterAvailable(req: Request, res: Response) {
  const cfg = loadFirebaseConfig();
  if (!cfg) {
    return res.status(503).json({ error: 'Firebase project is not configured.' });
  }
  if (!AUTH_LOOKUP_SECRET) {
    return res.status(503).json({ error: 'Server authentication lookup secret is not configured.' });
  }

  const parsed = registerNumberBodySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Register Number is required.' });
  }

  const normalizedRegNo = normalizeRegisterNumber(parsed.data.registerNumber);
  if (!REGISTER_NUMBER_REGEX.test(normalizedRegNo)) {
    return res.status(400).json({
      error: 'Register Number must be 3–40 characters using letters, numbers, hyphens, or underscores.',
    });
  }

  try {
    const indexId = computeRegisterIndexId(cfg.projectId, normalizedRegNo);
    const existing = await fetchAuthRegIndexDoc(cfg, indexId);
    if (existing) {
      return res.status(409).json({
        available: false,
        normalizedRegNo,
        error: 'This Register Number is already registered. Please sign in or reset your password.',
      });
    }
    return res.json({ available: true, normalizedRegNo });
  } catch {
    return res.status(500).json({
      error: 'Unable to verify Register Number uniqueness right now.',
    });
  }
}

export async function sealRegisterLookup(req: AuthenticatedRequest, res: Response) {
  const cfg = loadFirebaseConfig();
  if (!cfg) {
    return res.status(503).json({ error: 'Firebase project is not configured.' });
  }
  if (!AUTH_LOOKUP_SECRET) {
    return res.status(503).json({ error: 'Server authentication lookup secret is not configured.' });
  }

  const decoded = req.firebaseUser;
  if (!decoded) {
    return res.status(401).json({ error: 'Firebase authentication token required.' });
  }

  const parsed = registerNumberBodySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Register Number is required.' });
  }

  const normalizedRegNo = normalizeRegisterNumber(parsed.data.registerNumber);
  if (!REGISTER_NUMBER_REGEX.test(normalizedRegNo)) {
    return res.status(400).json({
      error: 'Register Number must be 3–40 characters using letters, numbers, hyphens, or underscores.',
    });
  }

  try {
    const uid = decoded.uid;
    const email = (decoded.email || '').trim().toLowerCase();
    if (!uid || !email) {
      return res.status(400).json({ error: 'Authenticated Firebase account must have a valid email.' });
    }

    const indexId = computeRegisterIndexId(cfg.projectId, normalizedRegNo);
    const existing = await fetchAuthRegIndexDoc(cfg, indexId);
    if (existing && existing.uid !== uid) {
      return res.status(409).json({
        error: 'This Register Number is already registered to another account.',
      });
    }

    const sealedPayload = sealRegisterPayload(cfg.projectId, {
      uid,
      email,
      registerNumber: normalizedRegNo,
    });

    return res.json({
      normalizedRegNo,
      indexId,
      sealedPayload,
    });
  } catch {
    return res.status(500).json({
      error: 'Unable to seal Register Number lookup.',
    });
  }
}

export async function loginWithRegister(req: Request, res: Response) {
  const cfg = loadFirebaseConfig();
  if (!cfg) {
    return res.status(503).json({ error: 'Firebase project is not configured.' });
  }
  if (!AUTH_LOOKUP_SECRET) {
    return res.status(503).json({ error: 'Server authentication lookup secret is not configured.' });
  }

  const parsed = loginWithRegisterBodySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Register Number and password are required.' });
  }

  const normalizedRegNo = normalizeRegisterNumber(parsed.data.registerNumber);
  if (!REGISTER_NUMBER_REGEX.test(normalizedRegNo)) {
    return res.status(400).json({ error: 'Invalid Register Number format.' });
  }

  try {
    const indexId = computeRegisterIndexId(cfg.projectId, normalizedRegNo);
    const record = await fetchAuthRegIndexDoc(cfg, indexId);
    if (!record) {
      return res.status(401).json({
        error: 'Invalid Register Number or password.',
        code: 'auth/invalid-credential',
      });
    }

    let unsealed: { uid: string; email: string; registerNumber: string };
    try {
      unsealed = unsealRegisterPayload(cfg.projectId, record.sealedPayload);
    } catch {
      return res.status(401).json({
        error: 'Invalid Register Number or password.',
        code: 'auth/invalid-credential',
      });
    }

    if (unsealed.uid !== record.uid || unsealed.registerNumber !== normalizedRegNo) {
      return res.status(401).json({
        error: 'Invalid Register Number or password.',
        code: 'auth/invalid-credential',
      });
    }

    const authResult = await verifyPasswordWithFirebaseRest(cfg, unsealed.email, parsed.data.password);
    if (!authResult.ok) {
      const fbErr = authResult.errorMessage || '';
      if (fbErr.includes('PASSWORD_LOGIN_DISABLED') || fbErr.includes('OPERATION_NOT_ALLOWED')) {
        return res.status(400).json({
          error:
            'Email/Password sign-in is not yet enabled in Firebase Console. Use Google Sign-In below or enable Email/Password in Firebase Authentication.',
          code: 'auth/operation-not-allowed',
        });
      }
      if (fbErr.includes('USER_DISABLED')) {
        return res.status(403).json({
          error: 'This account has been disabled. Please contact an MSAJCE campus administrator.',
          code: 'auth/user-disabled',
        });
      }
      if (fbErr.includes('TOO_MANY_ATTEMPTS_TRY_LATER')) {
        return res.status(429).json({
          error: 'Too many failed login attempts. Please wait a couple of minutes and try again.',
          code: 'auth/too-many-requests',
        });
      }
      return res.status(401).json({
        error: 'Invalid Register Number or password.',
        code: 'auth/invalid-credential',
      });
    }

    if (authResult.localId !== unsealed.uid) {
      return res.status(401).json({
        error: 'Account identity mismatch. Please contact support.',
        code: 'auth/invalid-credential',
      });
    }

    return res.json({
      verified: true,
      email: unsealed.email,
      uid: unsealed.uid,
      normalizedRegNo,
    });
  } catch {
    return res.status(500).json({
      error: 'Unable to process login right now.',
    });
  }
}

export async function forgotPassword(req: Request, res: Response) {
  const cfg = loadFirebaseConfig();
  if (!cfg) {
    return res.status(503).json({ error: 'Firebase project is not configured.' });
  }
  if (!AUTH_LOOKUP_SECRET) {
    return res.status(503).json({ error: 'Server authentication lookup secret is not configured.' });
  }

  const parsed = forgotPasswordBodySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Please provide your Register Number or registered email.' });
  }

  const genericMsg =
    'If an account is registered with those details, a Firebase password reset link has been sent to its registered email address.';

  try {
    let targetEmail: string | null = null;
    if (parsed.data.mode === 'register_number') {
      const normalizedRegNo = normalizeRegisterNumber(parsed.data.identifier);
      if (!REGISTER_NUMBER_REGEX.test(normalizedRegNo)) {
        return res.status(400).json({ error: 'Invalid Register Number format.' });
      }
      const indexId = computeRegisterIndexId(cfg.projectId, normalizedRegNo);
      const record = await fetchAuthRegIndexDoc(cfg, indexId);
      if (record) {
        const unsealed = unsealRegisterPayload(cfg.projectId, record.sealedPayload);
        if (unsealed.uid === record.uid && unsealed.registerNumber === normalizedRegNo) {
          targetEmail = unsealed.email;
        }
      }
    } else {
      const candidateEmail = parsed.data.identifier.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidateEmail)) {
        return res.status(400).json({ error: 'Please enter a valid email address.' });
      }
      targetEmail = candidateEmail;
    }

    if (targetEmail) {
      const continueUrl = (process.env.APP_URL || '').trim() || `https://${cfg.authDomain}`;
      await sendPasswordResetWithFirebaseRest(cfg, targetEmail, continueUrl);
    }

    return res.json({ ok: true, message: genericMsg });
  } catch {
    return res.status(500).json({
      error: 'Unable to send password reset request.',
    });
  }
}
