export default function FeedLoading() {
  return (
    <div className="max-w-2xl mx-auto space-y-4 animate-pulse">
      <div className="h-24 rounded-2xl bg-white border border-slate-200/80 p-3 flex items-center gap-3">
        <div className="w-14 h-14 rounded-2xl bg-slate-200 shrink-0" />
        <div className="w-14 h-14 rounded-2xl bg-slate-100 shrink-0" />
        <div className="w-14 h-14 rounded-2xl bg-slate-100 shrink-0" />
      </div>
      <div className="h-14 rounded-2xl bg-white border border-slate-200/80" />
      <div className="h-64 rounded-2xl bg-white border border-slate-200/80" />
      <div className="h-48 rounded-2xl bg-white border border-slate-200/80" />
    </div>
  );
}
