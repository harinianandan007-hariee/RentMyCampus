export type OnboardingIntent = 'buyer' | 'seller' | 'admin';

const ONBOARDING_STORAGE_KEY = 'rmc_onboarding_v1';

interface StoredOnboardingState {
  completed: boolean;
  intent: OnboardingIntent;
  updatedAt: string;
}

export function getOnboardingState(): StoredOnboardingState | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(ONBOARDING_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredOnboardingState>;
    if (typeof parsed.completed !== 'boolean') return null;
    const intent: OnboardingIntent =
      parsed.intent === 'seller' || parsed.intent === 'admin' ? parsed.intent : 'buyer';
    return {
      completed: parsed.completed,
      intent,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
    };
  } catch {
    return null;
  }
}

export function hasCompletedOnboarding(): boolean {
  return Boolean(getOnboardingState()?.completed);
}

export function getSavedOnboardingIntent(): OnboardingIntent {
  return getOnboardingState()?.intent ?? 'buyer';
}

export function markOnboardingCompleted(intent: OnboardingIntent = 'buyer'): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const payload: StoredOnboardingState = {
      completed: true,
      intent,
      updatedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage errors in restricted contexts; UX falls back gracefully.
  }
}
