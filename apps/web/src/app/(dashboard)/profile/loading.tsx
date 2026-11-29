export default function ProfileLoading() {
  return (
    <div className="max-w-3xl mx-auto space-y-4 animate-pulse pb-10">
      <div className="rounded-2xl bg-white border border-slate-100 overflow-hidden">
        <div className="aspect-[16/6] w-full bg-blue-100/80" />
        <div className="p-4 space-y-3">
          <div className="w-24 h-24 rounded-full bg-blue-100 -mt-12 border-4 border-white" />
          <div className="h-5 w-40 rounded bg-slate-200" />
          <div className="h-4 w-64 rounded bg-slate-100" />
        </div>
      </div>
      <div className="h-48 rounded-2xl bg-white border border-slate-100" />
    </div>
  );
}
