export type OnboardingIntent = 'buyer' | 'seller' | 'admin';

export interface HealthApiResponse {
  backend: 'firebase';
  configured: boolean;
  projectId: string | null;
  firestoreDatabaseId: string | null;
  storageBucket: string | null;
  bootstrapSecretConfigured: boolean;
  authLookupConfigured: boolean;
  securityHeadersEnabled: boolean;
  rateLimitingEnabled: boolean;
  environment: string;
}

export interface CheckRegisterResponse {
  available: boolean;
  normalizedRegNo: string;
  error?: string;
}

export interface SealRegisterLookupResponse {
  normalizedRegNo: string;
  indexId: string;
  sealedPayload: string;
}

export interface LoginWithRegisterResponse {
  verified: boolean;
  email: string;
  uid: string;
  normalizedRegNo: string;
}

export interface VerifyBootstrapResponse {
  verified: boolean;
  uid: string;
  email: string | null;
}
