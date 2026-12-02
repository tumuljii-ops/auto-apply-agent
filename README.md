# Auto-Apply AI Agent

An end-to-end, human-in-the-loop job & internship application agent that discovers matching roles online, parses bulk hiring PDFs/Excel/CSV sheets, sends tailored recruiter emails with your resume attached, and quietly auto-fills external application portals in the background via a companion Manifest V3 Chrome Extension.

---

## What Problem This Solves

Applying to internships and entry-level roles is fragmented across LinkedIn, ATS portals (`Lever`, `Greenhouse`, `Workday`, `Google Forms`), college placement spreadsheets, and recruiter email lists. Candidates lose hours:
- Filtering out irrelevant senior roles or mismatched locations from massive hiring PDFs/spreadsheets.
- Rewriting cold emails and manually attaching `Resume.pdf` for dozens of startup HR contacts.
- Re-typing Name, Email, Phone, GitHub, LinkedIn, University, and re-uploading `Resume.pdf` across repetitive portal forms.
- Hitting browser pop-up blockers or focus-stealing tab spam when opening multiple job portals at once.

**Auto-Apply AI** unifies discovery, semantic filtering, email outreach, and background portal autofill into a single workflow while keeping final portal submissions safely in your control.

---

## What the Agent Does (Autonomous vs. Human-in-the-Loop)

| Workflow Stage | Direct Recruiter Emails (`hr@company.com`) | External Application Portals (`https://...`) |
| :--- | :--- | :--- |
| **1. Job Discovery & Bulk Extraction** | **Automatic** — Searches online job boards & extracts rows/hyperlinks from uploaded `.pdf`, `.xlsx`, and `.csv` hiring sheets. | **Automatic** — Extracts portal URLs and filters by role level, batch year, location, and keywords. |
| **2. Resume Grounding & Pitching** | **Automatic** — Grounds personalized email pitches in your uploaded resume chunks (`pgvector`) without cover-note fluff. | **Skipped** — Skips email drafting so portal queues stay fast and clean. |
| **3. Email Dispatch & Proof** | **Automatic** — Dispatches via Brevo API with `Resume.pdf` attached and sends a **BCC copy** directly to your Gmail. | N/A |
| **4. Background Tab Opening** | N/A | **Extension-Powered (`active: false`)** — Opens up to 5 queued portals quietly in background tabs using `chrome.tabs.create`, bypassing Chrome's pop-up blocker without stealing focus. |
| **5. Form & Resume Auto-Fill** | N/A | **Automatic** — Content script fills Name, Email, Phone, GitHub, LinkedIn, University, and injects `Resume.pdf` into `<input type="file">`. |
| **6. Login, CAPTCHA & Submit** | N/A | **Human-in-the-Loop** — You complete any site login/CAPTCHA, verify pre-filled fields, and click **Submit**. |

---

## System Architecture

```text
┌────────────────────────────────────┐      ┌──────────────────────────────────────────┐
│   React + Vite + Tailwind Frontend │      │   Chrome Extension (Manifest V3)         │
│   (Hosted on Vercel)               │      │   - Syncs profile & Resume.pdf locally   │
│   - Online Job Search & Filters    │      │   - Opens next 5 portals in background   │
│   - Bulk PDF / Excel / CSV Upload  │      │   - Auto-fills forms & file inputs       │
│   - Autopilot & Review Dashboard   │      └────────────────────┬─────────────────────┘
└─────────────────┬──────────────────┘                           │
                  │ REST API (JWT Bearer Auth)                   │
                  ▼                                              ▼
┌──────────────────────────────────────────────────────────────────────────────────────┐
│   FastAPI Backend (Hosted on Render)                                                 │
│   - /auth         : JWT authentication & multi-user isolation                        │
│   - /resume       : PDF parsing, 768-dim vector embeddings, PostgreSQL BYTEA storage │
│   - /jobs         : Multi-source online search, PDF/Excel/CSV parallel parser        │
│   - /applications : Idempotent queueing, Brevo email outreach + Gmail BCC            │
└─────────────────────────────────────────┬────────────────────────────────────────────┘
                                          │
                                          ▼
┌──────────────────────────────────────────────────────────────────────────────────────┐
│   PostgreSQL + pgvector                                                              │
│   - Users (credentials + persistent resume_pdf BYTEA & resume_filename)             │
│   - ResumeChunks (768-dim embeddings with HNSW cosine similarity index)              │
│   - Jobs (SHA-256 deduplicated job listings & extracted targets)                     │
│   - Applications (idempotency keys, statuses: SENT, PORTAL_READY, PENDING_APPROVAL)  │
└──────────────────────────────────────────────────────────────────────────────────────┘
```

---

## Key Features

- **Multi-User & Persistent Resume Storage:** Raw resume PDFs are stored directly in PostgreSQL (`BYTEA`) alongside `pgvector` embeddings—surviving server restarts and redeployments permanently.
- **Online Job Discovery:** Tailored search across job boards and ATS links filtered by **Location** (`India`, `Global Remote`, `Bengaluru/Hyd/Pune`, `Delhi NCR`, `Outside India`), **Work Mode**, **Role Level**, **Degree Track**, and **Batch Year**.
- **Universal Bulk Sheet Extractor:** Upload any `.pdf`, `.xlsx`, or `.csv` hiring sheet regardless of column layout. Extracts embedded hyperlinks, HR emails, companies, and roles in parallel with semantic filtering.
- **Autopilot & Review Modes:** Toggle **Autopilot: ON** to dispatch emails immediately with a BCC copy sent to your inbox, or switch to **Review Mode** to inspect/edit every subject, body, and attached PDF before sending.
- **Non-Intrusive Chrome Extension (`v1.1.0`):** Uses `chrome.tabs.create({ active: false })` to open batches of 5 portals silently in the background with zero pop-up blocker configuration and automatic `Resume.pdf` file injection.

