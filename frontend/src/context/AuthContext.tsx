import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, signOut as firebaseSignOut, type User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  FIREBASE_PROJECT_ID,
  FIRESTORE_DATABASE_ID,
  handleFirestoreError,
  OperationType,
  testConnection,
  toIsoString,
} from '../../../database/firebase/firebase';
import { ensureUserProfileDoc, getUserProfileIfExists } from '../../../database/firebase/services/firebaseOperations';
import type { AnnouncementItem, NotificationItem, UserProfile } from '../../../shared/types/database';

export interface BackendHealth {
  backend: 'firebase';
  configured: boolean;
  dbConnected: boolean;
  superAdminBootstrapped: boolean;
  projectId: string | null;
  firestoreDatabaseId: string | null;
  bootstrapSecretConfigured: boolean;
  error?: string;
}

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  profileChecked: boolean;
  registrationInProgress: boolean;
  setRegistrationInProgress: (busy: boolean) => void;
  loading: boolean;
  health: BackendHealth | null;
  healthLoading: boolean;
  notifications: NotificationItem[];
  unreadCount: number;
  announcements: AnnouncementItem[];
  refreshHealth: () => Promise<void>;
  refreshProfile: () => Promise<User | null>;
  markNotificationRead: (id: string) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
  signOut: () => Promise<void>;
  authFetch: (url: string, options?: RequestInit) => Promise<Response>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileChecked, setProfileChecked] = useState(false);
  const [registrationInProgress, setRegistrationInProgress] = useState(false);
  const [loading, setLoading] = useState(true);
  const [health, setHealth] = useState<BackendHealth | null>(null);
  const [healthLoading, setHealthLoading] = useState(true);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);

  const refreshHealth = useCallback(async () => {
    setHealthLoading(true);
    try {
      const [apiRes, connRes, lockSnap] = await Promise.all([
        fetch('/api/health').then((r) => r.json()).catch(() => ({})),
        testConnection(),
        getDoc(doc(db, 'bootstrap_lock', 'singleton')).catch(() => null),
      ]);

      setHealth({
        backend: 'firebase',
        configured: Boolean(apiRes?.configured ?? FIREBASE_PROJECT_ID),
        dbConnected: connRes.connected,
        superAdminBootstrapped: Boolean(lockSnap?.exists()),
        projectId: apiRes?.projectId || FIREBASE_PROJECT_ID,
        firestoreDatabaseId: apiRes?.firestoreDatabaseId || FIRESTORE_DATABASE_ID,
        bootstrapSecretConfigured: Boolean(apiRes?.bootstrapSecretConfigured),
        error: connRes.error,
      });
    } catch (err) {
      setHealth({
        backend: 'firebase',
        configured: Boolean(FIREBASE_PROJECT_ID),
        dbConnected: false,
        superAdminBootstrapped: false,
        projectId: FIREBASE_PROJECT_ID,
        firestoreDatabaseId: FIRESTORE_DATABASE_ID,
        bootstrapSecretConfigured: false,
        error: err instanceof Error ? err.message : 'Unable to reach Firebase backend',
      });
    } finally {
      setHealthLoading(false);
    }
  }, []);

  const refreshProfile = useCallback(async (): Promise<User | null> => {
    const active = auth.currentUser;
    if (!active) {
      setUser(null);
      setProfile(null);
      setProfileChecked(true);
      return null;
    }
    await active.reload();
    const freshUser = auth.currentUser;
    if (!freshUser) {
      setUser(null);
      setProfile(null);
      setProfileChecked(true);
      return null;
    }
    await freshUser.getIdToken(true);
    setUser(freshUser);
    const existing = await getUserProfileIfExists(freshUser.uid);
    if (!existing) {
      setProfile(null);
      setProfileChecked(true);
      return freshUser;
    }
    const synced = await ensureUserProfileDoc({
      uid: freshUser.uid,
      email: freshUser.email || '',
      fullName: freshUser.displayName || freshUser.email?.split('@')[0] || 'MSAJCE User',
      emailVerified: freshUser.emailVerified,
    });
    setProfile(synced);
    setProfileChecked(true);
    return freshUser;
  }, []);

  useEffect(() => {
    refreshHealth();
  }, [refreshHealth]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (!nextUser) {
        setProfile(null);
        setProfileChecked(true);
        setNotifications([]);
        setAnnouncements([]);
        setLoading(false);
        return;
      }

      setProfileChecked(false);
      try {
        const existing = await getUserProfileIfExists(nextUser.uid);
        if (!existing) {
          setProfile(null);
          return;
        }
        const synced = await ensureUserProfileDoc({
          uid: nextUser.uid,
          email: nextUser.email || '',
          fullName: nextUser.displayName || nextUser.email?.split('@')[0] || 'MSAJCE User',
          emailVerified: nextUser.emailVerified,
        });
        setProfile(synced);
      } catch (err) {
        console.error('Error syncing user profile:', err);
      } finally {
        setProfileChecked(true);
        setLoading(false);
      }
    });

    return () => unsub();
  }, []);

  // Realtime listeners for user profile, notifications, and campus announcements
  useEffect(() => {
    if (!user) return;

    const unsubProfile = onSnapshot(
      doc(db, 'users', user.uid),
      (snap) => {
        if (!snap.exists()) {
          setProfile(null);
          setProfileChecked(true);
          return;
        }
        const d = snap.data();
        setProfile({
          id: snap.id,
          uid: d.uid,
          email: d.email,
          fullName: d.fullName,
          registerNumber: d.registerNumber ?? d.collegeId ?? null,
          phone: d.phone ?? null,
          collegeId: d.collegeId ?? d.registerNumber ?? null,
          department: d.department ?? null,
          yearOfStudy: d.yearOfStudy ?? null,
          hostelOrBlock: d.hostelOrBlock ?? null,
          role: d.role,
          status: d.status,
          emailVerified: Boolean(d.emailVerified),
          createdAt: toIsoString(d.createdAt),
          updatedAt: toIsoString(d.updatedAt),
          lastLoginAt: toIsoString(d.lastLoginAt),
        });
        setProfileChecked(true);
      },
      (err) => handleFirestoreError(err, OperationType.GET, `users/${user.uid}`)
    );

    const notifQ = query(collection(db, 'notifications'), where('userId', '==', user.uid));
    const unsubNotifs = onSnapshot(
      notifQ,
      (snap) => {
        const rows: NotificationItem[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            userId: data.userId,
            title: data.title,
            body: data.body,
            category: data.category || 'general',
            referenceType: data.referenceType ?? null,
            referenceId: data.referenceId ?? null,
            isRead: Boolean(data.isRead),
            readAt: data.readAt ? toIsoString(data.readAt) : null,
            createdAt: toIsoString(data.createdAt),
          };
        });
        rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        setNotifications(rows.slice(0, 50));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'notifications')
    );

    const annQ = query(collection(db, 'announcements'), where('isPublished', '==', true));
    const unsubAnns = onSnapshot(
      annQ,
      (snap) => {
        const rows: AnnouncementItem[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            title: data.title,
            body: data.body,
            targetRoles: Array.isArray(data.targetRoles) ? data.targetRoles : [],
            isPublished: Boolean(data.isPublished),
            publishedBy: data.publishedBy,
            createdAt: toIsoString(data.createdAt),
          };
        });
        rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        setAnnouncements(rows.slice(0, 20));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'announcements')
    );

    return () => {
      unsubProfile();
      unsubNotifs();
      unsubAnns();
    };
  }, [user]);

  // Self-heal missing auth_reg_index for any authenticated user with a Register Number
  useEffect(() => {
    if (!user || !profile || registrationInProgress) return;
    const rawReg = (profile.registerNumber || profile.collegeId || '').trim().toUpperCase().replace(/\s+/g, '');
    if (!/^[A-Z0-9][A-Z0-9_-]{2,39}$/.test(rawReg)) return;

    let cancelled = false;
    (async () => {
      try {
        const availRes = await fetch('/api/auth/check-register-available', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ registerNumber: rawReg }),
        });
        if (!availRes.ok || cancelled) return;
        const availJson = (await availRes.json()) as { available?: boolean };
        if (!availJson.available || cancelled) return;

        const token = await user.getIdToken();
        const sealRes = await fetch('/api/auth/seal-register-lookup', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ registerNumber: rawReg }),
        });
        if (!sealRes.ok || cancelled) return;
        const sealJson = (await sealRes.json()) as {
          indexId?: string;
          sealedPayload?: string;
        };
        if (!sealJson.indexId || !sealJson.sealedPayload || cancelled) return;

        await setDoc(doc(db, 'auth_reg_index', sealJson.indexId), {
          uid: user.uid,
          sealedPayload: sealJson.sealedPayload,
          createdAt: serverTimestamp(),
        });
      } catch {
        // Non-fatal background self-heal
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user, profile?.uid, profile?.registerNumber, profile?.collegeId, registrationInProgress]);

  const markNotificationRead = useCallback(async (id: string) => {
    try {
      await updateDoc(doc(db, 'notifications', id), {
        isRead: true,
        readAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `notifications/${id}`);
    }
  }, []);

  const markAllNotificationsRead = useCallback(async () => {
    if (!user) return;
    const unread = notifications.filter((n) => !n.isRead);
    if (unread.length === 0) return;
    try {
      const batch = writeBatch(db);
      unread.forEach((n) => {
        batch.update(doc(db, 'notifications', n.id), {
          isRead: true,
          readAt: serverTimestamp(),
        });
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, 'notifications');
    }
  }, [user, notifications]);

  const signOut = useCallback(async () => {
    await firebaseSignOut(auth);
    setUser(null);
    setProfile(null);
    setNotifications([]);
    setAnnouncements([]);
  }, []);

  const authFetch = useCallback(async (url: string, options: RequestInit = {}) => {
    const token = auth.currentUser ? await auth.currentUser.getIdToken() : null;
    const headers = new Headers(options.headers || {});
    if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
      headers.set('Content-Type', 'application/json');
    }
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    return fetch(url, { ...options, headers });
  }, []);

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        profileChecked,
        registrationInProgress,
        setRegistrationInProgress,
        loading,
        health,
        healthLoading,
        notifications,
        unreadCount,
        announcements,
        refreshHealth,
        refreshProfile,
        markNotificationRead,
        markAllNotificationsRead,
        signOut,
        authFetch,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
