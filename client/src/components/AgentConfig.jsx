import React, { useState, useEffect } from "react";

const dayOptions = [
  { id: 0, label: "ראשון" },
  { id: 1, label: "שני" },
  { id: 2, label: "שלישי" },
  { id: 3, label: "רביעי" },
  { id: 4, label: "חמישי" },
  { id: 5, label: "שישי" },
  { id: 6, label: "שבת" },
];

export default function AgentConfig({ config, onSave }) {
  const [form, setForm] = useState(null);
  const [citiesText, setCitiesText] = useState("");
  const [closedDatesText, setClosedDatesText] = useState("");
  const [urgentKeywordsText, setUrgentKeywordsText] = useState("");
  const [techList, setTechList] = useState([]);
  const [newTech, setNewTech] = useState({
    name: "",
    specialty: "כללי",
    zone_group: "מרכז ושפלה",
  });
  const [savedBanner, setSavedBanner] = useState(false);

  useEffect(() => {
    if (config) {
      setForm({
        ...config,
        working_days: Array.isArray(config.working_days)
          ? config.working_days
          : [0, 1, 2, 3, 4],
        travel_buffer_hours: Number(config.travel_buffer_hours || 0),
        telegram_auto_notify: Boolean(config.telegram_auto_notify),
      });
      setCitiesText(
        (Array.isArray(config.service_cities) ? config.service_cities : []).join(
          ", ",
        ),
      );
      setClosedDatesText(
        (Array.isArray(config.closed_dates) ? config.closed_dates : []).join(
          ", ",
        ),
      );
      setUrgentKeywordsText(
        (
          (Array.isArray(config.urgent_keywords) && config.urgent_keywords) || [
            "קצר",
            "נזילה",
            "דחוף",
            "הצפה",
            "לא מקרר בכלל",
          ]
        ).join(", "),
      );
      setTechList(Array.isArray(config.technicians) ? config.technicians : []);
    }
  }, [config]);

  if (!form) {
    return null;
  }

  function toggleWorkingDay(dayId) {
    const current = Array.isArray(form.working_days) ? form.working_days : [];
    const exists = current.includes(dayId);
    const next = exists
      ? current.filter((d) => d !== dayId)
      : [...current, dayId].sort((a, b) => a - b);
    setForm({ ...form, working_days: next });
  }

  function handleAddTech() {
    if (!newTech.name.trim()) return;
    setTechList([
      ...techList,
      {
        name: newTech.name.trim(),
        specialty: newTech.specialty.trim() || "כללי",
        zone_group: newTech.zone_group.trim() || "מרכז ושפלה",
        active: 1,
      },
    ]);
    setNewTech({ name: "", specialty: "כללי", zone_group: "מרכז ושפלה" });
  }

  async function handleSubmit(e) {
    e.preventDefault();
    const updated = {
      ...form,
      service_cities: citiesText
        .split(",")
        .map((c) => c.trim())
        .filter((c) => c.length > 0),
      closed_dates: closedDatesText
        .split(",")
        .map((d) => d.trim())
        .filter((d) => d.length > 0),
      urgent_keywords: urgentKeywordsText
        .split(",")
        .map((k) => k.trim())
        .filter((k) => k.length > 0),
      technicians: techList,
    };
    await onSave(updated);
    setSavedBanner(true);
    setTimeout(() => setSavedBanner(false), 2500);
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="bg-white rounded-xl border border-slate-200 shadow-sm p-6 max-w-4xl space-y-5"
    >
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-slate-800 text-lg">
          הגדרות הסוכן, הטכנאים והחוקים העסקיים
        </h3>
        {savedBanner && (
          <span className="text-xs font-medium bg-emerald-100 text-emerald-800 px-3 py-1 rounded-full">
            ההגדרות נשמרו
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1">
            שם העסק
          </label>
          <input
            type="text"
            value={form.business_name}
            onChange={(e) =>
              setForm({ ...form, business_name: e.target.value })
            }
            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1">
            שם הסוכנת
          </label>
          <input
            type="text"
            value={form.agent_name}
            onChange={(e) => setForm({ ...form, agent_name: e.target.value })}
            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
          />
        </div>
      </div>

      <div>
        <label className="block text-sm font-medium text-slate-700 mb-1">
          ערים באזור השירות (מופרדות בפסיקים)
        </label>
        <input
          type="text"
          value={citiesText}
          onChange={(e) => setCitiesText(e.target.value)}
          className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
        />
      </div>

      <div>
        <label className="block text-sm font-medium text-slate-700 mb-1.5">
          ימי עבודה פעילים
        </label>
        <div className="flex flex-wrap gap-2">
          {dayOptions.map((d) => {
            const active = (form.working_days || []).includes(d.id);
            return (
              <button
                key={d.id}
                type="button"
                onClick={() => toggleWorkingDay(d.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${
                  active
                    ? "bg-sky-600 text-white border-sky-600"
                    : "bg-slate-50 text-slate-700 border-slate-300"
                }`}
              >
                {d.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1">
            שעת התחלה (0-23)
          </label>
          <input
            type="number"
            min="0"
            max="23"
            value={form.work_start_hour}
            onChange={(e) =>
              setForm({ ...form, work_start_hour: e.target.value })
            }
            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1">
            שעת סיום (0-23)
          </label>
          <input
            type="number"
            min="1"
            max="24"
            value={form.work_end_hour}
            onChange={(e) =>
              setForm({ ...form, work_end_hour: e.target.value })
            }
            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1">
            מרווח נסיעה בין אזורים (שעות)
          </label>
          <input
            type="number"
            min="0"
            max="6"
            value={form.travel_buffer_hours}
            onChange={(e) =>
              setForm({ ...form, travel_buffer_hours: e.target.value })
            }
            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1">
            ימים סגורים / חופשות (YYYY-MM-DD מופרד בפסיקים)
          </label>
          <input
            type="text"
            placeholder="למשל: 2026-12-25, 2027-01-01"
            value={closedDatesText}
            onChange={(e) => setClosedDatesText(e.target.value)}
            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1">
            מילות מפתח לסיווג דחיפות (מופרדות בפסיקים)
          </label>
          <input
            type="text"
            value={urgentKeywordsText}
            onChange={(e) => setUrgentKeywordsText(e.target.value)}
            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
          />
        </div>
      </div>

      <div className="border border-slate-200 rounded-xl p-4 space-y-3 bg-slate-50/50">
        <div className="font-semibold text-sm text-slate-800">
          טכנאים וצוותי שטח
        </div>
        <div className="space-y-2">
          {techList.map((tech, idx) => (
            <div
              key={tech.id || idx}
              className="grid grid-cols-1 sm:grid-cols-3 gap-2 bg-white p-2.5 rounded-lg border border-slate-200"
            >
              <input
                type="text"
                value={tech.name}
                onChange={(e) => {
                  const copy = [...techList];
                  copy[idx] = { ...copy[idx], name: e.target.value };
                  setTechList(copy);
                }}
                className="text-xs border border-slate-300 rounded px-2.5 py-1.5"
              />
              <input
                type="text"
                value={tech.specialty}
                onChange={(e) => {
                  const copy = [...techList];
                  copy[idx] = { ...copy[idx], specialty: e.target.value };
                  setTechList(copy);
                }}
                className="text-xs border border-slate-300 rounded px-2.5 py-1.5"
              />
              <input
                type="text"
                value={tech.zone_group}
                onChange={(e) => {
                  const copy = [...techList];
                  copy[idx] = { ...copy[idx], zone_group: e.target.value };
                  setTechList(copy);
                }}
                className="text-xs border border-slate-300 rounded px-2.5 py-1.5"
              />
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-1">
          <input
            type="text"
            placeholder="שם טכנאי / צוות חדש"
            value={newTech.name}
            onChange={(e) => setNewTech({ ...newTech, name: e.target.value })}
            className="text-xs border border-slate-300 rounded px-2.5 py-1.5 bg-white"
          />
          <input
            type="text"
            placeholder="התמחות (התקנות / תקלות)"
            value={newTech.specialty}
            onChange={(e) =>
              setNewTech({ ...newTech, specialty: e.target.value })
            }
            className="text-xs border border-slate-300 rounded px-2.5 py-1.5 bg-white"
          />
          <input
            type="text"
            placeholder="אזור שירות"
            value={newTech.zone_group}
            onChange={(e) =>
              setNewTech({ ...newTech, zone_group: e.target.value })
            }
            className="text-xs border border-slate-300 rounded px-2.5 py-1.5 bg-white"
          />
          <button
            type="button"
            onClick={handleAddTech}
            className="text-xs bg-slate-800 hover:bg-slate-900 text-white rounded px-3 py-1.5"
          >
            + הוסף טכנאי
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <input
          id="tgAutoNotify"
          type="checkbox"
          checked={Boolean(form.telegram_auto_notify)}
          onChange={(e) =>
            setForm({ ...form, telegram_auto_notify: e.target.checked })
          }
          className="rounded border-slate-300"
        />
        <label htmlFor="tgAutoNotify" className="text-sm text-slate-700">
          שלח התראות וסיכומים אוטומטית לטלגרם (דורש הגדרת BOT TOKEN ו-CHAT ID
          ב-.env)
        </label>
      </div>

      <div>
        <label className="block text-sm font-medium text-slate-700 mb-1">
          כללי סינון ושירות
        </label>
        <textarea
          rows="3"
          value={form.qualification_notes}
          onChange={(e) =>
            setForm({ ...form, qualification_notes: e.target.value })
          }
          className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
        />
      </div>

      <button
        type="submit"
        className="bg-sky-600 hover:bg-sky-700 text-white font-medium px-5 py-2.5 rounded-lg text-sm"
      >
        שמור הגדרות
      </button>
    </form>
  );
}
