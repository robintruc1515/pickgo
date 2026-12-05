'use client';

import { Component, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

export interface SectionListErrorBoundaryProps {
  resetKey: string;
  message?: string;
  onResetFilters?: () => void;
  children: ReactNode;
}

interface SectionListErrorBoundaryState {
  hasError: boolean;
}

/**
 * Local Error Boundary isolating filtered lists (teams, registrations, matches)
 * so one malformed record never crashes the entire page.
 */
export class SectionListErrorBoundary extends Component<
  SectionListErrorBoundaryProps,
  SectionListErrorBoundaryState
> {
  state: SectionListErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): SectionListErrorBoundaryState {
    return { hasError: true };
  }

  componentDidUpdate(prevProps: SectionListErrorBoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 text-center space-y-2.5"
        >
          <div className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              {this.props.message ??
                'Không thể hiển thị danh sách với bộ lọc hiện tại.'}
            </span>
          </div>
          <div className="flex justify-center gap-2">
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false });
                this.props.onResetFilters?.();
              }}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl bg-[#0F3D2E] text-white text-xs font-bold"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>
                {this.props.onResetFilters ? 'Xóa bộ lọc & thử lại' : 'Thử lại'}
              </span>
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
