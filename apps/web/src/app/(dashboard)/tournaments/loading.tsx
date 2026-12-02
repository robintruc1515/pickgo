export default function TournamentsLoading() {
  return (
    <div className="max-w-4xl mx-auto space-y-4 animate-pulse">
      <div className="h-12 rounded-2xl bg-white border border-slate-200/80" />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="h-40 rounded-2xl bg-white border border-slate-200/80" />
        <div className="h-40 rounded-2xl bg-white border border-slate-200/80" />
        <div className="h-40 rounded-2xl bg-white border border-slate-200/80" />
      </div>
    </div>
  );
}
