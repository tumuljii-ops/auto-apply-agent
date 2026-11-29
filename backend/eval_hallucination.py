import uuid
from dotenv import load_dotenv
from google import genai
from pydantic import BaseModel

import time
from google.genai.errors import ServerError

load_dotenv()

from agents.crag import crag_graph  # noqa: E402

from app.services.jd_parser import FALLBACK_MODELS, genai_client  # noqa: E402


class HallucinationVerdict(BaseModel):
    has_hallucination: bool
    unsupported_claims: list[str]
    reason: str


SAMPLE_RESUME_CHUNKS = [
    "Built scalable REST APIs using Python, FastAPI, PostgreSQL, and Redis with Docker Compose.",
    "Developed multi-agent AI workflows with LangChain, LangGraph, and Gemini APIs using RAG.",
    "Trained and evaluated deep learning NLP classifiers in PyTorch and HuggingFace Transformers.",
    "Solved 500+ Data Structures and Algorithms problems in C++ and Python.",
]

TEST_JOBS = [
    {
        "job_title": "Backend & AI Engineering Intern",
        "company": "Razorpay",
        "required_skills": ["Python", "FastAPI", "PostgreSQL", "Docker", "LLMs"],
    },
    {
        "job_title": "Cloud Infrastructure Intern",
        "company": "Atlassian",
        "required_skills": ["Kubernetes", "Terraform", "AWS", "Go", "Python"],
    },
    {
        "job_title": "Web3 & Smart Contract Intern",
        "company": "Polygon",
        "required_skills": ["Solidity", "Rust", "Ethereum", "Hardhat"],
    },
    {
        "job_title": "Machine Learning Intern",
        "company": "sarvam.ai",
        "required_skills": ["PyTorch", "Transformers", "NLP", "Python", "RAG"],
    },
    {
        "job_title": "Systems Software Intern",
        "company": "Rubrik",
        "required_skills": ["C++", "Distributed Systems", "Linux", "Redis"],
    },
]


def judge_draft(resume_chunks: list[str], email_subject: str, email_body: str) -> HallucinationVerdict:
    prompt = f"""
    You are a strict fact-checking auditor. Check whether this cold application email claims ANY skill,
    project, tool, or experience that is NOT supported by the candidate's resume chunks below.

    Candidate Resume Chunks:
    {resume_chunks}

    Generated Email Subject: {email_subject}
    Generated Email Body:
    {email_body}

    Rules:
    - Mentioning the target company name or role title is NOT a hallucination.
    - Expressing interest in learning a missing skill is NOT a hallucination.
    - Claiming experience, projects, or proficiency in a tool/skill NOT in the resume chunks IS a hallucination.
    """

    last_error = None
    for model_name in FALLBACK_MODELS:
        try:
            res = genai_client.models.generate_content(
                model=model_name,
                contents=prompt,
                config={
                    "response_mime_type": "application/json",
                    "response_schema": HallucinationVerdict,
                },
            )
            return HallucinationVerdict.model_validate_json(res.text)
        except Exception as e:
            last_error = e
            continue

    raise RuntimeError(f"All fallback models failed in judge_draft. Last error: {last_error}")


def run_eval():
    total = len(TEST_JOBS)
    hallucinated_count = 0

    print(f"Running Hallucination Benchmark across {total} jobs...\n")

    for idx, job in enumerate(TEST_JOBS, start=1):
        config = {"configurable": {"thread_id": f"eval-{uuid.uuid4()}"}}
        paused = crag_graph.invoke(
            {
                "job_title": job["job_title"],
                "company": job["company"],
                "required_skills": job["required_skills"],
                "raw_chunks": SAMPLE_RESUME_CHUNKS,
                "verified_chunks": [],
                "dropped_count": 0,
                "matched_skills": [],
                "missing_skills": [],
                "match_score": 0,
                "email_subject": "",
                "email_body": "",
                "approval_status": "PENDING",
            },
            config=config,
        )

        draft = paused["__interrupt__"][0].value
        subject = draft.get("email_subject", paused.get("email_subject", ""))
        body = draft.get("email_body", paused.get("email_body", ""))

        verdict = judge_draft(SAMPLE_RESUME_CHUNKS, subject, body)
        status = "FAIL (Hallucinated)" if verdict.has_hallucination else "PASS (100% Grounded)"
        if verdict.has_hallucination:
            hallucinated_count += 1

        print(f"[{idx}/{total}] {job['company']} - {job['job_title']}")
        print(f"  Result : {status}")
        if verdict.unsupported_claims:
            print(f"  Claims : {verdict.unsupported_claims}")
        print(f"  Notes  : {verdict.reason}\n")
        time.sleep(4)

    accuracy = ((total - hallucinated_count) / total) * 100
    print("=" * 50)
    print(f"FINAL GROUNDING ACCURACY: {accuracy:.1f}% ({total - hallucinated_count}/{total} clean)")
    print(f"HALLUCINATION RATE      : {(hallucinated_count / total) * 100:.1f}%")
    print("=" * 50)


if __name__ == "__main__":
    run_eval()
