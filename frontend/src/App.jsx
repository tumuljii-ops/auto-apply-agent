import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Briefcase,
  CheckCircle2,
  Clock,
  FileText,
  Layers,
  Loader2,
  LogOut,
  Plus,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Upload,
  XCircle,
} from "lucide-react";

const API_BASE = "http://localhost:8000";

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem("aa_token") || "");
  const [user, setUser] = useState(null);
  const [authMode, setAuthMode] = useState("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const [activeTab, setActiveTab] = useState("discover");
  const [jobs, setJobs] = useState([]);
  const [applications, setApplications] = useState([]);
  const [draftCache, setDraftCache] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem("aa_drafts") || "{}");
    } catch {
      return {};
    }
  });

  // Ingestion form state
  const [showIngest, setShowIngest] = useState(false);
  const [company, setCompany] = useState("");
  const [role, setRole] = useState("");
  const [applyTarget, setApplyTarget] = useState("");
  const [rawJd, setRawJd] = useState("");

  // Resume & RAG state
  const [resumeSummary, setResumeSummary] = useState(null);
  const [ragQuery, setRagQuery] = useState("Python FastAPI Docker RAG");
  const [ragMatches, setRagMatches] = useState([]);

  // Review Modal state
  const [reviewItem, setReviewItem] = useState(null);
  const [editSubject, setEditSubject] = useState("");
  const [editBody, setEditBody] = useState("");

  // UI feedback
  const [loadingId, setLoadingId] = useState(null);
  const [banner, setBanner] = useState(null);

  const notify = (type, message) => {
    setBanner({ type, message });
    setTimeout(() => setBanner(null), 5000);
  };

  const saveDraftCache = (next) => {
    setDraftCache(next);
    localStorage.setItem("aa_drafts", JSON.stringify(next));
  };

  async function apiFetch(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (!(options.body instanceof FormData) && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.detail || `Request failed (${res.status})`);
    }
    return data;
  }

  useEffect(() => {
    if (!token) return;
    (async () => {
      try {
        const me = await apiFetch("/auth/me");
        setUser(me);
        await refreshData();
      } catch {
        handleLogout();
      }
    })();
  }, [token]);

  async function refreshData() {
    const [jobList, appList] = await Promise.all([
      apiFetch("/jobs/?limit=30"),
      apiFetch("/applications/"),
    ]);
    setJobs(jobList);
    setApplications(appList);
  }

  async function handleAuth(e) {
    e.preventDefault();
    setLoadingId("auth");
    try {
      if (authMode === "signup") {
        await apiFetch("/auth/signup", {
          method: "POST",
          body: JSON.stringify({ email, password }),
        });
      }
      const res = await apiFetch("/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      localStorage.setItem("aa_token", res.access_token);
      setToken(res.access_token);
      notify("success", "Signed in successfully.");
    } catch (err) {
      notify("error", err.message);
    } finally {
      setLoadingId(null);
    }
  }

  function handleLogout() {
    localStorage.removeItem("aa_token");
    setToken("");
    setUser(null);
  }

  async function handleIngestText(e) {
    e.preventDefault();
    setLoadingId("ingest-text");
    try {
      const res = await apiFetch("/jobs/ingest/text", {
        method: "POST",
        body: JSON.stringify({
          company: company || "Unknown",
          role: role || "Software / AI Intern",
          apply_target: applyTarget || null,
          raw_jd: rawJd,
        }),
      });
      notify("success", `Ingested ${res.company} — ${res.role} (${res.status})`);
      setCompany("");
      setRole("");
      setApplyTarget("");
      setRawJd("");
      setShowIngest(false);
      await refreshData();
    } catch (err) {
      notify("error", err.message);
    } finally {
      setLoadingId(null);
    }
  }

  async function handleIngestSheet(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setLoadingId("ingest-sheet");
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await apiFetch("/jobs/ingest/file", {
        method: "POST",
        body: form,
      });
      notify("success", `Processed ${res.total_processed} jobs from ${file.name}.`);
      await refreshData();
    } catch (err) {
      notify("error", err.message);
    } finally {
      setLoadingId(null);
      e.target.value = "";
    }
  }

  async function handleResumeUpload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setLoadingId("resume");
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await apiFetch("/resume/upload", {
        method: "POST",
        body: form,
      });
      setResumeSummary(res);
      notify("success", `Indexed ${res.total_chunks} resume chunks into pgvector.`);
    } catch (err) {
      notify("error", err.message);
    } finally {
      setLoadingId(null);
      e.target.value = "";
    }
  }

  async function handleRagSearch(e) {
    e.preventDefault();
    setLoadingId("rag");
    try {
      const res = await apiFetch(
        `/resume/search?query=${encodeURIComponent(ragQuery)}&top_k=3`
      );
      setRagMatches(res.matches || []);
    } catch (err) {
      notify("error", err.message);
    } finally {
      setLoadingId(null);
    }
  }

  async function handleStartApplication(job) {
    setLoadingId(job.job_id);
    try {
      const res = await apiFetch("/applications/start", {
        method: "POST",
        body: JSON.stringify({ job_id: job.job_id }),
      });
      const nextCache = { ...draftCache, [res.application_id]: res.draft };
      saveDraftCache(nextCache);
      openReviewModal(res.application_id, job.company, job.role, res.draft);
      await refreshData();
    } catch (err) {
      notify("error", err.message);
    } finally {
      setLoadingId(null);
    }
  }

  function openReviewModal(applicationId, companyName, roleTitle, draftData) {
    const draft = draftData || draftCache[applicationId] || {};
    setReviewItem({
      application_id: applicationId,
      company: companyName,
      role: roleTitle,
      draft,
    });
    setEditSubject(draft.email_subject || `Application: ${roleTitle} — ${companyName}`);
    setEditBody(draft.email_body || "");
  }

  async function handleDecision(approved) {
    if (!reviewItem) return;
    setLoadingId("decision");
    try {
      const res = await apiFetch(`/applications/${reviewItem.application_id}/decision`, {
        method: "POST",
        body: JSON.stringify({
          approved,
          edited_subject: editSubject,
          edited_body: editBody,
        }),
      });
      notify(
        "success",
        approved
          ? "Approved & pushed to Redis execution queue!"
          : "Application marked as REJECTED."
      );
      setReviewItem(null);
      await refreshData();
      if (res.final_status) setActiveTab("applications");
    } catch (err) {
      notify("error", err.message);
    } finally {
      setLoadingId(null);
    }
  }

  // ---------------- AUTH SCREEN ----------------
  if (!token) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-8 shadow-2xl">
          <div className="flex items-center gap-3 mb-6">
            <div className="h-10 w-10 rounded-xl bg-indigo-600 flex items-center justify-center">
              <Sparkles className="h-5 w-5 text-white" />
            </div>
            <div>
              <h1 className="text-xl font-semibold tracking-tight">Auto-Apply AI</h1>
              <p className="text-xs text-slate-400">CRAG-Grounded Outreach Studio</p>
            </div>
          </div>

          {banner && (
            <div className="mb-4 p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-sm">
              {banner.message}
            </div>
          )}

          <form onSubmit={handleAuth} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@nitkkr.ac.in"
                className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3.5 py-2.5 text-sm focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1">
                Password (min 6 chars)
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3.5 py-2.5 text-sm focus:outline-none focus:border-indigo-500"
              />
            </div>
            <button
              type="submit"
              disabled={loadingId === "auth"}
              className="w-full py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 font-medium text-sm transition flex items-center justify-center gap-2 cursor-pointer"
            >
              {loadingId === "auth" && <Loader2 className="h-4 w-4 animate-spin" />}
              {authMode === "login" ? "Sign In" : "Create Account"}
            </button>
          </form>

          <button
            onClick={() => setAuthMode(authMode === "login" ? "signup" : "login")}
            className="w-full mt-4 text-xs text-slate-400 hover:text-indigo-400 transition cursor-pointer"
          >
            {authMode === "login"
              ? "Need an account? Sign up"
              : "Already have an account? Sign in"}
          </button>
        </div>
      </div>
    );
  }

  // ---------------- MAIN DASHBOARD ----------------
  const appByJobId = Object.fromEntries(applications.map((a) => [a.job_id, a]));
  const pendingCount = applications.filter((a) => a.status === "PENDING_APPROVAL").length;
  const approvedCount = applications.filter((a) => a.status === "APPROVED").length;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Top Navbar */}
      <header className="border-b border-slate-800/80 bg-slate-900/60 backdrop-blur sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-xl bg-indigo-600 flex items-center justify-center shadow-lg shadow-indigo-600/20">
              <Sparkles className="h-5 w-5 text-white" />
            </div>
            <div>
              <span className="font-semibold tracking-tight">Auto-Apply AI</span>
              <span className="ml-2 text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                100% CRAG Grounded
              </span>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <span className="text-xs text-slate-400 hidden sm:inline">{user?.email}</span>
            <button
              onClick={handleLogout}
              className="flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200 px-3 py-1.5 rounded-lg border border-slate-800 hover:bg-slate-800/60 transition cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" /> Logout
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-8">
        {/* Alert Toast */}
        {banner && (
          <div
            className={`mb-6 p-3.5 rounded-xl border text-sm flex items-center justify-between ${
              banner.type === "error"
                ? "bg-rose-500/10 border-rose-500/30 text-rose-300"
                : "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
            }`}
          >
            <span>{banner.message}</span>
            <button onClick={() => setBanner(null)} className="text-xs opacity-70 hover:opacity-100">
              Dismiss
            </button>
          </div>
        )}

        {/* KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-8">
          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5">
            <div className="flex items-center justify-between text-slate-400 text-xs mb-2">
              <span>DISCOVERED OPENINGS</span>
              <Briefcase className="h-4 w-4 text-indigo-400" />
            </div>
            <div className="text-2xl font-bold">{jobs.length}</div>
          </div>
          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5">
            <div className="flex items-center justify-between text-slate-400 text-xs mb-2">
              <span>PENDING HUMAN REVIEW</span>
              <Clock className="h-4 w-4 text-amber-400" />
            </div>
            <div className="text-2xl font-bold text-amber-400">{pendingCount}</div>
          </div>
          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5">
            <div className="flex items-center justify-between text-slate-400 text-xs mb-2">
              <span>APPROVED & QUEUED</span>
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            </div>
            <div className="text-2xl font-bold text-emerald-400">{approvedCount}</div>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4 mb-6">
          <div className="flex gap-2">
            {[
              { id: "discover", label: "Job Feed", icon: Briefcase },
              { id: "applications", label: `Review & Tracker (${applications.length})`, icon: ShieldCheck },
              { id: "resume", label: "Resume & RAG", icon: FileText },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium transition cursor-pointer ${
                    active
                      ? "bg-indigo-600 text-white shadow-md shadow-indigo-600/20"
                      : "bg-slate-900 text-slate-400 hover:text-slate-200 border border-slate-800"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {tab.label}
                </button>
              );
            })}
          </div>

          {activeTab === "discover" && (
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 hover:border-slate-700 text-xs font-medium text-slate-300 cursor-pointer transition">
                {loadingId === "ingest-sheet" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="h-3.5 w-3.5 text-indigo-400" />
                )}
                Import CSV / Excel
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={handleIngestSheet}
                  className="hidden"
                />
              </label>
              <button
                onClick={() => setShowIngest(!showIngest)}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-medium transition cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" /> Paste JD
              </button>
            </div>
          )}
        </div>

        {/* ---------------- TAB 1: JOB FEED ---------------- */}
        {activeTab === "discover" && (
          <div className="space-y-6">
            {showIngest && (
              <form
                onSubmit={handleIngestText}
                className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4"
              >
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold">Ingest Raw Job Description</h2>
                  <button
                    type="button"
                    onClick={() => setShowIngest(false)}
                    className="text-xs text-slate-400 hover:text-slate-200"
                  >
                    Close
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <input
                    required
                    placeholder="Company (e.g. Razorpay)"
                    value={company}
                    onChange={(e) => setCompany(e.target.value)}
                    className="rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-sm"
                  />
                  <input
                    required
                    placeholder="Role (e.g. AI Engineering Intern)"
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    className="rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-sm"
                  />
                  <input
                    placeholder="HR Email or Apply URL"
                    value={applyTarget}
                    onChange={(e) => setApplyTarget(e.target.value)}
                    className="rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-sm"
                  />
                </div>
                <textarea
                  required
                  rows={4}
                  placeholder="Paste the full job description here..."
                  value={rawJd}
                  onChange={(e) => setRawJd(e.target.value)}
                  className="w-full rounded-lg bg-slate-950 border border-slate-800 p-3 text-sm"
                />
                <button
                  type="submit"
                  disabled={loadingId === "ingest-text"}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-medium flex items-center gap-2 cursor-pointer"
                >
                  {loadingId === "ingest-text" && <Loader2 className="h-4 w-4 animate-spin" />}
                  Parse & Save Job
                </button>
              </form>
            )}

            {jobs.length === 0 ? (
              <div className="text-center py-16 bg-slate-900/40 border border-dashed border-slate-800 rounded-2xl">
                <Briefcase className="h-8 w-8 text-slate-600 mx-auto mb-3" />
                <p className="text-sm text-slate-400">
                  No jobs ingested yet. Click <strong>Paste JD</strong> or <strong>Import CSV / Excel</strong> above.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {jobs.map((job) => {
                  const existingApp = appByJobId[job.job_id];
                  return (
                    <div
                      key={job.job_id}
                      className="bg-slate-900/80 border border-slate-800 hover:border-slate-700 rounded-2xl p-5 flex flex-col justify-between transition"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2 mb-2">
                          <div>
                            <span className="text-xs font-medium text-indigo-400 uppercase tracking-wider">
                              {job.company}
                            </span>
                            <h3 className="text-base font-semibold text-slate-100">{job.role}</h3>
                          </div>
                          <span className="text-[11px] px-2 py-0.5 rounded-md bg-slate-800 text-slate-400">
                            {job.source_type}
                          </span>
                        </div>

                        {job.apply_target && (
                          <p className="text-xs text-slate-400 truncate mb-3">{job.apply_target}</p>
                        )}

                        <div className="flex flex-wrap gap-1.5 mb-5">
                          {(job.required_skills || []).slice(0, 7).map((skill, idx) => (
                            <span
                              key={idx}
                              className="text-[11px] px-2 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-slate-300"
                            >
                              {skill}
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between">
                        {existingApp ? (
                          <button
                            onClick={() =>
                              existingApp.status === "PENDING_APPROVAL"
                                ? openReviewModal(
                                    existingApp.application_id,
                                    job.company,
                                    job.role
                                  )
                                : setActiveTab("applications")
                            }
                            className="w-full py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 transition cursor-pointer"
                          >
                            {existingApp.status === "PENDING_APPROVAL"
                              ? "Review Pending Draft →"
                              : `Status: ${existingApp.status}`}
                          </button>
                        ) : (
                          <button
                            onClick={() => handleStartApplication(job)}
                            disabled={loadingId === job.job_id}
                            className="w-full py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white flex items-center justify-center gap-2 transition cursor-pointer"
                          >
                            {loadingId === job.job_id ? (
                              <>
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                Running CRAG Grounding...
                              </>
                            ) : (
                              <>
                                <Sparkles className="h-3.5 w-3.5" />
                                Generate Grounded Draft
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ---------------- TAB 2: REVIEW & TRACKER ---------------- */}
        {activeTab === "applications" && (
          <div className="bg-slate-900/80 border border-slate-800 rounded-2xl overflow-hidden">
            {applications.length === 0 ? (
              <div className="text-center py-16">
                <p className="text-sm text-slate-400">
                  No applications started yet. Generate a draft from the <strong>Job Feed</strong> tab.
                </p>
              </div>
            ) : (
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-950/60 text-xs text-slate-400 uppercase">
                  <tr>
                    <th className="px-5 py-3.5">Company & Role</th>
                    <th className="px-5 py-3.5">Target</th>
                    <th className="px-5 py-3.5">Status</th>
                    <th className="px-5 py-3.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {applications.map((app) => (
                    <tr key={app.application_id} className="hover:bg-slate-800/30">
                      <td className="px-5 py-4">
                        <div className="font-medium text-slate-100">{app.company}</div>
                        <div className="text-xs text-slate-400">{app.role}</div>
                      </td>
                      <td className="px-5 py-4 text-xs text-slate-400">
                        {app.apply_target || "—"}
                      </td>
                      <td className="px-5 py-4">
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full font-medium ${
                            app.status === "APPROVED"
                              ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                              : app.status === "REJECTED"
                              ? "bg-rose-500/10 text-rose-400 border border-rose-500/20"
                              : "bg-amber-500/10 text-amber-400 border border-amber-500/20"
                          }`}
                        >
                          {app.status === "APPROVED" && <CheckCircle2 className="h-3 w-3" />}
                          {app.status === "REJECTED" && <XCircle className="h-3 w-3" />}
                          {app.status === "PENDING_APPROVAL" && <Clock className="h-3 w-3" />}
                          {app.status}
                        </span>
                      </td>
                      <td className="px-5 py-4 text-right">
                        {app.status === "PENDING_APPROVAL" ? (
                          <button
                            onClick={() =>
                              openReviewModal(app.application_id, app.company, app.role)
                            }
                            className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium cursor-pointer"
                          >
                            Review & Approve
                          </button>
                        ) : (
                          <span className="text-xs text-slate-500">Completed</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* ---------------- TAB 3: RESUME & RAG ---------------- */}
        {activeTab === "resume" && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-6 space-y-4">
              <div className="flex items-center gap-2">
                <Layers className="h-5 w-5 text-indigo-400" />
                <h2 className="font-semibold">1. Index PDF Resume into pgvector</h2>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Upload your latest resume PDF. It will be split into semantic chunks, embedded, and
                stored in PostgreSQL so CRAG can verify every claim before drafting.
              </p>

              <label className="flex flex-col items-center justify-center border-2 border-dashed border-slate-800 hover:border-indigo-500/50 rounded-xl p-8 cursor-pointer transition bg-slate-950/50">
                {loadingId === "resume" ? (
                  <Loader2 className="h-7 w-7 text-indigo-400 animate-spin mb-2" />
                ) : (
                  <Upload className="h-7 w-7 text-indigo-400 mb-2" />
                )}
                <span className="text-sm font-medium">
                  {loadingId === "resume" ? "Chunking & Embedding..." : "Click to upload Resume (.pdf)"}
                </span>
                <input
                  type="file"
                  accept=".pdf"
                  onChange={handleResumeUpload}
                  className="hidden"
                />
              </label>

              {resumeSummary && (
                <div className="p-4 rounded-xl bg-emerald-500/5 border border-emerald-500/20 space-y-2">
                  <div className="text-xs font-medium text-emerald-400">
                    ✓ {resumeSummary.total_chunks} chunks indexed
                  </div>
                  {(resumeSummary.preview || []).map((chunk, i) => (
                    <p key={i} className="text-xs text-slate-400 bg-slate-950 p-2 rounded">
                      {chunk}
                    </p>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-6 space-y-4">
              <div className="flex items-center gap-2">
                <Search className="h-5 w-5 text-indigo-400" />
                <h2 className="font-semibold">2. Test HNSW Vector Retrieval</h2>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Query your indexed resume chunks directly using cosine similarity search.
              </p>

              <form onSubmit={handleRagSearch} className="flex gap-2">
                <input
                  value={ragQuery}
                  onChange={(e) => setRagQuery(e.target.value)}
                  placeholder="e.g. distributed systems, C++, LangGraph"
                  className="flex-1 rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-sm"
                />
                <button
                  type="submit"
                  disabled={loadingId === "rag"}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium cursor-pointer"
                >
                  Search
                </button>
              </form>

              <div className="space-y-2.5">
                {ragMatches.map((m, idx) => (
                  <div
                    key={idx}
                    className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs space-y-1"
                  >
                    <div className="text-indigo-400 font-medium">
                      Similarity: {(m.similarity_score * 100).toFixed(1)}%
                    </div>
                    <p className="text-slate-300 leading-relaxed">{m.chunk_text}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </main>

      {/* ---------------- HUMAN-IN-THE-LOOP REVIEW MODAL ---------------- */}
      {reviewItem && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-4xl w-full max-h-[90vh] overflow-y-auto shadow-2xl">
            <div className="p-6 border-b border-slate-800 flex items-center justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-5 w-5 text-emerald-400" />
                  <h3 className="font-semibold text-lg">
                    Human-in-the-Loop Grounding Audit
                  </h3>
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  {reviewItem.company} — {reviewItem.role}
                </p>
              </div>
              <button
                onClick={() => setReviewItem(null)}
                className="text-xs text-slate-400 hover:text-slate-200 px-3 py-1.5 rounded-lg bg-slate-800 cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="p-6 grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Left: CRAG Evidence */}
              <div className="space-y-4">
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800">
                  <div className="flex items-center justify-between text-xs mb-2">
                    <span className="text-slate-400">CRAG Match Score</span>
                    <span className="font-bold text-indigo-400">
                      {reviewItem.draft?.match_score ?? "—"}%
                    </span>
                  </div>
                  {reviewItem.draft?.missing_skills?.length > 0 && (
                    <div className="mt-3 pt-3 border-t border-slate-800/80">
                      <div className="flex items-center gap-1.5 text-xs text-amber-400 mb-1.5">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        <span>Unmatched JD Skills (Excluded from claims):</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {reviewItem.draft.missing_skills.map((s, i) => (
                          <span
                            key={i}
                            className="text-[11px] px-2 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20"
                          >
                            {s}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div>
                  <h4 className="text-xs font-semibold text-slate-400 uppercase tracking-wider mb-2">
                    Verified Resume Evidence Used
                  </h4>
                  <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                    {(reviewItem.draft?.verified_chunks || []).length > 0 ? (
                      reviewItem.draft.verified_chunks.map((chunk, idx) => (
                        <div
                          key={idx}
                          className="p-3 rounded-xl bg-emerald-500/5 border border-emerald-500/20 text-xs text-slate-300 leading-relaxed"
                        >
                          {chunk}
                        </div>
                      ))
                    ) : (
                      <p className="text-xs text-slate-500 italic">
                        Zero matching technical chunks — email drafted strictly around role interest without fabricating skills.
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Right: Editable Email Draft */}
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    Email Subject (Editable)
                  </label>
                  <input
                    value={editSubject}
                    onChange={(e) => setEditSubject(e.target.value)}
                    className="w-full rounded-lg bg-slate-950 border border-slate-800 px-3 py-2 text-sm focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-400 mb-1">
                    Email Body (Editable)
                  </label>
                  <textarea
                    rows={11}
                    value={editBody}
                    onChange={(e) => setEditBody(e.target.value)}
                    className="w-full rounded-lg bg-slate-950 border border-slate-800 p-3 text-sm leading-relaxed focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>
            </div>

            <div className="p-6 border-t border-slate-800 flex items-center justify-end gap-3 bg-slate-950/40">
              <button
                onClick={() => handleDecision(false)}
                disabled={loadingId === "decision"}
                className="px-4 py-2.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/30 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <XCircle className="h-4 w-4" /> Reject Draft
              </button>
              <button
                onClick={() => handleDecision(true)}
                disabled={loadingId === "decision"}
                className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-2 shadow-lg shadow-emerald-600/20 cursor-pointer"
              >
                {loadingId === "decision" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                Approve & Queue Application
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
