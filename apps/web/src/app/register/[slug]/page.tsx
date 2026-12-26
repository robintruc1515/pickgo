import { Suspense } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { RegistrationForm } from '@/components/register/registration-form';
import { InAppBrowserGuard } from '@/components/pwa/in-app-browser-guard';
import { PwaInstallGuide } from '@/components/pwa/pwa-install-guide';
import { ZaloBottomNav } from '@/components/layout/zalo-bottom-nav';
import {
  findBankByBin,
  hasDisplayableTournamentPaymentInfo,
  type TournamentPaymentConfig,
} from '@/lib/tournaments/payment-qr';

export const preferredRegion = 'sin1';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const supabase = await createClient();
  const { data: t } = await supabase
    .from('tournaments')
    .select('name, location, clubs!tournaments_club_id_fkey(name)')
    .eq('slug', slug)
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  const title = t?.name ? `Đăng ký: ${t.name}` : 'Đăng ký giải đấu Pickleball';
  const club = (t?.clubs as unknown as { name: string } | null)?.name ?? 'PickGo';
  const ogUrl = `/api/og?title=${encodeURIComponent(title)}&club=${encodeURIComponent(club)}&subtitle=${encodeURIComponent(t?.location || 'Đăng ký thi đấu trực tuyến')}`;

  return {
    title,
    openGraph: {
      title,
      description: `Đăng ký tham gia ${t?.name ?? 'giải Pickleball'} tại ${club}`,
      images: [{ url: ogUrl, width: 1200, height: 630 }],
    },
  };
}

export default async function PublicRegisterPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const supabase = await createClient();

  const { data: tournament } = await supabase
    .from('tournaments')
    .select(
      'id, club_id, organizer_name, name, slug, status, start_date, end_date, location, venue_name, venue_maps_url, venue_changed_at, previous_location, venue_change_note, logo_url, payment_enabled, payment_bank_name, payment_bank_bin, payment_account_number, payment_account_holder, payment_fee_amount, payment_memo_template, payment_qr_url, payment_note, clubs!tournaments_club_id_fkey(name, logo_url)',
    )
    .eq('slug', slug)
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!tournament) {
    notFound();
  }

  let paymentConfig: TournamentPaymentConfig = {
    paymentEnabled: Boolean(tournament.payment_enabled),
    paymentBankName: tournament.payment_bank_name ?? null,
    paymentBankBin: tournament.payment_bank_bin ?? null,
    paymentAccountNumber: tournament.payment_account_number ?? null,
    paymentAccountHolder: tournament.payment_account_holder ?? null,
    paymentFeeAmount: tournament.payment_fee_amount ?? null,
    paymentMemoTemplate: tournament.payment_memo_template ?? null,
    paymentQrUrl: tournament.payment_qr_url ?? null,
    paymentNote: tournament.payment_note ?? null,
  };

  if (!hasDisplayableTournamentPaymentInfo(paymentConfig) && tournament.club_id) {
    const { data: clubChannel } = await supabase
      .from('club_payment_channels')
      .select('label, decoded_bank_bin, decoded_account_no, account_holder_name, original_qr_storage_path')
      .eq('club_id', tournament.club_id)
      .eq('is_active', true)
      .order('is_default', { ascending: false })
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();

    if (
      clubChannel &&
      (clubChannel.decoded_account_no?.trim() || clubChannel.original_qr_storage_path?.trim())
    ) {
      paymentConfig = {
        ...paymentConfig,
        paymentEnabled: true,
        paymentBankName:
          findBankByBin(clubChannel.decoded_bank_bin)?.shortName ??
          clubChannel.label ??
          paymentConfig.paymentBankName,
        paymentBankBin: clubChannel.decoded_bank_bin ?? paymentConfig.paymentBankBin,
        paymentAccountNumber:
          clubChannel.decoded_account_no ?? paymentConfig.paymentAccountNumber,
        paymentAccountHolder:
          clubChannel.account_holder_name ?? paymentConfig.paymentAccountHolder,
        paymentQrUrl: clubChannel.original_qr_storage_path ?? paymentConfig.paymentQrUrl,
      };
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: categories } = await (supabase as any)
    .from('categories')
    .select('id, name, type, format, draw_rules, team_size, team_battle_config, club_battle_config, pvna_rules')
    .eq('tournament_id', tournament.id)
    .order('created_at', { ascending: true });

  const clubRow = tournament.clubs as unknown as {
    name?: string | null;
    logo_url?: string | null;
  } | null;
  const clubName =
    clubRow?.name?.trim() ||
    tournament.organizer_name?.trim() ||
    'Giải đấu PickGo';
  const clubLogoUrl = clubRow?.logo_url ?? null;

  const {
    data: { user },
  } = await supabase.auth.getUser();

  let activeClubId: string | null = null;
  let userAvatar: string | null = null;
  let userName: string | null = null;
  let canManageTournament = false;

  if (user) {
    const [{ data: profile }, { data: membership }, { data: isManagerRes }] = await Promise.all([
      supabase
        .from('profiles')
        .select('display_name, full_name, name, avatar_url')
        .eq('id', user.id)
        .maybeSingle(),
      supabase
        .from('club_members')
        .select('club_id')
        .eq('user_id', user.id)
        .eq('status', 'active')
        .limit(1)
        .maybeSingle(),
      supabase.rpc('is_tournament_manager', {
        p_tournament_id: tournament.id,
      }),
    ]);
    activeClubId = membership?.club_id ?? null;
    userAvatar = profile?.avatar_url ?? null;
    userName =
      profile?.display_name ||
      profile?.full_name ||
      profile?.name ||
      user.email ||
      null;
    canManageTournament = Boolean(isManagerRes);
  }

  return (
    <>
      <InAppBrowserGuard />
      <RegistrationForm
        tournament={{
          id: tournament.id,
          name: tournament.name,
          slug: tournament.slug,
          status: tournament.status,
          startDate: tournament.start_date,
          endDate: tournament.end_date,
          location: tournament.location,
          venueName: (tournament as unknown as { venue_name?: string | null }).venue_name ?? null,
          venueMapsUrl:
            (tournament as unknown as { venue_maps_url?: string | null }).venue_maps_url ?? null,
          venueChangedAt:
            (tournament as unknown as { venue_changed_at?: string | null }).venue_changed_at ?? null,
          previousLocation:
            (tournament as unknown as { previous_location?: string | null }).previous_location ?? null,
          venueChangeNote:
            (tournament as unknown as { venue_change_note?: string | null }).venue_change_note ??
            null,
          clubName,
          logoUrl: tournament.logo_url ?? null,
          clubLogoUrl,
          canManageTournament,
          paymentConfig,
        }}
        categories={categories ?? []}
        initialLoggedIn={Boolean(user)}
      />
      <PwaInstallGuide offsetForBottomNav={Boolean(user)} />
      {user && (
        <Suspense fallback={null}>
          <ZaloBottomNav
            activeClubId={activeClubId}
            userId={user.id}
            userAvatar={userAvatar}
            userName={userName}
          />
        </Suspense>
      )}
    </>
  );
}