---

## Project Structure

```text
auto-apply-agent/
├── backend/
│   ├── app/
│   │   ├── db/
│   │   │   ├── models.py          # User (with BYTEA resume_pdf), ResumeChunk, Job, Application
│   │   │   └── session.py         # Async SQLAlchemy + PostgreSQL session
│   │   ├── executors/
│   │   │   ├── base.py            # Daily rate-limit guard
│   │   │   └── email_sender.py    # Brevo transactional email sender + DB resume fallback
│   │   ├── routers/
│   │   │   ├── auth.py            # Signup, login, JWT user dependency
│   │   │   ├── resume.py          # PDF upload, DB persistence, profile extraction, preview
│   │   │   ├── jobs.py            # Online discovery, PDF/Excel/CSV ingestion, link finder
│   │   │   └── applications.py    # Application lifecycle, Autopilot/Review decision endpoints
│   │   ├── services/              # Resume chunking, embeddings, JD parsing & search services
│   │   └── main.py                # FastAPI app, CORS, auto-migration lifespan hook
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   └── App.jsx                # Full dashboard (Online Search, Sheets, Tracker, My Resume)
│   └── package.json
└── extension/
    ├── manifest.json              # Manifest V3 config (storage, activeTab, scripting, tabs)
    ├── popup.html                 # Extension popup UI
    ├── popup.js                   # Profile/PDF sync & background 5-tab portal opener
    └── content.js                 # DOM form auto-filler & DataTransfer Resume.pdf injector
```

---

## Quick Start Guide (For New Users)

### 1. Create an Account & Upload Your Resume
1. Open the deployed web app (`[https://auto-apply-agent-silk.vercel.app](https://auto-apply-agent-silk.vercel.app)`) and sign up with your email and password.
2. Go to the **My Resume** tab and upload your `.pdf` resume once. Your PDF is saved permanently in PostgreSQL and automatically attached to all outgoing recruiter emails.

### 2. Install & Sync the Chrome Extension (One-Time Setup)
1. Open Chrome and navigate to `chrome://extensions`.
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select the `extension/` folder from this repository.
4. Pin **Auto-Apply AI Form & Resume Filler** to your Chrome toolbar, click its icon, enter:
   - **Backend URL:** Your Render API URL (e.g., `[https://auto-apply-agent.onrender.com](https://auto-apply-agent.onrender.com)`)
   - **Email & Password:** Your Auto-Apply AI account credentials
5. Click **1. Sync Profile & Resume.pdf**. Confirm the status shows `Ready! Synced <your-email> + Resume.pdf.`

### 3. Discover & Apply
- **Online Search:** Choose your Location, Work Mode, Role Level, and Batch Year → click **Search Online for My Resume** → click **Apply to All Online**.
- **Bulk Hiring Sheets:** Go to **Uploaded Sheets & JDs** → upload any `.pdf`, `.xlsx`, or `.csv` hiring list → click **Apply to All Uploaded**.
- **Email Targets:** Dispatched automatically via Brevo; check your Gmail inbox/All Mail for the **BCC copy** with `Resume.pdf` attached.
- **Portal Targets (`PORTAL_READY`):** Click the Chrome extension icon → click **2. Open Next 5 Portals (Background)**. Five portal tabs open quietly beside your current tab, pre-filled with your details and `Resume.pdf` ready for you to review and submit.

---

## Local Development Setup

### Backend (FastAPI + PostgreSQL)
```bash
cd backend
python -m venv venv
# Windows: venv\Scripts\activate | macOS/Linux: source venv/bin/activate
pip install -r requirements.txt
```

Create `backend/.env`:
```env
DATABASE_URL=postgresql+asyncpg://user:password@host:5432/dbname
JWT_SECRET=your_super_secret_jwt_key
BREVO_API_KEY=your_brevo_api_key
SMTP_USER=your_verified_sender@gmail.com
SENDER_NAME=Your Name
GEMINI_API_KEY=your_gemini_api_key
```

Run the API server:
```bash
uvicorn app.main:app --reload --port 8000
```

### Frontend (React + Vite)
```bash
cd frontend
npm install
```

Create `frontend/.env`:
```env
VITE_API_URL=http://localhost:8000
```

Run the frontend:
```bash
npm run dev
```

---

## Tech Stack

- **Frontend:** React, Vite, Tailwind CSS, Lucide Icons (deployed on Vercel)
- **Backend:** Python, FastAPI, SQLAlchemy (Async), PyMuPDF / openpyxl (deployed on Render)
- **Database:** PostgreSQL with `pgvector` (HNSW vector indexing + `BYTEA` binary resume persistence)
- **Outreach & Automation:** Brevo Transactional Email API, Chrome Extensions Manifest V3 (`chrome.tabs`, `chrome.storage`, `DataTransfer` file injection)