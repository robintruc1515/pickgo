'use client';

import { ResilientErrorView } from '@/components/layout/resilient-error-view';

export default function TournamentsError({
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
      scopeLabel="Tournaments error boundary caught:"
      title="Không tải được trang Giải đấu"
      description="Kết nối mạng hoặc dữ liệu giải đấu vừa bị gián đoạn. Vui lòng thử tải lại."
      secondaryHref="/clubs"
      secondaryLabel="Danh sách CLB"
    />
  );
}
