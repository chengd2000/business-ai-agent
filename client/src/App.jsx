import React, { useState, useEffect } from "react";
import StatsCards from "./components/StatsCards";
import CallsTable from "./components/CallsTable";
import LeadsPanel from "./components/LeadsPanel";
import AgentConfig from "./components/AgentConfig";
import LiveCallSim from "./components/LiveCallSim";
import AnalyticsAndSystemPanel from "./components/AnalyticsAndSystemPanel";
import { API_BASE, fetchJson } from "./api";

export default function App() {
  const [activeTab, setActiveTab] = useState("calls");
  const [stats, setStats] = useState({
    totalCalls: 0,
    bookedCount: 0,
    disqualifiedCount: 0,
    qualifiedCount: 0,
  });
  const [calls, setCalls] = useState([]);
  const [leads, setLeads] = useState([]);
  const [appointments, setAppointments] = useState([]);
  const [technicians, setTechnicians] = useState([]);
  const [analytics, setAnalytics] = useState(null);
  const [systemLogs, setSystemLogs] = useState([]);
  const [config, setConfig] = useState(null);
  const [toastMessage, setToastMessage] = useState("");

  function showToast(msg) {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage("");
    }, 3500);
  }

  async function refreshAllData() {
    try {
      const responses = await Promise.all(
        [
          `${API_BASE}/stats`,
          `${API_BASE}/calls`,
          `${API_BASE}/leads`,
          `${API_BASE}/appointments`,
          `${API_BASE}/config`,
          `${API_BASE}/technicians`,
          `${API_BASE}/analytics`,
          `${API_BASE}/system-logs`,
        ].map((url) => fetchJson(url)),
      );
      const failedResponse = responses.find((response) => !response.ok);
      if (failedResponse) {
        throw new Error(
          failedResponse.data.error || "טעינת נתוני המערכת נכשלה",
        );
      }

      const [
        nextStats,
        nextCalls,
        nextLeads,
        nextAppointments,
        nextConfig,
        nextTechnicians,
        nextAnalytics,
        nextSystemLogs,
      ] = responses.map((response) => response.data);
      setStats(nextStats && typeof nextStats === "object" ? nextStats : {});
      setCalls(Array.isArray(nextCalls) ? nextCalls : []);
      setLeads(Array.isArray(nextLeads) ? nextLeads : []);
      setAppointments(Array.isArray(nextAppointments) ? nextAppointments : []);
      setConfig(
        nextConfig && typeof nextConfig === "object" ? nextConfig : null,
      );
      setTechnicians(Array.isArray(nextTechnicians) ? nextTechnicians : []);
      setAnalytics(
        nextAnalytics && typeof nextAnalytics === "object"
          ? nextAnalytics
          : null,
      );
      setSystemLogs(Array.isArray(nextSystemLogs) ? nextSystemLogs : []);
    } catch (error) {
      showToast(`רענון הנתונים נכשל: ${error?.message || "שגיאת תקשורת"}`);
    }
  }

  useEffect(() => {
    void refreshAllData();
  }, []);

  async function handleStatusChange(leadId, status) {
    const { ok, data } = await fetchJson(`${API_BASE}/leads/${leadId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    if (!ok) {
      showToast(data.error || "עדכון סטטוס הליד נכשל");
      return;
    }
    await refreshAllData();
    showToast("סטטוס הליד עודכן");
  }

  async function handleLeadUpdate(leadId, payload) {
    const { ok, data } = await fetchJson(`${API_BASE}/leads/${leadId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!ok) {
      showToast(data.error || "שמירת המעקב נכשלה");
      return;
    }
    await refreshAllData();
    showToast("פרטי המעקב של הליד נשמרו");
  }

  async function handleAppointmentStatusChange(appointmentId, status) {
    const { ok, data } = await fetchJson(
      `${API_BASE}/appointments/${appointmentId}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      },
    );
    if (!ok) {
      showToast(data.error || "שגיאה בעדכון הביקור");
      return;
    }
    await refreshAllData();
    showToast("סטטוס הביקור עודכן");
  }

  async function handleAppointmentUpdate(appointmentId, payload) {
    const { ok, data } = await fetchJson(
      `${API_BASE}/appointments/${appointmentId}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
    );
    if (!ok) {
      showToast(data.error || "לא ניתן לעדכן למועד המבוקש");
      return { ok: false, error: data.error };
    }
    await refreshAllData();
    showToast("הביקור עודכן ביומן");
    return { ok: true };
  }

  async function handleCreateAppointment(payload) {
    const { ok, data } = await fetchJson(`${API_BASE}/appointments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!ok) {
      showToast(data.error || "לא ניתן לקבוע ביקור בשעה זו");
      return { ok: false, error: data.error };
    }
    await refreshAllData();
    showToast("ביקור חדש נקבע ביומן");
    return { ok: true };
  }

  async function handleSendCallTelegram(callId) {
    const { ok, data } = await fetchJson(
      `${API_BASE}/calls/${callId}/send-telegram`,
      {
        method: "POST",
      },
    );
    if (!ok || !data.success) {
      showToast(data.error || "שליחה לטלגרם נכשלה — בדקי הגדרות .env");
      return;
    }
    showToast("סיכום השיחה נשלח לטלגרם");
  }

  async function handleSaveConfig(updatedConfig) {
    const { ok, data } = await fetchJson(`${API_BASE}/config`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updatedConfig),
    });
    if (!ok) {
      showToast(data.error || "שמירת ההגדרות נכשלה");
      return;
    }
    await refreshAllData();
    showToast("ההגדרות נשמרו בהצלחה");
  }

  const tabs = [
    { id: "calls", label: "יומן שיחות" },
    { id: "leads", label: "לידים ויומן פגישות" },
    { id: "simulator", label: "סימולטור שיחה" },
    { id: "analytics", label: "מדדים, ייצוא וניטור" },
    { id: "config", label: "הגדרות סוכן" },
  ];

  return (
    <div dir="rtl" className="min-h-screen bg-slate-100 text-slate-900">
      <header className="bg-white border-b border-slate-200 px-6 py-4">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              דשבורד סוכן קולי AI — {config ? config.business_name : "טוען..."}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              מענה מהיר, סינון לידים אוטומטי, תיאום ביקורים וניהול תפעולי במקום
              אחד
            </p>
          </div>
          <div className="flex items-center gap-2">
            {toastMessage && (
              <span className="text-xs font-medium bg-sky-50 text-sky-900 border border-sky-200 px-3 py-1.5 rounded-lg">
                {toastMessage}
              </span>
            )}
            <button
              type="button"
              onClick={refreshAllData}
              className="text-xs bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 px-3 py-2 rounded-lg"
            >
              רענן נתונים
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-6">
        <StatsCards stats={stats} />

        <div className="flex flex-wrap gap-2 mb-6">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition ${
                activeTab === tab.id
                  ? "bg-sky-600 text-white shadow-sm"
                  : "bg-white text-slate-700 border border-slate-200 hover:bg-slate-50"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === "calls" && (
          <CallsTable calls={calls} onSendTelegram={handleSendCallTelegram} />
        )}
        {activeTab === "leads" && (
          <LeadsPanel
            leads={leads}
            appointments={appointments}
            technicians={technicians}
            config={config}
            onStatusChange={handleStatusChange}
            onLeadUpdate={handleLeadUpdate}
            onAppointmentStatusChange={handleAppointmentStatusChange}
            onAppointmentUpdate={handleAppointmentUpdate}
            onCreateAppointment={handleCreateAppointment}
          />
        )}
        {activeTab === "simulator" && (
          <LiveCallSim onCallFinished={refreshAllData} />
        )}
        {activeTab === "analytics" && (
          <AnalyticsAndSystemPanel
            analytics={analytics}
            systemLogs={systemLogs}
            apiBase={API_BASE}
          />
        )}
        {activeTab === "config" && (
          <AgentConfig config={config} onSave={handleSaveConfig} />
        )}
      </main>
    </div>
  );
}
