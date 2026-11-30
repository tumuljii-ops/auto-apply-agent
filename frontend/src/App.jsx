import { useEffect, useState } from "react";
import {
  Briefcase,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Globe,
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
const GITHUB_URL = "https://github.com/tumuljii";

function formatSourceBadge(sourceType) {
  const s = (sourceType || "").toLowerCase();
  if (s.startsWith("online:")) return s.replace("online:", "").toUpperCase();
  if (s === "uploaded:pdf") return "PDF SHEET";
  if (s === "uploaded:excel") return "EXCEL / CSV";
  if (s === "uploaded:manual") return "PASTED JD";
  return "UPLOADED";
}

function appendGithubLink(body) {
  const clean = (body || "").trim();
  if (!clean) return "";
  if (clean.toLowerCase().includes("github.com")) return clean;
  return `${clean}\n\nGitHub: ${GITHUB_URL}`;
}

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem("aa_token") || "");
  const [user, setUser] = useState(null);
  const [authMode, setAuthMode] = useState("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  // Granular student eligibility filters
  const [roleLevel, setRoleLevel] = useState("internship");
  const [degreeTrack, setDegreeTrack] = useState("btech");
  const [gradYear, setGradYear] = useState("");
  const [discoverQuery, setDiscoverQuery] = useState("");
  const [discovering, setDiscovering] = useState(false);

  // Navigation tabs: "online" | "uploaded" | "applications" | "resume"
  const [activeTab, setActiveTab] = useState("online");
  // Autopilot ON by default for hands-free sending (toggle to Review Mode anytime)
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
  const [company, setCompany] = useState("");
  const [role, setRole] = useState("");
  const [applyTarget, setApplyTarget] = useState("");
  const [rawJd, setRawJd] = useState("");

  // Resume state
  const [resumeUploaded, setResumeUploaded] = useState(
    () => localStorage.getItem("aa_resume_ready") === "true"
  );
  const [resumeFileName, setResumeFileName] = useState(
    () => localStorage.getItem("aa_resume_name") || ""
  );
  const [resumeFileReady, setResumeFileReady] = useState(false);

  // Review Modal state
  const [reviewItem, setReviewItem] = useState(null);
  const [editSubject, setEditSubject] = useState("");
  const [editBody, setEditBody] = useState("");

  // UI feedback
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
  }, [token, roleLevel, degreeTrack, gradYear]);

  async function refreshData() {
    const params = new URLSearchParams({
      limit: "200",
      role_level: roleLevel,
      degree_track: degreeTrack,
      grad_year: gradYear,
      source_group: "all",
    });
    const [jobList, appList, resumeStatus] = await Promise.all([
      apiFetch(`/jobs/?${params.toString()}`),
      apiFetch("/applications/"),
      apiFetch("/resume/status"),
    ]);
    setJobs(jobList);
    setApplications(appList);
    const hasResume = Boolean(resumeStatus?.has_resume);
    setResumeUploaded(hasResume);
    setResumeFileReady(Boolean(resumeStatus?.file_attached));
    if (hasResume) {
      localStorage.setItem("aa_resume_ready", "true");
    } else {
      localStorage.removeItem("aa_resume_ready");
      localStorage.removeItem("aa_resume_name");
      setResumeFileName("");
    }
    return { jobList, appList };
  }

  function ensureResumeReadyForAutopilot() {
    if (!resumeUploaded || !resumeFileReady) {
      notify(
        "error",
        "Upload your PDF resume in 'My Resume' first so worker.py can attach Resume.pdf!"
      );
      setActiveTab("resume");
      return false;
    }
    return true;
  }

  async function handleClearJobs() {
    setLoadingId("clear-jobs");
    try {
      await apiFetch("/jobs/clear", { method: "DELETE" });
      await refreshData();
      notify("success", "Cleared all jobs! Run Online Search or upload a fresh sheet.");
    } catch (err) {
      notify("error", err.message);
    } finally {
      setLoadingId(null);
    }
  }

  async function handleDiscoverJobs() {
    if (discovering || loadingId) return;
    setDiscovering(true);
    try {
      const data = await apiFetch("/jobs/discover", {
        method: "POST",
        body: JSON.stringify({
          role_level: roleLevel,
          degree_track: degreeTrack,
          grad_year: gradYear,
          custom_query: discoverQuery.trim() || null,
          location: "India",
        }),
      });
      await refreshData();
      setActiveTab("online");
      const skillsNote = data.matched_profile_skills?.length
        ? ` (${data.matched_profile_skills.slice(0, 4).join(", ")})`
        : "";
      notify(
        "success",
        `Found ${data.total_discovered} ${degreeTrack.toUpperCase()} ${roleLevel} opening(s) online${skillsNote}!`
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
          "Chromium opened & pre-filled from your resume (pitch copied to clipboard). Verify & click Submit!"
        );
      } else {
        window.open(applyUrl, "_blank", "noopener,noreferrer");
        notify("success", "Opened portal link in new tab (pitch copied to clipboard)!");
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
      notify("success", "Welcome! Search live jobs online or upload a hiring sheet.");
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
    setResumeFileReady(false);
    setResumeFileName("");
  }

  async function runAgentOnJobs(targetJobs) {
    const actionable = targetJobs.filter((j) => Boolean(j.apply_target));
    if (!actionable.length) {
      notify("error", "No jobs with apply links or emails found in this list.");
      return;
    }
    if (autopilot && !ensureResumeReadyForAutopilot()) return;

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
              edited_body: appendGithubLink(started.draft?.email_body),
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
          ? `Auto-queued ${doneCount} application(s) with Resume.pdf & GitHub link attached!`
          : `Generated ${doneCount} tailored draft(s) ready for review.`
      );
      setActiveTab("applications");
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
      setRoleLevel("all");
      await refreshData();
      setActiveTab("uploaded");
      if (autopilot && res.apply_target) {
        await runAgentOnJobs([res]);
      } else {
        notify("success", `Added ${res.company} — ${res.role} to Uploaded Jobs.`);
      }
    } catch (err) {
      notify("error", err.message);
    } finally {
      setLoadingId(null);
    }
  }

  async function handleIngestFile(e) {
    const file = e.target.files?.[0];
    if (!file || loadingId || discovering) return;
    setLoadingId("ingest-file");
    try {
      const form = new FormData();
      form.append("file", file);
      const q = new URLSearchParams({
        role_level: roleLevel,
        degree_track: degreeTrack,
        grad_year: gradYear,
      });
      const res = await apiFetch(`/jobs/ingest/file?${q.toString()}`, {
        method: "POST",
        body: form,
      });
      await refreshData();
      setActiveTab("uploaded");
      notify("success", `Imported ${res.total_processed} matching job(s) from ${file.name}!`);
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
      setResumeFileReady(true);
      setResumeFileName(file.name);
      localStorage.setItem("aa_resume_ready", "true");
      localStorage.setItem("aa_resume_name", file.name);
      notify(
        "success",
        "Latest resume saved! All future emails will automatically attach this PDF."
      );
    } catch (err) {
      notify("error", err.message);
    } finally {
      setLoadingId(null);
      e.target.value = "";
    }
  }

  async function handleDeleteResume() {
    setLoadingId("delete-resume");
    try {
      await apiFetch("/resume/", { method: "DELETE" });
      setResumeUploaded(false);
      setResumeFileReady(false);
      setResumeFileName("");
      localStorage.removeItem("aa_resume_ready");
      localStorage.removeItem("aa_resume_name");
      notify("success", "Old resume deleted cleanly. Upload your new resume PDF anytime.");
    } catch (err) {
      notify("error", err.message);
    } finally {
      setLoadingId(null);
    }
  }

  async function handlePreviewResumePdf() {
    try {
      const res = await fetch(`${API_BASE}/resume/file`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        throw new Error("Resume PDF not found on server. Upload it in My Resume first.");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (err) {
      notify("error", err.message);
    }
  }

  async function handleSingleJobAction(job) {
    if (autopilot && !ensureResumeReadyForAutopilot()) return;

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
            edited_body: appendGithubLink(res.draft?.email_body),
          }),
        });
        await refreshData();
        if (dec.target_type === "portal" && dec.apply_target) {
          await handleLaunchPortal(res.application_id, dec.apply_target);
        } else {
          notify(
            "success",
            `Queued email for ${job.company} with Resume.pdf & GitHub link attached!`
          );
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
    setEditBody(appendGithubLink(draft.email_body || ""));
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
          edited_body: appendGithubLink(editBody),
        }),
      });
      setReviewItem(null);
      await refreshData();
      if (!approved) {
        notify("success", "Draft skipped.");
      } else if (res.target_type === "portal" && res.apply_target) {
        await handleLaunchPortal(res.application_id, res.apply_target);
      } else {
        notify("success", "Approved & queued for Gmail SMTP dispatch (with Resume.pdf attached)!");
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
              <h1 className="text-xl font-semibold tracking-tight text-slate-800">Auto-Apply AI</h1>
              <p className="text-xs text-slate-500">Multi-Platform Job Discovery & CRAG Auto-Apply</p>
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

  const onlineJobs = jobs.filter((j) => j.source_group === "online");
  const uploadedJobs = jobs.filter((j) => j.source_group !== "online");
  const visibleJobs = activeTab === "online" ? onlineJobs : uploadedJobs;

  const appByJobId = Object.fromEntries(applications.map((a) => [a.job_id, a]));
  const unappliedVisible = visibleJobs.filter((j) => !appByJobId[j.job_id] && Boolean(j.apply_target));
  const pendingCount = applications.filter((a) => a.status === "PENDING_APPROVAL").length;
  const activeCount = applications.filter((a) =>
    ["APPROVED", "SENT", "PORTAL_READY"].includes(a.status)
  ).length;

  function renderJobCard(job) {
    const existingApp = appByJobId[job.job_id];
    const isUrl = job.apply_target?.startsWith("http");
    const badge = formatSourceBadge(job.source_type);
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
            <span
              className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full shrink-0 ${
                job.source_group === "online"
                  ? "bg-sky-50 text-sky-700 border border-sky-200"
                  : "bg-amber-50 text-amber-800 border border-amber-200"
              }`}
            >
              {badge}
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
                  onClick={() => handleLaunchPortal(existingApp.application_id, job.apply_target)}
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
                isUrl ? "bg-sky-600 hover:bg-sky-700" : "bg-teal-600 hover:bg-teal-700"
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
  }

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

        {(!resumeUploaded || !resumeFileReady) && (
          <div className="mb-6 p-4 rounded-2xl bg-teal-50/80 border border-teal-200/80 flex flex-wrap items-center justify-between gap-4">
            <div className="text-sm text-teal-900">
              <strong>Step 1:</strong> Upload your PDF resume so the agent knows your real
              projects and attaches <code>Resume.pdf</code> to every outgoing email.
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
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
          <div className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-2xs">
            <div className="flex items-center justify-between text-slate-500 text-xs font-medium mb-2">
              <span>ONLINE / UPLOADED JOBS</span>
              <div className="h-7 w-7 rounded-lg bg-teal-50 flex items-center justify-center">
                <Briefcase className="h-4 w-4 text-teal-600" />
              </div>
            </div>
            <div className="text-2xl font-bold text-slate-800">
              {onlineJobs.length} <span className="text-xs font-normal text-slate-400">online</span>{" "}
              · {uploadedJobs.length}{" "}
              <span className="text-xs font-normal text-slate-400">uploaded</span>
            </div>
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
              <span>READY / SENT</span>
              <div className="h-7 w-7 rounded-lg bg-emerald-50 flex items-center justify-center">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              </div>
            </div>
            <div className="text-2xl font-bold text-emerald-600">{activeCount}</div>
          </div>
        </div>

        {/* Shared Student Eligibility Filter Bar */}
        <div className="flex flex-wrap items-center gap-3 mb-6 p-3 bg-white rounded-2xl border border-slate-200/80 shadow-2xs">
          <span className="text-xs font-semibold text-slate-500 px-1">FILTERS:</span>
          <select
            value={roleLevel}
            onChange={(e) => setRoleLevel(e.target.value)}
            className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 bg-slate-50 cursor-pointer"
          >
            <option value="internship">Internships Only</option>
            <option value="fresher">Fresher / Entry-Level</option>
            <option value="all">All Role Levels</option>
          </select>

          <select
            value={degreeTrack}
            onChange={(e) => setDegreeTrack(e.target.value)}
            className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 bg-slate-50 cursor-pointer"
          >
            <option value="btech">B.Tech / Undergraduate</option>
            <option value="mtech">M.Tech / Masters</option>
            <option value="phd">PhD / Doctoral</option>
            <option value="all">All Degrees</option>
          </select>

          <select
            value={gradYear}
            onChange={(e) => setGradYear(e.target.value)}
            className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 bg-slate-50 cursor-pointer"
          >
            <option value="">Any Batch / Season</option>
            <option value="2026">2026 Passing Batch</option>
            <option value="2027">2027 Passing Batch</option>
            <option value="2028">2028 Passing Batch</option>
            <option value="2029">2029 Passing Batch</option>
            <option value="Summer 2027">Summer 2027 Internship</option>
            <option value="Summer 2028">Summer 2028 Internship</option>
            <option value="Winter 2027">Winter 2027 Internship</option>
          </select>

          <div className="ml-auto flex items-center gap-2">
            {jobs.length > 0 && (
              <button
                onClick={handleClearJobs}
                disabled={loadingId === "clear-jobs"}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-medium cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" /> Clear All
              </button>
            )}
          </div>
        </div>

        {/* 4 Completely Separated Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 pb-4 mb-6">
          <div className="flex flex-wrap gap-2">
            {[
              { id: "online", label: `Online Search (${onlineJobs.length})`, icon: Globe },
              {
                id: "uploaded",
                label: `Uploaded Sheets & JDs (${uploadedJobs.length})`,
                icon: FileSpreadsheet,
              },
              { id: "applications", label: `Applications (${applications.length})`, icon: Send },
              {
                id: "resume",
                label: resumeUploaded && resumeFileReady ? "My Resume ✓" : "My Resume",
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

          {(activeTab === "online" || activeTab === "uploaded") && unappliedVisible.length > 0 && (
            <button
              onClick={() => runAgentOnJobs(unappliedVisible)}
              disabled={loadingId === "autopilot-batch"}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium cursor-pointer"
            >
              {loadingId === "autopilot-batch" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Zap className="h-3.5 w-3.5" />
              )}
              Apply to All {activeTab === "online" ? "Online" : "Uploaded"} ({unappliedVisible.length})
            </button>
          )}
        </div>

        {/* ---------------- TAB 1: ONLINE SEARCH & RESULTS ONLY ---------------- */}
        {activeTab === "online" && (
          <div className="space-y-6">
            <div className="p-4 bg-white rounded-2xl border border-slate-200/80 shadow-2xs flex flex-wrap items-center gap-3">
              <input
                type="text"
                value={discoverQuery}
                onChange={(e) => setDiscoverQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleDiscoverJobs()}
                placeholder="Optional keyword (e.g. AI, Python, FastAPI, Backend)..."
                className="flex-1 min-w-[220px] px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50/70 text-xs text-slate-800 focus:bg-white focus:outline-none focus:border-teal-500"
              />

              <button
                onClick={handleDiscoverJobs}
                disabled={discovering || Boolean(loadingId)}
                className="flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold disabled:opacity-60 cursor-pointer"
              >
                {discovering ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Searching LinkedIn, Carrerlift & ATS...
                  </>
                ) : (
                  <>
                    <Search className="h-3.5 w-3.5" />
                    Search Online for My Resume
                  </>
                )}
              </button>
            </div>

            {onlineJobs.length === 0 ? (
              <div className="text-center py-16 bg-white/70 border border-dashed border-slate-300 rounded-2xl">
                <Globe className="h-8 w-8 text-slate-400 mx-auto mb-3" />
                <p className="text-sm text-slate-600 font-medium mb-1">
                  No online search results yet
                </p>
                <p className="text-xs text-slate-500">
                  Click <strong>Search Online for My Resume</strong> above to fetch B.Tech{" "}
                  {roleLevel} openings from LinkedIn, Carrerlift, Ashby, Greenhouse, Lever & Remote boards.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {onlineJobs.map(renderJobCard)}
              </div>
            )}
          </div>
        )}

        {/* ---------------- TAB 2: UPLOADED SHEETS, PDFs & PASTED JDs ONLY ---------------- */}
        {activeTab === "uploaded" && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-white border border-slate-200/80 rounded-2xl p-6 space-y-4 shadow-2xs">
                <div>
                  <h2 className="text-base font-semibold text-slate-800">
                    Bulk Upload Hiring PDF / Excel / CSV
                  </h2>
                  <p className="text-xs text-slate-500 mt-1">
                    Extracts every row & embedded Apply URL in parallel (~5s for multi-page PDFs)
                    using your active Degree/Batch filters above.
                  </p>
                </div>

                <label
                  className={`flex flex-col items-center justify-center border-2 border-dashed border-slate-200 hover:border-teal-400 rounded-2xl p-8 transition bg-slate-50/60 hover:bg-teal-50/30 ${
                    loadingId === "ingest-file" ? "pointer-events-none opacity-70" : "cursor-pointer"
                  }`}
                >
                  {loadingId === "ingest-file" ? (
                    <Loader2 className="h-7 w-7 text-teal-600 animate-spin mb-2" />
                  ) : (
                    <Upload className="h-7 w-7 text-teal-600 mb-2" />
                  )}
                  <span className="text-sm font-medium text-slate-700">
                    {loadingId === "ingest-file"
                      ? "Extracting pages & links in parallel..."
                      : "Choose PDF, Excel, or CSV File"}
                  </span>
                  <span className="text-xs text-slate-400 mt-1">Supports .pdf, .xlsx, .xls, .csv</span>
                  <input
                    type="file"
                    accept=".pdf,.xlsx,.xls,.csv"
                    disabled={loadingId === "ingest-file"}
                    onChange={handleIngestFile}
                    className="hidden"
                  />
                </label>
              </div>

              <form
                onSubmit={handleIngestText}
                className="bg-white border border-slate-200/80 rounded-2xl p-6 space-y-3 shadow-2xs"
              >
                <h2 className="text-base font-semibold text-slate-800">
                  Paste Single JD (or Test Email Outreach)
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    required
                    placeholder="Company (e.g. Test Startup)"
                    value={company}
                    onChange={(e) => setCompany(e.target.value)}
                    className="rounded-xl bg-slate-50/70 border border-slate-200 px-3 py-2 text-xs"
                  />
                  <input
                    required
                    placeholder="Role (e.g. AI Intern)"
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    className="rounded-xl bg-slate-50/70 border border-slate-200 px-3 py-2 text-xs"
                  />
                </div>
                <input
                  placeholder="HR Email (hr@company.com) or Portal Link (https://...)"
                  value={applyTarget}
                  onChange={(e) => setApplyTarget(e.target.value)}
                  className="w-full rounded-xl bg-slate-50/70 border border-slate-200 px-3 py-2 text-xs"
                />
                <textarea
                  required
                  rows={3}
                  placeholder="Paste the job description here..."
                  value={rawJd}
                  onChange={(e) => setRawJd(e.target.value)}
                  className="w-full rounded-xl bg-slate-50/70 border border-slate-200 p-2.5 text-xs"
                />
                <button
                  type="submit"
                  disabled={loadingId === "ingest-text"}
                  className="w-full py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {loadingId === "ingest-text" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" />
                  )}
                  {autopilot ? "Save & Auto-Apply" : "Save Job"}
                </button>
              </form>
            </div>

            {uploadedJobs.length > 0 && (
              <div className="space-y-3">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Imported From Your Files ({uploadedJobs.length})
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {uploadedJobs.map(renderJobCard)}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ---------------- TAB 3: APPLICATIONS TRACKER ---------------- */}
        {activeTab === "applications" && (
          <div className="bg-white border border-slate-200/80 rounded-2xl overflow-hidden shadow-2xs">
            {applications.length === 0 ? (
              <div className="text-center py-16">
                <p className="text-sm text-slate-500">
                  No applications yet. Apply from <strong>Online Search</strong> or{" "}
                  <strong>Uploaded Sheets</strong>.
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
                              ? "QUEUED FOR WORKER.PY"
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
                            <span className="text-xs text-slate-400">
                              {app.status === "SENT" ? "Delivered" : "Run worker.py"}
                            </span>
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

        {/* ---------------- TAB 4: MY RESUME ---------------- */}
        {activeTab === "resume" && (
          <div className="max-w-xl mx-auto bg-white border border-slate-200/80 rounded-2xl p-8 space-y-5 shadow-2xs">
            <div>
              <h2 className="text-lg font-semibold text-slate-800">Your Resume Profile</h2>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Upload your resume PDF once. Both Online Search, Uploaded Sheet matching, and
                outgoing Gmail attachments automatically use your latest uploaded PDF.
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
                  ? "Processing & saving your resume..."
                  : resumeUploaded
                  ? "Replace Resume PDF (Overwrites Old)"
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
              <div className="p-4 rounded-xl bg-emerald-50/80 border border-emerald-200 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
                  <div>
                    <div className="text-xs font-semibold text-emerald-800">
                      {resumeFileReady
                        ? "Resume Active & Attached to Outreach"
                        : "Re-upload PDF to Save Attachment on Disk"}
                    </div>
                    {resumeFileName && (
                      <div className="text-[11px] text-emerald-700">{resumeFileName}</div>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {resumeFileReady && (
                    <button
                      type="button"
                      onClick={handlePreviewResumePdf}
                      className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-teal-400 text-xs font-medium text-teal-700 cursor-pointer"
                    >
                      Preview PDF ↗
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleDeleteResume}
                    disabled={loadingId === "delete-resume"}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-medium cursor-pointer"
                  >
                    {loadingId === "delete-resume" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                    Delete Resume
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      {/* Review Modal */}
      {reviewItem && (
        <div className="fixed inset-0 bg-slate-900/30 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-xl">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="font-semibold text-lg text-slate-800">Review Outreach Draft</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {reviewItem.company} — {reviewItem.role}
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

              {/* Visual Attachment Verification Card */}
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <FileText
                    className={`h-5 w-5 shrink-0 ${
                      resumeFileReady ? "text-teal-600" : "text-rose-500"
                    }`}
                  />
                  <div>
                    <div className="text-xs font-semibold text-slate-800">
                      {resumeFileReady
                        ? `Attached: ${resumeFileName || "Resume.pdf"}`
                        : "Missing Resume PDF on Server!"}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {resumeFileReady
                        ? "Verified on disk — will attach to this Gmail message"
                        : "Upload your resume PDF in My Resume before approving"}
                    </div>
                  </div>
                </div>
                {resumeFileReady ? (
                  <button
                    type="button"
                    onClick={handlePreviewResumePdf}
                    className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-teal-400 text-xs font-medium text-teal-700 cursor-pointer shrink-0"
                  >
                    Preview PDF ↗
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setReviewItem(null);
                      setActiveTab("resume");
                    }}
                    className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium cursor-pointer shrink-0"
                  >
                    Upload PDF
                  </button>
                )}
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