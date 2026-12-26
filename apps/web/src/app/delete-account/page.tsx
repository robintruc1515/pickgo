import type { Metadata } from 'next';
import Link from 'next/link';
import { Trash2, ShieldAlert } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { StandalonePageHeader } from '@/components/layout/standalone-page-header';
import { DeleteAccountClient } from '@/components/account/DeleteAccountClient';

export const dynamic = 'force-dynamic';
export const preferredRegion = 'sin1';

export const metadata: Metadata = {
  title: 'Yêu cầu Xóa Tài khoản & Dữ liệu',
  description:
    'Hướng dẫn và công cụ tự xóa vĩnh viễn tài khoản cùng dữ liệu cá nhân của bạn trên PickGo.',
};

export default async function DeleteAccountPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return (
    <div className="min-h-[100dvh] bg-[#F8FAFC] flex flex-col">
      <StandalonePageHeader
        title="Xóa Tài khoản & Dữ liệu"
        subtitle="Quyền kiểm soát dữ liệu cá nhân"
        fallbackHref={user ? '/profile' : '/'}
        tone="emerald"
      />

      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-5 pb-12 space-y-4">
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
          <div className="flex items-center gap-2.5 text-[#9F1239]">
            <Trash2 className="h-5 w-5 shrink-0" />
            <h1 className="text-lg font-extrabold">Yêu cầu Xóa Tài khoản &amp; Dữ liệu PickGo</h1>
          </div>
          <p className="text-sm leading-relaxed text-slate-700">
            Bạn có thể xóa vĩnh viễn tài khoản PickGo trực tiếp tại đây. Quy trình tuân thủ đầy đủ chính sách bảo mật dữ liệu của Google Play Store.
          </p>
        </section>

        <section className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs leading-relaxed">
          <div className="rounded-2xl border border-rose-200 bg-white p-4 space-y-2">
            <p className="font-extrabold text-[#9F1239]">🗑️ Dữ liệu bị xóa vĩnh viễn</p>
            <ul className="list-disc pl-4 space-y-1 text-slate-700">
              <li>Tài khoản đăng nhập &amp; địa chỉ email xác thực.</li>
              <li>Số điện thoại liên hệ riêng tư &amp; thông tin hồ sơ cá nhân.</li>
              <li>Ảnh đại diện, ảnh bìa và tiểu sử cá nhân.</li>
              <li>Mã đăng ký thông báo đẩy (push tokens) &amp; tùy chọn vị trí.</li>
              <li>Các tin gọi thiếu chân (SOS) và tin tìm partner đang mở.</li>
            </ul>
          </div>

          <div className="rounded-2xl border border-emerald-200 bg-white p-4 space-y-2">
            <p className="font-extrabold text-[#0F3D2E] flex items-center gap-1.5">
              <ShieldAlert className="h-4 w-4 text-[#C9A227]" />
              Dữ liệu được ẩn danh hóa
            </p>
            <ul className="list-disc pl-4 space-y-1 text-slate-700">
              <li>
                Hồ sơ hiển thị đổi thành <strong>&ldquo;Tài khoản đã xóa&rdquo;</strong>.
              </li>
              <li>
                Lịch sử trận đấu giải đã chốt giữ lại mã nội bộ với tên{' '}
                <strong>&ldquo;VĐV đã xóa tài khoản&rdquo;</strong> để không làm sai lệch BXH của các CLB và đồng đội khác.
              </li>
              <li>Nhật ký kiểm toán hệ thống không chứa SĐT/email cá nhân.</li>
            </ul>
          </div>
        </section>

        <DeleteAccountClient
          isLoggedIn={Boolean(user)}
          userEmail={user?.email ?? null}
        />

        <div className="flex flex-wrap items-center justify-center gap-4 pt-1 text-xs font-semibold text-slate-500">
          <Link href="/privacy" className="underline hover:text-[#0F3D2E]">
            Chính sách bảo mật
          </Link>
          <Link href="/terms" className="underline hover:text-[#0F3D2E]">
            Điều khoản sử dụng
          </Link>
        </div>
      </main>
    </div>
  );
}
