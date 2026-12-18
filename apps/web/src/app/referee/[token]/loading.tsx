export default function RefereeCourtLoading() {
  return (
    <div className="min-h-[100dvh] bg-[#F8FAFC] pb-16">
      <header className="bg-[#0F3D2E] text-white px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-3">
        <div className="max-w-2xl mx-auto flex items-center justify-between animate-pulse">
          <div className="space-y-1.5">
            <div className="h-3 w-28 rounded bg-white/25" />
            <div className="h-5 w-44 rounded bg-white/35" />
          </div>
          <div className="h-9 w-20 rounded-lg bg-white/20" />
        </div>
      </header>
      <main className="max-w-2xl mx-auto px-3 py-4 space-y-3 animate-pulse">
        <div className="h-11 rounded-xl bg-white border border-slate-200/80" />
        <div className="h-40 rounded-2xl bg-white border border-slate-200/80" />
        <div className="h-32 rounded-2xl bg-white border border-slate-200/80" />
      </main>
    </div>
  );
}
