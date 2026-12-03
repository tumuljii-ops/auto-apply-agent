import { useEffect, useRef, useState } from "react";
import {
  Briefcase,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Filter,
  Globe,
  HelpCircle,
  Loader2,
  LogOut,
  Mail,
  Play,
  Plus,
  Search,
  Send,
  Sparkles,
  Square,
  Trash2,
  Upload,
  X,
  XCircle,
  Zap,
} from "lucide-react";

const API_BASE = (import.meta.env.VITE_API_URL || "http://localhost:8000").replace(/\/$/, "");
const GITHUB_URL = "https://github.com/tumuljii-ops";

const ROLE_SYNONYMS = {
  internship: [
    "intern",
    "internship",
    "trainee",
    "apprentice",
    "summer",
    "winter",
    "co-op",
    "coop",
    "stipend",
    "student",
  ],
  fresher: [
    "fresher",
    "entry",
    "junior",
    "jr",
    "graduate",
    "new grad",
    "sde 1",
    "sde-1",
    "sde i",
    "engineer i",
    "level 1",
    "associate",
    "get",
    "0-1",
    "0-2",
  ],
  experienced: [
    "senior",
    "sr",
    "sde 2",
    "sde-2",
    "sde ii",
    "sde 3",
    "lead",
    "staff",
    "principal",
    "architect",
    "manager",
    "ii",
    "iii",
    "2+",
    "3+",
    "4+",
    "5+",
  ],
};

const LOCATION_KEYWORDS = {
  india: [
    "india",
    "bengaluru",
    "bangalore",
    "hyderabad",
    "pune",
    "gurgaon",
    "gurugram",
    "delhi",
    "new delhi",
    "ncr",
    "noida",
    "mumbai",
    "chennai",
    "kolkata",
    "ahmedabad",
    "jaipur",
    "indore",
    "chandigarh",
    "kochi",
    "thiruvananthapuram",
    "coimbatore",
  ],
  ncr: ["gurgaon", "gurugram", "delhi", "new delhi", "ncr", "noida", "greater noida", "faridabad"],
  south_west_hubs: ["bengaluru", "bangalore", "hyderabad", "pune", "mumbai", "chennai"],
  remote: ["remote", "work from home", "wfh", "anywhere", "distributed", "virtual"],
  international: [
    "us government",
    "u.s.",
    "usa",
    "united states",
    "san francisco",
    "new york",
    "seattle",
    "austin",
    "boston",
    "washington, dc",
    "california",
    "uk",
    "united kingdom",
    "london",
    "germany",
    "berlin",
    "europe",
    "singapore",
    "dubai",
    "uae",
    "canada",
    "toronto",
    "australia",
    "japan",
    "palantir",
  ],
};

function matchesLocationAndMode(job, locFilter, modeFilter) {
  const haystack = `${job.company || ""} ${job.role || ""} ${job.location || ""} ${
    job.summary || ""
  } ${(job.required_skills || []).join(" ")}`.toLowerCase();

  if (modeFilter === "remote") {
    const isRemote = LOCATION_KEYWORDS.remote.some((kw) => haystack.includes(kw));
    if (!isRemote) return false;
  } else if (modeFilter === "onsite") {
    const isPureRemote =
      LOCATION_KEYWORDS.remote.some((kw) => haystack.includes(kw)) &&
      !/\b(hybrid|on-site|onsite|in-office)\b/.test(haystack);
    if (isPureRemote) return false;
  }

  if (!locFilter || locFilter === "all") return true;

  if (locFilter === "remote") {
    return LOCATION_KEYWORDS.remote.some((kw) => haystack.includes(kw));
  }

  if (locFilter === "international") {
    const mentionsIntl =
      LOCATION_KEYWORDS.international.some((kw) => haystack.includes(kw)) ||
      /\b(us|uk|eu)\b/.test(haystack);
    const mentionsIndia = LOCATION_KEYWORDS.india.some((kw) => haystack.includes(kw));
    return mentionsIntl && !mentionsIndia;
  }

  if (locFilter === "india") {
    const mentionsIndia = LOCATION_KEYWORDS.india.some((kw) => haystack.includes(kw));
    const mentionsIntl =
      LOCATION_KEYWORDS.international.some((kw) => haystack.includes(kw)) ||
      /\b(us|uk|eu)\b/.test(haystack);
    return mentionsIndia && !mentionsIntl;
  }

  const hubKeywords = LOCATION_KEYWORDS[locFilter] || [locFilter.toLowerCase()];
  return hubKeywords.some((kw) => haystack.includes(kw));
}

