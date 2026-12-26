'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Plus, Sparkles } from 'lucide-react';
import type { CanteenItemLite } from '@tournament-os/engine';
import { ClubCourtsManager } from './ClubCourtsManager';
import { ClubCanteenMenuManager } from './ClubCanteenMenuManager';
import { SocialSessionComposerModal } from './SocialSessionComposerModal';
import { SocialCourtBoardClient, type SocialDrinkOrderFull } from './SocialCourtBoardClient';
import {
  formatVnd,
  type ClubCourtRow,
  type ClubMemberOption,
  type PaymentChannelInfo,
  type SocialCourtMatchRow,
  type SocialSessionEntryRow,
  type SocialSessionRow,
} from './venue-types';
import { cn } from '@/lib/utils';

interface VenueCourtsHubClientProps {
  clubId: string;
  clubSlug: string;
  clubName: string;
  defaultSocialFee: number;
  isHost: boolean;
  initialCourts: ClubCourtRow[];
  initialSessions: SocialSessionRow[];
  initialEntries: SocialSessionEntryRow[];
  initialMatches: SocialCourtMatchRow[];
  initialCanteenItems?: CanteenItemLite[];
  initialDrinkOrders?: SocialDrinkOrderFull[];
  clubMembers: ClubMemberOption[];
  paymentChannel: PaymentChannelInfo | null;
}

