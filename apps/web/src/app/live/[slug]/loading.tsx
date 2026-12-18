export default function LivePortalLoading() {
  return (
    <div className="min-h-[100dvh] bg-[#F8F9FA] pb-24">
      <header className="bg-white border-b border-[#C9A227]/35">
        <div className="h-[3px] w-full bg-gradient-to-r from-[#0F3D2E] via-[#C9A227] to-[#C81E3A]" />
        <div className="max-w-4xl mx-auto px-3 sm:px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-3 flex items-center justify-between gap-3 animate-pulse">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-slate-200/80 shrink-0" />
            <div className="space-y-1.5 min-w-0">
              <div className="h-3 w-24 rounded bg-slate-200" />
              <div className="h-5 w-48 rounded bg-slate-200/90" />
            </div>
          </div>
          <div className="h-9 w-24 rounded-lg bg-slate-200/80 shrink-0" />
        </div>
        <div className="max-w-4xl mx-auto px-3 sm:px-4 pb-2.5 flex gap-2 animate-pulse">
          <div className="h-9 flex-1 rounded-xl bg-[#0F3D2E]/15" />
          <div className="h-9 flex-1 rounded-xl bg-slate-100" />
          <div className="h-9 flex-1 rounded-xl bg-slate-100" />
          <div className="h-9 flex-1 rounded-xl bg-slate-100" />
        </div>
      </header>
      <main className="max-w-4xl mx-auto px-3 sm:px-4 py-4 space-y-3 animate-pulse">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="h-36 rounded-2xl bg-white border border-slate-200/80" />
          <div className="h-36 rounded-2xl bg-white border border-slate-200/80" />
          <div className="h-36 rounded-2xl bg-white border border-slate-200/80" />
          <div className="h-36 rounded-2xl bg-white border border-slate-200/80" />
        </div>
      </main>
    </div>
  );
}