function matchesSemanticJobFilter(
  job,
  levelFilter,
  yearFilter,
  keywordText,
  locFilter = "all",
  modeFilter = "all"
) {
  const haystack = `${job.company || ""} ${job.role || ""} ${(job.required_skills || []).join(
    " "
  )}`.toLowerCase();

  if (levelFilter && levelFilter !== "all") {
    const synonyms = ROLE_SYNONYMS[levelFilter] || [levelFilter.toLowerCase()];
    const hasMatch = synonyms.some((syn) => haystack.includes(syn));
    const isSeniorTitle =
      /\b(senior|sr\.?|lead|principal|staff|director|vp|vice president|head of|manager|architect)\b/i.test(
        job.role || ""
      );
    if (levelFilter === "internship" && !hasMatch) return false;
    if (levelFilter === "fresher" && isSeniorTitle && !hasMatch) return false;
    if (levelFilter === "experienced" && !hasMatch) return false;
  }

  if (yearFilter) {
    const cleanYear = yearFilter.replace(/[^0-9]/g, "");
    if (cleanYear) {
      const otherYears = ["2024", "2025", "2026", "2027", "2028", "2029", "2030"].filter(
        (y) => y !== cleanYear
      );
      const mentionsOtherYearOnly =
        otherYears.some((oy) => haystack.includes(oy)) && !haystack.includes(cleanYear);
      if (mentionsOtherYearOnly) return false;
    }
  }

  if (!matchesLocationAndMode(job, locFilter, modeFilter)) return false;

  const rawKeywords = (keywordText || "")
    .split(",")
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean);
  if (rawKeywords.length > 0) {
    const anyKeywordMatched = rawKeywords.some((kw) => haystack.includes(kw));
    if (!anyKeywordMatched) return false;
  }

  return true;
}

function formatSourceBadge(sourceType) {
  const s = (sourceType || "").toLowerCase();
  if (s.startsWith("online:")) return s.replace("online:", "").toUpperCase();
  if (s === "uploaded:pdf") return "PDF SHEET";
  if (s === "uploaded:excel") return "EXCEL / CSV";
  if (s === "uploaded:manual") return "PASTED JD";
  return "UPLOADED";
}

function buildFallbackPitch(companyName, roleTitle, userEmail) {
  const displayName = userEmail?.includes("@")
    ? userEmail
        .split("@")[0]
        .replace(/[._-]+/g, " ")
        .replace(/\b\w/g, (c) => c.toUpperCase())
    : "Candidate";

  return `Hi ${companyName} Hiring Team,\n\nI am writing to express my strong interest in the ${roleTitle} role at ${companyName}. With hands-on experience building full-stack and AI-driven applications, I would love the opportunity to contribute to your engineering team.\n\nPlease find my resume attached for your review. Thank you for your time and consideration.\n\nBest regards,\n${displayName}`;
}

