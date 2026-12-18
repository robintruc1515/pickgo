export default function RankingsLoading() {
  return (
    <div className="mx-auto w-full max-w-4xl px-3.5 sm:px-6 py-4 space-y-3 animate-pulse">
      <div className="h-44 rounded-3xl bg-[#0F3D2E]/15" />
      <div className="h-36 rounded-3xl bg-white border border-slate-200" />
      <div className="grid grid-cols-3 gap-2.5">
        <div className="h-40 rounded-2xl bg-white border border-slate-200" />
        <div className="h-48 rounded-2xl bg-[#0F3D2E]/10 border border-[#C9A227]/30" />
        <div className="h-36 rounded-2xl bg-white border border-slate-200" />
      </div>
      <div className="h-64 rounded-3xl bg-white border border-slate-200" />
    </div>
  );
}
