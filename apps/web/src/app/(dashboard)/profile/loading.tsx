export default function ProfileLoading() {
  return (
    <div className="max-w-xl mx-auto space-y-4 animate-pulse pb-10">
      <div className="rounded-3xl bg-[#0F3D2E]/15 border border-emerald-900/10 overflow-hidden p-4 space-y-4">
        <div className="flex items-center gap-3.5 pt-4">
          <div className="w-20 h-20 rounded-full bg-[#0F3D2E]/20 border-2 border-[#C9A227]/40 shrink-0" />
          <div className="space-y-2 flex-1">
            <div className="h-5 w-40 rounded bg-[#0F3D2E]/20" />
            <div className="h-4 w-56 rounded bg-[#0F3D2E]/10" />
          </div>
        </div>
        <div className="h-14 rounded-2xl bg-[#0F3D2E]/10" />
        <div className="grid grid-cols-2 gap-2.5">
          <div className="h-11 rounded-xl bg-white/70" />
          <div className="h-11 rounded-xl bg-[#C9A227]/20" />
        </div>
      </div>
      <div className="h-12 rounded-2xl bg-white border border-slate-100" />
      <div className="h-48 rounded-2xl bg-white border border-slate-100" />
    </div>
  );
}
