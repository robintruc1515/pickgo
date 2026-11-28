'use client';

import { useState, useRef } from 'react';
import { Users } from 'lucide-react';
import { Textarea } from '@/components/ui/textarea';

export interface MentionMember {
  user_id: string;
  display_name: string;
  avatar_url: string | null;
  role: string;
}

export interface MentionSelection {
  mentionedUserIds: string[];
  isMentionAll: boolean;
}

export function MentionTextarea({
  value,
  onChange,
  members,
  isStaff,
  placeholder,
  rows = 2,
  onMentionsChange,
}: {
  value: string;
  onChange: (val: string) => void;
  members: MentionMember[];
  isStaff: boolean;
  placeholder?: string;
  rows?: number;
  onMentionsChange?: (sel: MentionSelection) => void;
}) {
  const [query, setQuery] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [mentionAll, setMentionAll] = useState(false);
  const ref = useRef<HTMLTextAreaElement | null>(null);

  const handleTextChange = (next: string) => {
    onChange(next);
    const match = next.match(/@([^\s@]{0,20})$/);
    if (match) {
      setQuery(match[1]!.toLowerCase());
    } else {
      setQuery(null);
    }
  };

  const insertMention = (label: string, userId: string | 'ALL') => {
    const replaced = value.replace(/@([^\s@]{0,20})$/, `@${label} `);
    onChange(replaced);
    setQuery(null);

    let nextIds = selectedIds;
    let nextAll = mentionAll;

    if (userId === 'ALL') {
      nextAll = true;
      setMentionAll(true);
    } else if (!selectedIds.includes(userId)) {
      nextIds = [...selectedIds, userId];
      setSelectedIds(nextIds);
    }

    onMentionsChange?.({ mentionedUserIds: nextIds, isMentionAll: nextAll });
    ref.current?.focus();
  };

  const filtered =
    query !== null
      ? members.filter((m) => m.display_name.toLowerCase().includes(query)).slice(0, 6)
      : [];

  return (
    <div className="relative w-full">
      {query !== null && (isStaff || filtered.length > 0) && (
        <div className="absolute bottom-full mb-1.5 left-0 right-0 z-30 rounded-xl border bg-white shadow-lg max-h-56 overflow-y-auto divide-y">
          {isStaff && ('all'.includes(query) || 'cả clb'.includes(query) || query === '') && (
            <button
              type="button"
              onClick={() => insertMention('All', 'ALL')}
              className="w-full px-3 py-2.5 text-left flex items-center gap-2.5 hover:bg-green-50 min-h-[44px]"
            >
              <div className="w-7 h-7 rounded-full bg-green-600 text-white flex items-center justify-center shrink-0">
                <Users className="w-4 h-4" />
              </div>
              <div>
                <div className="text-sm font-bold text-green-700">@All</div>
                <div className="text-[11px] text-gray-500">Thông báo cả CLB</div>
              </div>
            </button>
          )}
          {filtered.map((m) => (
            <button
              key={m.user_id}
              type="button"
              onClick={() => insertMention(m.display_name, m.user_id)}
              className="w-full px-3 py-2 text-left flex items-center gap-2.5 hover:bg-gray-50 min-h-[44px]"
            >
              <div className="w-7 h-7 rounded-full bg-green-100 text-green-800 font-bold text-xs flex items-center justify-center overflow-hidden shrink-0">
                {m.avatar_url ? (
                  <img src={m.avatar_url} alt="" className="w-full h-full object-cover" />
                ) : (
                  m.display_name.charAt(0).toUpperCase()
                )}
              </div>
              <span className="text-sm font-medium text-gray-900 truncate">{m.display_name}</span>
            </button>
          ))}
        </div>
      )}

      <Textarea
        ref={ref}
        rows={rows}
        value={value}
        onChange={(e) => handleTextChange(e.target.value)}
        placeholder={placeholder ?? 'Nhập nội dung... (gõ @ để nhắc tên)'}
        className="text-sm min-h-[48px]"
      />
    </div>
  );
}

/**
 * Highlights `@Name` and `@All` tokens inside post/comment/chat text in bold emerald.
 */
export function renderMentionText(text: string) {
  const parts = text.split(/(@All|@[^\s@]+(?:\s[^\s@]+)?)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('@') && part.length > 1) {
      return (
        <span key={idx} className="font-bold text-emerald-700">
          {part}
        </span>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}
