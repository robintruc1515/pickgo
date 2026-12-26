import type { Metadata } from 'next';
import Link from 'next/link';
import { FileText, ShieldCheck, AlertTriangle } from 'lucide-react';
import { StandalonePageHeader } from '@/components/layout/standalone-page-header';

export const metadata: Metadata = {
  title: 'Điều khoản Sử dụng & Quy tắc Cộng đồng',
  description:
    'Điều khoản sử dụng dịch vụ, quy tắc cộng đồng và quy trình xử lý báo cáo nội dung vi phạm trên PickGo.',
};

export default function TermsPage() {
  return (
    <div className="min-h-[100dvh] bg-[#F8FAFC] flex flex-col">
      <StandalonePageHeader
        title="Điều khoản Sử dụng"
        subtitle="Quy tắc cộng đồng PickGo"
        fallbackHref="/"
        tone="emerald"
      />

      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-5 pb-12 space-y-4">
        <section className="rounded-2xl border border-[#C9A227]/35 bg-white p-5 shadow-xs space-y-3">
          <div className="flex items-center gap-2.5 text-[#0F3D2E]">
            <FileText className="h-5 w-5 text-[#C9A227] shrink-0" />
            <h1 className="text-lg font-extrabold">Điều khoản Sử dụng &amp; Quy tắc Cộng đồng</h1>
          </div>
          <p className="text-xs text-slate-500">Cập nhật lần cuối: 26/12/2026 • Khi sử dụng PickGo, bạn đồng ý tuân thủ các điều khoản dưới đây.</p>
          <p className="text-sm leading-relaxed text-slate-700">
            <strong>PickGo</strong> là nền tảng công nghệ phục vụ quản lý câu lạc bộ, điều hành giải đấu thể thao, xếp sân giao lưu (xé vé Social) và kết nối cộng đồng Pickleball lành mạnh.
          </p>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-2.5 text-sm leading-relaxed text-slate-700">
          <h2 className="text-base font-extrabold text-[#0F3D2E]">1. Nội dung &amp; Hành vi bị nghiêm cấm</h2>
          <p>Để giữ môi trường thể thao văn minh và an toàn, người dùng tuyệt đối không được:</p>
          <ul className="list-disc pl-5 space-y-1.5">
            <li>Đăng tải nội dung vi phạm pháp luật Việt Nam, bạo lực, khiêu dâm hoặc kích động thù ghét.</li>
            <li>Quấy rối, xúc phạm, đe dọa hoặc mạo danh vận động viên, trọng tài hay ban tổ chức.</li>
            <li>Gửi tin rác (spam), quảng cáo trái phép hoặc lừa đảo chiếm đoạt tài sản.</li>
            <li>Tổ chức cá cược, đánh bạc ăn tiền dưới mọi hình thức (bao gồm lợi dụng tính năng kèo nước hoặc giải đấu).</li>
          </ul>
        </section>

        <section className="rounded-2xl border border-rose-200 bg-rose-50/60 p-5 shadow-xs space-y-2.5 text-sm leading-relaxed text-slate-800">
          <div className="flex items-center gap-2 text-[#9F1239]">
            <AlertTriangle className="h-5 w-5 shrink-0" />
            <h2 className="text-base font-extrabold">2. Báo cáo, Chặn &amp; Xử lý trong 24 giờ</h2>
          </div>
          <p>
            Mọi bài đăng trên Bảng tin, Tin nhắn CLB, Tin 24h (Stories) và Tin gọi thiếu chân (SOS) đều có công cụ <strong>Báo cáo nội dung</strong> và <strong>Chặn người dùng</strong>.
          </p>
          <ul className="list-disc pl-5 space-y-1.5">
            <li>Đội ngũ quản trị PickGo tiếp nhận và xem xét mọi báo cáo vi phạm <strong>trong vòng 24 giờ</strong>.</li>
            <li>Nội dung vi phạm sẽ bị gỡ bỏ ngay lập tức; tài khoản tái phạm hoặc vi phạm nghiêm trọng sẽ bị tạm khóa hoặc khóa vĩnh viễn.</li>
          </ul>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-2.5 text-sm leading-relaxed text-slate-700">
          <h2 className="text-base font-extrabold text-[#0F3D2E]">3. Liên hệ &amp; Liên kết pháp lý</h2>
          <p>
            Mọi thắc mắc hoặc khiếu nại vui lòng gửi về{' '}
            <a href="mailto:support@pickgo.live" className="font-bold text-[#0F3D2E] underline">
              support@pickgo.live
            </a>
            .
          </p>
          <div className="pt-2 flex flex-wrap gap-2">
            <Link
              href="/privacy"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#0F3D2E] px-4 text-xs font-bold text-white hover:bg-[#165B43]"
            >
              <ShieldCheck className="h-4 w-4 text-[#C9A227]" />
              Chính sách bảo mật
            </Link>
            <Link
              href="/delete-account"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-[#C81E3A] hover:bg-rose-50"
            >
              Xóa tài khoản
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
