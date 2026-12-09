'use client';

import { ResilientErrorView } from '@/components/layout/resilient-error-view';

export default function GlobalRootError({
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
      fullScreen
      scopeLabel="Root error boundary caught:"
      title="Đã có lỗi xảy ra"
      description="Hệ thống gặp sự cố tạm thời khi tải trang. Bạn vui lòng thử tải lại hoặc quay về trang chủ CLB."
      secondaryHref="/clubs"
      secondaryLabel="Về trang CLB"
    />
  );
}
