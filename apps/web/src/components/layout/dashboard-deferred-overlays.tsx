'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';

const CelebrationOverlay = dynamic(
  () => import('@/components/celebration/CelebrationOverlay').then((m) => m.CelebrationOverlay),
  { ssr: false },
);

const HonorRevealOverlay = dynamic(
  () => import('@/components/HonorRevealOverlay').then((m) => m.HonorRevealOverlay),
  { ssr: false },
);

const SkillPromotionModal = dynamic(
  () => import('@/components/skill/skill-promotion-modal').then((m) => m.SkillPromotionModal),
  { ssr: false },
);

const FestiveSnowfall = dynamic(
  () => import('@/components/festive/festive-snowfall').then((m) => m.FestiveSnowfall),
  { ssr: false },
);

const PushNotificationBanner = dynamic(
  () =>
    import('@/components/notifications/push-notification-banner').then(
      (m) => m.PushNotificationBanner,
    ),
  { ssr: false },
);

/**
 * Lazily renders the festive snowfall canvas after hydration so it never
 * bloats initial SSR bundles or blocks first paint.
 */
export function LazyFestiveSnowfall() {
  return <FestiveSnowfall />;
}

/**
 * Lazily renders the push notification banner inside `<main>` without
 * increasing the First Load JS chunk of every dashboard page.
 */
export function LazyPushNotificationBanner() {
  return <PushNotificationBanner />;
}

/**
 * Defers non-urgent global celebration/honor/skill/snowfall overlays until
 * ~400ms after mount so route transitions and first paint remain instant.
 */
export function DashboardDeferredOverlays({ userId }: { userId: string }) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setReady(true), 400);
    return () => window.clearTimeout(timer);
  }, []);

  if (!ready) return null;

  return (
    <>
      <FestiveSnowfall />
      <CelebrationOverlay currentUserId={userId} />
      <HonorRevealOverlay currentUserId={userId} />
      <SkillPromotionModal />
    </>
  );
}
