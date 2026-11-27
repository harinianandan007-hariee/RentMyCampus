import { Router } from 'express';
import {
  checkRegisterAvailable,
  forgotPassword,
  loginWithRegister,
  sealRegisterLookup,
} from '../controllers/authController.ts';
import { requireFirebaseBearerToken } from '../middleware/auth.ts';
import { rateLimit } from '../middleware/rateLimit.ts';

const router = Router();

router.post('/check-register-available', rateLimit(25, 60_000), checkRegisterAvailable);
router.post('/seal-register-lookup', rateLimit(20, 60_000), requireFirebaseBearerToken, sealRegisterLookup);
router.post('/login-with-register', rateLimit(15, 60_000), loginWithRegister);
router.post('/forgot-password', rateLimit(10, 60_000), forgotPassword);

export default router;
