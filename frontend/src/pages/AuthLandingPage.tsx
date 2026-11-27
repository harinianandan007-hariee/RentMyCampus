import React, { useEffect, useState } from 'react';
import {
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  sendEmailVerification,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  Hash,
  Lock,
  LogOut,
  Mail,
  RefreshCw,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { auth, FIREBASE_PROJECT_ID } from '../../../database/firebase/firebase';
import {
  bootstrapSuperAdminInFirestore,
  completeRegisterNumberRegistration,
  ensureUserProfileDoc,
  getUserProfileIfExists,
  isValidRegisterNumberFormat,
  normalizeRegisterNumber,
} from '../../../database/firebase/services/firebaseOperations';
import { PRODUCT_ASSETS } from '../utils/productImages';
import { useAuth } from '../context/AuthContext';
import { BrandLogo } from '../components/BrandLogo';
import type { OnboardingIntent } from '../services/onboarding';

type AuthViewMode = 'login' | 'register' | 'forgot_password' | 'bootstrap_admin';
type AuthActionContext = 'login' | 'register' | 'forgot_password' | 'google' | 'verify';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function mapFirebaseAuthError(
  err: unknown,
  context: AuthActionContext
): { message: string; isProviderDisabled?: boolean } {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const rawMessage =
    typeof err === 'object' && err !== null && 'message' in err
      ? String((err as { message?: unknown }).message || '')
      : err instanceof Error
        ? err.message
        : '';

  if (
    code === 'auth/operation-not-allowed' ||
    rawMessage.includes('OPERATION_NOT_ALLOWED') ||
    rawMessage.includes('PASSWORD_LOGIN_DISABLED')
  ) {
    return {
      isProviderDisabled: true,
      message:
        context === 'register'
          ? 'Email/Password sign-up is not yet enabled in Firebase Console. Use Google Sign-In below or enable Email/Password in Firebase Authentication.'
          : 'Email/Password sign-in is not yet enabled in Firebase Console. Use Google Sign-In below or enable Email/Password in Firebase Authentication.',
    };
  }

  switch (code) {
    case 'auth/invalid-email':
      return { message: 'Invalid email address. Please enter a valid email (e.g., name@msajce-edu.in).' };
    case 'auth/missing-email':
      return { message: 'Please enter your email address first.' };
    case 'auth/missing-password':
      return { message: 'Please enter your password.' };
    case 'auth/weak-password':
      return { message: 'Password is too weak. Use at least 8 characters with letters and numbers.' };
    case 'auth/email-already-in-use':
      return { message: 'This email is already registered. Please switch to Sign In or reset your password.' };
    case 'auth/user-not-found':
      return { message: 'Invalid Register Number or password.' };
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
    case 'auth/invalid-login-credentials':
      return { message: 'Invalid Register Number or password.' };
    case 'auth/user-disabled':
      return { message: 'This account has been disabled. Please contact an MSAJCE campus administrator.' };
    case 'auth/too-many-requests':
      return {
        message:
          context === 'verify'
            ? 'Verification email already sent recently. Please wait 1–2 minutes before requesting another link.'
            : 'Too many authentication attempts. Please wait a couple of minutes and try again.',
      };
    case 'auth/network-request-failed':
      return { message: 'Network error while connecting to Firebase Authentication. Check your connection and try again.' };
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return { message: 'Google Sign-In popup was closed before completing authentication.' };
    case 'auth/popup-blocked':
      return { message: 'Browser blocked the Google Sign-In popup. Please allow popups for this site and retry.' };
    case 'auth/unauthorized-domain':
      return {
        message: `This domain is not authorized for Firebase Authentication in project ${FIREBASE_PROJECT_ID}. Add it under Authentication → Settings → Authorized domains.`,
      };
    case 'auth/invalid-api-key':
    case 'auth/app-not-authorized':
    case 'auth/configuration-not-found':
      return {
        message: `Firebase Authentication configuration error for project ${FIREBASE_PROJECT_ID}. Verify Web API key and sign-in providers in Firebase Console.`,
      };
    default:
      return {
        message:
          rawMessage ||
          (context === 'google'
            ? 'Google Sign-In failed.'
            : context === 'register'
              ? 'Registration failed.'
              : context === 'forgot_password'
                ? 'Failed to send password reset request.'
                : 'Unable to sign in.'),
      };
  }
}

export function AuthLandingPage({
  verificationPendingUser,
  googleOnboardingUser,
  initialIntent = 'buyer',
  initialMode = 'login',
  onBack,
  backLabel = 'Back',
  onBrowseGuest,
  onSwitchIntent,
}: {
  verificationPendingUser?: User | null;
  googleOnboardingUser?: User | null;
  initialIntent?: OnboardingIntent;
  initialMode?: AuthViewMode;
  onBack?: () => void;
  backLabel?: string;
  onBrowseGuest?: () => void;
  onSwitchIntent?: (intent: OnboardingIntent) => void;
}) {
  const {
    health,
    refreshProfile,
    refreshHealth,
    authFetch,
    signOut,
    user,
    profile,
    setRegistrationInProgress,
  } = useAuth();

  const isAdminIntent = initialIntent === 'admin';
  const [mode, setMode] = useState<AuthViewMode>(
    isAdminIntent && initialMode === 'register' ? 'login' : initialMode
  );
  const [registerRole, setRegisterRole] = useState<'buyer' | 'seller'>(
    initialIntent === 'seller' ? 'seller' : 'buyer'
  );

  // Primary Auth Fields
  const [registerNumber, setRegisterNumber] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);

  // Forgot Password Mode
  const [forgotMode, setForgotMode] = useState<'register_number' | 'email'>('register_number');
  const [forgotIdentifier, setForgotIdentifier] = useState('');

  // Profile Fields
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [department, setDepartment] = useState('CSE');
  const [yearOfStudy, setYearOfStudy] = useState('2nd Year');

  // Bootstrap Admin Secret
  const [setupSecret, setSetupSecret] = useState('');

  // Status
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [needsEmailProviderHint, setNeedsEmailProviderHint] = useState(false);

  const canBootstrap = Boolean(health?.dbConnected && !health?.superAdminBootstrapped);

  useEffect(() => {
    if (initialIntent === 'seller') {
      setRegisterRole('seller');
    } else if (initialIntent === 'buyer') {
      setRegisterRole('buyer');
    }
    if (initialIntent === 'admin' && mode === 'register') {
      setMode('login');
    }
  }, [initialIntent, mode]);

  useEffect(() => {
    setError(null);
    setInfo(null);
    setNeedsEmailProviderHint(false);
  }, [mode, initialIntent]);

  useEffect(() => {
    if (googleOnboardingUser) {
      setFullName((prev) => prev || googleOnboardingUser.displayName || '');
    }
  }, [googleOnboardingUser]);

  const applySessionPersistence = async () => {
    await setPersistence(auth, rememberMe ? browserLocalPersistence : browserSessionPersistence);
  };

  const handleGoogleSignIn = async () => {
    setBusy(true);
    setError(null);
    setInfo(null);
    setNeedsEmailProviderHint(false);
    try {
      await applySessionPersistence();
      const provider = new GoogleAuthProvider();
      const cred = await signInWithPopup(auth, provider);
      const existing = await getUserProfileIfExists(cred.user.uid);
      if (existing) {
        await ensureUserProfileDoc({
          uid: cred.user.uid,
          email: cred.user.email || '',
          fullName: cred.user.displayName || cred.user.email?.split('@')[0] || 'MSAJCE User',
          emailVerified: cred.user.emailVerified,
        });
      }
      await refreshProfile();
    } catch (err: unknown) {
      const mapped = mapFirebaseAuthError(err, 'google');
      setError(mapped.message);
    } finally {
      setBusy(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setNeedsEmailProviderHint(false);

    const normalizedRegNo = normalizeRegisterNumber(registerNumber);
    if (!isValidRegisterNumberFormat(normalizedRegNo)) {
      setError('Enter a valid Register Number (3–40 letters/numbers, e.g., 311522104001).');
      return;
    }
    if (!password) {
      setError('Please enter your password.');
      return;
    }

    setBusy(true);
    try {
      const lookupRes = await fetch('/api/auth/login-with-register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ registerNumber: normalizedRegNo, password }),
      });
      const lookupJson = (await lookupRes.json()) as {
        verified?: boolean;
        email?: string;
        uid?: string;
        error?: string;
        code?: string;
      };

      if (!lookupRes.ok || !lookupJson.verified || !lookupJson.email || !lookupJson.uid) {
        if (lookupJson.code === 'auth/operation-not-allowed') {
          setNeedsEmailProviderHint(true);
        }
        setError(lookupJson.error || 'Invalid Register Number or password.');
        return;
      }

      await applySessionPersistence();
      const cred = await signInWithEmailAndPassword(auth, lookupJson.email, password);
      await cred.user.reload();
      await cred.user.getIdToken(true);

      if (cred.user.uid !== lookupJson.uid) {
        await signOut();
        setError('Account identity verification failed. Please contact campus support.');
        return;
      }

      if (!cred.user.emailVerified) {
        try {
          await sendEmailVerification(cred.user, { url: window.location.origin });
          setError(
            'Email not verified yet. Please click the verification link we sent to your inbox before accessing your portal.'
          );
          setInfo('A verification link has been sent to your registered email. Check Inbox and Spam, then continue.');
        } catch (verifyErr: unknown) {
          const verifyMapped = mapFirebaseAuthError(verifyErr, 'verify');
          setError('Email not verified yet. Please verify your email using the link sent at registration.');
          setInfo(verifyMapped.message);
        }
        return;
      }

      await refreshProfile();
    } catch (err: unknown) {
      const mapped = mapFirebaseAuthError(err, 'login');
      if (mapped.isProviderDisabled) setNeedsEmailProviderHint(true);
      setError(mapped.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setNeedsEmailProviderHint(false);

    const normalizedRegNo = normalizeRegisterNumber(registerNumber);
    const normalizedEmail = email.trim().toLowerCase();

    if (fullName.trim().length < 2) {
      setError('Please enter your Full Name (at least 2 characters).');
      return;
    }
    if (!isValidRegisterNumberFormat(normalizedRegNo)) {
      setError(
        'Register Number must be 3–40 characters using letters, numbers, hyphens, or underscores (no spaces).'
      );
      return;
    }
    if (!EMAIL_PATTERN.test(normalizedEmail)) {
      setError('Invalid email address. Please enter a valid college or personal email.');
      return;
    }
    if (password.length < 8) {
      setError('Weak password: password must be at least 8 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Password and Confirm Password do not match.');
      return;
    }

    setBusy(true);
    setRegistrationInProgress(true);
    let createdUser: User | null = null;

    try {
      const availRes = await fetch('/api/auth/check-register-available', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ registerNumber: normalizedRegNo }),
      });
      const availJson = (await availRes.json()) as { available?: boolean; error?: string };
      if (!availRes.ok || !availJson.available) {
        setError(
          availJson.error || 'This Register Number is already registered. Please sign in or reset your password.'
        );
        return;
      }

      await applySessionPersistence();
      const cred = await createUserWithEmailAndPassword(auth, normalizedEmail, password);
      createdUser = cred.user;
      await updateProfile(cred.user, { displayName: fullName.trim() });

      const idToken = await cred.user.getIdToken(true);
      const sealRes = await fetch('/api/auth/seal-register-lookup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ registerNumber: normalizedRegNo }),
      });
      const sealJson = (await sealRes.json()) as {
        normalizedRegNo?: string;
        indexId?: string;
        sealedPayload?: string;
        error?: string;
      };
      if (!sealRes.ok || !sealJson.indexId || !sealJson.sealedPayload) {
        throw new Error(sealJson.error || 'Unable to secure Register Number registration.');
      }

      await completeRegisterNumberRegistration({
        uid: cred.user.uid,
        email: cred.user.email || normalizedEmail,
        fullName: fullName.trim(),
        registerNumber: normalizedRegNo,
        indexId: sealJson.indexId,
        sealedPayload: sealJson.sealedPayload,
        emailVerified: cred.user.emailVerified,
        role: registerRole,
        phone: phone.trim() || null,
        department,
        yearOfStudy,
      });

      try {
        await sendEmailVerification(cred.user, { url: window.location.origin });
        setInfo(
          `Registration successful for ${normalizedRegNo}! A one-time email verification link has been sent to your email. Click it to activate your portal—future logins only require your Register Number and Password.`
        );
      } catch (verifyErr: unknown) {
        const mappedVerify = mapFirebaseAuthError(verifyErr, 'verify');
        setInfo(
          `Account created for ${normalizedRegNo}, but the verification email could not be sent right now (${mappedVerify.message}). Use Resend Verification Link below.`
        );
      }

      await refreshProfile();
    } catch (err: unknown) {
      if (createdUser) {
        try {
          await createdUser.delete();
        } catch {
          await signOut().catch(() => undefined);
        }
      }
      const mapped = mapFirebaseAuthError(err, 'register');
      if (mapped.isProviderDisabled) setNeedsEmailProviderHint(true);
      setError(mapped.message);
    } finally {
      setRegistrationInProgress(false);
      setBusy(false);
    }
  };

  const handleCompleteGoogleOnboarding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!googleOnboardingUser) return;
    setError(null);
    setInfo(null);

    const normalizedRegNo = normalizeRegisterNumber(registerNumber);
    if (fullName.trim().length < 2) {
      setError('Please enter your Full Name (at least 2 characters).');
      return;
    }
    if (!isValidRegisterNumberFormat(normalizedRegNo)) {
      setError('Register Number must be 3–40 characters using letters, numbers, hyphens, or underscores.');
      return;
    }

    setBusy(true);
    setRegistrationInProgress(true);
    try {
      const availRes = await fetch('/api/auth/check-register-available', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ registerNumber: normalizedRegNo }),
      });
      const availJson = (await availRes.json()) as { available?: boolean; error?: string };
      if (!availRes.ok || !availJson.available) {
        setError(availJson.error || 'This Register Number is already registered to another account.');
        return;
      }

      const idToken = await googleOnboardingUser.getIdToken(true);
      const sealRes = await fetch('/api/auth/seal-register-lookup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ registerNumber: normalizedRegNo }),
      });
      const sealJson = (await sealRes.json()) as {
        indexId?: string;
        sealedPayload?: string;
        error?: string;
      };
      if (!sealRes.ok || !sealJson.indexId || !sealJson.sealedPayload) {
        setError(sealJson.error || 'Unable to register your Register Number.');
        return;
      }

      await completeRegisterNumberRegistration({
        uid: googleOnboardingUser.uid,
        email: googleOnboardingUser.email || '',
        fullName: fullName.trim(),
        registerNumber: normalizedRegNo,
        indexId: sealJson.indexId,
        sealedPayload: sealJson.sealedPayload,
        emailVerified: googleOnboardingUser.emailVerified,
        role: registerRole,
        phone: phone.trim() || null,
        department,
        yearOfStudy,
      });

      await refreshProfile();
    } catch (err: unknown) {
      const mapped = mapFirebaseAuthError(err, 'register');
      setError(mapped.message);
    } finally {
      setRegistrationInProgress(false);
      setBusy(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setNeedsEmailProviderHint(false);

    const identifier =
      forgotMode === 'register_number'
        ? normalizeRegisterNumber(forgotIdentifier)
        : forgotIdentifier.trim().toLowerCase();

    if (forgotMode === 'register_number' && !isValidRegisterNumberFormat(identifier)) {
      setError('Enter a valid Register Number (3–40 letters/numbers).');
      return;
    }
    if (forgotMode === 'email' && !EMAIL_PATTERN.test(identifier)) {
      setError('Invalid email address. Please enter your registered email address.');
      return;
    }

    setBusy(true);
    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: forgotMode, identifier }),
      });
      const json = (await res.json()) as { ok?: boolean; message?: string; error?: string };
      if (!res.ok) {
        setError(json.error || 'Unable to send password reset link.');
        return;
      }
      setInfo(
        json.message ||
          'If an account matches those details, a Firebase password reset link has been sent to its registered email address.'
      );
    } catch (err: unknown) {
      const mapped = mapFirebaseAuthError(err, 'forgot_password');
      setError(mapped.message);
    } finally {
      setBusy(false);
    }
  };

  const handleBootstrapAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      setError('Sign in first using Google Sign-In or your Register Number account, then enter ADMIN_BOOTSTRAP_SECRET.');
      return;
    }
    setBusy(true);
    setError(null);
    setInfo(null);

    try {
      const res = await authFetch('/api/setup/verify-bootstrap', {
        method: 'POST',
        body: JSON.stringify({ setupSecret }),
      });
      const json = await res.json();
      if (!res.ok || !json.verified) {
        setError(json.error || 'Failed to verify ADMIN_BOOTSTRAP_SECRET.');
        setBusy(false);
        return;
      }

      await bootstrapSuperAdminInFirestore({
        uid: user.uid,
        email: user.email || '',
        fullName: profile?.fullName || user.displayName || 'Super Admin',
      });

      await refreshProfile();
      await refreshHealth();
      setInfo(
        'Super Admin initialized, all 19 official sections & catalogue seeded, and bootstrap is permanently locked.'
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Super Admin bootstrap failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleResendVerification = async () => {
    if (!auth.currentUser) return;
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      await sendEmailVerification(auth.currentUser, { url: window.location.origin });
      setInfo('A new verification link was sent to your email address. Check Inbox and Spam.');
    } catch (err: unknown) {
      const mapped = mapFirebaseAuthError(err, 'verify');
      setError(mapped.message);
    } finally {
      setBusy(false);
    }
  };

  const inputClass =
    'w-full min-h-[44px] px-3.5 py-2 text-sm bg-[#FFFEFA] border border-[#E3E3D9] rounded-xl text-[#293129] placeholder:text-[#96998E] focus:outline-none focus:border-[#536B57] transition-colors';

  return (
    <div className="min-h-screen bg-[#F7F5EC] text-[#293129] flex flex-col justify-center py-6 px-4 sm:px-6 lg:px-8">
      <div className="w-full max-w-5xl mx-auto space-y-4">
        {(onBack || onBrowseGuest) && !verificationPendingUser && !googleOnboardingUser && (
          <div className="flex items-center justify-between gap-3 px-1">
            {onBack ? (
              <button
                type="button"
                onClick={onBack}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#737B70] hover:text-[#536B57] transition-colors py-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                {backLabel}
              </button>
            ) : (
              <span />
            )}
            {onBrowseGuest && !isAdminIntent && (
              <button
                type="button"
                onClick={onBrowseGuest}
                className="text-xs font-medium text-[#536B57] hover:text-[#435947] transition-colors py-1.5 cursor-pointer"
              >
                Explore catalogue as guest →
              </button>
            )}
          </div>
        )}

        <div className="w-full grid grid-cols-1 lg:grid-cols-12 bg-[#FFFEFA] border border-[#E3E3D9] rounded-3xl rmc-shadow-md overflow-hidden">
          {/* Left Warm Sage Editorial Panel */}
          <aside className="lg:col-span-5 bg-[#F0EFE6] border-b lg:border-b-0 lg:border-r border-[#E3E3D9] p-6 sm:p-8 lg:p-10 flex flex-col justify-between gap-6">
            <div className="space-y-6">
              <div className="flex items-center gap-3">
                <BrandLogo className="w-10 h-10 shrink-0" />
                <div>
                  <h1 className="font-heading text-lg font-bold tracking-tight text-[#293129] leading-tight">
                    RentMyCampus
                  </h1>
                  <p className="text-xs text-[#737B70]">Your Campus. One Platform.</p>
                </div>
              </div>

              <div className="space-y-3 pt-1">
                <span className="inline-block px-2.5 py-1 rounded-lg bg-[#E5EBE0] border border-[#A7B9A2]/60 text-[11px] font-semibold text-[#536B57]">
                  {isAdminIntent
                    ? 'Restricted Operations Access'
                    : initialIntent === 'seller'
                      ? 'Seller Onboarding'
                      : 'MSAJCE Campus Storefront'}
                </span>
                <h2 className="font-heading text-2xl sm:text-[26px] font-semibold leading-snug text-[#293129]">
                  {isAdminIntent
                    ? 'Campus Administration & Inventory Control'
                    : initialIntent === 'seller'
                      ? 'Submit Campus Gear for Direct Acquisition'
                      : 'Engineering Gear, Stationery & Print Desk'}
                </h2>
                <p className="text-xs sm:text-sm text-[#737B70] leading-relaxed">
                  {isAdminIntent
                    ? 'Sign in with an authorised administrator account. Permissions are strictly verified against Firestore role records.'
                    : initialIntent === 'seller'
                      ? 'Mohamed Sathak A.J. College of Engineering (MSAJCE), Chennai. Register or sign in with your Register Number to submit gear for review.'
                      : 'Mohamed Sathak A.J. College of Engineering (MSAJCE), Chennai. Sign in using your unique Register Number and Password.'}
                </p>
              </div>

              {!isAdminIntent && (
                <div className="hidden sm:block rounded-2xl overflow-hidden border border-[#E3E3D9] bg-[#FFFEFA]">
                  <img
                    src={PRODUCT_ASSETS.heroCampus}
                    alt="MSAJCE engineering desk with drafting tools, scientific calculator, and electronics kit"
                    className="w-full h-36 object-cover"
                  />
                </div>
              )}
            </div>

            <div className="space-y-2.5 pt-4 border-t border-[#E3E3D9] text-xs text-[#737B70]">
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#536B57] shrink-0" />
                <span>19 Official Sections · 59 Products &amp; 10 Combo Kits</span>
              </div>
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#536B57] shrink-0" />
                <span>A4 Print ₹0.50/p Single · ₹1.00/p Double · ₹20 Bind</span>
              </div>
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#536B57] shrink-0" />
                <span>Free ₹0 Classroom Delivery &amp; Takeaway Desk</span>
              </div>
            </div>
          </aside>

          {/* Right Authentication Surface */}
          <section className="lg:col-span-7 p-6 sm:p-8 lg:p-10 bg-[#FFFEFA] flex flex-col justify-center">
            {verificationPendingUser ? (
              <div className="space-y-5 max-w-md mx-auto w-full">
                <div className="space-y-1.5">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#536B57] uppercase tracking-wider">
                    <Mail className="w-4 h-4" />
                    One-Time Email Verification
                  </span>
                  <h2 className="font-heading text-xl font-semibold text-[#293129]">
                    Verify your college email address
                  </h2>
                  <p className="text-xs sm:text-sm text-[#737B70] leading-relaxed">
                    We sent a verification link to{' '}
                    <strong className="text-[#293129]">{verificationPendingUser.email}</strong>. Click the link in
                    your inbox to activate your account. Subsequent logins only need your Register Number and Password.
                  </p>
                </div>

                {error && (
                  <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
                    {error}
                  </div>
                )}
                {info && (
                  <div className="p-3.5 rounded-xl bg-[#E5EBE0] border border-[#A7B9A2] text-xs text-[#435947]">
                    {info}
                  </div>
                )}

                <div className="flex flex-col gap-2.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      setError(null);
                      try {
                        const fresh = await refreshProfile();
                        if (fresh && !fresh.emailVerified) {
                          setError(
                            'Email not verified yet. Please click the verification link in your email inbox (check Spam too), then click Continue.'
                          );
                        }
                      } catch (err: unknown) {
                        const mapped = mapFirebaseAuthError(err, 'verify');
                        setError(mapped.message);
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#536B57] hover:bg-[#435947] text-[#FFFEFA] text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
                    I Verified My Email — Continue to Portal
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleResendVerification}
                    className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-[#E3E3D9] hover:bg-[#F0EFE6] text-[#293129] text-xs font-medium transition-colors cursor-pointer"
                  >
                    Resend Verification Link
                  </button>
                  <button
                    type="button"
                    onClick={signOut}
                    className="w-full min-h-[44px] px-4 py-2 rounded-xl text-xs font-medium text-[#737B70] hover:text-[#293129] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Use a Different Account / Back to Sign In
                  </button>
                </div>
              </div>
            ) : googleOnboardingUser && mode !== 'bootstrap_admin' ? (
              <div className="space-y-4 max-w-md mx-auto w-full">
                <div>
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#536B57] uppercase tracking-wider">
                    <UserPlus className="w-4 h-4" />
                    Complete Google Registration
                  </span>
                  <h2 className="font-heading text-xl font-semibold text-[#293129] mt-1">
                    Link your Register Number
                  </h2>
                  <p className="text-xs text-[#737B70] mt-1">
                    Signed in as <strong className="text-[#293129]">{googleOnboardingUser.email}</strong>. Enter your
                    unique Register Number and campus profile to enter RentMyCampus.
                  </p>
                </div>

                {error && (
                  <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
                    {error}
                  </div>
                )}
                {info && (
                  <div className="p-3.5 rounded-xl bg-[#E5EBE0] border border-[#A7B9A2] text-xs text-[#435947]">
                    {info}
                  </div>
                )}

                <form onSubmit={handleCompleteGoogleOnboarding} className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-[#293129] mb-1">Account Type</label>
                    <div className="grid grid-cols-2 gap-2">
                      {(
                        [
                          { id: 'buyer', label: 'Student Buyer' },
                          { id: 'seller', label: 'Campus Seller' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setRegisterRole(opt.id)}
                          className={`min-h-[44px] px-3 py-2 text-xs font-medium rounded-xl border transition-colors cursor-pointer ${
                            registerRole === opt.id
                              ? 'bg-[#E5EBE0] border-[#536B57] text-[#536B57]'
                              : 'bg-[#FFFEFA] border-[#E3E3D9] text-[#737B70]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#293129] mb-1">Full Name</label>
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Your full name"
                      className={inputClass}
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[#293129] mb-1">Register Number</label>
                      <input
                        type="text"
                        required
                        value={registerNumber}
                        onChange={(e) => setRegisterNumber(e.target.value.toUpperCase())}
                        placeholder="311522104001"
                        className={`${inputClass} font-mono uppercase`}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#293129] mb-1">Phone (Optional)</label>
                      <input
                        type="tel"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="9876543210"
                        className={inputClass}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[#293129] mb-1">Department</label>
                      <select
                        value={department}
                        onChange={(e) => setDepartment(e.target.value)}
                        className={inputClass}
                      >
                        <option value="CSE">CSE</option>
                        <option value="ECE">ECE</option>
                        <option value="EEE">EEE</option>
                        <option value="MECH">MECH</option>
                        <option value="CIVIL">CIVIL</option>
                        <option value="IT">IT</option>
                        <option value="AI&DS">AI&amp;DS</option>
                        <option value="S&H">Science &amp; Humanities</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#293129] mb-1">Year / Role</label>
                      <select
                        value={yearOfStudy}
                        onChange={(e) => setYearOfStudy(e.target.value)}
                        className={inputClass}
                      >
                        <option value="1st Year">1st Year</option>
                        <option value="2nd Year">2nd Year</option>
                        <option value="3rd Year">3rd Year</option>
                        <option value="4th Year">4th Year</option>
                        <option value="Faculty / Staff">Faculty / Staff</option>
                        <option value="External Supplier">External Supplier</option>
                      </select>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full min-h-[44px] py-2.5 px-4 bg-[#536B57] hover:bg-[#435947] text-[#FFFEFA] text-sm font-medium rounded-xl transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    {busy ? 'Saving Profile...' : 'Complete Registration & Enter Portal'}
                  </button>
                </form>

                <div className="flex items-center justify-between pt-2 border-t border-[#E3E3D9] text-xs">
                  <button
                    type="button"
                    onClick={signOut}
                    className="text-[#737B70] hover:text-[#293129] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign out &amp; switch account
                  </button>
                  {canBootstrap && (
                    <button
                      type="button"
                      onClick={() => setMode('bootstrap_admin')}
                      className="text-[#536B57] font-medium hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      First Super Admin Setup
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-5 max-w-md mx-auto w-full">
                {/* Mode Tabs — hide public Register when in restricted Admin access */}
                <div
                  className={`grid gap-1.5 p-1 bg-[#F0EFE6] border border-[#E3E3D9] rounded-xl ${
                    isAdminIntent ? 'grid-cols-2' : 'grid-cols-3'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setMode('login')}
                    className={`min-h-[40px] px-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                      mode === 'login' ? 'bg-[#536B57] text-[#FFFEFA]' : 'text-[#737B70] hover:text-[#293129]'
                    }`}
                  >
                    {isAdminIntent ? 'Admin Sign In' : 'Sign In'}
                  </button>
                  {!isAdminIntent && (
                    <button
                      type="button"
                      onClick={() => setMode('register')}
                      className={`min-h-[40px] px-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                        mode === 'register' ? 'bg-[#536B57] text-[#FFFEFA]' : 'text-[#737B70] hover:text-[#293129]'
                      }`}
                    >
                      Register
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setMode('forgot_password')}
                    className={`min-h-[40px] px-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                      mode === 'forgot_password'
                        ? 'bg-[#536B57] text-[#FFFEFA]'
                        : 'text-[#737B70] hover:text-[#293129]'
                    }`}
                  >
                    Reset Password
                  </button>
                </div>

                <div>
                  <h2 className="font-heading text-xl font-semibold text-[#293129]">
                    {mode === 'login' && (isAdminIntent ? 'Administrative Sign In' : 'Sign in with Register Number')}
                    {mode === 'register' && 'Create your RentMyCampus account'}
                    {mode === 'forgot_password' && 'Reset your password'}
                    {mode === 'bootstrap_admin' && 'First Super Admin Setup'}
                  </h2>
                  <p className="text-xs text-[#737B70] mt-1">
                    {mode === 'login' &&
                      (isAdminIntent
                        ? 'Restricted sign-in for authorised MSAJCE administrators. Public registration is disabled.'
                        : 'Enter your unique Register Number and Password to access your verified campus portal.')}
                    {mode === 'register' &&
                      'Register once with your unique Register Number, email, and password. Public admin registration is disabled.'}
                    {mode === 'forgot_password' &&
                      'Recover access using your Register Number or registered email without exposing student emails.'}
                    {mode === 'bootstrap_admin' &&
                      'One-time owner setup secured by server ADMIN_BOOTSTRAP_SECRET.'}
                  </p>
                </div>

                {error && (
                  <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 space-y-1.5">
                    <p className="font-medium">{error}</p>
                    {needsEmailProviderHint && (
                      <div className="text-[11px] text-red-700 space-y-1">
                        <p>
                          Firebase Console → Project <code className="font-mono font-semibold">{FIREBASE_PROJECT_ID}</code> →
                          Authentication → Sign-in method → Email/Password → Enable → Save.
                        </p>
                        <p>Until enabled in Firebase Console, continue with Google Sign-In below.</p>
                      </div>
                    )}
                  </div>
                )}

                {info && (
                  <div className="p-3.5 rounded-xl bg-[#E5EBE0] border border-[#A7B9A2] text-xs text-[#435947]">
                    {info}
                  </div>
                )}

                {(mode === 'login' || mode === 'register' || mode === 'bootstrap_admin') && (
                  <div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleGoogleSignIn}
                      className="w-full min-h-[44px] px-4 py-2.5 border border-[#E3E3D9] bg-[#F0EFE6] hover:bg-[#E5EBE0] text-[#293129] text-xs sm:text-sm font-medium rounded-xl transition-colors flex items-center justify-center gap-2.5 cursor-pointer"
                    >
                      <span className="w-5 h-5 rounded-full bg-[#536B57] text-[#FFFEFA] text-[11px] font-bold flex items-center justify-center">
                        G
                      </span>
                      Continue with Google
                    </button>
                    <div className="relative flex py-3 items-center">
                      <div className="flex-grow border-t border-[#E3E3D9]" />
                      <span className="flex-shrink mx-3 text-[11px] text-[#96998E]">
                        or with Register Number &amp; password
                      </span>
                      <div className="flex-grow border-t border-[#E3E3D9]" />
                    </div>
                  </div>
                )}

                {mode === 'login' && (
                  <form onSubmit={handleLogin} className="space-y-4">
                    <div>
                      <label className="block text-xs font-medium text-[#293129] mb-1">Register Number</label>
                      <div className="relative">
                        <Hash className="w-4 h-4 text-[#737B70] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          required
                          autoComplete="username"
                          value={registerNumber}
                          onChange={(e) => setRegisterNumber(e.target.value.toUpperCase())}
                          placeholder="311522104001"
                          className="w-full min-h-[44px] pl-10 pr-3.5 py-2 text-sm font-mono uppercase bg-[#FFFEFA] border border-[#E3E3D9] rounded-xl text-[#293129] placeholder:text-[#96998E] focus:outline-none focus:border-[#536B57]"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#293129] mb-1">Password</label>
                      <div className="relative">
                        <input
                          type={showPassword ? 'text' : 'password'}
                          required
                          autoComplete="current-password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Enter your password"
                          className="w-full min-h-[44px] pl-3.5 pr-11 py-2 text-sm bg-[#FFFEFA] border border-[#E3E3D9] rounded-xl text-[#293129] placeholder:text-[#96998E] focus:outline-none focus:border-[#536B57]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] flex items-center justify-center text-[#737B70] hover:text-[#293129]"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <label className="inline-flex items-center gap-2 text-[#737B70] cursor-pointer min-h-[36px]">
                        <input
                          type="checkbox"
                          checked={rememberMe}
                          onChange={(e) => setRememberMe(e.target.checked)}
                          className="w-4 h-4 accent-[#536B57]"
                        />
                        Remember session
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setForgotIdentifier(registerNumber);
                          setForgotMode('register_number');
                          setMode('forgot_password');
                        }}
                        className="text-[#536B57] font-medium hover:underline min-h-[36px] cursor-pointer"
                      >
                        Forgot Password?
                      </button>
                    </div>

                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full min-h-[44px] py-2.5 px-4 bg-[#536B57] hover:bg-[#435947] text-[#FFFEFA] text-sm font-medium rounded-xl transition-colors disabled:opacity-60 cursor-pointer"
                    >
                      {busy ? 'Signing in...' : isAdminIntent ? 'Sign In to Operations' : 'Login'}
                    </button>

                    <div className="pt-2 border-t border-[#E3E3D9] flex flex-wrap items-center justify-between gap-2 text-xs">
                      {!isAdminIntent ? (
                        <button
                          type="button"
                          onClick={() => setMode('register')}
                          className="text-[#737B70] hover:text-[#536B57] cursor-pointer"
                        >
                          New to MSAJCE? <span className="font-semibold text-[#536B57]">Create Account</span>
                        </button>
                      ) : (
                        <span className="text-[#96998E]">Authorised administrators only</span>
                      )}
                      {canBootstrap && (
                        <button
                          type="button"
                          onClick={() => setMode('bootstrap_admin')}
                          className="text-[#536B57] font-medium hover:underline inline-flex items-center gap-1 cursor-pointer"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" />
                          First Super Admin Setup
                        </button>
                      )}
                    </div>
                  </form>
                )}

                {mode === 'register' && !isAdminIntent && (
                  <form onSubmit={handleRegister} className="space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-[#293129] mb-1">Account Type</label>
                      <div className="grid grid-cols-2 gap-2">
                        {(
                          [
                            { id: 'buyer', label: 'Student Buyer' },
                            { id: 'seller', label: 'Campus Seller' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setRegisterRole(opt.id)}
                            className={`min-h-[44px] px-3 py-2 text-xs font-medium rounded-xl border transition-colors cursor-pointer ${
                              registerRole === opt.id
                                ? 'bg-[#E5EBE0] border-[#536B57] text-[#536B57]'
                                : 'bg-[#FFFEFA] border-[#E3E3D9] text-[#737B70]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#293129] mb-1">Full Name</label>
                      <input
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Your full name"
                        className={inputClass}
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-[#293129] mb-1">Register Number</label>
                        <input
                          type="text"
                          required
                          value={registerNumber}
                          onChange={(e) => setRegisterNumber(e.target.value.toUpperCase())}
                          placeholder="311522104001"
                          className={`${inputClass} font-mono uppercase`}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[#293129] mb-1">Phone (Optional)</label>
                        <input
                          type="tel"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="9876543210"
                          className={inputClass}
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#293129] mb-1">Email Address</label>
                      <input
                        type="email"
                        required
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="name@msajce-edu.in"
                        className={inputClass}
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-[#293129] mb-1">Department</label>
                        <select
                          value={department}
                          onChange={(e) => setDepartment(e.target.value)}
                          className={inputClass}
                        >
                          <option value="CSE">CSE</option>
                          <option value="ECE">ECE</option>
                          <option value="EEE">EEE</option>
                          <option value="MECH">MECH</option>
                          <option value="CIVIL">CIVIL</option>
                          <option value="IT">IT</option>
                          <option value="AI&DS">AI&amp;DS</option>
                          <option value="S&H">Science &amp; Humanities</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[#293129] mb-1">Year / Role</label>
                        <select
                          value={yearOfStudy}
                          onChange={(e) => setYearOfStudy(e.target.value)}
                          className={inputClass}
                        >
                          <option value="1st Year">1st Year</option>
                          <option value="2nd Year">2nd Year</option>
                          <option value="3rd Year">3rd Year</option>
                          <option value="4th Year">4th Year</option>
                          <option value="Faculty / Staff">Faculty / Staff</option>
                          <option value="External Supplier">External Supplier</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-[#293129] mb-1">Password (min 8)</label>
                        <div className="relative">
                          <input
                            type={showPassword ? 'text' : 'password'}
                            required
                            minLength={8}
                            autoComplete="new-password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="Create password"
                            className="w-full min-h-[44px] pl-3.5 pr-10 py-2 text-sm bg-[#FFFEFA] border border-[#E3E3D9] rounded-xl text-[#293129] focus:outline-none focus:border-[#536B57]"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((v) => !v)}
                            aria-label={showPassword ? 'Hide password' : 'Show password'}
                            className="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[38px] min-h-[38px] flex items-center justify-center text-[#737B70]"
                          >
                            {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-[#293129] mb-1">Confirm Password</label>
                        <div className="relative">
                          <input
                            type={showConfirmPassword ? 'text' : 'password'}
                            required
                            minLength={8}
                            autoComplete="new-password"
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            placeholder="Confirm password"
                            className="w-full min-h-[44px] pl-3.5 pr-10 py-2 text-sm bg-[#FFFEFA] border border-[#E3E3D9] rounded-xl text-[#293129] focus:outline-none focus:border-[#536B57]"
                          />
                          <button
                            type="button"
                            onClick={() => setShowConfirmPassword((v) => !v)}
                            aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                            className="absolute right-0.5 top-1/2 -translate-y-1/2 min-w-[38px] min-h-[38px] flex items-center justify-center text-[#737B70]"
                          >
                            {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>
                    </div>

                    <p className="text-[11px] text-[#737B70]">
                      One-time email verification link sent at registration. After verifying, log in using only your
                      Register Number and Password.
                    </p>

                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full min-h-[44px] py-2.5 px-4 bg-[#536B57] hover:bg-[#435947] text-[#FFFEFA] text-sm font-medium rounded-xl transition-colors disabled:opacity-60 inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <UserPlus className="w-4 h-4" />
                      {busy ? 'Creating Account...' : 'Register'}
                    </button>

                    <div className="pt-1 text-center text-xs">
                      <button
                        type="button"
                        onClick={() => setMode('login')}
                        className="text-[#737B70] hover:text-[#536B57] cursor-pointer"
                      >
                        Already registered? <span className="font-semibold text-[#536B57]">Sign In</span>
                      </button>
                    </div>
                  </form>
                )}

                {mode === 'forgot_password' && (
                  <form onSubmit={handleForgotPassword} className="space-y-4">
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setForgotMode('register_number');
                          setForgotIdentifier('');
                        }}
                        className={`min-h-[40px] px-3 py-1.5 text-xs font-medium rounded-xl border transition-colors cursor-pointer ${
                          forgotMode === 'register_number'
                            ? 'bg-[#E5EBE0] border-[#536B57] text-[#536B57]'
                            : 'bg-[#FFFEFA] border-[#E3E3D9] text-[#737B70]'
                        }`}
                      >
                        Use Register Number
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setForgotMode('email');
                          setForgotIdentifier('');
                        }}
                        className={`min-h-[40px] px-3 py-1.5 text-xs font-medium rounded-xl border transition-colors cursor-pointer ${
                          forgotMode === 'email'
                            ? 'bg-[#E5EBE0] border-[#536B57] text-[#536B57]'
                            : 'bg-[#FFFEFA] border-[#E3E3D9] text-[#737B70]'
                        }`}
                      >
                        Use Registered Email
                      </button>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#293129] mb-1">
                        {forgotMode === 'register_number' ? 'Register Number' : 'Registered Email Address'}
                      </label>
                      <input
                        type={forgotMode === 'register_number' ? 'text' : 'email'}
                        required
                        value={forgotIdentifier}
                        onChange={(e) =>
                          setForgotIdentifier(
                            forgotMode === 'register_number' ? e.target.value.toUpperCase() : e.target.value
                          )
                        }
                        placeholder={forgotMode === 'register_number' ? '311522104001' : 'name@msajce-edu.in'}
                        className={`${inputClass} ${forgotMode === 'register_number' ? 'font-mono uppercase' : ''}`}
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={busy}
                      className="w-full min-h-[44px] py-2.5 px-4 bg-[#536B57] hover:bg-[#435947] text-[#FFFEFA] text-sm font-medium rounded-xl transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Mail className="w-4 h-4" />
                      {busy ? 'Sending Reset Link...' : 'Send Password Reset Link'}
                    </button>
                  </form>
                )}

                {mode === 'bootstrap_admin' && (
                  <form onSubmit={handleBootstrapAdmin} className="space-y-4">
                    <div className="p-3.5 rounded-xl bg-[#F0EFE6] border border-[#E3E3D9] text-xs text-[#293129]">
                      <p className="font-semibold text-[#536B57]">One-Time Super Admin Bootstrap</p>
                      <p className="mt-1 text-[#737B70]">
                        Sign in with your verified owner account above, then enter{' '}
                        <code className="font-mono">ADMIN_BOOTSTRAP_SECRET</code>. This lock permanently closes once
                        claimed.
                      </p>
                      {user && (
                        <p className="mt-2 font-mono text-[11px] text-[#536B57]">
                          Active session: {user.email}
                        </p>
                      )}
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#293129] mb-1">
                        One-Time Setup Secret
                      </label>
                      <input
                        type="password"
                        required
                        value={setupSecret}
                        onChange={(e) => setSetupSecret(e.target.value)}
                        placeholder="Enter ADMIN_BOOTSTRAP_SECRET"
                        className={inputClass}
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={busy || !canBootstrap}
                      className="w-full min-h-[44px] py-2.5 px-4 bg-[#536B57] hover:bg-[#435947] text-[#FFFEFA] text-sm font-medium rounded-xl transition-colors disabled:opacity-60 inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Lock className="w-4 h-4" />
                      {busy ? 'Verifying & Claiming...' : 'Claim Initial Super Admin'}
                    </button>
                    {googleOnboardingUser && (
                      <button
                        type="button"
                        onClick={() => setMode('login')}
                        className="w-full text-xs text-[#737B70] hover:text-[#536B57] cursor-pointer"
                      >
                        Back to Register Number Onboarding
                      </button>
                    )}
                  </form>
                )}

                {!isAdminIntent && onSwitchIntent && (
                  <div className="pt-2 text-center">
                    <button
                      type="button"
                      onClick={() => onSwitchIntent('admin')}
                      className="text-[11px] text-[#96998E] hover:text-[#536B57] transition-colors cursor-pointer"
                    >
                      Administrative Access
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
