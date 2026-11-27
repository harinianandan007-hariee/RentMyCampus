import React from 'react';
import { Database, RefreshCw } from 'lucide-react';
import type { BackendHealth } from '../context/AuthContext';

export function DatabaseSetupNotice({
  health,
  onRetry,
  loading,
}: {
  health: BackendHealth | null;
  onRetry: () => void;
  loading: boolean;
}) {
  return (
    <div className="max-w-2xl mx-auto my-8 sm:my-16 bg-[#FFFEFA] border border-[#E3E3D9] rounded-2xl rmc-shadow-sm p-6 sm:p-8">
      <div className="flex flex-col sm:flex-row items-start gap-4">
        <div className="w-12 h-12 rounded-2xl bg-[#E5EBE0] border border-[#A7B9A2]/70 text-[#536B57] flex items-center justify-center shrink-0">
          <Database className="w-5 h-5" />
        </div>
        <div className="flex-1 min-w-0">
          <h2 className="font-heading text-xl font-semibold text-[#293129]">
            Cloud Firestore Connection Required
          </h2>
          <p className="mt-2 text-sm text-[#737B70] leading-relaxed">
            RentMyCampus operates strictly with live Cloud Firestore data (project{' '}
            <code className="font-mono text-[#536B57]">{health?.projectId || 'Firebase'}</code>). Verify
            connectivity and retry below.
          </p>

          {health?.error && (
            <div className="mt-4 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 font-mono">
              {health.error}
            </div>
          )}

          <div className="mt-6 flex items-center gap-3">
            <button
              type="button"
              onClick={onRetry}
              disabled={loading}
              className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-[#536B57] text-[#FFFEFA] text-sm font-medium hover:bg-[#435947] transition-colors disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              Recheck Firebase Connection
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
