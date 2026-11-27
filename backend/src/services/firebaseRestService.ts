import type { FirebaseAppletConfig } from '../utils/config.ts';

export async function fetchAuthRegIndexDoc(
  cfg: FirebaseAppletConfig,
  indexId: string
): Promise<{ uid: string; sealedPayload: string } | null> {
  const dbId = encodeURIComponent(cfg.firestoreDatabaseId || '(default)');
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    cfg.projectId
  )}/databases/${dbId}/documents/auth_reg_index/${encodeURIComponent(indexId)}?key=${encodeURIComponent(
    cfg.apiKey
  )}`;
  const res = await fetch(url);
  if (res.status === 404) {
    return null;
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Firestore lookup failed (${res.status}): ${errText}`);
  }
  const docJson = (await res.json()) as {
    fields?: {
      uid?: { stringValue?: string };
      sealedPayload?: { stringValue?: string };
    };
  };
  const uid = docJson.fields?.uid?.stringValue;
  const sealedPayload = docJson.fields?.sealedPayload?.stringValue;
  if (!uid || !sealedPayload) {
    return null;
  }
  return { uid, sealedPayload };
}

export async function verifyPasswordWithFirebaseRest(
  cfg: FirebaseAppletConfig,
  email: string,
  password: string
): Promise<{ ok: boolean; localId?: string; errorMessage?: string }> {
  const authRes = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(
      cfg.apiKey
    )}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        password,
        returnSecureToken: false,
      }),
    }
  );
  const authJson = (await authRes.json()) as {
    localId?: string;
    error?: { message?: string };
  };
  return {
    ok: authRes.ok,
    localId: authJson.localId,
    errorMessage: authJson.error?.message,
  };
}

export async function sendPasswordResetWithFirebaseRest(
  cfg: FirebaseAppletConfig,
  email: string,
  continueUrl: string
): Promise<void> {
  await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${encodeURIComponent(cfg.apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requestType: 'PASSWORD_RESET',
        email,
        continueUrl,
      }),
    }
  );
}
