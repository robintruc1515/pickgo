'use client';

import { useState } from 'react';
import { MessageCircle, Copy, Check, X } from 'lucide-react';
import { copyTextWithFallback } from '@/lib/in-app-browser';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

export function CopyZaloPostButton({
  label = 'Copy tin Zalo',
  generateText,
  variant = 'outline',
  className = '',
}: {
  label?: string;
  generateText: () => string;
  variant?: 'default' | 'outline' | 'secondary';
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [draftText, setDraftText] = useState('');
  const [copied, setCopied] = useState(false);

  const handleOpenPreview = () => {
    setDraftText(generateText());
    setCopied(false);
    setOpen(true);
  };

  const handleCopyNow = async () => {
    const ok = await copyTextWithFallback(draftText);
    if (ok) {
      setCopied(true);
      setTimeout(() => {
        setCopied(false);
        setOpen(false);
      }, 1500);
    }
  };

  return (
    <>
      <Button
        type="button"
        variant={variant}
        onClick={handleOpenPreview}
        className={`min-h-[48px] px-4 font-semibold ${className}`}
      >
        <MessageCircle className="w-4 h-4 text-[#0F3D2E]" />
        {label}
      </Button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-gray-900 flex items-center gap-2">
                <MessageCircle className="w-5 h-5 text-[#0F3D2E]" />
                Xem trước &amp; chỉnh sửa tin Zalo
              </h3>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-gray-400 hover:bg-gray-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <Textarea
              rows={10}
              value={draftText}
              onChange={(e) => setDraftText(e.target.value)}
              className="text-sm leading-relaxed font-sans"
            />

            {copied && (
              <div className="p-3 rounded-xl bg-green-50 border border-green-200 text-green-800 text-sm font-medium flex items-center gap-2">
                <Check className="w-4 h-4 shrink-0" />
                Đã copy! Mở nhóm Zalo và dán ngay
              </div>
            )}

            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setOpen(false)}
                className="min-h-[48px] px-4"
              >
                Đóng
              </Button>
              <Button
                type="button"
                onClick={handleCopyNow}
                className="flex-1 min-h-[48px] text-base font-semibold"
              >
                {copied ? <Check className="w-5 h-5" /> : <Copy className="w-5 h-5" />}
                Copy dán vào Zalo
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
