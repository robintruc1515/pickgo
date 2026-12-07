'use client';

import { useEffect, useState } from 'react';
import {
  X,
  Trophy,
  CalendarDays,
  Flame,
  MapPin,
  Loader2,
  Upload,
  Globe,
  Lock,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  extractVideoThumbnailWebP,
  isVideoMediaFile,
  MAX_RAW_IMAGE_SIZE_BYTES,
  MAX_VIDEO_SIZE_BYTES,
  processImageForFeedOrStory,
} from '@/lib/media-client';
import { uploadMediaToR2 } from '@/lib/media/storage-adapter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { ActiveClubSummary } from '@/components/clubs/active-club-context';
import { TargetClubSelector } from '@/components/social/target-club-selector';

export interface StorySticker {
  id: string;
  type: 'tournament_invite' | 'activity_rsvp' | 'score_badge' | 'location';
  label: string;
  sublabel?: string;
  tournamentId?: string;
  tournamentSlug?: string;
  activityId?: string;
  posX: number;
  posY: number;
}

import {
  ChristmasFairyLights,
  FestiveSnowflakeBadge,
} from '@/components/festive/christmas-decorations';

export function StoryComposerModal({
  open,
  clubId,
  clubs,
  onClose,
  onCreated,
  onClubPosted,
}: {
  open: boolean;
  clubId: string;
  clubs?: ActiveClubSummary[];
  onClose: () => void;
  onCreated: () => void | Promise<void>;
  onClubPosted?: (clubId: string) => void;
}) {
  const supabase = createClient();
  const [targetClubId, setTargetClubId] = useState(clubId);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isVideo, setIsVideo] = useState(false);
  const [caption, setCaption] = useState('');
  const [visibility, setVisibility] = useState<'club_only' | 'public_community'>('club_only');
  const [stickers, setStickers] = useState<StorySticker[]>([]);

  const [tournaments, setTournaments] = useState<Array<{ id: string; name: string; slug: string }>>([]);
  const [activities, setActivities] = useState<Array<{ id: string; title: string; venue_name: string | null }>>([]);
  const [activeTool, setActiveTool] = useState<'none' | 'tour' | 'act' | 'score' | 'loc'>('none');
  const [scoreText, setScoreText] = useState('11 - 9');
  const [locText, setLocText] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (open) {
      setTargetClubId(clubId);
    }
  }, [open, clubId]);

  useEffect(() => {
    if (!open || !targetClubId) return;
    void Promise.all([
      supabase
        .from('tournaments')
        .select('id, name, slug')
        .eq('club_id', targetClubId)
        .order('created_at', { ascending: false })
        .limit(10),
      supabase
        .from('club_activities')
        .select('id, title, venue_name')
        .eq('club_id', targetClubId)
        .order('start_at', { ascending: false })
        .limit(10),
    ]).then(([tRes, aRes]) => {
      setTournaments(tRes.data ?? []);
      setActivities(aRes.data ?? []);
    });
  }, [open, targetClubId, supabase]);

  if (!open) return null;

  const handleFileChange = (f: File) => {
    setErrorMsg('');
    const video = isVideoMediaFile(f);
    if (video && f.size > MAX_VIDEO_SIZE_BYTES) {
      setErrorMsg('Video vượt quá giới hạn 20MB. Vui lòng chọn video ngắn hơn.');
      return;
    }
    if (!video && f.size > MAX_RAW_IMAGE_SIZE_BYTES) {
      setErrorMsg('Ảnh gốc vượt quá giới hạn 20MB. Vui lòng chọn ảnh nhỏ hơn 20MB.');
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(f);
    setIsVideo(video);
    setPreviewUrl(URL.createObjectURL(f));
  };

  const addSticker = (st: Omit<StorySticker, 'id' | 'posX' | 'posY'>) => {
    setStickers((prev) => [
      ...prev,
      {
        ...st,
        id: Math.random().toString(36).slice(2, 9),
        posX: 50,
        posY: 35 + ((prev.length * 16) % 40),
      },
    ]);
    setActiveTool('none');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      setErrorMsg('Vui lòng chọn ảnh hoặc video ngắn (≤ 15 giây).');
      return;
    }

    setSubmitting(true);
    setErrorMsg('');
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error('Chưa đăng nhập.');

      const ts = Date.now();
      let mediaPath = '';
      let thumbnailPath: string | null = null;
      let durationSec = 5;

      if (isVideo) {
        const meta = await extractVideoThumbnailWebP(file);
        durationSec = meta.durationSec;
        const ext = file.name.split('.').pop() || 'mp4';
        const [vidUp, thumbUp] = await Promise.all([
          uploadMediaToR2(file, {
            scope: 'club-media',
            folder: `${targetClubId}/stories`,
            clubId: targetClubId,
            fallbackPath: `${targetClubId}/stories/${user.id}-${ts}.${ext}`,
          }),
          uploadMediaToR2(meta.thumbnailBlob, {
            scope: 'club-media',
            folder: `${targetClubId}/stories`,
            clubId: targetClubId,
            suffix: 'thumb',
            fallbackPath: `${targetClubId}/stories/${user.id}-${ts}-thumb.webp`,
          }),
        ]);
        mediaPath = vidUp.path;
        thumbnailPath = thumbUp.path;
      } else {
        const { blob, thumbnailBlob } = await processImageForFeedOrStory(file);
        const [imgUp, thumbUp] = await Promise.all([
          uploadMediaToR2(blob, {
            scope: 'club-media',
            folder: `${targetClubId}/stories`,
            clubId: targetClubId,
            fallbackPath: `${targetClubId}/stories/${user.id}-${ts}.webp`,
          }),
          uploadMediaToR2(thumbnailBlob, {
            scope: 'club-media',
            folder: `${targetClubId}/stories`,
            clubId: targetClubId,
            suffix: 'thumb',
            fallbackPath: `${targetClubId}/stories/${user.id}-${ts}-thumb.webp`,
          }),
        ]);
        mediaPath = imgUp.path;
        thumbnailPath = thumbUp.path;
      }

      const { error: insErr } = await supabase.from('club_stories').insert({
        club_id: targetClubId,
        author_user_id: user.id,
        media_path: mediaPath,
        thumbnail_path: thumbnailPath,
        media_type: isVideo ? 'video' : 'image',
        duration_sec: durationSec,
        caption: caption.trim() || null,
        visibility,
        stickers: stickers as unknown as Record<string, never>[],
      });

      if (insErr) throw insErr;

      onClubPosted?.(targetClubId);
      setFile(null);
      setPreviewUrl(null);
      setCaption('');
      setStickers([]);
      await onCreated();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi đăng tin.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 flex items-end sm:items-center justify-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-t-3xl sm:rounded-2xl max-w-md w-full max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="relative overflow-hidden zalo-header-gradient px-4 pt-4 pb-3 text-white flex items-center justify-between shrink-0 border-b border-[#C9A227]/35">
          <ChristmasFairyLights compact />
          <h3 className="relative z-10 font-bold text-base flex items-center gap-2">
            <FestiveSnowflakeBadge tone="onDark" />
            <span>Tạo Tin 24h (Story)</span>
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="relative z-10 min-w-[44px] min-h-[44px] rounded-full hover:bg-white/15 flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {clubs && clubs.length > 0 && (
            <TargetClubSelector
              clubs={clubs}
              targetClubId={targetClubId}
              onChangeTargetClubId={setTargetClubId}
            />
          )}
          {errorMsg && (
            <div className="rounded-xl bg-red-50 border border-red-200 p-2.5 text-xs text-red-700 font-medium">
              {errorMsg}
            </div>
          )}

          {/* 9:16 Preview */}
          <div className="relative aspect-[9/13] max-h-[340px] w-full rounded-2xl overflow-hidden bg-slate-900 flex items-center justify-center">
            {previewUrl ? (
              isVideo ? (
                <video src={previewUrl} controls className="w-full h-full object-cover" />
              ) : (
                <img src={previewUrl} alt="Preview" className="w-full h-full object-cover" />
              )
            ) : (
              <label className="cursor-pointer flex flex-col items-center gap-2 text-white/80 hover:text-white p-6 text-center">
                <Upload className="w-10 h-10" />
                <span className="text-sm font-semibold">Chọn ảnh hoặc video ≤ 15 giây</span>
                <input
                  type="file"
                  accept="image/*,video/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleFileChange(f);
                  }}
                />
              </label>
            )}

            {/* Render attached Stickers */}
            {stickers.map((st) => (
              <div
                key={st.id}
                style={{ left: `${st.posX}%`, top: `${st.posY}%` }}
                className="absolute -translate-x-1/2 -translate-y-1/2 bg-white/95 text-gray-900 px-3 py-1.5 rounded-xl shadow-lg text-xs font-bold flex items-center gap-1.5 max-w-[85%]"
              >
                <span className="truncate">{st.label}</span>
                <button
                  type="button"
                  onClick={() => setStickers((prev) => prev.filter((x) => x.id !== st.id))}
                  aria-label="Xóa sticker"
                  className="min-w-[28px] min-h-[28px] flex items-center justify-center text-slate-400 hover:text-[#C81E3A]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>

          {/* Pickleball Sticker Toolbar */}
          <div className="grid grid-cols-4 gap-1.5">
            <button
              type="button"
              onClick={() => setActiveTool(activeTool === 'tour' ? 'none' : 'tour')}
              className="min-h-[44px] rounded-xl border bg-amber-50 text-amber-800 text-[11px] font-semibold flex flex-col items-center justify-center p-1"
            >
              <Trophy className="w-4 h-4" />
              Mời giải
            </button>
            <button
              type="button"
              onClick={() => setActiveTool(activeTool === 'act' ? 'none' : 'act')}
              className="min-h-[44px] rounded-xl border border-[#0F3D2E]/15 bg-[#ECFDF5] text-[#0F3D2E] text-[11px] font-semibold flex flex-col items-center justify-center p-1"
            >
              <CalendarDays className="w-4 h-4" />
              Rủ kèo
            </button>
            <button
              type="button"
              onClick={() => setActiveTool(activeTool === 'score' ? 'none' : 'score')}
              className="min-h-[44px] rounded-xl border border-[#C81E3A]/20 bg-[#C81E3A]/10 text-[#C81E3A] text-[11px] font-semibold flex flex-col items-center justify-center p-1"
            >
              <Flame className="w-4 h-4" />
              Tỷ số
            </button>
            <button
              type="button"
              onClick={() => setActiveTool(activeTool === 'loc' ? 'none' : 'loc')}
              className="min-h-[44px] rounded-xl border border-[#0F3D2E]/15 bg-[#ECFDF5] text-[#0F3D2E] text-[11px] font-semibold flex flex-col items-center justify-center p-1"
            >
              <MapPin className="w-4 h-4" />
              Sân bóng
            </button>
          </div>

          {/* Sub-pickers */}
          {activeTool === 'tour' && (
            <div className="rounded-xl border p-2.5 bg-amber-50/40 space-y-1.5 max-h-36 overflow-y-auto">
              <p className="text-xs font-bold text-gray-700">Chọn giải đấu gắn Sticker:</p>
              {tournaments.length === 0 ? (
                <p className="text-xs text-gray-500">Chưa có giải đấu nào.</p>
              ) : (
                tournaments.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() =>
                      addSticker({
                        type: 'tournament_invite',
                        label: `🏆 ${t.name}`,
                        sublabel: 'Đăng ký ngay',
                        tournamentId: t.id,
                        tournamentSlug: t.slug,
                      })
                    }
                    className="w-full min-h-[44px] text-left px-3 py-2 rounded-xl bg-white border text-xs font-semibold hover:bg-amber-50"
                  >
                    {t.name}
                  </button>
                ))
              )}
            </div>
          )}

          {activeTool === 'act' && (
            <div className="rounded-xl border border-[#0F3D2E]/15 p-2.5 bg-[#ECFDF5]/50 space-y-1.5 max-h-36 overflow-y-auto">
              <p className="text-xs font-bold text-gray-700">Chọn lịch sinh hoạt rủ kèo:</p>
              {activities.length === 0 ? (
                <p className="text-xs text-gray-500">Chưa có lịch sinh hoạt nào.</p>
              ) : (
                activities.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() =>
                      addSticker({
                        type: 'activity_rsvp',
                        label: `📅 ${a.title}`,
                        sublabel: a.venue_name || 'Điểm danh 1 chạm',
                        activityId: a.id,
                      })
                    }
                    className="w-full min-h-[44px] text-left px-3 py-2 rounded-xl bg-white border text-xs font-semibold hover:bg-[#ECFDF5]"
                  >
                    {a.title}
                  </button>
                ))
              )}
            </div>
          )}

          {activeTool === 'score' && (
            <div className="flex gap-2">
              <Input
                value={scoreText}
                onChange={(e) => setScoreText(e.target.value)}
                placeholder="VD: 11 - 9 Sân 2"
              />
              <Button
                type="button"
                onClick={() => addSticker({ type: 'score_badge', label: `🔥 ${scoreText}` })}
                className="min-h-[44px]"
              >
                Gắn
              </Button>
            </div>
          )}

          {activeTool === 'loc' && (
            <div className="flex gap-2">
              <Input
                value={locText}
                onChange={(e) => setLocText(e.target.value)}
                placeholder="Tên sân bóng..."
              />
              <Button
                type="button"
                onClick={() =>
                  locText.trim() && addSticker({ type: 'location', label: `📍 ${locText.trim()}` })
                }
                className="min-h-[44px]"
              >
                Gắn
              </Button>
            </div>
          )}

          <Input
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            placeholder="Viết chú thích ngắn cho Story..."
          />

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setVisibility('club_only')}
              className={`min-h-[44px] rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 ${
                visibility === 'club_only' ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]' : 'text-gray-600'
              }`}
            >
              <Lock className="w-3.5 h-3.5" />
              Nội bộ CLB
            </button>
            <button
              type="button"
              onClick={() => setVisibility('public_community')}
              className={`min-h-[44px] rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 ${
                visibility === 'public_community'
                  ? 'border-[#0F3D2E] bg-[#ECFDF5] text-[#0F3D2E]'
                  : 'text-gray-600'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              Cộng đồng mở
            </button>
          </div>
          </div>

          <div className="shrink-0 border-t border-slate-100 bg-white px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <Button
              type="submit"
              disabled={submitting || !file}
              className="w-full min-h-[48px] bg-[#0F3D2E] hover:bg-[#165B43] font-semibold"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              Đăng Tin 24h
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
