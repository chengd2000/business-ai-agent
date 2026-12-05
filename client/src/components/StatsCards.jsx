import React from "react";

export default function StatsCards({ stats }) {
  const safeStats = stats && typeof stats === "object" ? stats : {};
  const cards = [
    {
      label: 'סה"כ שיחות',
      value: Number(safeStats.totalCalls) || 0,
      tone: "bg-white border-slate-200 text-slate-900",
    },
    {
      label: "לידים רלוונטיים",
      value: Number(safeStats.qualifiedCount) || 0,
      tone: "bg-sky-50 border-sky-200 text-sky-900",
    },
    {
      label: "ביקורים שנקבעו",
      value: Number(safeStats.bookedCount) || 0,
      tone: "bg-emerald-50 border-emerald-200 text-emerald-900",
    },
    {
      label: "לידים שסוננו",
      value: Number(safeStats.disqualifiedCount) || 0,
      tone: "bg-amber-50 border-amber-200 text-amber-900",
    },
  ];

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
      {cards.map((card) => (
        <div
          key={card.label}
          className={`rounded-xl border p-4 shadow-sm ${card.tone}`}
        >
          <div className="text-sm font-medium opacity-80">{card.label}</div>
          <div className="text-3xl font-bold mt-1">{card.value}</div>
        </div>
      ))}
    </div>
  );
}
