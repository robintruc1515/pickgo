export default function NotificationsLoading() {
  return (
    <div className="max-w-2xl mx-auto rounded-2xl bg-white border border-slate-200/80 overflow-hidden animate-pulse">
      <div className="h-14 border-b border-slate-100 px-4 flex items-center justify-between">
        <div className="h-5 w-28 rounded bg-slate-200" />
        <div className="h-8 w-36 rounded-xl bg-slate-100" />
      </div>
      <div className="divide-y divide-slate-100">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="px-4 py-3 flex items-start gap-3">
            <div className="w-10 h-10 rounded-full bg-slate-200 shrink-0" />
            <div className="flex-1 space-y-2">
              <div className="h-3.5 w-3/4 rounded bg-slate-200" />
              <div className="h-3 w-1/2 rounded bg-slate-100" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
