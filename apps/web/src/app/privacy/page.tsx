import type { Metadata } from 'next';
import Link from 'next/link';
import { ShieldCheck, Trash2, FileText } from 'lucide-react';
import { StandalonePageHeader } from '@/components/layout/standalone-page-header';

export const metadata: Metadata = {
  title: 'Chính sách Bảo mật',
  description:
    'Chính sách thu thập, sử dụng và bảo vệ dữ liệu cá nhân của người dùng trên nền tảng Pickleball PickGo.',
};

export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-[100dvh] bg-[#F8FAFC] flex flex-col">
      <StandalonePageHeader
        title="Chính sách Bảo mật"
        subtitle="Bảo vệ dữ liệu cá nhân trên PickGo"
        fallbackHref="/"
        tone="emerald"
      />

      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-5 pb-12 space-y-4">
        <section className="rounded-2xl border border-[#C9A227]/35 bg-white p-5 shadow-xs space-y-3">
          <div className="flex items-center gap-2.5 text-[#0F3D2E]">
            <ShieldCheck className="h-5 w-5 text-[#C9A227] shrink-0" />
            <h1 className="text-lg font-extrabold">Chính sách Bảo mật PickGo</h1>
          </div>
          <p className="text-xs text-slate-500">Cập nhật lần cuối: 26/12/2026 • Áp dụng cho https://pickgo.live và ứng dụng Android PickGo.</p>
          <p className="text-sm leading-relaxed text-slate-700">
            PickGo cam kết tôn trọng và bảo vệ quyền riêng tư của mọi vận động viên, chủ CLB và ban tổ chức giải đấu. Chính sách này mô tả rõ dữ liệu chúng tôi thu thập, mục đích sử dụng và quyền kiểm soát dữ liệu của bạn.
          </p>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-2.5 text-sm leading-relaxed text-slate-700">
          <h2 className="text-base font-extrabold text-[#0F3D2E]">1. Dữ liệu chúng tôi thu thập</h2>
          <ul className="list-disc pl-5 space-y-1.5">
            <li><strong>Thông tin tài khoản:</strong> Địa chỉ email (dùng để đăng nhập bằng Google hoặc mã OTP 6 số), tên hiển thị, ảnh đại diện và giới tính (tùy chọn).</li>
            <li><strong>Số điện thoại (tùy chọn):</strong> Chỉ thu thập khi bạn chủ động cung cấp để đăng ký giải đấu hoặc liên hệ CLB; được lưu trữ tách biệt bảo mật trong hệ thống liên hệ riêng tư và không hiển thị công khai trên các bảng tìm bạn đánh hoặc tin gọi thiếu chân.</li>
            <li><strong>Vị trí địa lý gần đúng (khi bạn cấp quyền):</strong> Chỉ dùng để gợi ý CLB, ca xé vé Social và tin gọi thiếu chân ở gần bạn. PickGo không theo dõi vị trí chạy nền liên tục.</li>
            <li><strong>Dữ liệu hoạt động thể thao &amp; cộng đồng:</strong> Hồ sơ tham gia CLB, kết quả trận đấu, bảng xếp hạng, bài đăng khoảnh khắc, tin nhắn và đơn gọi nước tại sân.</li>
          </ul>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-2.5 text-sm leading-relaxed text-slate-700">
          <h2 className="text-base font-extrabold text-[#0F3D2E]">2. Mục đích sử dụng dữ liệu</h2>
          <ul className="list-disc pl-5 space-y-1.5">
            <li>Xác thực đăng nhập an toàn và duy trì phiên sử dụng.</li>
            <li>Điều hành giải đấu, bốc thăm, xếp lịch thi đấu, lưu kết quả và tính bảng xếp hạng công bằng.</li>
            <li>Gửi thông báo gọi sân, lịch sinh hoạt CLB, lời mời ghép cặp và phản hồi báo lỗi (khi bạn bật thông báo).</li>
            <li>Cải thiện trải nghiệm ứng dụng, phòng chống gian lận, spam và xử lý báo cáo nội dung vi phạm.</li>
          </ul>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-2.5 text-sm leading-relaxed text-slate-700">
          <h2 className="text-base font-extrabold text-[#0F3D2E]">3. Cam kết không bán dữ liệu</h2>
          <p>
            PickGo <strong>tuyệt đối không bán, cho thuê hoặc trao đổi</strong> dữ liệu cá nhân của bạn cho bất kỳ bên thứ ba nào vì mục đích quảng cáo. Dữ liệu chỉ được lưu trữ trên hạ tầng đám mây bảo mật (mã hóa đường truyền HTTPS/TLS) phục vụ vận hành trực tiếp ứng dụng.
          </p>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-2.5 text-sm leading-relaxed text-slate-700">
          <h2 className="text-base font-extrabold text-[#0F3D2E]">4. Quyền của bạn &amp; Liên hệ hỗ trợ</h2>
          <p>
            Bạn có toàn quyền chỉnh sửa thông tin cá nhân, tắt quyền thông báo/vị trí hoặc yêu cầu xóa vĩnh viễn tài khoản bất cứ lúc nào.
          </p>
          <p>
            Email hỗ trợ quyền riêng tư:{' '}
            <a href="mailto:support@pickgo.live" className="font-bold text-[#0F3D2E] underline">
              support@pickgo.live
            </a>
          </p>
          <div className="pt-2 flex flex-wrap gap-2">
            <Link
              href="/delete-account"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#C81E3A] px-4 text-xs font-bold text-white hover:bg-[#9F1239]"
            >
              <Trash2 className="h-4 w-4" />
              Yêu cầu xóa tài khoản
            </Link>
            <Link
              href="/terms"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-[#0F3D2E] hover:bg-slate-50"
            >
              <FileText className="h-4 w-4" />
              Điều khoản sử dụng
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
