import React from 'react';
import { AlertTriangle } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'Unexpected application error' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F7F5EC] flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-[#FFFEFA] border border-[#E3E3D9] rounded-2xl rmc-shadow-sm p-6 sm:p-8 space-y-4">
            <div className="flex items-center gap-3 text-[#536B57]">
              <div className="w-10 h-10 rounded-xl bg-[#E5EBE0] border border-[#A7B9A2]/70 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-heading text-lg font-semibold text-[#293129]">Application Error Detected</h2>
                <p className="text-xs text-[#737B70]">Reload the page to restore your session safely.</p>
              </div>
            </div>
            <p className="text-xs font-mono bg-[#F0EFE6] p-3.5 rounded-xl border border-[#E3E3D9] break-all text-[#293129]">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#536B57] hover:bg-[#435947] text-[#FFFEFA] text-xs font-medium transition-colors cursor-pointer"
            >
              Reload Application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
