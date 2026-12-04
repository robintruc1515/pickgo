import Link from 'next/link';
import { Compass, Home } from 'lucide-react';

export default function GlobalNotFound() {
  return (
    <div className="min-h-screen bg-[#F8F9FA] flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 sm:p-8 text-center shadow-sm space-y-5">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#ECFDF5] text-[#0F3D2E] border border-emerald-100">
          <Compass className="h-7 w-7" />
        </div>
        <div className="space-y-1.5">
          <p className="text-xs font-bold uppercase tracking-wider text-[#C9A227]">Lỗi 404</p>
          <h1 className="text-xl font-extrabold text-slate-900">Không tìm thấy trang</h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            Đường dẫn bạn truy cập không tồn tại hoặc đã được di chuyển.
          </p>
        </div>
        <Link
          href="/clubs"
          className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-[#0F3D2E] px-6 text-sm font-bold text-white hover:bg-[#165B43] transition-colors"
        >
          <Home className="h-4 w-4" />
          Quay về PickGo
        </Link>
      </div>
    </div>
  );
}
