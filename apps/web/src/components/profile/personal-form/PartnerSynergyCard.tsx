'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ChevronDown, ChevronUp, Handshake, Swords } from 'lucide-react';
import type { OpponentItem, PartnerItem, ViewerH2HSummary } from './types';

function PlayerNameNode({
  userId,
  displayName,
  isGhost,
}: {
  userId: string | null;
  displayName: string;
  isGhost: boolean;
}) {
  if (userId && !isGhost) {
    return (
      <Link
        href={`/members/${userId}`}
        className="truncate text-sm font-semibold text-slate-900 hover:text-[#0F3D2E] hover:underline"
      >
        {displayName}
      </Link>
    );
  }
  return (
    <span className="truncate text-sm font-semibold text-slate-800">
      {displayName}
      {isGhost && (
        <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
          Chưa liên kết
        </span>
      )}
    </span>
  );
}

export function PartnerSynergyCard({
  isOwnProfile,
  partners,
  opponents,
  viewerH2hTournament,
  viewerH2hWater,
  targetName,
}: {
  isOwnProfile: boolean;
  partners: PartnerItem[];
  opponents: OpponentItem[];
  viewerH2hTournament?: ViewerH2HSummary | null;
  viewerH2hWater?: ViewerH2HSummary | null;
  targetName: string;
}) {
  const [subTab, setSubTab] = useState<'partners' | 'opponents'>('partners');
  const [h2hOpen, setH2hOpen] = useState(false);
  const [h2hMode, setH2hMode] = useState<'tournament' | 'water'>('tournament');

  const activeH2h = h2hMode === 'tournament' ? viewerH2hTournament : viewerH2hWater;

  return (
    <div className="space-y-3">
      {/* Collapsible 1-line H2H Bar when viewing another member's profile */}
      {!isOwnProfile && (
        <div className="rounded-2xl border border-[#E2E8F0] bg-white shadow-sm overflow-hidden">
          <button
            type="button"
            onClick={() => setH2hOpen((prev) => !prev)}
            className="flex w-full min-h-[44px] items-center justify-between px-4 py-2.5 text-left hover:bg-slate-50"
          >
            <div className="flex items-center gap-2 text-xs font-bold text-[#0F3D2E]">
              <Swords className="h-4 w-4 text-[#C9A227]" />
              <span>So sánh Đối đầu &amp; Đồng đội với tôi</span>
            </div>
            {h2hOpen ? (
              <ChevronUp className="h-4 w-4 text-slate-500" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-500" />
            )}
          </button>

          {h2hOpen && (
            <div className="border-t border-slate-100 px-4 py-3 space-y-2.5">
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setH2hMode('tournament')}
                  className={`rounded-md px-2.5 py-1 font-semibold ${
                    h2hMode === 'tournament'
                      ? 'bg-white text-[#0F3D2E] shadow-sm'
                      : 'text-slate-600'
                  }`}
                >
                  Giải đấu
                </button>
                <button
                  type="button"
                  onClick={() => setH2hMode('water')}
                  className={`rounded-md px-2.5 py-1 font-semibold ${
                    h2hMode === 'water'
                      ? 'bg-white text-teal-800 shadow-sm'
                      : 'text-slate-600'
                  }`}
                >
                  Kèo nước
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-xl bg-slate-50 p-2.5">
                  <div className="text-[11px] text-slate-500">
                    Đối đầu với {targetName}
                  </div>
                  <div className="mt-1 text-sm font-bold text-slate-900 tabular-nums">
                    {activeH2h?.h2h_wins ?? 0}T – {activeH2h?.h2h_losses ?? 0}B
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 p-2.5">
                  <div className="text-[11px] text-slate-500">Khi đứng cặp chung</div>
                  <div className="mt-1 text-sm font-bold text-slate-900 tabular-nums">
                    {activeH2h?.partner_wins ?? 0}T – {activeH2h?.partner_losses ?? 0}B
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Top Partners / Opponents Card */}
      {(partners.length > 0 || (isOwnProfile && opponents.length > 0)) && (
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-sm">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900">
              {subTab === 'partners' ? 'Đồng đội ăn ý nhất' : 'Đối thủ hay gặp'}
            </h3>

            {isOwnProfile && opponents.length > 0 && (
              <div className="inline-flex rounded-full bg-slate-100 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setSubTab('partners')}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold transition-colors ${
                    subTab === 'partners'
                      ? 'bg-[#0F3D2E] text-white'
                      : 'text-slate-600'
                  }`}
                >
                  <Handshake className="h-3 w-3" />
                  Đồng đội
                </button>
                <button
                  type="button"
                  onClick={() => setSubTab('opponents')}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold transition-colors ${
                    subTab === 'opponents'
                      ? 'bg-[#0F3D2E] text-white'
                      : 'text-slate-600'
                  }`}
                >
                  <Swords className="h-3 w-3" />
                  Đối thủ
                </button>
              </div>
            )}
          </div>

          {subTab === 'partners' ? (
            <div className="space-y-2">
              {partners.map((p) => (
                <div
                  key={p.partner_player_id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <PlayerNameNode
                      userId={p.partner_user_id}
                      displayName={p.display_name}
                      isGhost={p.is_ghost}
                    />
                    <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                      {p.matches_won}T–{p.matches_lost}B • HS{' '}
                      {p.point_diff > 0 ? `+${p.point_diff}` : p.point_diff}
                    </div>
                  </div>
                  <span className="shrink-0 rounded-full bg-[#ECFDF5] px-2.5 py-1 text-xs font-bold text-[#0F3D2E] tabular-nums">
                    {p.win_rate_pct}%
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-2">
              {opponents.map((o) => {
                const tagClass =
                  o.relation_tag === 'Đang lấn lướt'
                    ? 'bg-emerald-50 text-emerald-700'
                    : o.relation_tag === 'Khắc tinh'
                      ? 'bg-rose-50 text-rose-700'
                      : 'bg-slate-100 text-slate-700';
                return (
                  <div
                    key={o.opponent_player_id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <PlayerNameNode
                        userId={o.opponent_user_id}
                        displayName={o.display_name}
                        isGhost={o.is_ghost}
                      />
                      <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                        {o.wins_against}T – {o.losses_against}B
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${tagClass}`}
                    >
                      {o.relation_tag}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
