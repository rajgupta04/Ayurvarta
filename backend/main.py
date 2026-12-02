import asyncio
import os
import secrets
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

import bcrypt
import jwt
from dotenv import load_dotenv
from fastapi import BackgroundTasks, Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

load_dotenv(Path(__file__).resolve().parent / ".env")

import db
from guardrails.engine import GuardrailsEngine
from llm.groq_client import GroqClient
from ontology.loader import AyurvedicOntology
from rag.retriever import HybridAyurvedicRetriever

JWT_SECRET = os.getenv("JWT_SECRET", "ayurvarta-local-dev-secret-change-me")
JWT_ALG = "HS256"

app = FastAPI(title="AyurVarta Clinical KE-RAG API", version="2.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000", "*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

ontology = AyurvedicOntology()
retriever = HybridAyurvedicRetriever(ontology)
guardrails = GuardrailsEngine(ontology)
groq = GroqClient()


@app.on_event("startup")
def on_startup() -> None:
    db.init_db()


# ---- Auth Helpers ----
def _hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def _verify_password(password: str, hashed: str) -> bool:
    return bcrypt.checkpw(password.encode("utf-8"), hashed.encode("utf-8"))


def _create_token(user_id: str) -> str:
    payload = {
        "sub": user_id,
        "exp": datetime.now(timezone.utc) + timedelta(days=7),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALG)


def get_current_user_id(authorization: Optional[str] = Header(default=None)) -> str:
    if not authorization or not authorization.startswith("Bearer "):
        return "guest_local"
    token = authorization.split(" ", 1)[1].strip()
    if not token or token.startswith("local_token_"):
        return "guest_local"
    try:
        decoded = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALG])
        return decoded.get("sub") or "guest_local"
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Invalid or expired token")


def require_auth_user_id(authorization: Optional[str] = Header(default=None)) -> str:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing Authorization token")
    token = authorization.split(" ", 1)[1].strip()
    if token.startswith("local_token_"):
        return "guest_local"
    try:
        decoded = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALG])
        uid = decoded.get("sub")
        if not uid:
            raise HTTPException(status_code=401, detail="Invalid token payload")
        return uid
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Invalid or expired token")


# ---- Pydantic Request Models ----
class SignupReq(BaseModel):
    email: str
    password: str
    displayName: str = "User"
    role: str = "Dietitian"


class LoginReq(BaseModel):
    email: str
    password: str


class ForgotPasswordReq(BaseModel):
    email: str


class AssessmentReq(BaseModel):
    type: str
    scores: Dict[str, Any] = Field(default_factory=dict)
    schema_name: Optional[str] = Field(default=None, alias="schema")
    disease: Optional[Dict[str, Any]] = None
    capturedAt: Optional[str] = None


class DietJobStartReq(BaseModel):
    dietRequest: Dict[str, Any]


class DietLogReq(BaseModel):
    mealType: str
    mealName: str
    notes: str = ""
    adherence: int = Field(default=4, ge=1, le=5)


class ChatMessage(BaseModel):
    role: str
    content: Optional[str] = None
    text: Optional[str] = None


class ChatReq(BaseModel):
    messages: List[ChatMessage]
    userContext: Optional[Dict[str, Any]] = None


class AdviceReq(BaseModel):
    profile: Optional[Dict[str, Any]] = None
    latest: Optional[Dict[str, Any]] = None
    historyPreview: Optional[Dict[str, Any]] = None


