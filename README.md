# Auto-Apply AI Agent

**Multi-Platform Job Discovery & CRAG-Powered Automated Application Pipeline**

[![Live Frontend](https://img.shields.io/badge/Frontend-Vercel-000000?style=for-the-badge&logo=vercel)](https://auto-apply-agent-silk.vercel.app)
[![Live API Docs](https://img.shields.io/badge/Backend_API-Render-46E3B7?style=for-the-badge&logo=render)](https://auto-apply-agent.onrender.com/docs)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.1.0-009688?style=for-the-badge&logo=fastapi)](https://fastapi.tiangolo.com/)
[![React](https://img.shields.io/badge/React_+_Vite-Frontend-61DAFB?style=for-the-badge&logo=react)](https://react.dev/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL_+_pgvector-Database-336791?style=for-the-badge&logo=postgresql)](https://github.com/pgvector/pgvector)

Auto-Apply AI Agent is an end-to-end full-stack platform designed to automate the most repetitive parts of the job and internship search. Instead of blindly mass-applying with generic templates, the system parses a candidate's resume into vector embeddings, discovers relevant roles, evaluates fit using **Corrective Retrieval-Augmented Generation (CRAG)**, and executes personalized cold emails or application workflows with **human-in-the-loop** safety controls.

---

## Live Links

| Component | URL | Description |
| :--- | :--- | :--- |
| **Live Web App** | [auto-apply-agent-silk.vercel.app](https://auto-apply-agent-silk.vercel.app) | React + Vite frontend hosted on Vercel |
| **Backend API** | [auto-apply-agent.onrender.com](https://auto-apply-agent.onrender.com) | FastAPI service hosted on Render |
| **Interactive Swagger Docs** | [auto-apply-agent.onrender.com/docs](https://auto-apply-agent.onrender.com/docs) | Live OpenAPI endpoint explorer |
| **Health Check** | [auto-apply-agent.onrender.com/health](https://auto-apply-agent.onrender.com/health) | Real-time backend status endpoint |
| **GitHub Repository** | [github.com/tumuljii-ops/auto-apply-agent](https://github.com/tumuljii-ops/auto-apply-agent) | Full-stack source code |

---

## End-to-End System Workflow

Understanding how data moves through **Auto-Apply AI Agent** from onboarding to outreach:

```text
┌────────────────────┐      ┌──────────────────────┐      ┌──────────────────────────┐
│  1. Authentication │ ───▶ │  2. Resume Ingestion │ ───▶ │  3. Multi-Platform       │
│  JWT + BYOK Key    │      │  PDF Parse & Chunk   │      │     Job Discovery        │
└────────────────────┘      └──────────┬───────────┘      └────────────┬─────────────┘
                                       │                               │
                                       ▼                               ▼
                            ┌──────────────────────┐      ┌──────────────────────────┐
                            │  PostgreSQL +        │ ───▶ │  4. CRAG Fit Scoring     │
                            │  pgvector Embeddings │      │  & Tailored Pitch Gen    │
                            └──────────────────────┘      └────────────┬─────────────┘
                                                                       │
┌────────────────────┐      ┌──────────────────────┐                   │
│  6. Status & Rate  │ ◀─── │  5. Execution Engine │ ◀─────────────────┘
│  Tracking (Redis)  │      │  SMTP / Form Filler  │  (Human-in-the-Loop Approval)
└────────────────────┘      └──────────────────────┘