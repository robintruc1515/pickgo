export default function DashboardLoading() {
  return (
    <div className="max-w-3xl mx-auto space-y-4 animate-pulse">
      <div className="h-20 rounded-2xl bg-blue-100/80" />
      <div className="space-y-3">
        <div className="h-20 rounded-2xl bg-white border border-gray-100" />
        <div className="h-20 rounded-2xl bg-white border border-gray-100" />
        <div className="h-20 rounded-2xl bg-white border border-gray-100" />
      </div>
    </div>
  );
}