# ---- Core KE-RAG Diet Pipeline ----
async def run_ke_rag_diet_pipeline(user_id: str, diet_request: Dict[str, Any]) -> Dict[str, Any]:
    t0 = time.perf_counter()

    # Merge saved medical profile allergies/issues if omitted in diet_request
    saved_profile = db.get_profile(user_id) or {}
    if saved_profile:
        prefs = diet_request.setdefault("dietPreferences", {})
        if not prefs.get("allergies") and saved_profile.get("allergies"):
            prefs["allergies"] = saved_profile["allergies"]
        health = diet_request.setdefault("health", {})
        if not health.get("digestionIssues") and saved_profile.get("digestionIssues"):
            health["digestionIssues"] = saved_profile["digestionIssues"]
        if not health.get("medicalHistory") and saved_profile.get("medicalHistory"):
            health["medicalHistory"] = saved_profile["medicalHistory"]

    ctx = ontology.build_context(diet_request)
    adherence_boosts = db.get_adherence_boosts(user_id)

    retrieved_foods, avoid_candidates, _ = retriever.retrieve_for_diet(
        ctx, adherence_boosts=adherence_boosts, top_k=18
    )

    raw_plan = await groq.generate_diet_plan_json(
        ctx=ctx,
        retrieved_foods=retrieved_foods,
        avoid_candidates=avoid_candidates,
        diet_request=diet_request,
    )

    elapsed_ms = int((time.perf_counter() - t0) * 1000)
    verified = guardrails.validate_and_enrich(
        plan=raw_plan,
        ctx=ctx,
        retrieved_foods=retrieved_foods,
        latency_ms=elapsed_ms,
        engine_used="groq",
        model_name=groq.model,
    )

    # Corrective RAG / Viruddha Retry only on critical violation or very low grounding (< 0.55)
    needs_retry = (
        not verified["viruddha_safety_checks"]["passed"]
        or verified["rag_metadata"]["grounding_score"] < 0.55
    )
    if needs_retry:
        try:
            hints = []
            for w in verified["viruddha_safety_checks"]["warnings"]:
                if w["severity"] == "critical":
                    hints.append(f"Violated {w['rule']} ({w['citation']}). Replace '{w['matched']}'.")
            if verified["rag_metadata"]["grounding_score"] < 0.55:
                hints.append("Use EXACT names from GROUNDED FOODS in recommendedFoods.items.")
                retrieved_foods, avoid_candidates, _ = retriever.retrieve_for_diet(
                    ctx, adherence_boosts=adherence_boosts, top_k=20, extra_query="classical ayurvedic pathya ahara"
                )

            raw_plan_retry = await groq.generate_diet_plan_json(
                ctx=ctx,
                retrieved_foods=retrieved_foods,
                avoid_candidates=avoid_candidates,
                diet_request=diet_request,
                correction_hint=" ".join(hints),
            )
            elapsed_ms = int((time.perf_counter() - t0) * 1000)
            verified = guardrails.validate_and_enrich(
                plan=raw_plan_retry,
                ctx=ctx,
                retrieved_foods=retrieved_foods,
                latency_ms=elapsed_ms,
                engine_used="groq",
                model_name=groq.model,
            )
        except Exception:
            # Keep first verified result if retry hits transient rate limits
            pass

    return verified


async def _background_diet_job(job_id: str, user_id: str, diet_request: Dict[str, Any]) -> None:
    db.update_diet_job(job_id, "running", "Running Hybrid KE-RAG retrieval & Groq openai/gpt-oss-120b synthesis...")
    try:
        result = await run_ke_rag_diet_pipeline(user_id, diet_request)
        db.update_diet_job(
            job_id,
            "completed",
            "Personalized Ayurvedic diet plan generated & verified by Viruddha Ahara guardrails.",
            result=result,
        )
    except Exception as exc:
        db.update_diet_job(
            job_id,
            "failed",
            f"Diet generation failed: {exc}",
            error={"message": str(exc)},
        )


# ---- Routes ----
@app.get("/health")
def health() -> Dict[str, Any]:
    return {
        "status": "ok",
        "service": "AyurVarta Clinical KE-RAG API",
        "model": groq.model,
        "groq_configured": bool(groq.api_key),
        "corpus_size": len(ontology.food_corpus),
        "kg_nodes": retriever.kg.number_of_nodes(),
        "kg_edges": retriever.kg.number_of_edges(),
    }


@app.post("/auth/signup")
def signup(req: SignupReq) -> Dict[str, Any]:
    if not req.email or not req.password or len(req.password) < 6:
        raise HTTPException(status_code=400, detail="Valid email and password (min 6 chars) required.")
    if db.get_user_by_email(req.email):
        raise HTTPException(status_code=409, detail="Email is already registered.")
    user = db.create_user(req.email, _hash_password(req.password), req.displayName, req.role)
    token = _create_token(user["id"])
    return {"token": token, "user": user}


