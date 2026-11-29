import { cache } from 'react';
import { createClient } from '@/lib/supabase/server';
import type { HeroTrophyBanner } from './club-hero-wall';

export const loadClubHeroData = cache(async (clubId: string) => {
  const supabase = await createClient();

  const [{ data: club }, { count: memberCount }, { data: trophyRows }] = await Promise.all([
    supabase.from('clubs').select('id, name, motto, cover_url').eq('id', clubId).single(),
    supabase
      .from('club_members')
      .select('id', { count: 'exact', head: true })
      .eq('club_id', clubId)
      .eq('status', 'active'),
    supabase
      .from('club_trophies')
      .select('id, team_name, season_label, placement, tournaments(name), categories(name)')
      .eq('club_id', clubId)
      .eq('placement', 1)
      .order('awarded_at', { ascending: false })
      .limit(6),
  ]);

  let coverSignedUrl: string | null = null;
  if (club?.cover_url) {
    const { data: signed } = await supabase.storage
      .from('club-media')
      .createSignedUrl(club.cover_url, 3600);
    coverSignedUrl = signed?.signedUrl ?? null;
  }

  const banners: HeroTrophyBanner[] = (trophyRows ?? []).map((t) => {
    const tour = t.tournaments as unknown as { name: string } | null;
    const cat = t.categories as unknown as { name: string } | null;
    return {
      id: t.id,
      team_name: t.team_name,
      season_label: t.season_label,
      placement: t.placement,
      tournament_name: tour?.name ?? 'Giải đấu CLB',
      category_name: cat?.name ?? '',
    };
  });

  return {
    club,
    memberCount: memberCount ?? 1,
    coverSignedUrl,
    banners,
  };
});