function ensurePitchBody(rawBody, companyName, roleTitle, userEmail) {
  const clean = (rawBody || "").trim();
  const base = clean || buildFallbackPitch(companyName, roleTitle, userEmail);
  if (base.toLowerCase().includes("github.com")) return base;
  return `${base}\n\nGitHub: ${GITHUB_URL}`;
}

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem("aa_token") || "");
  const [user, setUser] = useState(null);
  const [authMode, setAuthMode] = useState("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const [showSetupGuide, setShowSetupGuide] = useState(
    () => localStorage.getItem("aa_hide_guide") !== "true"
  );

  const [roleLevel, setRoleLevel] = useState("internship");
  const [degreeTrack, setDegreeTrack] = useState("btech");
  const [gradYear, setGradYear] = useState("");
  const [locationFilter, setLocationFilter] = useState("india");
  const [workMode, setWorkMode] = useState("all");
  const [discoverQuery, setDiscoverQuery] = useState("");
  const [discovering, setDiscovering] = useState(false);

  const [uploadRoleLevel, setUploadRoleLevel] = useState("all");
  const [uploadGradYear, setUploadGradYear] = useState("");
  const [uploadLocation, setUploadLocation] = useState("all");
  const [uploadKeywords, setUploadKeywords] = useState("");

  const [activeTab, setActiveTab] = useState("online");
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
  const [resumeFileReady, setResumeFileReady] = useState(false);

  const [reviewItem, setReviewItem] = useState(null);
  const [editSubject, setEditSubject] = useState("");
  const [editBody, setEditBody] = useState("");

  const [loadingId, setLoadingId] = useState(null);
  const [batchProgress, setBatchProgress] = useState(null);
  const [stoppingBatch, setStoppingBatch] = useState(false);
  const stopBatchRef = useRef(false);
  const [banner, setBanner] = useState(null);

  const notify = (type, message) => {
    setBanner({ type, message });
    setTimeout(() => setBanner(null), 7000);
  };

  const toggleSetupGuide = (visible) => {
    setShowSetupGuide(visible);
    if (!visible) {
      localStorage.setItem("aa_hide_guide", "true");
    } else {
      localStorage.removeItem("aa_hide_guide");
    }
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
      limit: "300",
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
        "Upload your PDF resume in 'My Resume' first so outgoing emails attach Resume.pdf!"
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

  function resolveSearchLocationParam() {
    if (locationFilter === "remote" || workMode === "remote") return "Remote";
    if (locationFilter === "ncr") return "Gurgaon OR Noida OR Delhi";
    if (locationFilter === "south_west_hubs") return "Bengaluru OR Hyderabad OR Pune";
    if (locationFilter === "international") return "Remote OR United States OR Europe OR Singapore";
    if (locationFilter === "all") return "";
    return "India";
  }

  async function handleDiscoverJobs() {
    if (discovering || loadingId) return;
    setDiscovering(true);
    try {
      const extraModeTerm =
        workMode === "remote" && locationFilter !== "remote" ? "remote" : "";
      const combinedQuery = [discoverQuery.trim(), extraModeTerm].filter(Boolean).join(" ");

      const data = await apiFetch("/jobs/discover", {
        method: "POST",
        body: JSON.stringify({
          role_level: roleLevel,
          degree_track: degreeTrack,
          grad_year: gradYear,
          custom_query: combinedQuery || null,
          location: resolveSearchLocationParam() || "India",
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
    try {
      const res = await apiFetch(`/applications/${applicationId}/launch-portal`, {
        method: "POST",
      });
      if (res.launched) {
        notify(
          "success",
          "Chrome opened with Auto-Apply AI helper & Resume.pdf attached! Verify fields and click Submit."
        );
      } else {
        window.open(applyUrl, "_blank", "noopener,noreferrer");
        notify("success", "Opened application portal in new tab — extension will auto-fill!");
      }
    } catch {
      window.open(applyUrl, "_blank", "noopener,noreferrer");
      notify("success", "Opened application portal in new tab — extension will auto-fill!");
    } finally {
      setLoadingId(null);
    }
  }

  function handleRunPortalQueue(portalApps) {
    if (!portalApps.length) return;
    notify(
      "success",
      `Click the Auto-Apply AI extension icon in your Chrome toolbar → '2. Open Next 5 Portals (Background)' to open and auto-fill ${Math.min(
        5,
        portalApps.length
      )} tabs quietly without pop-up blocks!`
    );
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
        localStorage.removeItem("aa_hide_guide");
        setShowSetupGuide(true);
      }
      const res = await apiFetch("/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      localStorage.setItem("aa_token", res.access_token);
      setToken(res.access_token);
      notify("success", "Welcome! Follow the 3-step guide below to start auto-applying.");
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

  function handleStopBatch() {
    stopBatchRef.current = true;
    setStoppingBatch(true);
  }

  async function runAgentOnJobs(targetJobs) {
    const actionable = targetJobs.filter((j) => Boolean(j.apply_target));
    if (!actionable.length) {
      notify("error", "No jobs with apply links or emails found in this filtered list.");
      return;
    }

    const hasEmailJobs = actionable.some((j) => !j.apply_target.startsWith("http"));
    if (autopilot && hasEmailJobs && !ensureResumeReadyForAutopilot()) return;

    stopBatchRef.current = false;
    setStoppingBatch(false);
    setLoadingId("autopilot-batch");
    setBatchProgress({
      done: 0,
      total: actionable.length,
      label: "Processing & moving jobs to Applied & Ready",
    });

    let doneCount = 0;
    let emailSentCount = 0;
    let portalReadyCount = 0;
    const nextCache = { ...draftCache };
    const CONCURRENCY = 5;

    for (let i = 0; i < actionable.length; i += CONCURRENCY) {
      if (stopBatchRef.current) break;

      const chunk = actionable.slice(i, i + CONCURRENCY);
      await Promise.all(
        chunk.map(async (job) => {
          if (stopBatchRef.current) return;
          try {
            const started = await apiFetch("/applications/start", {
              method: "POST",
              body: JSON.stringify({ job_id: job.job_id }),
            });
            if (started.draft) {
              nextCache[started.application_id] = started.draft;
            }

            if (started.target_type === "portal" || started.status === "PORTAL_READY") {
              portalReadyCount += 1;
            } else if (autopilot) {
              const dec = await apiFetch(`/applications/${started.application_id}/decision`, {
                method: "POST",
                body: JSON.stringify({
                  approved: true,
                  edited_subject:
                    started.draft?.email_subject ||
                    `Application: ${job.role} — ${job.company}`,
                  edited_body: ensurePitchBody(
                    started.draft?.email_body,
                    job.company,
                    job.role,
                    user?.email
                  ),
                  user_email: user?.email || null,
                }),
              });
              if (dec.target_type === "email") emailSentCount += 1;
              else portalReadyCount += 1;
            }
            doneCount += 1;
          } catch {
            // Skip individual failures
          }
        })
      );

      setBatchProgress({
        done: Math.min(i + CONCURRENCY, actionable.length),
        total: actionable.length,
        label: "Processing & moving jobs to Applied & Ready",
      });
      saveDraftCache(nextCache);
      await refreshData();
    }

    const wasStopped = stopBatchRef.current;
    stopBatchRef.current = false;
    setStoppingBatch(false);
    setBatchProgress(null);
    setLoadingId(null);

    if (doneCount > 0) {
      notify(
        "success",
        `${wasStopped ? "Stopped early! " : ""}Processed ${doneCount} job(s): ${emailSentCount} email(s) dispatched (BCC to ${
          user?.email || "your Gmail"
        }) + ${portalReadyCount} portal link(s) queued! Open your Chrome extension → '2. Open Next 5 Portals (Background)'.`
      );
      setActiveTab("applications");
    } else if (wasStopped) {
      notify("success", "Batch apply stopped.");
    }
  }

  async function handleIngestText(e) {
    e.preventDefault();
    setLoadingId("ingest-text");
    try {
      const cleanCompany = company.trim() || "Unknown";
      const cleanRole = role.trim() || "Software / AI Intern";
      const fallbackJd = `Role: ${cleanRole} at ${cleanCompany}. Focus on the candidate's core projects and technical skills from their resume relevant to ${cleanRole}.`;

      const res = await apiFetch("/jobs/ingest/text", {
        method: "POST",
        body: JSON.stringify({
          company: cleanCompany,
          role: cleanRole,
          apply_target: applyTarget.trim() || null,
          raw_jd: rawJd.trim() || fallbackJd,
        }),
      });
      setCompany("");
      setRole("");
      setApplyTarget("");
      setRawJd("");
      await refreshData();
      setActiveTab("uploaded");
      if (autopilot && res.apply_target) {
        await handleSingleJobAction(res);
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
        role_level: uploadRoleLevel,
        degree_track: "all",
        grad_year: uploadGradYear,
        custom_keywords: uploadKeywords.trim(),
      });
      const res = await apiFetch(`/jobs/ingest/file?${q.toString()}`, {
        method: "POST",
        body: form,
      });
      await refreshData();
      setActiveTab("uploaded");
      notify(
        res.total_processed > 0 ? "success" : "error",
        res.total_processed > 0
          ? `Extracted ${res.total_processed} matching role(s) from ${file.name}!`
          : `0 new roles matched your filters from ${file.name} (reset filters to All or click Clear All if re-uploading).`
      );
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
        "Latest resume saved permanently! Now click '1. Sync Profile & Resume.pdf' in your Chrome extension."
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
    const isPortal = job.apply_target?.startsWith("http");
    if (!isPortal && autopilot && !ensureResumeReadyForAutopilot()) return;

    setLoadingId(job.job_id);
    try {
      const res = await apiFetch("/applications/start", {
        method: "POST",
        body: JSON.stringify({ job_id: job.job_id }),
      });

      if (isPortal || res.target_type === "portal" || res.status === "PORTAL_READY") {
        await refreshData();
        await handleLaunchPortal(res.application_id, res.apply_target || job.apply_target);
        return;
      }

      if (res.draft) {
        const nextCache = { ...draftCache, [res.application_id]: res.draft };
        saveDraftCache(nextCache);
      }

      if (autopilot) {
        const dec = await apiFetch(`/applications/${res.application_id}/decision`, {
          method: "POST",
          body: JSON.stringify({
            approved: true,
            edited_subject:
              res.draft?.email_subject || `Application: ${job.role} — ${job.company}`,
            edited_body: ensurePitchBody(
              res.draft?.email_body,
              job.company,
              job.role,
              user?.email
            ),
            user_email: user?.email || null,
          }),
        });
        await refreshData();
        notify(
          dec.final_status === "FAILED" ? "error" : "success",
          dec.delivery_message ||
            `Email sent for ${job.company} (BCC copy sent to ${user?.email || "your Gmail"})!`
        );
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
    setEditBody(ensurePitchBody(draft.email_body, companyName, roleTitle, user?.email));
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
          edited_body: ensurePitchBody(
            editBody,
            reviewItem.company,
            reviewItem.role,
            user?.email
          ),
          user_email: user?.email || null,
        }),
      });
      setReviewItem(null);
      await refreshData();
      if (!approved) {
        notify("success", "Draft skipped.");
      } else if (res.target_type === "portal" && res.apply_target) {
        await handleLaunchPortal(res.application_id, res.apply_target);
      } else {
        notify(
          res.final_status === "FAILED" ? "error" : "success",
          res.delivery_message ||
            `Email sent with Resume.pdf (BCC copy sent to ${user?.email || "your Gmail"})!`
        );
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

  const appByJobId = Object.fromEntries(applications.map((a) => [a.job_id, a]));
  const rawOnlineJobs = jobs.filter((j) => j.source_group === "online" && !appByJobId[j.job_id]);
  const onlineJobs = rawOnlineJobs.filter((j) =>
    matchesLocationAndMode(j, locationFilter, workMode)
  );

  const rawUploadedJobs = jobs.filter((j) => j.source_group !== "online" && !appByJobId[j.job_id]);
  const uploadedJobs = rawUploadedJobs.filter((j) =>
    matchesSemanticJobFilter(
      j,
      uploadRoleLevel,
      uploadGradYear,
      uploadKeywords,
      uploadLocation,
      "all"
    )
  );

  const visibleJobs = activeTab === "online" ? onlineJobs : uploadedJobs;
  const unappliedVisible = visibleJobs.filter((j) => Boolean(j.apply_target));
  const pendingCount = applications.filter((a) => a.status === "PENDING_APPROVAL").length;
  const activeCount = applications.filter((a) =>
    ["APPROVED", "SENT", "PORTAL_READY"].includes(a.status)
  ).length;
  const portalReadyApps = applications.filter(
    (a) => a.status === "PORTAL_READY" && a.apply_target?.startsWith("http")
  );

  function renderJobCard(job) {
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
          {!job.apply_target ? (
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
                  {isUrl ? "Opening Portal..." : "Agent Working..."}
                </>
              ) : isUrl ? (
                <>
                  <ExternalLink className="h-3.5 w-3.5" />
                  Open & Auto-Fill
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

          <div className="flex items-center gap-2">
            {!showSetupGuide && (
              <button
                onClick={() => toggleSetupGuide(true)}
                className="flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-full border bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100 transition cursor-pointer"
              >
                <HelpCircle className="h-3.5 w-3.5" /> Setup Guide
              </button>
            )}

            <a
              href="/extension.zip"
              download="auto-apply-extension.zip"
              className="flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-full border bg-sky-50 text-sky-700 border-sky-200 hover:bg-sky-100 transition cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" /> Download Extension
            </a>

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

        {/* First-Time Onboarding & Chrome Extension Setup Card */}
        {showSetupGuide && (
          <div className="mb-6 bg-white border border-sky-200/90 rounded-2xl p-6 shadow-xs">
            <div className="flex items-start justify-between gap-4 mb-4">
              <div>
                <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-sky-700 bg-sky-50 border border-sky-200 px-2.5 py-0.5 rounded-full mb-2">
                  Quick Start Guide (One-Time Setup)
                </div>
                <h2 className="text-base font-semibold text-slate-800">
                  How to Set Up & Auto-Apply Across Emails + External Portals
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Recruiter emails send automatically in the background. External job portals use our
                  Chrome Extension so you never hit pop-up blockers or re-type forms.
                </p>
              </div>
              <button
                onClick={() => toggleSetupGuide(false)}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200/70 cursor-pointer shrink-0"
              >
                <X className="h-3.5 w-3.5" /> Hide Guide
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* Step 1 */}
              <div className="p-4 rounded-xl bg-slate-50/90 border border-slate-200/80 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-bold text-teal-700">STEP 1 · UPLOAD RESUME</span>
                    {resumeUploaded && resumeFileReady && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                        DONE ✓
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed mb-3">
                    Upload your <strong>.pdf</strong> resume once in <strong>My Resume</strong>. It is
                    saved permanently and attached to every outgoing email & portal form.
                  </p>
                </div>
                <button
                  onClick={() => setActiveTab("resume")}
                  className="w-full py-2 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold cursor-pointer"
                >
                  {resumeUploaded && resumeFileReady ? "View / Replace Resume" : "Go to My Resume →"}
                </button>
              </div>

              {/* Step 2 */}
              <div className="p-4 rounded-xl bg-slate-50/90 border border-slate-200/80 flex flex-col justify-between">
                <div>
                  <div className="text-xs font-bold text-sky-700 mb-1.5">
                    STEP 2 · INSTALL CHROME EXTENSION
                  </div>
                  <ol className="text-xs text-slate-600 space-y-1 list-decimal list-inside leading-relaxed mb-3">
                    <li>Download & unzip <strong>extension.zip</strong>.</li>
                    <li>
                      Open <code>chrome://extensions</code> → enable <strong>Developer mode</strong>{" "}
                      (top-right).
                    </li>
                    <li>
                      Click <strong>Load unpacked</strong> → select the unzipped folder.
                    </li>
                  </ol>
                </div>
                <a
                  href="/extension.zip"
                  download="auto-apply-extension.zip"
                  className="w-full py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" /> Download extension.zip
                </a>
              </div>

              {/* Step 3 */}
              <div className="p-4 rounded-xl bg-slate-50/90 border border-slate-200/80 flex flex-col justify-between">
                <div>
                  <div className="text-xs font-bold text-indigo-700 mb-1.5">
                    STEP 3 · SYNC & OPEN 5 PORTALS AT ONCE
                  </div>
                  <ol className="text-xs text-slate-600 space-y-1 list-decimal list-inside leading-relaxed mb-3">
                    <li>
                      Pin the extension icon, enter your login email/password, and click{" "}
                      <strong>1. Sync Profile & Resume.pdf</strong>.
                    </li>
                    <li>
                      Click <strong>Apply to All</strong> on any jobs here, then click{" "}
                      <strong>2. Open Next 5 Portals (Background)</strong> in the extension.
                    </li>
                  </ol>
                </div>
                <div className="text-[11px] font-medium text-slate-500 bg-white border border-slate-200 rounded-lg px-3 py-2 text-center">
                  Opens 5 tabs quietly in background & auto-fills!
                </div>
              </div>
            </div>
          </div>
        )}

        {batchProgress && (
          <div className="mb-6 p-4 rounded-2xl bg-sky-50 border border-sky-200 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3 text-sm text-sky-900">
              <Loader2 className="h-4 w-4 animate-spin text-sky-600 shrink-0" />
              <span>
                <strong>
                  {batchProgress.label}: {batchProgress.done} / {batchProgress.total}
                </strong>{" "}
                — {stoppingBatch ? "stopping after current chunk..." : "live progress updating automatically..."}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <div className="w-36 h-2 bg-sky-200 rounded-full overflow-hidden">
                <div
                  className="h-full bg-sky-600 transition-all"
                  style={{ width: `${Math.round((batchProgress.done / batchProgress.total) * 100)}%` }}
                />
              </div>
              <button
                type="button"
                onClick={handleStopBatch}
                disabled={stoppingBatch}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer shrink-0"
              >
                <Square className="h-3 w-3 fill-current" />
                {stoppingBatch ? "Stopping..." : "Stop Applying"}
              </button>
            </div>
          </div>
        )}

        {(!resumeUploaded || !resumeFileReady) && !showSetupGuide && (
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

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
          <div className="bg-white border border-slate-200/80 rounded-2xl p-5 shadow-2xs">
            <div className="flex items-center justify-between text-slate-500 text-xs font-medium mb-2">
              <span>NEW UNAPPLIED JOBS</span>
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
              <span>APPLIED & READY</span>
              <div className="h-7 w-7 rounded-lg bg-emerald-50 flex items-center justify-center">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              </div>
            </div>
            <div className="text-2xl font-bold text-emerald-600">{activeCount}</div>
          </div>
        </div>

        {activeTab === "online" && (
          <div className="flex flex-wrap items-center gap-2.5 mb-6 p-3 bg-white rounded-2xl border border-slate-200/80 shadow-2xs">
            <span className="text-xs font-semibold text-slate-500 px-1">ONLINE FILTERS:</span>

            <select
              value={locationFilter}
              onChange={(e) => setLocationFilter(e.target.value)}
              className="px-3 py-1.5 rounded-xl border border-teal-200 text-xs font-semibold text-teal-800 bg-teal-50/70 cursor-pointer"
            >
              <option value="india">India (All Cities)</option>
              <option value="remote">Global Remote (Anywhere)</option>
              <option value="south_west_hubs">Bengaluru / Hyd / Pune</option>
              <option value="ncr">Delhi NCR (Gurgaon / Noida)</option>
              <option value="international">Outside India (US / EU / SG)</option>
              <option value="all">All Locations</option>
            </select>

            <select
              value={workMode}
              onChange={(e) => setWorkMode(e.target.value)}
              className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 bg-slate-50 cursor-pointer"
            >
              <option value="all">All Work Modes</option>
              <option value="remote">Remote / WFH Only</option>
              <option value="onsite">On-Site / Hybrid</option>
            </select>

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
              {(jobs.length > 0 || applications.length > 0) && (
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
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 pb-4 mb-6">
          <div className="flex flex-wrap gap-2">
            {[
              { id: "online", label: `Online Search (${onlineJobs.length})`, icon: Globe },
              {
                id: "uploaded",
                label: `Uploaded Sheets & JDs (${uploadedJobs.length})`,
                icon: FileSpreadsheet,
              },
              { id: "applications", label: `Applied & Ready (${applications.length})`, icon: Send },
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

          <div className="flex items-center gap-2">
            {(activeTab === "online" || activeTab === "uploaded") && unappliedVisible.length > 0 && (
              <>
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
                  {batchProgress
                    ? `Processing ${batchProgress.done}/${batchProgress.total}...`
                    : `Apply to All ${activeTab === "online" ? "Online" : "Uploaded"} (${unappliedVisible.length})`}
                </button>

                {loadingId === "autopilot-batch" && (
                  <button
                    type="button"
                    onClick={handleStopBatch}
                    disabled={stoppingBatch}
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
                  >
                    <Square className="h-3 w-3 fill-current" />
                    {stoppingBatch ? "Stopping..." : "Stop"}
                  </button>
                )}
              </>
            )}

            {activeTab === "applications" && portalReadyApps.length > 0 && (
              <button
                onClick={() => handleRunPortalQueue(portalReadyApps)}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold cursor-pointer"
              >
                <Play className="h-3.5 w-3.5" /> How to Auto-Fill {portalReadyApps.length} Portals
              </button>
            )}

            {activeTab !== "online" && (jobs.length > 0 || applications.length > 0) && (
              <button
                onClick={handleClearJobs}
                disabled={loadingId === "clear-jobs"}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-medium cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" /> Clear All
              </button>
            )}
          </div>
        </div>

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
                    Searching LinkedIn, Careerlift & ATS...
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
                  No new unapplied online jobs match your current location/filter
                </p>
                <p className="text-xs text-slate-500">
                  Try switching Location to <strong>All Locations</strong> or click{" "}
                  <strong>Search Online for My Resume</strong> to discover fresh roles.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {onlineJobs.map(renderJobCard)}
              </div>
            )}
          </div>
        )}

        {activeTab === "uploaded" && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-white border border-slate-200/80 rounded-2xl p-6 space-y-4 shadow-2xs">
                <div>
                  <h2 className="text-base font-semibold text-slate-800">
                    Bulk Upload Any Hiring PDF / Excel / CSV
                  </h2>
                  <p className="text-xs text-slate-500 mt-1">
                    Works with any column layout or row count. Filter by Role Level, Batch,
                    Location, or Keywords.
                  </p>
                </div>

                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 uppercase tracking-wider">
                    <Filter className="h-3.5 w-3.5 text-teal-600" />
                    Your Custom Filter Preferences
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <select
                      value={uploadRoleLevel}
                      onChange={(e) => setUploadRoleLevel(e.target.value)}
                      className="px-3 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 bg-white cursor-pointer"
                    >
                      <option value="all">All Role Levels</option>
                      <option value="internship">Internships / Trainee</option>
                      <option value="fresher">Fresher / SDE-1</option>
                      <option value="experienced">Experienced / Senior</option>
                    </select>

                    <select
                      value={uploadLocation}
                      onChange={(e) => setUploadLocation(e.target.value)}
                      className="px-3 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 bg-white cursor-pointer"
                    >
                      <option value="all">All Locations</option>
                      <option value="india">India</option>
                      <option value="remote">Remote / WFH</option>
                      <option value="ncr">Delhi NCR</option>
                      <option value="south_west_hubs">BLR / HYD / Pune</option>
                      <option value="international">Outside India</option>
                    </select>

                    <select
                      value={uploadGradYear}
                      onChange={(e) => setUploadGradYear(e.target.value)}
                      className="px-3 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 bg-white cursor-pointer"
                    >
                      <option value="">Any Batch Year</option>
                      <option value="2025">2025 Batch</option>
                      <option value="2026">2026 Batch</option>
                      <option value="2027">2027 Batch</option>
                      <option value="2028">2028 Batch</option>
                      <option value="2029">2029 Batch</option>
                    </select>
                  </div>
                  <input
                    type="text"
                    value={uploadKeywords}
                    onChange={(e) => setUploadKeywords(e.target.value)}
                    placeholder="Optional keywords (comma-separated, e.g. Backend, AI, Python, React)"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:border-teal-500"
                  />
                </div>

                <label
                  className={`flex flex-col items-center justify-center border-2 border-dashed border-slate-200 hover:border-teal-400 rounded-2xl p-6 transition bg-slate-50/60 hover:bg-teal-50/30 ${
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
                      ? "Extracting rows & hyperlinks in parallel..."
                      : "Choose PDF, Excel (.xlsx), or CSV File"}
                  </span>
                  <span className="text-xs text-slate-400 mt-1">Supports .pdf, .xlsx, .csv</span>
                  <input
                    type="file"
                    accept=".pdf,.xlsx,.csv"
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
                  rows={5}
                  placeholder="Optional: Paste job description..."
                  value={rawJd}
                  onChange={(e) => setRawJd(e.target.value)}
                  className="w-full rounded-xl bg-slate-50/70 border border-slate-200 p-2.5 text-xs"
                />
                <button
                  type="submit"
                  disabled={loadingId === "ingest-text"}
                  className="w-full py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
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

            {rawUploadedJobs.length > 0 && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Matching Roles From Your Files ({uploadedJobs.length} shown of{" "}
                    {rawUploadedJobs.length} unapplied)
                  </h3>
                  {(uploadRoleLevel !== "all" ||
                    uploadLocation !== "all" ||
                    uploadGradYear ||
                    uploadKeywords) && (
                    <button
                      type="button"
                      onClick={() => {
                        setUploadRoleLevel("all");
                        setUploadLocation("all");
                        setUploadGradYear("");
                        setUploadKeywords("");
                      }}
                      className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                    >
                      Reset Sheet Filters
                    </button>
                  )}
                </div>

                {uploadedJobs.length === 0 ? (
                  <div className="text-center py-10 bg-white border border-dashed border-slate-300 rounded-2xl">
                    <p className="text-xs text-slate-600">
                      No imported jobs match your current sheet filter. Try switching Role Level or Location to All.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {uploadedJobs.map(renderJobCard)}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {activeTab === "applications" && (
          <div className="space-y-4">
            {portalReadyApps.length > 0 && (
              <div className="p-3.5 rounded-2xl bg-sky-50 border border-sky-200 text-xs text-sky-900 flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong>Tip for Portals:</strong> Click the{" "}
                  <strong>Auto-Apply AI Form & Resume Filler</strong> extension icon in your Chrome toolbar →{" "}
                  <strong>2. Open Next 5 Portals (Background)</strong> to open 5 tabs quietly in
                  the background with zero pop-up blocks.
                </span>
              </div>
            )}

            <div className="bg-white border border-slate-200/80 rounded-2xl overflow-hidden shadow-2xs">
              {applications.length === 0 ? (
                <div className="text-center py-16">
                  <p className="text-sm text-slate-500">
                    No applied or queued jobs yet. Apply from Online Search or Uploaded Sheets.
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
                                {app.status === "SENT"
                                  ? "Sent via Email ✓"
                                  : app.status === "FAILED"
                                  ? "Check Email Config"
                                  : "Queued"}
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
          </div>
        )}

        {activeTab === "resume" && (
          <div className="max-w-xl mx-auto bg-white border border-slate-200/80 rounded-2xl p-8 space-y-5 shadow-2xs">
            <div>
              <h2 className="text-lg font-semibold text-slate-800">Your Resume Profile</h2>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Upload your resume PDF once. It is stored permanently in the database and used for
                Online Search, Uploaded Sheet matching, email attachments, and Chrome extension
                auto-fill.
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
                        ? "Resume Active & Saved Permanently"
                        : "Re-upload PDF to Save Attachment"}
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

      {reviewItem && (
        <div className="fixed inset-0 bg-slate-900/30 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-xl">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="font-semibold text-lg text-slate-800">Review Email Draft</h3>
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
                  Tailored Pitch
                </label>
                <textarea
                  rows={10}
                  value={editBody}
                  onChange={(e) => setEditBody(e.target.value)}
                  className="w-full rounded-xl bg-slate-50/70 border border-slate-200 p-3 text-sm leading-relaxed"
                />
              </div>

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
                        ? "Verified — will attach to this email"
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
                Approve & Send Email
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}