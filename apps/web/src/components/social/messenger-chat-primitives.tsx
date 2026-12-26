'use client';

import { useRef } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Flag,
  Pin,
  Reply,
  RotateCcw,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { resolveMediaUrl } from '@/lib/media/storage-adapter';

export const MESSENGER_REACTIONS: Array<{ key: string; icon: string; label: string }> = [
  { key: 'love', icon: '❤️', label: 'Yêu thích' },
  { key: 'haha', icon: '😆', label: 'Haha' },
  { key: 'wow', icon: '😮', label: 'Wow' },
  { key: 'fire', icon: '🔥', label: 'Cháy' },
  { key: 'trophy', icon: '🏆', label: 'Đỉnh' },
  { key: 'like', icon: '👍', label: 'Thích' },
];

export const QUICK_EMOJIS = ['❤️', '😂', '🔥', '🏓', '🏆', '👏', '👍', '😍', '🙌', '⚡', '🤝', '😅'];

export function reactionIconForKey(key: string): string {
  const found = MESSENGER_REACTIONS.find((r) => r.key === key);
  if (found) return found.icon;
  if (key === 'sad') return '😢';
  if (key === 'angry') return '😠';
  return '👍';
}

export interface MessageGroupMeta {
  isFirstInGroup: boolean;
  isLastInGroup: boolean;
  showTimeDivider: boolean;
  dividerLabel: string;
}

const THREE_MINUTES_MS = 3 * 60 * 1000;
const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;

export function formatMessengerDividerTime(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const timeStr = d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfMsg = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfMsg) / (24 * 60 * 60 * 1000));

  if (diffDays === 0) return `Hôm nay ${timeStr}`;
  if (diffDays === 1) return `Hôm qua ${timeStr}`;
  const dateStr = d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });
  return `${dateStr} ${timeStr}`;
}

export function formatExactTimeVi(iso: string): string {
  return new Date(iso).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
}

export function computeMessageGroupMeta<T>(
  items: T[],
  getSenderId: (item: T) => string,
  getCreatedAt: (item: T) => string,
): MessageGroupMeta[] {
  return items.map((item, idx) => {
    const prev = idx > 0 ? items[idx - 1] : null;
    const next = idx < items.length - 1 ? items[idx + 1] : null;

    const curTs = new Date(getCreatedAt(item)).getTime();
    const prevTs = prev ? new Date(getCreatedAt(prev)).getTime() : 0;
    const nextTs = next ? new Date(getCreatedAt(next)).getTime() : 0;

    const showTimeDivider = !prev || curTs - prevTs > FIFTEEN_MINUTES_MS;

    const samePrevSender =
      Boolean(prev) &&
      getSenderId(prev!) === getSenderId(item) &&
      curTs - prevTs <= THREE_MINUTES_MS &&
      !showTimeDivider;

    const sameNextSender =
      Boolean(next) &&
      getSenderId(next!) === getSenderId(item) &&
      nextTs - curTs <= THREE_MINUTES_MS &&
      nextTs - curTs <= FIFTEEN_MINUTES_MS;

    return {
      isFirstInGroup: !samePrevSender,
      isLastInGroup: !sameNextSender,
      showTimeDivider,
      dividerLabel: showTimeDivider ? formatMessengerDividerTime(getCreatedAt(item)) : '',
    };
  });
}

export function getMessengerBubbleRadius(
  isMine: boolean,
  isFirstInGroup: boolean,
  isLastInGroup: boolean,
): string {
  if (isFirstInGroup && isLastInGroup) {
    return 'rounded-[20px]';
  }
  if (isMine) {
    if (isFirstInGroup) return 'rounded-[20px] rounded-br-[6px]';
    if (isLastInGroup) return 'rounded-[20px] rounded-tr-[6px]';
    return 'rounded-[20px] rounded-r-[6px]';
  }
  if (isFirstInGroup) return 'rounded-[20px] rounded-bl-[6px]';
  if (isLastInGroup) return 'rounded-[20px] rounded-tl-[6px]';
  return 'rounded-[20px] rounded-l-[6px]';
}

export function MessengerTypingBubble({ names }: { names: string[] }) {
  if (names.length === 0) return null;
  const label =
    names.length === 1
      ? `${names[0]} đang nhập`
      : `${names.slice(0, 2).join(', ')} đang nhập`;

  return (
    <div className="flex items-end gap-2 px-1 pt-1">
      <div className="inline-flex items-center gap-1.5 rounded-[20px] rounded-bl-[6px] bg-[#F1F5F9] px-3.5 py-2.5">
        <span className="h-2 w-2 rounded-full bg-slate-400 animate-bounce [animation-delay:0ms]" />
        <span className="h-2 w-2 rounded-full bg-slate-400 animate-bounce [animation-delay:150ms]" />
        <span className="h-2 w-2 rounded-full bg-slate-400 animate-bounce [animation-delay:300ms]" />
      </div>
      <span className="text-[11px] text-slate-400 pb-1">{label}</span>
    </div>
  );
}

