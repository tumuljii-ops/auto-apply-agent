import { useEffect, useState } from "react";
import {
  Briefcase,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  Loader2,
  LogOut,
  Mail,
  Plus,
  Send,
  Sparkles,
  Upload,
  XCircle,
  Zap,
} from "lucide-react";

const API_BASE = "http://localhost:8000";

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem("aa_token") || "");
  const [user, setUser] = useState(null);
  const [authMode, setAuthMode] = useState("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const [activeTab, setActiveTab] = useState("discover");
  const [autopilot, setAutopilot] = useState(true);
  const [jobs, setJobs] = useState([]);
  const [applications, setApplications] = useState([]);
  const [draftCache, setDraftCache] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem("aa_drafts") || "{}");
    } catch {
      return {};
    }
  });

  // Manual JD form state
  const [showIngest, setShowIngest] = useState(false);
  const [company, setCompany] = useState("");
  const [role, setRole] = useState("");
  const [applyTarget, setApplyTarget] = useState("");
  const [rawJd, setRawJd] = useState("");

  // Resume state (clean user-facing status only)
  const [resumeUploaded, setResumeUploaded] = useState(() =>
    localStorage.getItem("aa_resume_ready") === "true"
  );
  const [resumeFileName, setResumeFileName] = useState(() =>
    localStorage.getItem("aa_resume_name") || ""
  );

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
    const [jobList, appList, resumeStatus] = await Promise.all([
      apiFetch("/jobs/?limit=50"),
      apiFetch("/applications/"),
      apiFetch("/resume/status"),
    ]);
    setJobs(jobList);
    setApplications(appList);
    const hasResume = Boolean(resumeStatus?.has_resume);
    setResumeUploaded(hasResume);
    if (hasResume) {
      localStorage.setItem("aa_resume_ready", "true");
    } else {
      localStorage.removeItem("aa_resume_ready");
      localStorage.removeItem("aa_resume_name");
      setResumeFileName("");
    }
    return { jobList, appList };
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
      notify("success", "Welcome! Upload your resume or drop a job sheet to begin.");
    } catch (err) {
      notify("error", err.message);
    } finally {
      setLoadingId(null);
    }
  }

  function handleLogout() {
    localStorage.removeItem("aa_token");
    localStorage.removeItem("aa_resume_ready");
    localStorage.removeItem("aa_resume_name");
    setToken("");
    setUser(null);
    setResumeUploaded(false);
    setResumeFileName("");
  }

  // Runs CRAG drafting (+ auto-queues if Autopilot is ON) for a list of jobs
  async function runAgentOnJobs(targetJobs) {
    if (!targetJobs.length) return;
    setLoadingId("autopilot-batch");
    let queuedCount = 0;
    let draftCount = 0;
    const nextCache = { ...draftCache };

    for (const job of targetJobs) {
      try {
        const started = await apiFetch("/applications/start", {
          method: "POST",
          body: JSON.stringify({ job_id: job.job_id }),
        });
        nextCache[started.application_id] = started.draft;
        draftCount += 1;

        if (autopilot) {
          await apiFetch(`/applications/${started.application_id}/decision`, {
            method: "POST",
            body: JSON.stringify({
              approved: true,
              edited_subject: started.draft?.email_subject,
              edited_body: started.draft?.email_body,
            }),
          });
          queuedCount += 1;
        }
      } catch (err) {
        // If resume isn't uploaded yet, stop early and guide the user
        if (err.message.toLowerCase().includes("resume")) {
          notify("error", "Please upload your PDF resume first so the agent can apply.");
          setActiveTab("resume");
          setLoadingId(null);
          return;
        }
      }
    }

    saveDraftCache(nextCache);
    await refreshData();
    setLoadingId(null);

    if (autopilot && queuedCount > 0) {
      notify(
        "success",
        `Autopilot drafted & queued ${queuedCount} application(s) for execution!`
      );
      setActiveTab("applications");
    } else if (draftCount > 0) {
      notify("success", `Generated ${draftCount} tailored draft(s) ready for your review.`);
    }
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
      setCompany("");
      setRole("");
      setApplyTarget("");
      setRawJd("");
      setShowIngest(false);
      await refreshData();

      if (autopilot) {
        await runAgentOnJobs([res]);
      } else {
        notify("success", `Added ${res.company} — ${res.role}.`);
      }
    } catch (err) {
      notify("error", err.message);
    } finally {
      setLoadingId(null);
    }
  }

  async function handleIngestFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setLoadingId("ingest-file");
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await apiFetch("/jobs/ingest/file", {
        method: "POST",
        body: form,
      });
      const { appList } = await refreshData();
      const alreadyStarted = new Set(appList.map((a) => a.job_id));
      const freshJobs = (res.jobs || []).filter((j) => !alreadyStarted.has(j.job_id));

      if (autopilot && freshJobs.length > 0) {
        await runAgentOnJobs(freshJobs);
      } else {
        notify("success", `Imported ${res.total_processed} job(s) from ${file.name}.`);
      }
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
      await apiFetch("/resume/upload", {
        method: "POST",
        body: form,
      });
      setResumeUploaded(true);
      setResumeFileName(file.name);
      localStorage.setItem("aa_resume_ready", "true");
      localStorage.setItem("aa_resume_name", file.name);
      notify("success", "Resume saved! Your agent is ready to apply.");
    } catch (err) {
      notify("error", err.message);
    } finally {
      setLoadingId(null);
      e.target.value = "";
    }
  }

  async function handleSingleJobAction(job) {
    setLoadingId(job.job_id);
    try {
      const res = await apiFetch("/applications/start", {
        method: "POST",
        body: JSON.stringify({ job_id: job.job_id }),
      });
      const nextCache = { ...draftCache, [res.application_id]: res.draft };
      saveDraftCache(nextCache);

      if (autopilot) {
        await apiFetch(`/applications/${res.application_id}/decision`, {
          method: "POST",
          body: JSON.stringify({
            approved: true,
            edited_subject: res.draft?.email_subject,
            edited_body: res.draft?.email_body,
          }),
        });
        notify("success", `Auto-queued application for ${job.company}!`);
        await refreshData();
      } else {
        openReviewModal(
          res.application_id,
          job.company,
          job.role,
          job.apply_target,
          res.draft
        );
        await refreshData();
      }
    } catch (err) {
      notify("error", err.message);
    } finally {
      setLoadingId(null);
    }
  }

  function openReviewModal(applicationId, companyName, roleTitle, target, draftData) {
    const draft = draftData || draftCache[applicationId] || {};
    setReviewItem({
      application_id: applicationId,
      company: companyName,
      role: roleTitle,
      apply_target: target,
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
          ? "Approved & queued for sending!"
          : "Draft skipped."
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
      <div className="min-h-screen bg-[#F6F8F7] text-slate-800 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white border border-slate-200/80 rounded-2xl p-8 shadow-sm">
          <div className="flex items-center gap-3 mb-6">
            <div className="h-10 w-10 rounded-xl bg-teal-50 border border-teal-200/70 flex items-center justify-center">
              <Sparkles className="h-5 w-5 text-teal-600" />
            </div>
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-slate-800">
                Auto-Apply AI
              </h1>
              <p className="text-xs text-slate-500">
                Autonomous, Hallucination-Free Job Outreach
              </p>
            </div>
          </div>

          {banner && (
            <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm">
              {banner.message}
            </div>
          )}

          <form onSubmit={handleAuth} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">
                Email
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@nitkkr.ac.in"
                className="w-full rounded-xl bg-slate-50/70 border border-slate-200 px-3.5 py-2.5 text-sm text-slate-800 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-500/15 transition"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">
                Password (min 6 chars)
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-xl bg-slate-50/70 border border-slate-200 px-3.5 py-2.5 text-sm text-slate-800 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-teal-500 focus:ring-2 focus:ring-teal-500/15 transition"
              />
            </div>
            <button
              type="submit"
              disabled={loadingId === "auth"}
              className="w-full py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-medium text-sm shadow-xs transition flex items-center justify-center gap-2 cursor-pointer"
            >
              {loadingId === "auth" && <Loader2 className="h-4 w-4 animate-spin" />}
              {authMode === "login" ? "Sign In" : "Create Account"}
            </button>
          </form>

          <button
            onClick={() => setAuthMode(authMode === "login" ? "signup" : "login")}
            className="w-full mt-5 text-xs text-slate-500 hover:text-teal-700 transition cursor-pointer"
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
  const unappliedJobs = jobs.filter((j) => !appByJobId[j.job_id]);
  const pendingCount = applications.filter((a) => a.status === "PENDING_APPROVAL").length;
  const approvedCount = applications.filter((a) => a.status === "APPROVED").length;

  return (
    <div className="min-h-screen bg-[#F6F8F7] text-slate-800">
      {/* Top Navbar */}
      <header className="border-b border-slate-200/80 bg-white/85 backdrop-blur sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-xl bg-teal-50 border border-teal-200/70 flex items-center justify-center">
              <Sparkles className="h-4 w-4 text-teal-600" />
            </div>
            <span className="font-semibold tracking-tight text-slate-800">
              Auto-Apply AI
            </span>
          </div>

          <div className="flex items-center gap-3">
            {/* Autopilot Mode Toggle */}
            <button
              onClick={() => setAutopilot(!autopilot)}
              title="When ON, the agent automatically drafts and queues applications as soon as jobs are added."
              className={`flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-full border transition cursor-pointer ${
                autopilot
                  ? "bg-teal-50 text-teal-700 border-teal-200"
                  : "bg-slate-100 text-slate-600 border-slate-200"
              }`}
            >
              <Zap className={`h-3.5 w-3.5 ${autopilot ? "text-teal-600" : "text-slate-400"}`} />
              {autopilot ? "Autopilot: ON" : "Review Mode"}
            </button>

            <span className="text-xs text-slate-500 hidden md:inline">{user?.email}</span>
            <button
              onClick={handleLogout}
              className="flex items-center gap-1.5 text-xs text-slate-600 hover:text-slate-900 px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 hover:bg-slate-100 transition cursor-pointer"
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
            className={`mb-6 p-3.5 rounded-xl border text-sm flex items-center justify-between shadow-2xs ${
              banner.type === "error"
                ? "bg-rose-50 border-rose-200 text-rose-700"
                : "bg-emerald-50 border-emerald-200 text-emerald-700"
            }`}
          >
            <span>{banner.message}</span>
            <button
              onClick={() => setBanner(null)}
              className="text-xs font-medium opacity-75 hover:opacity-100 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Quick Onboarding Nudge if Resume Not Uploaded Yet */}
        {!resumeUploaded && (
          <div className="mb-6 p-4 rounded-2xl bg-teal-50/80 border border-teal-200/80 flex flex-wrap items-center justify-between gap-4">
            <div className="text-sm text-teal-900">
              <strong>Step 1:</strong> Upload your PDF resume so the agent knows your real
              projects and skills before applying.
            </div>
            <button
              onClick={() => setActiveTab("resume")}
              className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-medium cursor-pointer"
            >
              Upload Resume →
            </button>
          </div>
        )}

        {/* KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-8">
          <div className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-2xs">
            <div className="flex items-center justify-between text-slate-500 text-xs font-medium mb-2">
              <span>DISCOVERED OPENINGS</span>
              <div className="h-7 w-7 rounded-lg bg-teal-50 flex items-center justify-center">
                <Briefcase className="h-4 w-4 text-teal-600" />
              </div>
            </div>
            <div className="text-2xl font-bold text-slate-800">{jobs.length}</div>
          </div>
          <div className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-2xs">
            <div className="flex items-center justify-between text-slate-500 text-xs font-medium mb-2">
              <span>AWAITING REVIEW</span>
              <div className="h-7 w-7 rounded-lg bg-amber-50 flex items-center justify-center">
                <Clock className="h-4 w-4 text-amber-600" />
              </div>
            </div>
            <div className="text-2xl font-bold text-amber-600">{pendingCount}</div>
          </div>
          <div className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-2xs">
            <div className="flex items-center justify-between text-slate-500 text-xs font-medium mb-2">
              <span>QUEUED TO APPLY</span>
              <div className="h-7 w-7 rounded-lg bg-emerald-50 flex items-center justify-center">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              </div>
            </div>
            <div className="text-2xl font-bold text-emerald-600">{approvedCount}</div>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200/80 pb-4 mb-6">
          <div className="flex gap-2">
            {[
              { id: "discover", label: "Jobs & Auto-Apply", icon: Briefcase },
              {
                id: "applications",
                label: `Applications (${applications.length})`,
                icon: Send,
              },
              {
                id: "resume",
                label: resumeUploaded ? "My Resume ✓" : "My Resume",
                icon: FileText,
              },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium transition cursor-pointer ${
                    active
                      ? "bg-teal-600 text-white shadow-xs"
                      : "bg-white text-slate-600 hover:text-slate-900 border border-slate-200/80 hover:bg-slate-50"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {tab.label}
                </button>
              );
            })}
          </div>

          {activeTab === "discover" && (
            <div className="flex flex-wrap items-center gap-2">
              {unappliedJobs.length > 0 && (
                <button
                  onClick={() => runAgentOnJobs(unappliedJobs)}
                  disabled={loadingId === "autopilot-batch"}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium transition cursor-pointer shadow-2xs"
                >
                  {loadingId === "autopilot-batch" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Zap className="h-3.5 w-3.5" />
                  )}
                  Apply to All ({unappliedJobs.length})
                </button>
              )}

              <label className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white border border-slate-200/80 hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer transition shadow-2xs">
                {loadingId === "ingest-file" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-600" />
                ) : (
                  <Upload className="h-3.5 w-3.5 text-teal-600" />
                )}
                Upload PDF / Excel / CSV
                <input
                  type="file"
                  accept=".pdf,.xlsx,.xls,.csv"
                  onChange={handleIngestFile}
                  className="hidden"
                />
              </label>

              <button
                onClick={() => setShowIngest(!showIngest)}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-medium transition cursor-pointer shadow-2xs"
              >
                <Plus className="h-3.5 w-3.5" /> Paste JD
              </button>
            </div>
          )}
        </div>

        {/* ---------------- TAB 1: JOBS & AUTO-APPLY ---------------- */}
        {activeTab === "discover" && (
          <div className="space-y-6">
            {showIngest && (
              <form
                onSubmit={handleIngestText}
                className="bg-white border border-slate-200/80 rounded-2xl p-6 space-y-4 shadow-xs"
              >
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-800">
                    Add Job Description
                  </h2>
                  <button
                    type="button"
                    onClick={() => setShowIngest(false)}
                    className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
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
                    className="rounded-xl bg-slate-50/70 border border-slate-200 px-3 py-2 text-sm text-slate-800 focus:bg-white focus:outline-none focus:border-teal-500"
                  />
                  <input
                    required
                    placeholder="Role (e.g. AI Engineering Intern)"
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    className="rounded-xl bg-slate-50/70 border border-slate-200 px-3 py-2 text-sm text-slate-800 focus:bg-white focus:outline-none focus:border-teal-500"
                  />
                  <input
                    placeholder="HR Email or Apply Link"
                    value={applyTarget}
                    onChange={(e) => setApplyTarget(e.target.value)}
                    className="rounded-xl bg-slate-50/70 border border-slate-200 px-3 py-2 text-sm text-slate-800 focus:bg-white focus:outline-none focus:border-teal-500"
                  />
                </div>
                <textarea
                  required
                  rows={4}
                  placeholder="Paste the job description here..."
                  value={rawJd}
                  onChange={(e) => setRawJd(e.target.value)}
                  className="w-full rounded-xl bg-slate-50/70 border border-slate-200 p-3 text-sm text-slate-800 focus:bg-white focus:outline-none focus:border-teal-500"
                />
                <button
                  type="submit"
                  disabled={loadingId === "ingest-text"}
                  className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-medium flex items-center gap-2 cursor-pointer"
                >
                  {loadingId === "ingest-text" && <Loader2 className="h-4 w-4 animate-spin" />}
                  {autopilot ? "Save & Auto-Apply" : "Save Job"}
                </button>
              </form>
            )}

            {jobs.length === 0 ? (
              <div className="text-center py-16 bg-white/70 border border-dashed border-slate-300 rounded-2xl">
                <Briefcase className="h-8 w-8 text-slate-400 mx-auto mb-3" />
                <p className="text-sm text-slate-600 font-medium mb-1">
                  No jobs added yet
                </p>
                <p className="text-xs text-slate-500">
                  Upload a placement <strong>Excel / CSV sheet</strong> (with HR emails or links),
                  drop a <strong>JD PDF</strong>, or click <strong>+ Paste JD</strong>.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {jobs.map((job) => {
                  const existingApp = appByJobId[job.job_id];
                  const isUrl = job.apply_target?.startsWith("http");
                  return (
                    <div
                      key={job.job_id}
                      className="bg-white border border-slate-200/80 hover:border-teal-300/80 rounded-2xl p-5 flex flex-col justify-between transition shadow-2xs"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2 mb-2">
                          <div>
                            <span className="text-xs font-semibold text-teal-700 uppercase tracking-wider">
                              {job.company}
                            </span>
                            <h3 className="text-base font-semibold text-slate-800">
                              {job.role}
                            </h3>
                          </div>
                          <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600">
                            {job.source_type}
                          </span>
                        </div>

                        {job.apply_target ? (
                          <div className="flex items-center gap-1.5 text-xs text-slate-500 truncate mb-3">
                            {isUrl ? (
                              <ExternalLink className="h-3.5 w-3.5 text-teal-600 shrink-0" />
                            ) : (
                              <Mail className="h-3.5 w-3.5 text-teal-600 shrink-0" />
                            )}
                            <span className="truncate">{job.apply_target}</span>
                          </div>
                        ) : (
                          <p className="text-xs text-slate-400 mb-3">
                            Target contact not specified in JD
                          </p>
                        )}

                        <div className="flex flex-wrap gap-1.5 mb-5">
                          {(job.required_skills || []).slice(0, 6).map((skill, idx) => (
                            <span
                              key={idx}
                              className="text-[11px] font-medium px-2.5 py-0.5 rounded-md bg-slate-50 border border-slate-200/80 text-slate-600"
                            >
                              {skill}
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
                        {existingApp ? (
                          <button
                            onClick={() =>
                              existingApp.status === "PENDING_APPROVAL"
                                ? openReviewModal(
                                    existingApp.application_id,
                                    job.company,
                                    job.role,
                                    job.apply_target
                                  )
                                : setActiveTab("applications")
                            }
                            className="w-full py-2 rounded-xl bg-slate-100 hover:bg-slate-200/80 text-xs font-medium text-slate-700 transition cursor-pointer"
                          >
                            {existingApp.status === "PENDING_APPROVAL"
                              ? "Review Draft →"
                              : existingApp.status === "APPROVED"
                              ? "✓ Queued to Apply"
                              : `Status: ${existingApp.status}`}
                          </button>
                        ) : (
                          <button
                            onClick={() => handleSingleJobAction(job)}
                            disabled={loadingId === job.job_id}
                            className="w-full py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-xs font-medium text-white flex items-center justify-center gap-2 transition cursor-pointer"
                          >
                            {loadingId === job.job_id ? (
                              <>
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                Agent Working...
                              </>
                            ) : (
                              <>
                                <Sparkles className="h-3.5 w-3.5" />
                                {autopilot ? "Auto-Apply Now" : "Prepare Draft"}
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

        {/* ---------------- TAB 2: APPLICATIONS TRACKER ---------------- */}
        {activeTab === "applications" && (
          <div className="bg-white border border-slate-200/80 rounded-2xl overflow-hidden shadow-2xs">
            {applications.length === 0 ? (
              <div className="text-center py-16">
                <p className="text-sm text-slate-500">
                  No applications yet. Upload a job sheet or click{" "}
                  <strong className="text-slate-700">Auto-Apply Now</strong> in the Jobs tab.
                </p>
              </div>
            ) : (
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200/80 text-xs text-slate-500 uppercase">
                  <tr>
                    <th className="px-5 py-3.5 font-medium">Company & Role</th>
                    <th className="px-5 py-3.5 font-medium">Target Email / Link</th>
                    <th className="px-5 py-3.5 font-medium">Status</th>
                    <th className="px-5 py-3.5 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {applications.map((app) => (
                    <tr key={app.application_id} className="hover:bg-slate-50/70">
                      <td className="px-5 py-4">
                        <div className="font-medium text-slate-800">{app.company}</div>
                        <div className="text-xs text-slate-500">{app.role}</div>
                      </td>
                      <td className="px-5 py-4 text-xs text-slate-500">
                        {app.apply_target || "—"}
                      </td>
                      <td className="px-5 py-4">
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full font-medium ${
                            app.status === "APPROVED"
                              ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                              : app.status === "REJECTED"
                              ? "bg-rose-50 text-rose-700 border border-rose-200"
                              : "bg-amber-50 text-amber-700 border border-amber-200"
                          }`}
                        >
                          {app.status === "APPROVED" && <CheckCircle2 className="h-3 w-3" />}
                          {app.status === "REJECTED" && <XCircle className="h-3 w-3" />}
                          {app.status === "PENDING_APPROVAL" && <Clock className="h-3 w-3" />}
                          {app.status === "APPROVED"
                            ? "QUEUED"
                            : app.status === "PENDING_APPROVAL"
                            ? "NEEDS REVIEW"
                            : app.status}
                        </span>
                      </td>
                      <td className="px-5 py-4 text-right">
                        {app.status === "PENDING_APPROVAL" ? (
                          <button
                            onClick={() =>
                              openReviewModal(
                                app.application_id,
                                app.company,
                                app.role,
                                app.apply_target
                              )
                            }
                            className="px-3.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-medium cursor-pointer"
                          >
                            Review & Send
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">Done</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* ---------------- TAB 3: MY RESUME (CLEAN USER VIEW) ---------------- */}
        {activeTab === "resume" && (
          <div className="max-w-xl mx-auto bg-white border border-slate-200/80 rounded-2xl p-8 space-y-5 shadow-2xs">
            <div>
              <h2 className="text-lg font-semibold text-slate-800">Your Resume Profile</h2>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Upload your resume PDF once. Whenever you add jobs or upload a company sheet,
                the agent uses only your verified skills and projects to tailor each application.
              </p>
            </div>

            <label className="flex flex-col items-center justify-center border-2 border-dashed border-slate-200 hover:border-teal-400 rounded-2xl p-10 cursor-pointer transition bg-slate-50/60 hover:bg-teal-50/30">
              {loadingId === "resume" ? (
                <Loader2 className="h-8 w-8 text-teal-600 animate-spin mb-2" />
              ) : (
                <Upload className="h-8 w-8 text-teal-600 mb-2" />
              )}
              <span className="text-sm font-medium text-slate-700">
                {loadingId === "resume"
                  ? "Processing your resume..."
                  : resumeUploaded
                  ? "Replace Resume PDF"
                  : "Upload Resume (.pdf)"}
              </span>
              <span className="text-xs text-slate-400 mt-1">PDF format only</span>
              <input
                type="file"
                accept=".pdf"
                onChange={handleResumeUpload}
                className="hidden"
              />
            </label>

            {resumeUploaded && (
              <div className="p-4 rounded-xl bg-emerald-50/80 border border-emerald-200 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
                  <div>
                    <div className="text-xs font-semibold text-emerald-800">
                      Resume Active & Ready for Auto-Apply
                    </div>
                    {resumeFileName && (
                      <div className="text-[11px] text-emerald-700">{resumeFileName}</div>
                    )}
                  </div>
                </div>
                <button
                  onClick={() => setActiveTab("discover")}
                  className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                >
                  Go to Jobs →
                </button>
              </div>
            )}
          </div>
        )}
      </main>

      {/* ---------------- CLEAN EMAIL REVIEW MODAL (WHEN REVIEW MODE IS ON) ---------------- */}
      {reviewItem && (
        <div className="fixed inset-0 bg-slate-900/30 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-xl">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="font-semibold text-lg text-slate-800">
                  Review Outreach Draft
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {reviewItem.company} — {reviewItem.role}
                  {reviewItem.apply_target ? ` • To: ${reviewItem.apply_target}` : ""}
                </p>
              </div>
              <button
                onClick={() => setReviewItem(null)}
                className="text-xs font-medium text-slate-600 hover:text-slate-900 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200/80 cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Subject
                </label>
                <input
                  value={editSubject}
                  onChange={(e) => setEditSubject(e.target.value)}
                  className="w-full rounded-xl bg-slate-50/70 border border-slate-200 px-3 py-2 text-sm text-slate-800 focus:bg-white focus:outline-none focus:border-teal-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Message
                </label>
                <textarea
                  rows={10}
                  value={editBody}
                  onChange={(e) => setEditBody(e.target.value)}
                  className="w-full rounded-xl bg-slate-50/70 border border-slate-200 p-3 text-sm text-slate-800 leading-relaxed focus:bg-white focus:outline-none focus:border-teal-500"
                />
              </div>

              {reviewItem.draft?.match_score !== undefined && (
                <div className="text-xs text-slate-500 flex items-center justify-between pt-1">
                  <span>
                    Resume Relevance Match:{" "}
                    <strong className="text-teal-700">
                      {reviewItem.draft.match_score}%
                    </strong>
                  </span>
                  <span className="text-emerald-700">
                    ✓ Only verified resume claims included
                  </span>
                </div>
              )}
            </div>

            <div className="p-6 border-t border-slate-100 flex items-center justify-end gap-3 bg-slate-50/70">
              <button
                onClick={() => handleDecision(false)}
                disabled={loadingId === "decision"}
                className="px-4 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <XCircle className="h-4 w-4" /> Skip
              </button>
              <button
                onClick={() => handleDecision(true)}
                disabled={loadingId === "decision"}
                className="px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold flex items-center gap-2 shadow-xs cursor-pointer"
              >
                {loadingId === "decision" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                Approve & Queue
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}