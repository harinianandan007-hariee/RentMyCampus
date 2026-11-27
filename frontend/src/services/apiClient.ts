import type { HealthApiResponse } from '../../../shared/interfaces/api';

export async function fetchBackendHealth(): Promise<Partial<HealthApiResponse>> {
  try {
    const res = await fetch('/api/health');
    if (!res.ok) return {};
    return (await res.json()) as Partial<HealthApiResponse>;
  } catch {
    return {};
  }
}
