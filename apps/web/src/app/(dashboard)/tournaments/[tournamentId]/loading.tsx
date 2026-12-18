export default function TournamentDetailLoading() {
  return (
    <div className="max-w-5xl mx-auto space-y-4 animate-pulse">
      <div className="h-28 rounded-2xl bg-white border border-slate-200/80 p-4 flex items-center gap-3">
        <div className="w-12 h-12 rounded-xl bg-slate-200/80 shrink-0" />
        <div className="space-y-2 flex-1">
          <div className="h-5 w-52 rounded bg-slate-200" />
          <div className="h-3.5 w-36 rounded bg-slate-100" />
        </div>
      </div>
      <div className="h-11 rounded-xl bg-white border border-slate-200/80" />
      <div className="space-y-3">
        <div className="h-32 rounded-2xl bg-white border border-slate-200/80" />
        <div className="h-32 rounded-2xl bg-white border border-slate-200/80" />
        <div className="h-32 rounded-2xl bg-white border border-slate-200/80" />
      </div>
    </div>
  );
}
