'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Camera } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { SmartImage } from '@/components/ui/smart-image';

interface TaggedTournamentPhotoRow {
  photo_id: string;
  tournament_id: string;
  tournament_photos: {
    id: string;
    r2_thumbnail_path: string | null;
    r2_thumbnail_url: string | null;
    is_hidden: boolean;
    sync_status: string;
    tournaments: {
      name: string;
      slug: string;
    } | null;
  } | null;
}

interface TaggedTournamentPhotosStripProps {
  targetUserId: string;
  title?: string;
}

export function TaggedTournamentPhotosStrip({
  targetUserId,
  title = 'Ảnh giải đấu có bạn',
}: TaggedTournamentPhotosStripProps) {
  const [items, setItems] = useState<
    Array<{ id: string; thumb: string; tournamentName: string; slug: string }>
  >([]);

  useEffect(() => {
    if (!targetUserId) return;
    let active = true;
    const supabase = createClient();

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (supabase as any)
      .from('tournament_photo_tags')
      .select(
        'photo_id, tournament_id, tournament_photos(id, r2_thumbnail_path, r2_thumbnail_url, is_hidden, sync_status, tournaments(name, slug))',
      )
      .eq('tagged_user_id', targetUserId)
      .order('created_at', { ascending: false })
      .limit(18)
      .then(({ data }: { data: TaggedTournamentPhotoRow[] | null }) => {
        if (!active || !data) return;
        const mapped = data
          .map((row) => {
            const p = row.tournament_photos;
            const t = p?.tournaments;
            const thumb = p?.r2_thumbnail_path || p?.r2_thumbnail_url;
            if (!p || !t || !thumb || p.is_hidden || p.sync_status !== 'synced') return null;
            return {
              id: p.id,
              thumb,
              tournamentName: t.name,
              slug: t.slug,
            };
          })
          .filter(
            (x): x is { id: string; thumb: string; tournamentName: string; slug: string } =>
              x !== null,
          );

        // Deduplicate by photo id
        const seen = new Set<string>();
        setItems(
          mapped.filter((m) => {
            if (seen.has(m.id)) return false;
            seen.add(m.id);
            return true;
          }),
        );
      })
      .catch(() => {
        // Silent fail — strip stays hidden
      });

    return () => {
      active = false;
    };
  }, [targetUserId]);

  if (items.length === 0) return null;

  return (
    <div className="space-y-2 mb-3">
      <div className="flex items-center gap-1.5 px-1 text-xs font-extrabold text-[#0F3D2E]">
        <Camera className="h-3.5 w-3.5 text-[#C9A227]" />
        <span>
          {title} ({items.length})
        </span>
      </div>
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        {items.map((item) => (
          <Link
            key={item.id}
            href={`/live/${item.slug}?tab=photos&photo=${item.id}`}
            className="group relative h-24 w-24 shrink-0 overflow-hidden rounded-2xl border border-slate-200 bg-slate-100"
            title={item.tournamentName}
          >
            <SmartImage
              src={item.thumb}
              aspectRatio="1/1"
              alt={item.tournamentName}
              className="h-full w-full"
            />
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 to-transparent p-1.5">
              <p className="truncate text-[9px] font-bold text-white">{item.tournamentName}</p>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
