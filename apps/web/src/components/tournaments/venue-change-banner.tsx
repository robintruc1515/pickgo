'use client';

import { MapPin, ExternalLink, Clock } from 'lucide-react';
import { isVenueRecentlyChanged } from '@/lib/tournaments/venue-and-referee';

interface VenueChangeBannerProps {
  venueName: string | null | undefined;
  previousLocation?: string | null;
  venueMapsUrl?: string | null;
  venueChangeNote?: string | null;
  venueChangedAt?: string | null;
  className?: string;
}

export function VenueChangeBanner({
  venueName,
  previousLocation,
  venueMapsUrl,
  venueChangeNote,
  venueChangedAt,
  className = '',
}: VenueChangeBannerProps) {
  if (!isVenueRecentlyChanged(venueChangedAt)) return null;
  const cleanVenue = (venueName ?? '').trim();
  if (!cleanVenue) return null;

  const hasValidMaps = Boolean(venueMapsUrl && /^https?:\/\//i.test(venueMapsUrl.trim()));
  const cleanPrev = (previousLocation ?? '').trim();
  const showPrev = Boolean(cleanPrev && cleanPrev !== cleanVenue);

  let changedTimeLabel = '';
  if (venueChangedAt) {
    const dt = new Date(venueChangedAt);
    if (!Number.isNaN(dt.getTime())) {
      changedTimeLabel = dt.toLocaleTimeString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
      });
    }
  }

  return (
    <div
      role="status"
      data-testid="venue-change-banner"
      className={`rounded-2xl border border-[#C9A227]/60 bg-gradient-to-r from-[#FFFBEB] via-white to-[#FEF3C7]/70 px-3.5 py-3 shadow-sm ${className}`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full bg-[#C81E3A] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white">
              <MapPin className="h-3 w-3 shrink-0" />
              Cập nhật sân
            </span>
            {changedTimeLabel && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 tabular-nums">
                <Clock className="h-3 w-3 shrink-0" />
                Lúc {changedTimeLabel}
              </span>
            )}
          </div>
          <p className="text-[13.5px] font-bold text-[#0F3D2E] leading-snug break-words">
            📍 Đã đổi địa điểm sang: <span className="text-[#991B1B]">{cleanVenue}</span>
          </p>
          {showPrev && (
            <p className="text-[12px] text-slate-600 break-words">
              Địa điểm cũ: <span className="line-through">{cleanPrev}</span>
            </p>
          )}
          {venueChangeNote?.trim() && (
            <p className="text-[12.5px] font-medium text-slate-800 bg-white/80 rounded-lg px-2.5 py-1.5 border border-amber-200/80 break-words">
              📝 {venueChangeNote.trim()}
            </p>
          )}
        </div>

        {hasValidMaps && (
          <a
            href={venueMapsUrl!.trim()}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#0F3D2E] px-3.5 min-h-[44px] text-xs font-bold text-white shadow-sm transition-colors hover:bg-[#165B43] active:scale-[0.98]"
          >
            <ExternalLink className="h-3.5 w-3.5 shrink-0" />
            Mở Google Maps
          </a>
        )}
      </div>
    </div>
  );
}