@app.post("/auth/login")
def login(req: LoginReq) -> Dict[str, Any]:
    existing = db.get_user_by_email(req.email)
    if not existing or not _verify_password(req.password, existing["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid email or password.")
    user = {k: v for k, v in existing.items() if k != "password_hash"}
    return {"token": _create_token(user["id"]), "user": user}


@app.post("/auth/logout")
def logout() -> Dict[str, str]:
    return {"status": "logged_out"}


@app.post("/auth/forgot-password")
def forgot_password(req: ForgotPasswordReq) -> Dict[str, str]:
    return {"status": "ok", "message": f"If {req.email} exists, reset instructions were queued."}


@app.get("/auth/me")
def auth_me(uid: str = Depends(require_auth_user_id)) -> Dict[str, Any]:
    if uid == "guest_local":
        return {"user": {"id": "guest_local", "email": "guest@ayurvarta.local", "displayName": "Dr. Ayurvedic Vaidya", "role": "Dietitian", "provider": "local"}}
    user = db.get_user_by_id(uid)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    return {"user": user}


@app.post("/assessments")
def save_assessment(req: AssessmentReq, uid: str = Depends(get_current_user_id)) -> Dict[str, Any]:
    captured = req.capturedAt or datetime.now(timezone.utc).isoformat()
    return db.save_assessment(uid, req.type, req.scores, req.schema_name, req.disease, captured)


@app.get("/assessments/latest")
def latest_assessments(uid: str = Depends(get_current_user_id)) -> Dict[str, Any]:
    return {"items": db.get_latest_assessments(uid)}


@app.get("/profile")
def get_profile(uid: str = Depends(get_current_user_id)) -> Dict[str, Any]:
    return {"profile": db.get_profile(uid)}


@app.put("/profile")
def put_profile(profile: Dict[str, Any], uid: str = Depends(get_current_user_id)) -> Dict[str, Any]:
    saved = db.save_profile(uid, profile)
    return {"profile": saved}


@app.get("/foods")
def list_foods(category: Optional[str] = None, dosha: Optional[str] = None, q: Optional[str] = None) -> Dict[str, Any]:
    items = [it for it in ontology.food_corpus if it.get("category") != "avoid"]
    if category:
        items = [it for it in items if it.get("category", "").lower() == category.lower()]
    if dosha:
        dk = dosha.lower()
        items = [it for it in items if it.get("dosha_effect", {}).get(dk, 0) < 0]
    if q:
        ql = q.lower()
        items = [
            it for it in items
            if ql in it["name"].lower() or ql in it.get("sanskrit", "").lower() or ql in it.get("benefits", "").lower()
        ]
    return {"items": items, "total": len(items)}


@app.post("/generate-diet-plan")
async def generate_diet_plan_sync(
    diet_request: Dict[str, Any],
    uid: str = Depends(get_current_user_id),
) -> Dict[str, Any]:
    return await run_ke_rag_diet_pipeline(uid, diet_request)


@app.post("/diet-jobs/start")
async def start_diet_job(
    req: DietJobStartReq,
    background_tasks: BackgroundTasks,
    uid: str = Depends(get_current_user_id),
) -> Dict[str, Any]:
    job = db.create_diet_job(uid, req.dietRequest)
    background_tasks.add_task(_background_diet_job, job["id"], uid, req.dietRequest)
    return job


@app.get("/diet-jobs/latest")
def get_latest_job(uid: str = Depends(get_current_user_id)) -> Dict[str, Any]:
    return db.get_latest_diet_job(uid)


@app.get("/diet-jobs/{job_id}")
def get_job_status(job_id: str, uid: str = Depends(get_current_user_id)) -> Dict[str, Any]:
    job = db.get_diet_job(job_id, uid)
    if not job:
        raise HTTPException(status_code=404, detail="Diet job not found")
    return job


@app.post("/diet-logs")
def create_log(req: DietLogReq, uid: str = Depends(get_current_user_id)) -> Dict[str, Any]:
    return db.create_diet_log(uid, req.mealType, req.mealName, req.notes, req.adherence)


@app.get("/diet-logs")
def list_logs(limit: int = 30, uid: str = Depends(get_current_user_id)) -> Dict[str, Any]:
    return {"items": db.get_diet_logs(uid, limit=limit)}


@app.delete("/diet-logs/{log_id}")
def remove_log(log_id: str, uid: str = Depends(get_current_user_id)) -> Dict[str, Any]:
    ok = db.delete_diet_log(uid, log_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Log not found")
    return {"deleted": True, "id": log_id}


@app.post("/ai/chat")
async def rag_chat(req: ChatReq, uid: str = Depends(get_current_user_id)) -> Dict[str, Any]:
    if not req.messages:
        raise HTTPException(status_code=400, detail="Messages list cannot be empty.")

    last_user_msg = next(
        ((m.content or m.text or "") for m in reversed(req.messages) if m.role == "user"),
        "",
    )
    user_ctx = dict(req.userContext or {})
    saved_profile = db.get_profile(uid)
    if saved_profile and not user_ctx.get("allergies"):
        user_ctx["allergies"] = saved_profile.get("allergies", [])

    # Retrieve grounded Ayurvedic chunks
    retrieved = retriever.retrieve_for_chat(last_user_msg, user_context=user_ctx, top_k=6)
    # Check if user's question itself mentions a Viruddha Ahara pair!
    viruddha_check = ontology.check_viruddha(
        food_items=[last_user_msg],
        season_ritu=ontology.resolve_season(user_ctx.get("season"))["ritu"],
        meal_texts=[last_user_msg],
    )

    context_lines = "\n".join(
        f"- {r['name']} ({r.get('sanskrit', '')}) [Virya: {r.get('virya', '')}, Rasas: {','.join(r.get('rasas', []))}]: {r.get('benefits', '')} (Source: {r.get('source_citation', '')})"
        for r in retrieved
    )
    viruddha_notes = "\n".join(
        f"- ALERT ({v['severity']}): {v['rule']} — {v['reason']} ({v['citation']})"
        for v in viruddha_check["violations"]
    )

    system_prompt = (
        "You are AyurVarta, an Ayurvedic clinical assistant grounded in classical texts and our food ontology.\n"
        "Answer clearly, concisely, and warmly using bullet points where helpful. Avoid unverified medical claims.\n"
        "Always respect the user's dosha context, allergies, and any detected Viruddha Ahara alerts below.\n"
        "Cite the classical source(s) from the retrieved context when recommending foods.\n\n"
        f"USER CONTEXT:\n{user_ctx}\n\n"
        f"RETRIEVED AYURVEDIC KNOWLEDGE:\n{context_lines}\n"
    )
    if viruddha_notes:
        system_prompt += f"\nDETECTED VIRUDDHA AHARA WARNINGS:\n{viruddha_notes}\n"

    formatted_msgs = [{"role": "system", "content": system_prompt}]
    for m in req.messages[-10:]:
        role = "assistant" if m.role in ("bot", "assistant") else "user"
        formatted_msgs.append({"role": role, "content": m.content or m.text or ""})

    reply = await groq.chat_completion(formatted_msgs, temperature=0.55, max_tokens=1000)

    return {
        "reply": reply,
        "model": groq.model,
        "safety_flags": viruddha_check["violations"],
        "citations": [
            {"food": r["name"], "source": r.get("source_citation", "")}
            for r in retrieved[:4]
        ],
    }


@app.post("/ai/advice")
async def rag_advice(req: AdviceReq, uid: str = Depends(get_current_user_id)) -> Dict[str, Any]:
    latest = req.latest or {}
    profile = req.profile or db.get_profile(uid) or {}
    prakriti = latest.get("prakriti") or {"Vata": 1, "Pitta": 1, "Kapha": 1}
    vikriti_raw = latest.get("vikriti") or {}
    agni_raw = latest.get("agni") or {}

    diet_req = {
        "profile": {
            "prakriti": prakriti,
            "vikriti": {
                "vata": vikriti_raw.get("Vata") or vikriti_raw.get("Vishama") or 0,
                "pitta": vikriti_raw.get("Pitta") or vikriti_raw.get("Tikshna") or 0,
                "kapha": vikriti_raw.get("Kapha") or vikriti_raw.get("Manda") or 0,
            },
            "vikritiAgni4": vikriti_raw if "Sama" in vikriti_raw else None,
        },
        "health": {
            "agni": max(agni_raw.items(), key=lambda x: x[1])[0] if agni_raw else "sama",
            "digestionIssues": profile.get("digestionIssues", []),
        },
        "dietPreferences": {
            "dietType": (profile.get("dietType") or "vegetarian").lower(),
            "allergies": profile.get("allergies", []),
            "cuisine": ["North Indian"],
        },
        "environment": {},
    }
    ctx = ontology.build_context(diet_req)
    adherence_boosts = db.get_adherence_boosts(uid)
    retrieved, _, _ = retriever.retrieve_for_diet(ctx, adherence_boosts=adherence_boosts, top_k=8)

    context_lines = "\n".join(
        f"- {r['name']} ({r.get('source_citation', '')}): {r.get('benefits', '')}" for r in retrieved
    )
    system_prompt = (
        "You are AyurVarta Clinical AI. Generate a concise, structured daily Ayurvedic clinical brief "
        "using clean markdown headings and bullet points, grounded in the ontology context and retrieved foods."
    )
    user_prompt = (
        f"ONTOLOGY ANALYSIS:\n"
        f"- Dominant Dosha: {ctx['dominant_dosha']} (Secondary: {ctx['secondary_dosha']})\n"
        f"- Agni State: {ctx['agni_state']} -> {ctx['agni_info'].get('directive', '')}\n"
        f"- Pacifying Rasas: {ctx['pacifying_rasas']} | Gunas: {ctx['pacifying_gunas']}\n"
        f"- Season (Ritucharya): {ctx['season_info']['ritu']} ({ctx['season_info']['english']})\n"
        f"- Profile & History: {profile} | Latest: {latest}\n\n"
        f"RETRIEVED GROUNDED FOODS:\n{context_lines}\n\n"
        "Provide:\n"
        "1. **Constitutional & Agni Summary**\n"
        "2. **Top 3 Actions for Today**\n"
        "3. **Grounded Foods & Spices to Favor / Avoid** (include classical citations)\n"
        "4. **When to Retake Assessments**"
    )

    advice = await groq.chat_completion(
        [{"role": "system", "content": system_prompt}, {"role": "user", "content": user_prompt}],
        temperature=0.55,
        max_tokens=1100,
    )
    return {
        "advice": advice,
        "model": groq.model,
        "dominant_dosha": ctx["dominant_dosha"],
        "agni_state": ctx["agni_state"],
        "citations": [{"food": r["name"], "source": r.get("source_citation", "")} for r in retrieved[:4]],
    }
