'use client';

import { cn } from '@/lib/utils';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';

export interface SplitPlayerItem {
  name: string;
  avatar_url?: string | null;
}

export function splitDoublesTeamName(teamName: string | null | undefined): string[] {
  const trimmed = (teamName ?? '').trim();
  if (!trimmed) return ['TBD'];
  const parts = trimmed
    .split(/\s*(?:\s[-–—/&+]\s|[-–—/&+])\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length >= 2 ? parts : [trimmed];
}

export function resolveTeamPlayersForDisplay(
  teamName: string | null | undefined,
  players?: Array<SplitPlayerItem | string> | null,
): SplitPlayerItem[] {
  const safePlayers = Array.isArray(players)
    ? players
        .map((p): SplitPlayerItem | null => {
          if (typeof p === 'string') {
            const nm = p.trim();
            return nm ? { name: nm } : null;
          }
          if (p && typeof p === 'object') {
            const nm = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : 'TBD';
            return { name: nm, avatar_url: p.avatar_url ?? null };
          }
          return null;
        })
        .filter((x): x is SplitPlayerItem => x !== null)
    : [];

  if (safePlayers.length >= 2) {
    return safePlayers;
  }
  const splitNames = splitDoublesTeamName(teamName);
  if (splitNames.length >= 2) {
    return splitNames.map((name, idx) => ({
      name,
      avatar_url: safePlayers[idx]?.avatar_url ?? null,
    }));
  }
  if (safePlayers.length === 1) {
    return safePlayers;
  }
  const fallback = typeof teamName === 'string' && teamName.trim() ? teamName.trim() : 'TBD';
  return [{ name: fallback }];
}

function getSingleInitial(name: string | null | undefined): string {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  // Use last word's first letter (Vietnamese given name initial) or first letter
  const target = words[words.length - 1] ?? words[0];
  return target.charAt(0).toUpperCase() || '?';
}

interface TeamPlayersStackProps {
  teamName: string;
  players?: Array<SplitPlayerItem | string> | null;
  isWinner?: boolean;
  isLoser?: boolean;
  isServing?: boolean;
  dark?: boolean;
  size?: 'sm' | 'md' | 'lg';
  onPlayerClick?: (player: SplitPlayerItem, index: number) => void;
}

export function TeamPlayersStack({
  teamName,
  players,
  isWinner = false,
  isLoser = false,
  isServing = false,
  dark = false,
  size = 'md',
  onPlayerClick,
}: TeamPlayersStackProps) {
  const resolved = resolveTeamPlayersForDisplay(teamName, players);
  const avatarCls =
    size === 'lg'
      ? 'w-6 h-6 text-[11px]'
      : size === 'sm'
        ? 'w-4 h-4 text-[9px]'
        : 'w-5 h-5 text-[10px]';
  const textCls =
    size === 'lg'
      ? 'text-lg sm:text-xl leading-snug'
      : size === 'sm'
        ? 'text-[13px] leading-snug'
        : 'text-[14px] leading-snug';

  return (
    <div className="min-w-0 flex-1 space-y-1">
      {resolved.map((p, idx) => (
        <div key={`${p.name}-${idx}`} className="flex items-center gap-1.5 min-w-0">
          {p.avatar_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={resolveMediaUrl(p.avatar_url) ?? undefined}
              alt={p.name}
              className={cn(
                avatarCls,
                'rounded-full object-cover shrink-0 border',
                dark ? 'border-white/25' : 'border-slate-200',
              )}
            />
          ) : (
            <span
              className={cn(
                avatarCls,
                'rounded-full shrink-0 flex items-center justify-center font-bold border',
                dark
                  ? 'bg-emerald-900/80 text-emerald-100 border-emerald-500/40'
                  : isWinner
                    ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                    : 'bg-slate-100 text-slate-700 border-slate-200',
              )}
            >
              {getSingleInitial(p.name)}
            </span>
          )}
          {onPlayerClick ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onPlayerClick(p, idx);
              }}
              className={cn(
                textCls,
                'break-words text-left py-0.5 px-1 -mx-1 rounded active:bg-emerald-50 transition-colors underline decoration-dotted underline-offset-2',
                dark
                  ? 'font-semibold text-white decoration-white/40 hover:text-emerald-200'
                  : isWinner
                    ? 'font-bold text-[#0F3D2E] decoration-[#0F3D2E]/40 hover:bg-emerald-50/70'
                    : isLoser
                      ? 'font-medium text-slate-400 decoration-slate-300 hover:text-slate-600'
                      : 'font-semibold text-[#0F172A] decoration-slate-300 hover:text-[#0F3D2E] hover:bg-emerald-50/70',
              )}
            >
              {p.name}
            </button>
          ) : (
            <span
              className={cn(
                textCls,
                'break-words',
                dark
                  ? 'font-semibold text-white'
                  : isWinner
                    ? 'font-bold text-[#0F3D2E]'
                    : isLoser
                      ? 'font-medium text-slate-400'
                      : 'font-semibold text-[#0F172A]',
              )}
            >
              {p.name}
            </span>
          )}
          {idx === 0 && isServing && (
            <span
              title="Đang giao bóng"
              className="w-2 h-2 rounded-full bg-[#C9A227] animate-pulse shrink-0"
            />
          )}
        </div>
      ))}
    </div>
  );
}