export interface MessengerActionMenuProps {
  open: boolean;
  previewText: string;
  myReactionKey?: string | null;
  canCopy: boolean;
  canPin?: boolean;
  isPinned?: boolean;
  canRecall?: boolean;
  onReact?: (emojiKey: string) => void;
  onReply: () => void;
  onCopy?: () => void;
  onTogglePin?: () => void;
  onRecall?: () => void;
  onReport?: () => void;
  onClose: () => void;
}

export function MessengerActionOverlay({
  open,
  previewText,
  myReactionKey = null,
  canCopy,
  canPin = false,
  isPinned = false,
  canRecall = false,
  onReact,
  onReply,
  onCopy,
  onTogglePin,
  onRecall,
  onReport,
  onClose,
}: MessengerActionMenuProps) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Thao tác tin nhắn"
      className="fixed inset-0 z-[70] flex flex-col items-center justify-center bg-slate-950/45 backdrop-blur-xs p-5"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[340px] space-y-3"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 6-Reaction Floating Pill */}
        {onReact && (
          <div className="flex items-center justify-between gap-1 rounded-full bg-white px-3 py-2 shadow-xl border border-slate-100">
            {MESSENGER_REACTIONS.map((r) => {
              const selected = myReactionKey === r.key;
              return (
                <button
                  key={r.key}
                  type="button"
                  aria-label={r.label}
                  onClick={() => {
                    onReact(r.key);
                    onClose();
                  }}
                  className={cn(
                    'flex h-11 w-11 items-center justify-center rounded-full text-2xl transition-transform active:scale-125 hover:scale-125',
                    selected && 'bg-[#ECFDF5] ring-2 ring-[#0F3D2E]/30 scale-110',
                  )}
                >
                  {r.icon}
                </button>
              );
            })}
          </div>
        )}

        {/* Selected Message Preview */}
        <div className="rounded-2xl bg-[#0F3D2E] px-4 py-3 text-sm text-white shadow-lg line-clamp-3">
          {previewText}
        </div>

        {/* Vietnamese Action Menu */}
        <div className="overflow-hidden rounded-2xl bg-white shadow-xl border border-slate-100 divide-y divide-slate-100">
          <button
            type="button"
            onClick={() => {
              onReply();
              onClose();
            }}
            className="flex w-full min-h-[48px] items-center gap-3 px-4 text-left text-[15px] font-semibold text-[#0F172A] hover:bg-slate-50 active:bg-slate-100"
          >
            <Reply className="h-5 w-5 text-[#0F3D2E] shrink-0" />
            <span>Trả lời</span>
          </button>

          {canCopy && onCopy && (
            <button
              type="button"
              onClick={() => {
                onCopy();
                onClose();
              }}
              className="flex w-full min-h-[48px] items-center gap-3 px-4 text-left text-[15px] font-semibold text-[#0F172A] hover:bg-slate-50 active:bg-slate-100"
            >
              <Copy className="h-5 w-5 text-[#0F3D2E] shrink-0" />
              <span>Sao chép</span>
            </button>
          )}

          {canPin && onTogglePin && (
            <button
              type="button"
              onClick={() => {
                onTogglePin();
                onClose();
              }}
              className="flex w-full min-h-[48px] items-center gap-3 px-4 text-left text-[15px] font-semibold text-[#0F172A] hover:bg-slate-50 active:bg-slate-100"
            >
              <Pin className="h-5 w-5 text-[#C9A227] shrink-0" />
              <span>{isPinned ? 'Bỏ ghim tin nhắn' : 'Ghim tin nhắn'}</span>
            </button>
          )}

          {canRecall && onRecall && (
            <button
              type="button"
              onClick={() => {
                onRecall();
                onClose();
              }}
              className="flex w-full min-h-[48px] items-center gap-3 px-4 text-left text-[15px] font-semibold text-[#C81E3A] hover:bg-red-50 active:bg-red-100"
            >
              <RotateCcw className="h-5 w-5 shrink-0" />
              <span>Thu hồi</span>
            </button>
          )}

          {onReport && (
            <button
              type="button"
              onClick={() => {
                onReport();
                onClose();
              }}
              className="flex w-full min-h-[48px] items-center gap-3 px-4 text-left text-[15px] font-semibold text-[#9F1239] hover:bg-rose-50 active:bg-rose-100"
            >
              <Flag className="h-5 w-5 shrink-0" />
              <span>Báo cáo / Chặn</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export interface ReactionDetailEntry {
  userId: string;
  name: string;
  avatarUrl?: string | null;
  emoji: string;
}

export function MessengerReactionsDetailSheet({
  open,
  entries,
  onClose,
}: {
  open: boolean;
  entries: ReactionDetailEntry[];
  onClose: () => void;
}) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Danh sách cảm xúc"
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-slate-950/50"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-t-3xl sm:rounded-2xl bg-white shadow-2xl overflow-hidden pb-[max(1rem,env(safe-area-inset-bottom))]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <h3 className="text-base font-bold text-[#0F172A]">
            Cảm xúc ({entries.length})
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-600 hover:bg-slate-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="max-h-[55dvh] overflow-y-auto divide-y divide-slate-100 px-4">
          {entries.map((entry, idx) => (
            <div key={`${entry.userId}-${idx}`} className="flex items-center justify-between py-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#ECFDF5] text-xs font-bold text-[#0F3D2E]">
                  {entry.avatarUrl ? (
                    <img src={resolveMediaUrl(entry.avatarUrl) ?? entry.avatarUrl} alt="" className="h-full w-full object-cover" />
                  ) : (
                    entry.name.charAt(0).toUpperCase()
                  )}
                </div>
                <span className="truncate text-sm font-semibold text-[#0F172A]">
                  {entry.name}
                </span>
              </div>
              <span className="text-xl shrink-0">{reactionIconForKey(entry.emoji)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function MessengerImageLightbox({
  items,
  index,
  onChangeIndex,
  onClose,
}: {
  items: Array<{ id: string; signedUrl?: string }>;
  index: number;
  onChangeIndex: (nextIndex: number) => void;
  onClose: () => void;
}) {
  const touchStartXRef = useRef<number | null>(null);
  const current = items[index];
  if (!current) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Xem ảnh toàn màn hình"
      className="fixed inset-0 z-[80] bg-black/95 flex flex-col justify-between p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] text-white"
      onTouchStart={(e) => {
        touchStartXRef.current = e.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(e) => {
        if (touchStartXRef.current === null) return;
        const endX = e.changedTouches[0]?.clientX ?? touchStartXRef.current;
        const dx = endX - touchStartXRef.current;
        touchStartXRef.current = null;
        if (dx > 50 && index > 0) onChangeIndex(index - 1);
        if (dx < -50 && index < items.length - 1) onChangeIndex(index + 1);
      }}
    >
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold text-white/90">
          {index + 1} / {items.length}
        </span>
        <div className="flex items-center gap-2">
          {current.signedUrl && (
            <a
              href={current.signedUrl}
              download={`pickgo-chat-${index + 1}.webp`}
              target="_blank"
              rel="noreferrer"
              className="min-h-[44px] px-3.5 rounded-full bg-white/15 hover:bg-white/25 inline-flex items-center gap-1.5 text-xs font-semibold"
            >
              <Download className="w-4 h-4" />
              Tải về
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng xem ảnh"
            className="min-w-[44px] min-h-[44px] rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      <div className="flex-1 flex items-center justify-center gap-2 overflow-hidden my-3">
        {items.length > 1 && (
          <button
            type="button"
            disabled={index === 0}
            onClick={() => onChangeIndex(Math.max(0, index - 1))}
            aria-label="Ảnh trước"
            className="hidden sm:flex min-w-[44px] min-h-[44px] rounded-full bg-white/15 disabled:opacity-30 items-center justify-center"
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
        )}
        {current.signedUrl && (
          <img
            src={current.signedUrl}
            alt=""
            className="max-h-[78dvh] max-w-full object-contain rounded-xl select-none"
          />
        )}
        {items.length > 1 && (
          <button
            type="button"
            disabled={index >= items.length - 1}
            onClick={() => onChangeIndex(Math.min(items.length - 1, index + 1))}
            aria-label="Ảnh tiếp theo"
            className="hidden sm:flex min-w-[44px] min-h-[44px] rounded-full bg-white/15 disabled:opacity-30 items-center justify-center"
          >
            <ChevronRight className="w-6 h-6" />
          </button>
        )}
      </div>

      {items.length > 1 && (
        <div className="flex items-center justify-center gap-1.5">
          {items.slice(0, 10).map((it, i) => (
            <button
              key={it.id}
              type="button"
              onClick={() => onChangeIndex(i)}
              aria-label={`Xem ảnh ${i + 1}`}
              className={cn(
                'h-2 rounded-full transition-all',
                i === index ? 'w-5 bg-[#C9A227]' : 'w-2 bg-white/40',
              )}
            />
          ))}
        </div>
      )}
    </div>
  );
}
