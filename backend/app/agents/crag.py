import json
from typing import TypedDict
from google.genai import errors, types
from langgraph.checkpoint.memory import MemorySaver
from langgraph.graph import END, START, StateGraph
from langgraph.types import interrupt
from pydantic import BaseModel

from app.services.jd_parser import FALLBACK_MODELS, genai_client


# 1. Shared LangGraph State
class ApplicationState(TypedDict):
    job_title: str
    company: str
    required_skills: list[str]
    raw_chunks: list[str]
    verified_chunks: list[str]
    dropped_count: int
    matched_skills: list[str]
    missing_skills: list[str]
    match_score: int
    email_subject: str
    email_body: str
    # Step 3.3 HITL outputs
    approval_status: str          # "PENDING", "APPROVED", "REJECTED"


class ChunkGrade(BaseModel):
    is_relevant: bool
    reason: str


class SkillGapReport(BaseModel):
    matched_skills: list[str]
    missing_skills: list[str]
    match_score: int


class OutreachDraft(BaseModel):
    email_subject: str
    email_body: str


def _call_gemini_structured(prompt: str, schema: type[BaseModel]) -> dict:
    """Reusable helper: Gemini Structured Output with automatic fallback chain."""
    last_error = None
    for model_name in FALLBACK_MODELS:
        try:
            response = genai_client.models.generate_content(
                model=model_name,
                contents=prompt,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=schema,
                    temperature=0.0,
                ),
            )
            return json.loads(response.text)
        except (errors.ServerError, errors.ClientError) as e:
            last_error = e
            continue
    raise RuntimeError(f"All fallback Gemini models failed. Last error: {last_error}")


# Node 1: CRAG Relevance Grader
def grade_chunks_node(state: ApplicationState) -> dict:
    verified = []
    dropped = 0
    skills_str = ", ".join(state["required_skills"])

    for chunk in state["raw_chunks"]:
        prompt = f"""
        You are a strict technical recruiter grading resume evidence.
        Target Role: {state['job_title']} at {state['company']}
        Required Skills: {skills_str}

        Resume Chunk:
        {chunk}

        Is this chunk directly relevant to proving the candidate's technical skills, projects, or experience for this role?
        Mark false for contact headers, unrelated hobbies, or irrelevant fluff.
        """
        grade = _call_gemini_structured(prompt, ChunkGrade)
        if grade["is_relevant"]:
            verified.append(chunk)
        else:
            dropped += 1

    return {"verified_chunks": verified, "dropped_count": dropped}


# Node 2: Zero-Hallucination Skill-Gap Analyzer
def analyze_skill_gap_node(state: ApplicationState) -> dict:
    evidence = "\n\n".join(state["verified_chunks"])
    skills_str = ", ".join(state["required_skills"])

    prompt = f"""
    You are a strict technical auditor. Compare the Required Skills against ONLY the Verified Resume Evidence below.

    Required Skills: {skills_str}

    Verified Resume Evidence:
    {evidence}

    Rules:
    - Put a skill in matched_skills ONLY if it is explicitly supported by the Verified Resume Evidence.
    - Put a skill in missing_skills if there is NO explicit proof in the evidence. Do NOT assume or infer skills.
    - Calculate match_score (0-100) based on the percentage of required skills matched.
    """
    report = _call_gemini_structured(prompt, SkillGapReport)
    return {
        "matched_skills": report["matched_skills"],
        "missing_skills": report["missing_skills"],
        "match_score": report["match_score"],
    }


# Node 3: Grounded Cold-Email Draft Generator
def generate_draft_node(state: ApplicationState) -> dict:
    evidence = "\n\n".join(state["verified_chunks"])
    matched = ", ".join(state["matched_skills"])
    missing = ", ".join(state["missing_skills"])

    prompt = f"""
    Write a crisp, high-signal cold application email (under 140 words) for a college student applying to:
    Role: {state['job_title']}
    Company: {state['company']}

    STRICT ZERO-HALLUCINATION RULES:
    1. ONLY mention skills from this verified list: {matched}
    2. NEVER claim, imply, or mention having experience in these missing skills: {missing}
    3. Ground every project or metric strictly in the Verified Resume Evidence below.
    4. Keep the tone confident, direct, and human—no generic fluff like "I am writing to express my keen interest".

    Verified Resume Evidence:
    {evidence}
    """
    draft = _call_gemini_structured(prompt, OutreachDraft)
    return {
        "email_subject": draft["email_subject"],
        "email_body": draft["email_body"],
    }


# Node 4: Human-in-the-Loop Gate (Pauses execution here!)
def human_approval_node(state: ApplicationState) -> dict:
    # Graph yahan pause hoga aur yeh payload caller ko return karega
    human_decision = interrupt({
        "message": "Review draft and skill gap before sending.",
        "match_score": state["match_score"],
        "missing_skills": state["missing_skills"],
        "email_subject": state["email_subject"],
        "email_body": state["email_body"],
    })

    # Resume hone ke baad human_decision mein user ka dict aayega
    approved = human_decision.get("approved", False)
    return {
        "approval_status": "APPROVED" if approved else "REJECTED",
        "email_subject": human_decision.get("edited_subject") or state["email_subject"],
        "email_body": human_decision.get("edited_body") or state["email_body"],
    }


# Build & Compile with Checkpointer (Required for interrupt/resume)
builder = StateGraph(ApplicationState)
builder.add_node("grade_chunks", grade_chunks_node)
builder.add_node("analyze_skill_gap", analyze_skill_gap_node)
builder.add_node("generate_draft", generate_draft_node)
builder.add_node("human_approval", human_approval_node)

builder.add_edge(START, "grade_chunks")
builder.add_edge("grade_chunks", "analyze_skill_gap")
builder.add_edge("analyze_skill_gap", "generate_draft")
builder.add_edge("generate_draft", "human_approval")
builder.add_edge("human_approval", END)

checkpointer = MemorySaver()
crag_graph = builder.compile(checkpointer=checkpointer)