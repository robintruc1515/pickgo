export default function ClubsLoading() {
  return (
    <div className="max-w-4xl mx-auto space-y-4 animate-pulse">
      <div className="h-14 rounded-2xl bg-white border border-slate-200/80" />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="h-32 rounded-2xl bg-white border border-slate-200/80" />
        <div className="h-32 rounded-2xl bg-white border border-slate-200/80" />
      </div>
    </div>
  );
}