export function VenueCourtsHubClient({
  clubId,
  clubSlug,
  clubName,
  defaultSocialFee,
  isHost,
  initialCourts,
  initialSessions,
  initialEntries,
  initialMatches,
  initialCanteenItems = [],
  initialDrinkOrders = [],
  clubMembers,
  paymentChannel,
}: VenueCourtsHubClientProps) {
  const router = useRouter();
  const [venueSubTab, setVenueSubTab] = useState<'courts' | 'menu'>('courts');
  const [canteenItems, setCanteenItems] = useState<CanteenItemLite[]>(initialCanteenItems);
  const [sessions, setSessions] = useState<SocialSessionRow[]>(initialSessions);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(
    initialSessions.find((s) => s.status === 'in_progress' || s.status === 'open')?.id ??
      initialSessions[0]?.id ??
      null,
  );
  const [composerOpen, setComposerOpen] = useState(false);

  const selectedSession = sessions.find((s) => s.id === selectedSessionId) ?? null;

  return (
    <div className="min-h-screen bg-[#F8FAFC] pb-24">
      <div className="max-w-4xl mx-auto px-4 pt-3 space-y-4">
        {/* Hero Header */}
        <section className="rounded-3xl bg-gradient-to-br from-[#0F3D2E] to-[#165B43] text-white p-4 sm:p-5 shadow-md space-y-3">
          <div className="flex items-center justify-between gap-2">
            <Link
              href={`/clubs/${clubSlug}`}
              className="min-h-[36px] px-3 rounded-full bg-white/15 hover:bg-white/25 text-xs font-bold inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{clubName}</span>
            </Link>
            <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[10.5px] font-bold text-[#FDE68A]">
              <Sparkles className="w-3 h-3" /> CHỦ SÂN &amp; XÉ VÉ
            </span>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div>
              <h1 className="text-lg sm:text-xl font-extrabold tracking-tight">
                🏟️ Cụm Sân &amp; Điều Hành Xé Vé
              </h1>
              <p className="text-xs text-emerald-100/90">
                Quản lý sân vật lý, check-in, thu vé &amp; xếp sân tự động theo 4 bậc vợt kim loại.
              </p>
            </div>
            {isHost && (
              <button
                type="button"
                data-testid="open-create-social-session-btn"
                onClick={() => setComposerOpen(true)}
                className="min-h-[44px] px-4 rounded-2xl bg-[#C9A227] hover:bg-[#b8921f] text-[#0F172A] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shrink-0"
              >
                <Plus className="w-4 h-4 stroke-[2.5]" />
                <span>Mở ca Xé vé mới</span>
              </button>
            )}
          </div>
        </section>

        {/* Sub-tab toggle: Courts vs Canteen Menu */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setVenueSubTab('courts')}
            className={cn(
              'min-h-[38px] px-4 rounded-full text-xs font-bold border transition',
              venueSubTab === 'courts'
                ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                : 'bg-white text-slate-700 border-slate-200',
            )}
          >
            🏟️ Cụm Sân ({initialCourts.length})
          </button>
          <button
            type="button"
            data-testid="venue-subtab-canteen-menu"
            onClick={() => setVenueSubTab('menu')}
            className={cn(
              'min-h-[38px] px-4 rounded-full text-xs font-bold border transition',
              venueSubTab === 'menu'
                ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                : 'bg-white text-slate-700 border-slate-200',
            )}
          >
            🥤 Menu Quầy Nước ({canteenItems.length})
          </button>
        </div>

        {/* Physical Courts Grid OR Canteen Menu Manager */}
        {venueSubTab === 'courts' ? (
          <ClubCourtsManager
            clubId={clubId}
            courts={initialCourts}
            isHost={isHost}
            activeSessionSlug={selectedSession?.public_slug ?? null}
            onChanged={() => router.refresh()}
          />
        ) : (
          <ClubCanteenMenuManager
            clubId={clubId}
            initialItems={canteenItems}
            isHost={isHost}
            onChanged={() => router.refresh()}
          />
        )}

        {/* Social Sessions Selector */}
        <div className="space-y-2.5 pt-2 border-t border-slate-200">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold text-[#0F3D2E]">
              Ca Xé Vé Social ({sessions.length})
            </h3>
          </div>

          {sessions.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center space-y-2">
              <p className="text-sm font-bold text-slate-700">Chưa có ca Xé vé nào</p>
              <p className="text-xs text-slate-500">
                Bấm <strong>Mở ca Xé vé mới</strong> để bắt đầu check-in và xếp sân theo bậc vợt.
              </p>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                {sessions.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSelectedSessionId(s.id)}
                    className={cn(
                      'min-h-[44px] px-3.5 rounded-2xl border text-left shrink-0 transition',
                      s.id === selectedSessionId
                        ? 'bg-[#0F3D2E] text-white border-[#0F3D2E]'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50',
                    )}
                  >
                    <div className="text-xs font-extrabold whitespace-nowrap">{s.title}</div>
                    <div
                      className={cn(
                        'text-[10.5px] tabular-nums',
                        s.id === selectedSessionId ? 'text-emerald-100' : 'text-slate-500',
                      )}
                    >
                      {s.session_date} · {s.start_time.slice(0, 5)} · {formatVnd(s.member_fee)}
                    </div>
                  </button>
                ))}
              </div>

              {selectedSession && (
                <SocialCourtBoardClient
                  clubId={clubId}
                  clubSlug={clubSlug}
                  clubName={clubName}
                  session={selectedSession}
                  courts={initialCourts}
                  initialEntries={initialEntries.filter((e) => e.session_id === selectedSession.id)}
                  initialMatches={initialMatches.filter((m) => m.session_id === selectedSession.id)}
                  initialCanteenItems={canteenItems}
                  initialDrinkOrders={initialDrinkOrders.filter(
                    (o) => o.session_id === selectedSession.id,
                  )}
                  clubMembers={clubMembers}
                  paymentChannel={paymentChannel}
                  isHost={isHost}
                  onCourtsChanged={() => router.refresh()}
                />
              )}
            </>
          )}
        </div>
      </div>

      {composerOpen && (
        <SocialSessionComposerModal
          clubId={clubId}
          courts={initialCourts}
          defaultFee={defaultSocialFee}
          onClose={() => setComposerOpen(false)}
          onCreated={(created) => {
            setSessions((prev) => [created, ...prev]);
            setSelectedSessionId(created.id);
            setComposerOpen(false);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}
