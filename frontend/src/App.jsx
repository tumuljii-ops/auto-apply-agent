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
  Search,
  Send,
  Sparkles,
  Trash2,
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
  const [roleLevel, setRoleLevel] = useState("internship");
  const [discoverQuery, setDiscoverQuery] = useState("");
  const [discovering, setDiscovering] = useState(false);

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

  const [showIngest, setShowIngest] = useState(false);
  const [company, setCompany] = useState("");
  const [role, setRole] = useState("");
  const [applyTarget, setApplyTarget] = useState("");
  const [rawJd, setRawJd] = useState("");

  const [resumeUploaded, setResumeUploaded] = useState(
    () => localStorage.getItem("aa_resume_ready") === "true"
  );
  const [resumeFileName, setResumeFileName] = useState(
    () => localStorage.getItem("aa_resume_name") || ""
  );

  const [reviewItem, setReviewItem] = useState(null);
  const [editSubject, setEditSubject] = useState("");
  const [editBody, setEditBody] = useState("");

  const [loadingId, setLoadingId] = useState(null);
  const [banner, setBanner] = useState(null);

  const notify = (type, message) => {
    setBanner({ type, message });
    setTimeout(() => setBanner(null), 6500);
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
        if (!user) {
          const me = await apiFetch("/auth/me");
          setUser(me);
        }
        await refreshData();
      } catch {
        handleLogout();
      }
    })();
  }, [token, roleLevel]);

  async function refreshData() {
    const [jobList, appList, resumeStatus] = await Promise.all([
      apiFetch(`/jobs/?limit=200&role_level=${roleLevel}`),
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

  async function handleClearJobs() {
    setLoadingId("clear-jobs");
    try {
      await apiFetch("/jobs/clear", { method: "DELETE" });
      await refreshData();
      notify("success", "Cleared old jobs! Click 'Find Jobs for My Resume' to fetch fresh openings.");
    } catch (err) {
      notify("error", err.message);
    } finally {
      setLoadingId(null);
    }
  }

  async function handleDiscoverJobs() {
    setDiscovering(true);
    try {
      const data = await apiFetch("/jobs/discover", {
        method: "POST",
        body: JSON.stringify({
          role_level: roleLevel,
          custom_query: discoverQuery.trim() || null,
          location: "India",
        }),
      });
      await refreshData();
      const skillsNote = data.matched_profile_skills?.length
        ? ` (${data.matched_profile_skills.slice(0, 4).join(", ")})`
        : "";
      notify(
        "success",
        `Fetched ${data.total_discovered} ${roleLevel} opening(s) across LinkedIn, Carrerlift, Ashby, Greenhouse, Lever & Remote boards${skillsNote}!`
      );
    } catch (err) {
      notify("error", err.message);
      if (err.message.toLowerCase().includes("resume")) {
        setActiveTab("resume");
      }
    } finally {
      setDiscovering(false);
    }
  }

  async function handleFindLink(job) {
    setLoadingId(`link-${job.job_id}`);
    try {
      await apiFetch(`/jobs/${job.job_id}/find-link`, { method: "POST" });
      notify("success", `Attached apply link for ${job.company}!`);
      await refreshData();
    } catch (err) {
      notify("error", err.message);
    } finally {
      setLoadingId(null);
    }
  }

  async function handleLaunchPortal(applicationId, applyUrl) {
    setLoadingId(`portal-${applicationId}`);
    const pitchText = draftCache[applicationId]?.email_body || "";
    if (pitchText && navigator.clipboard) {
      navigator.clipboard.writeText(pitchText).catch(() => {});
    }
    try {
      const res = await apiFetch(`/applications/${applicationId}/launch-portal`, {
        method: "POST",
      });
      if (res.launched) {
        notify(
          "success",
          "Chromium opened & pre-filled from your resume (pitch also copied to clipboard). Verify & click Submit!"
        );
      } else {
        window.open(applyUrl, "_blank", "noopener,noreferrer");
        notify("success", "Opened portal link in new tab (tailored pitch copied to clipboard)!");
      }
    } catch {
      window.open(applyUrl, "_blank", "noopener,noreferrer");
      notify("success", "Opened portal link in new tab!");
    } finally {
      setLoadingId(null);
    }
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
      notify("success", "Welcome! Click 'Find Jobs for My Resume' to fetch matching openings.");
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

  async function runAgentOnJobs(targetJobs) {
    const actionable = targetJobs.filter((j) => Boolean(j.apply_target));
    if (!actionable.length) {
      notify("error", "No jobs with apply links or emails found in this batch.");
      return;
    }
    setLoadingId("autopilot-batch");
    let doneCount = 0;
    const nextCache = { ...draftCache };

    for (const job of actionable) {
      try {
        const started = await apiFetch("/applications/start", {
          method: "POST",
          body: JSON.stringify({ job_id: job.job_id }),
        });
        nextCache[started.application_id] = started.draft;
        doneCount += 1;

        if (autopilot) {
          await apiFetch(`/applications/${started.application_id}/decision`, {
            method: "POST",
            body: JSON.stringify({
              approved: true,
              edited_subject: started.draft?.email_subject,
              edited_body: started.draft?.email_body,
            }),
          });
        }
      } catch (err) {
        if (err.message.toLowerCase().includes("resume")) {
          notify("error", "Please upload your PDF resume first.");
          setActiveTab("resume");
          setLoadingId(null);
          return;
        }
      }
    }

    saveDraftCache(nextCache);
    await refreshData();
    setLoadingId(null);

    if (doneCount > 0) {
      notify(
        "success",
        autopilot
          ? `Prepared ${doneCount} application(s)! Open any portal link in Applications for final submission.`
          : `Generated ${doneCount} tailored draft(s) ready for review.`
      );
      if (autopilot) setActiveTab("applications");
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
      if (autopilot && res.apply_target) {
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
      await refreshData();
      notify("success", `Imported ${res.total_processed} job(s) from ${file.name}.`);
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
      notify("success", "Resume saved! Click 'Find Jobs for My Resume' to discover matching roles.");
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
        const dec = await apiFetch(`/applications/${res.application_id}/decision`, {
          method: "POST",
          body: JSON.stringify({
            approved: true,
            edited_subject: res.draft?.email_subject,
            edited_body: res.draft?.email_body,
          }),
        });
        await refreshData();
        if (dec.target_type === "portal" && dec.apply_target) {
          await handleLaunchPortal(res.application_id, dec.apply_target);
        } else {
          notify("success", `Queued email outreach for ${job.company}!`);
        }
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
      setReviewItem(null);
      await refreshData();
      if (!approved) {
        notify("success", "Draft skipped.");
      } else if (res.target_type === "portal" && res.apply_target) {
        await handleLaunchPortal(res.application_id, res.apply_target);
      } else {
        notify("success", "Approved & queued for Gmail SMTP dispatch!");
      }
      if (res.final_status) setActiveTab("applications");
    } catch (err) {
      notify("error", err.message);
    } finally {
      setLoadingId(null);
    }
  }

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
                Multi-Platform Job Discovery & CRAG Auto-Apply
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
              <label className="block text-xs font-medium text-slate-600 mb-1.5">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@nitkkr.ac.in"
                className="w-full rounded-xl bg-slate-50/70 border border-slate-200 px-3.5 py-2.5 text-sm text-slate-800 focus:bg-white focus:outline-none focus:border-teal-500"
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
                className="w-full rounded-xl bg-slate-50/70 border border-slate-200 px-3.5 py-2.5 text-sm text-slate-800 focus:bg-white focus:outline-none focus:border-teal-500"
              />
            </div>
            <button
              type="submit"
              disabled={loadingId === "auth"}
              className="w-full py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-medium text-sm flex items-center justify-center gap-2 cursor-pointer"
            >
              {loadingId === "auth" && <Loader2 className="h-4 w-4 animate-spin" />}
              {authMode === "login" ? "Sign In" : "Create Account"}
            </button>
          </form>

          <button
            onClick={() => setAuthMode(authMode === "login" ? "signup" : "login")}
            className="w-full mt-5 text-xs text-slate-500 hover:text-teal-700 cursor-pointer"
          >
            {authMode === "login" ? "Need an account? Sign up" : "Already have an account? Sign in"}
          </button>
        </div>
      </div>
    );
  }

  const appByJobId = Object.fromEntries(applications.map((a) => [a.job_id, a]));
  const unappliedJobs = jobs.filter((j) => !appByJobId[j.job_id] && Boolean(j.apply_target));
  const pendingCount = applications.filter((a) => a.status === "PENDING_APPROVAL").length;
  const activeCount = applications.filter((a) =>
    ["APPROVED", "SENT", "PORTAL_READY"].includes(a.status)
  ).length;

  return (
    <div className="min-h-screen bg-[#F6F8F7] text-slate-800">
      <header className="border-b border-slate-200/80 bg-white/85 backdrop-blur sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-xl bg-teal-50 border border-teal-200/70 flex items-center justify-center">
              <Sparkles className="h-4 w-4 text-teal-600" />
            </div>
            <span className="font-semibold tracking-tight text-slate-800">Auto-Apply AI</span>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={() => setAutopilot(!autopilot)}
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
              className="flex items-center gap-1.5 text-xs text-slate-600 hover:text-slate-900 px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 hover:bg-slate-100 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" /> Logout
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-8">
        {banner && (
          <div
            className={`mb-6 p-3.5 rounded-xl border text-sm flex items-center justify-between ${
              banner.type === "error"
                ? "bg-rose-50 border-rose-200 text-rose-700"
                : "bg-emerald-50 border-emerald-200 text-emerald-700"
            }`}
          >
            <span>{banner.message}</span>
            <button onClick={() => setBanner(null)} className="text-xs font-medium cursor-pointer">
              Dismiss
            </button>
          </div>
        )}

        {!resumeUploaded && (
          <div className="mb-6 p-4 rounded-2xl bg-teal-50/80 border border-teal-200/80 flex flex-wrap items-center justify-between gap-4">
            <div className="text-sm text-teal-900">
              <strong>Step 1:</strong> Upload your PDF resume so the agent knows your real
              projects and skills before discovering or applying to roles.
            </div>
            <button
              onClick={() => setActiveTab("resume")}
              className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-medium cursor-pointer"
            >
              Upload Resume →
            </button>
          </div>
        )}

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
              <span>READY / SUBMITTED</span>
              <div className="h-7 w-7 rounded-lg bg-emerald-50 flex items-center justify-center">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              </div>
            </div>
            <div className="text-2xl font-bold text-emerald-600">{activeCount}</div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200/80 pb-4 mb-6">
          <div className="flex gap-2">
            {[
              { id: "discover", label: "Jobs & Auto-Apply", icon: Briefcase },
              { id: "applications", label: `Applications (${applications.length})`, icon: Send },
              { id: "resume", label: resumeUploaded ? "My Resume ✓" : "My Resume", icon: FileText },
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
              {jobs.length > 0 && (
                <button
                  onClick={handleClearJobs}
                  disabled={loadingId === "clear-jobs"}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-medium cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Clear Old Jobs
                </button>
              )}

              {unappliedJobs.length > 0 && (
                <button
                  onClick={() => runAgentOnJobs(unappliedJobs)}
                  disabled={loadingId === "autopilot-batch"}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium cursor-pointer"
                >
                  {loadingId === "autopilot-batch" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Zap className="h-3.5 w-3.5" />
                  )}
                  Apply to All ({unappliedJobs.length})
                </button>
              )}

              <label className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white border border-slate-200/80 hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer">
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
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-medium cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" /> Paste JD
              </button>
            </div>
          )}
        </div>

        {activeTab === "discover" && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center gap-3 p-3.5 bg-white rounded-2xl border border-slate-200/80 shadow-2xs">
              <select
                value={roleLevel}
                onChange={(e) => setRoleLevel(e.target.value)}
                className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 bg-slate-50 focus:outline-none focus:border-teal-500 cursor-pointer"
              >
                <option value="internship">Internships Only</option>
                <option value="fresher">Fresher / Entry-Level</option>
                <option value="all">All Roles (100+)</option>
              </select>

              <input
                type="text"
                value={discoverQuery}
                onChange={(e) => setDiscoverQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleDiscoverJobs()}
                placeholder="Optional role keyword (e.g. AI, Python, Backend)..."
                className="flex-1 min-w-[210px] px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50/70 text-xs text-slate-800 focus:bg-white focus:outline-none focus:border-teal-500"
              />

              <button
                onClick={handleDiscoverJobs}
                disabled={discovering}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
              >
                {discovering ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Searching 8 Platforms...
                  </>
                ) : (
                  <>
                    <Search className="h-3.5 w-3.5" />
                    Find Jobs for My Resume
                  </>
                )}
              </button>
            </div>

            {showIngest && (
              <form
                onSubmit={handleIngestText}
                className="bg-white border border-slate-200/80 rounded-2xl p-6 space-y-4 shadow-xs"
              >
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-800">Add Job Description</h2>
                  <button
                    type="button"
                    onClick={() => setShowIngest(false)}
                    className="text-xs text-slate-500 cursor-pointer"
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
                    className="rounded-xl bg-slate-50/70 border border-slate-200 px-3 py-2 text-sm"
                  />
                  <input
                    required
                    placeholder="Role (e.g. AI Engineering Intern)"
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    className="rounded-xl bg-slate-50/70 border border-slate-200 px-3 py-2 text-sm"
                  />
                  <input
                    placeholder="HR Email or Apply Link"
                    value={applyTarget}
                    onChange={(e) => setApplyTarget(e.target.value)}
                    className="rounded-xl bg-slate-50/70 border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
                <textarea
                  required
                  rows={4}
                  placeholder="Paste the job description here..."
                  value={rawJd}
                  onChange={(e) => setRawJd(e.target.value)}
                  className="w-full rounded-xl bg-slate-50/70 border border-slate-200 p-3 text-sm"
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
                  No {roleLevel === "all" ? "" : roleLevel} openings loaded yet
                </p>
                <p className="text-xs text-slate-500">
                  Click <strong>Find Jobs for My Resume</strong> above to fetch live roles across
                  LinkedIn, Carrerlift, Ashby, Greenhouse, Lever, Remotive & Arbeitnow!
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
                            <h3 className="text-base font-semibold text-slate-800">{job.role}</h3>
                          </div>
                          <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600">
                            {isUrl ? "Portal Link" : job.apply_target ? "Email" : "No Link"}
                          </span>
                        </div>

                        {job.apply_target ? (
                          isUrl ? (
                            <a
                              href={job.apply_target}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-700 hover:underline mb-3 max-w-full"
                            >
                              <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                              <span className="truncate">{job.apply_target}</span>
                            </a>
                          ) : (
                            <div className="flex items-center gap-1.5 text-xs text-teal-700 font-medium truncate mb-3">
                              <Mail className="h-3.5 w-3.5 shrink-0" />
                              <span className="truncate">{job.apply_target}</span>
                            </div>
                          )
                        ) : (
                          <p className="text-xs text-slate-400 mb-3">
                            No direct apply link extracted — click Find Apply Link below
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
                          <div className="w-full flex gap-2">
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
                              className="flex-1 py-2 rounded-xl bg-slate-100 hover:bg-slate-200/80 text-xs font-medium text-slate-700 cursor-pointer"
                            >
                              {existingApp.status === "PENDING_APPROVAL"
                                ? "Review Draft →"
                                : existingApp.status === "APPROVED"
                                ? "✓ Queued (Email)"
                                : existingApp.status === "SENT"
                                ? "✓ Email Sent"
                                : existingApp.status === "PORTAL_READY"
                                ? "✓ Pitch Ready"
                                : `Status: ${existingApp.status}`}
                            </button>
                            {isUrl && (
                              <button
                                onClick={() =>
                                  handleLaunchPortal(existingApp.application_id, job.apply_target)
                                }
                                className="px-3 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium flex items-center gap-1 cursor-pointer"
                              >
                                <ExternalLink className="h-3.5 w-3.5" /> Open & Auto-Fill
                              </button>
                            )}
                          </div>
                        ) : !job.apply_target ? (
                          <button
                            onClick={() => handleFindLink(job)}
                            disabled={loadingId === `link-${job.job_id}`}
                            className="w-full py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            {loadingId === `link-${job.job_id}` ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Search className="h-3.5 w-3.5" />
                            )}
                            Find Apply Link
                          </button>
                        ) : (
                          <button
                            onClick={() => handleSingleJobAction(job)}
                            disabled={loadingId === job.job_id}
                            className={`w-full py-2 rounded-xl text-xs font-medium text-white flex items-center justify-center gap-2 cursor-pointer ${
                              isUrl
                                ? "bg-sky-600 hover:bg-sky-700"
                                : "bg-teal-600 hover:bg-teal-700"
                            }`}
                          >
                            {loadingId === job.job_id ? (
                              <>
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                Agent Working...
                              </>
                            ) : isUrl ? (
                              <>
                                <ExternalLink className="h-3.5 w-3.5" />
                                {autopilot ? "Prepare Pitch & Open Link" : "Draft Portal Pitch"}
                              </>
                            ) : (
                              <>
                                <Mail className="h-3.5 w-3.5" />
                                {autopilot ? "Auto-Apply via Email" : "Prepare Email Draft"}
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

        {activeTab === "applications" && (
          <div className="bg-white border border-slate-200/80 rounded-2xl overflow-hidden shadow-2xs">
            {applications.length === 0 ? (
              <div className="text-center py-16">
                <p className="text-sm text-slate-500">
                  No applications yet. Click <strong>Find Jobs for My Resume</strong> in the Jobs tab.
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
                  {applications.map((app) => {
                    const isUrl = app.apply_target?.startsWith("http");
                    return (
                      <tr key={app.application_id} className="hover:bg-slate-50/70">
                        <td className="px-5 py-4">
                          <div className="font-medium text-slate-800">{app.company}</div>
                          <div className="text-xs text-slate-500">{app.role}</div>
                        </td>
                        <td className="px-5 py-4 text-xs text-slate-500 max-w-xs truncate">
                          {app.apply_target ? (
                            isUrl ? (
                              <a
                                href={app.apply_target}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-sky-700 hover:underline"
                              >
                                <ExternalLink className="h-3 w-3 shrink-0" />
                                <span className="truncate">{app.apply_target}</span>
                              </a>
                            ) : (
                              app.apply_target
                            )
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="px-5 py-4">
                          <span
                            className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full font-medium ${
                              app.status === "SENT" || app.status === "APPROVED"
                                ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                : app.status === "PORTAL_READY"
                                ? "bg-sky-50 text-sky-700 border border-sky-200"
                                : app.status === "REJECTED" || app.status === "FAILED"
                                ? "bg-rose-50 text-rose-700 border border-rose-200"
                                : "bg-amber-50 text-amber-700 border border-amber-200"
                            }`}
                          >
                            {app.status === "APPROVED"
                              ? "QUEUED (EMAIL)"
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
                          ) : isUrl ? (
                            <button
                              onClick={() =>
                                handleLaunchPortal(app.application_id, app.apply_target)
                              }
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium cursor-pointer"
                            >
                              Open & Auto-Fill ↗
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400">Done</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}

        {activeTab === "resume" && (
          <div className="max-w-xl mx-auto bg-white border border-slate-200/80 rounded-2xl p-8 space-y-5 shadow-2xs">
            <div>
              <h2 className="text-lg font-semibold text-slate-800">Your Resume Profile</h2>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Upload your resume PDF once. Whenever you search live jobs or upload a company
                sheet, the agent uses only your verified skills and projects to match and tailor
                each application.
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
                      Resume Active & Ready for Discovery & Auto-Apply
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

      {reviewItem && (
        <div className="fixed inset-0 bg-slate-900/30 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-xl">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="font-semibold text-lg text-slate-800">Review Outreach Draft</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {reviewItem.company} — {reviewItem.role}
                  {reviewItem.apply_target ? ` • Target: ${reviewItem.apply_target}` : ""}
                </p>
              </div>
              <button
                onClick={() => setReviewItem(null)}
                className="text-xs font-medium text-slate-600 px-3 py-1.5 rounded-lg bg-slate-100 cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">Subject</label>
                <input
                  value={editSubject}
                  onChange={(e) => setEditSubject(e.target.value)}
                  className="w-full rounded-xl bg-slate-50/70 border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  Tailored Pitch / Cover Note
                </label>
                <textarea
                  rows={10}
                  value={editBody}
                  onChange={(e) => setEditBody(e.target.value)}
                  className="w-full rounded-xl bg-slate-50/70 border border-slate-200 p-3 text-sm leading-relaxed"
                />
              </div>
            </div>

            <div className="p-6 border-t border-slate-100 flex items-center justify-end gap-3 bg-slate-50/70">
              <button
                onClick={() => handleDecision(false)}
                disabled={loadingId === "decision"}
                className="px-4 py-2.5 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <XCircle className="h-4 w-4" /> Skip
              </button>
              <button
                onClick={() => handleDecision(true)}
                disabled={loadingId === "decision"}
                className="px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer"
              >
                {loadingId === "decision" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                Approve & Proceed
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}