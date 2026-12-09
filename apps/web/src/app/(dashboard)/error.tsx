'use client';

import { ResilientErrorView } from '@/components/layout/resilient-error-view';

export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <ResilientErrorView
      error={error}
      reset={reset}
      scopeLabel="Dashboard error boundary caught:"
      title="Không tải được nội dung này"
      description="Kết nối mạng hoặc dữ liệu vừa bị gián đoạn. Vui lòng thử tải lại."
      secondaryHref="/clubs"
      secondaryLabel="Danh sách CLB"
    />
  );
}
