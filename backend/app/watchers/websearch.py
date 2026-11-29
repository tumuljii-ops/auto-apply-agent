from google import genai
from google.genai.types import GenerateContentConfig, GoogleSearch, Tool
from pydantic import BaseModel

from app.watchers.base import is_matching_role


class DiscoveredJob(BaseModel):
    company: str
    title: str
    location: str
    apply_url: str


class DiscoveredJobList(BaseModel):
    jobs: list[DiscoveredJob]


def search_openings_online(
    career_stage: str = "internship",
    graduation_year: int | None = 2028,
    target_roles: list[str] | None = None,
    location: str = "India",
    companies: list[str] | None = None,
) -> list[dict]:
    """
    Runs a live Google Search via Gemini to find current job or internship openings
    automatically—no manual company URLs needed.
    """
    client = genai.Client()

    roles_text = ", ".join(target_roles) if target_roles else "Software Engineering, Backend, AI/ML"
    stage_text = (
        f"internships for {graduation_year} batch"
        if career_stage == "internship"
        else f"full-time new grad / entry-level jobs for {graduation_year} graduates"
    )
    company_filter = (
        f"Focus specifically on openings at: {', '.join(companies)}."
        if companies
        else "Search across top tech companies, startups, Greenhouse, Lever, Carrerlift, and HireDoor."
    )

    # Step 1: Gemini runs a live Google Search and reads current web results
    search_prompt = f"""
    Find currently open {stage_text} in {location} (or Remote) for roles in: {roles_text}.
    {company_filter}
    List each real opening you find with the company name, exact job title, location, and direct application link.
    """

    search_response = client.models.generate_content(
        model="gemini-3.8-flash",
        contents=search_prompt,
        config=GenerateContentConfig(
            tools=[Tool(google_search=GoogleSearch())],
        ),
    )

    # Grab the real URLs returned by Google Search so no fake links ever slip through
    verified_links = []
    metadata = search_response.candidates[0].grounding_metadata
    if metadata and metadata.grounding_chunks:
        for chunk in metadata.grounding_chunks:
            if chunk.web and chunk.web.uri:
                verified_links.append({"title": chunk.web.title, "url": chunk.web.uri})

    # Step 2: Turn the search findings + verified URLs into a clean list
    parse_prompt = f"""
    Extract real job openings from these live search results.

    Search Summary:
    {search_response.text}

    Verified Google Search URLs:
    {verified_links}

    Rules:
    - Only use real URLs from the Verified Google Search URLs list above. Never guess or invent a URL.
    - Include company name, job title, location, and apply_url.
    """

    structured = client.models.generate_content(
        model="gemini-3.8-flash",
        contents=parse_prompt,
        config={
            "response_mime_type": "application/json",
            "response_schema": DiscoveredJobList,
        },
    )

    parsed = DiscoveredJobList.model_validate_json(structured.text)

    # Step 3: Filter using your exact user rules (stage, batch year, roles)
    matched = []
    for job in parsed.jobs:
        if is_matching_role(job.title, "", career_stage, graduation_year, target_roles):
            matched.append({
                "company": job.company,
                "title": job.title,
                "location": job.location,
                "apply_url": job.apply_url,
                "source": "google_search",
            })
    return matched
