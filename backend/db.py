import json
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

DB_PATH = Path(__file__).resolve().parent / "ayurvarta.db"


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    conn = get_conn()
    cur = conn.cursor()
    cur.executescript(
        """
        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            email TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            display_name TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'Dietitian',
            provider TEXT NOT NULL DEFAULT 'password',
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS assessments (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            type TEXT NOT NULL,
            scores_json TEXT NOT NULL,
            schema_name TEXT,
            disease_json TEXT,
            captured_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS profiles (
            user_id TEXT PRIMARY KEY,
            profile_json TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS diet_jobs (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            status TEXT NOT NULL,
            message TEXT NOT NULL,
            request_json TEXT NOT NULL,
            result_json TEXT,
            error_json TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS diet_logs (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            meal_type TEXT NOT NULL,
            meal_name TEXT NOT NULL,
            notes TEXT,
            adherence INTEGER NOT NULL DEFAULT 4,
            created_at TEXT NOT NULL
        );
        """
    )
    conn.commit()
    conn.close()


# ---- Users ----
def create_user(email: str, password_hash: str, display_name: str, role: str) -> Dict[str, Any]:
    conn = get_conn()
    uid = f"usr_{uuid.uuid4().hex[:12]}"
    now = _now_iso()
    conn.execute(
        "INSERT INTO users (id, email, password_hash, display_name, role, provider, created_at) VALUES (?, ?, ?, ?, ?, 'password', ?)",
        (uid, email.lower(), password_hash, display_name, role, now),
    )
    conn.commit()
    conn.close()
    return {"id": uid, "email": email.lower(), "displayName": display_name, "role": role, "provider": "password"}


def get_user_by_email(email: str) -> Optional[Dict[str, Any]]:
    conn = get_conn()
    row = conn.execute("SELECT * FROM users WHERE email = ?", (email.lower(),)).fetchone()
    conn.close()
    if not row:
        return None
    return {
        "id": row["id"],
        "email": row["email"],
        "password_hash": row["password_hash"],
        "displayName": row["display_name"],
        "role": row["role"],
        "provider": row["provider"],
    }


def get_user_by_id(uid: str) -> Optional[Dict[str, Any]]:
    conn = get_conn()
    row = conn.execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone()
    conn.close()
    if not row:
        return None
    return {
        "id": row["id"],
        "email": row["email"],
        "displayName": row["display_name"],
        "role": row["role"],
        "provider": row["provider"],
    }


# ---- Assessments ----
def save_assessment(
    user_id: str,
    atype: str,
    scores: Dict[str, Any],
    schema_name: Optional[str],
    disease: Optional[Dict[str, Any]],
    captured_at: str,
) -> Dict[str, Any]:
    conn = get_conn()
    aid = f"asm_{uuid.uuid4().hex[:12]}"
    conn.execute(
        "INSERT INTO assessments (id, user_id, type, scores_json, schema_name, disease_json, captured_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        (
            aid,
            user_id,
            atype,
            json.dumps(scores),
            schema_name,
            json.dumps(disease) if disease else None,
            captured_at,
        ),
    )
    conn.commit()
    conn.close()
    return {"id": aid, "type": atype, "scores": scores, "schema": schema_name, "disease": disease, "capturedAt": captured_at}


def get_latest_assessments(user_id: str) -> Dict[str, Any]:
    conn = get_conn()
    out: Dict[str, Any] = {}
    for atype in ("prakriti", "vikriti", "agni"):
        row = conn.execute(
            "SELECT * FROM assessments WHERE user_id = ? AND type = ? ORDER BY captured_at DESC LIMIT 1",
            (user_id, atype),
        ).fetchone()
        if row:
            out[atype] = {
                "id": row["id"],
                "scores": json.loads(row["scores_json"]),
                "schema": row["schema_name"],
                "disease": json.loads(row["disease_json"]) if row["disease_json"] else None,
                "capturedAt": row["captured_at"],
            }
    conn.close()
    return out


# ---- Medical Profile ----
def save_profile(user_id: str, profile: Dict[str, Any]) -> Dict[str, Any]:
    conn = get_conn()
    now = _now_iso()
    conn.execute(
        "INSERT INTO profiles (user_id, profile_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET profile_json=excluded.profile_json, updated_at=excluded.updated_at",
        (user_id, json.dumps(profile), now),
    )
    conn.commit()
    conn.close()
    return profile


def get_profile(user_id: str) -> Optional[Dict[str, Any]]:
    conn = get_conn()
    row = conn.execute("SELECT profile_json FROM profiles WHERE user_id = ?", (user_id,)).fetchone()
    conn.close()
    return json.loads(row["profile_json"]) if row else None


# ---- Diet Jobs ----
def create_diet_job(user_id: str, request_payload: Dict[str, Any]) -> Dict[str, Any]:
    conn = get_conn()
    jid = f"job_{uuid.uuid4().hex[:12]}"
    now = _now_iso()
    conn.execute(
        "INSERT INTO diet_jobs (id, user_id, status, message, request_json, created_at, updated_at) VALUES (?, ?, 'queued', ?, ?, ?, ?)",
        (jid, user_id, "Queued for Hybrid KE-RAG & Viruddha verification...", json.dumps(request_payload), now, now),
    )
    conn.commit()
    conn.close()
    return {"id": jid, "status": "queued", "message": "Queued for Hybrid KE-RAG & Viruddha verification..."}


def update_diet_job(
    job_id: str,
    status: str,
    message: str,
    result: Optional[Dict[str, Any]] = None,
    error: Optional[Dict[str, Any]] = None,
) -> None:
    conn = get_conn()
    now = _now_iso()
    conn.execute(
        "UPDATE diet_jobs SET status = ?, message = ?, result_json = ?, error_json = ?, updated_at = ? WHERE id = ?",
        (
            status,
            message,
            json.dumps(result) if result is not None else None,
            json.dumps(error) if error is not None else None,
            now,
            job_id,
        ),
    )
    conn.commit()
    conn.close()


def get_diet_job(job_id: str, user_id: str) -> Optional[Dict[str, Any]]:
    conn = get_conn()
    row = conn.execute(
        "SELECT * FROM diet_jobs WHERE id = ? AND user_id = ?", (job_id, user_id)
    ).fetchone()
    conn.close()
    if not row:
        return None
    return {
        "id": row["id"],
        "status": row["status"],
        "message": row["message"],
        "result": json.loads(row["result_json"]) if row["result_json"] else None,
        "error": json.loads(row["error_json"]) if row["error_json"] else None,
        "updatedAt": row["updated_at"],
    }


def get_latest_diet_job(user_id: str) -> Dict[str, Any]:
    conn = get_conn()
    row = conn.execute(
        "SELECT * FROM diet_jobs WHERE user_id = ? ORDER BY created_at DESC LIMIT 1",
        (user_id,),
    ).fetchone()
    conn.close()
    if not row:
        return {"id": None, "status": "none", "message": ""}
    return {
        "id": row["id"],
        "status": row["status"],
        "message": row["message"],
        "result": json.loads(row["result_json"]) if row["result_json"] else None,
        "error": json.loads(row["error_json"]) if row["error_json"] else None,
        "updatedAt": row["updated_at"],
    }


# ---- Diet Logs (and Adherence Feedback Loop) ----
def create_diet_log(
    user_id: str, meal_type: str, meal_name: str, notes: str, adherence: int
) -> Dict[str, Any]:
    conn = get_conn()
    lid = f"log_{uuid.uuid4().hex[:12]}"
    now = _now_iso()
    conn.execute(
        "INSERT INTO diet_logs (id, user_id, meal_type, meal_name, notes, adherence, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        (lid, user_id, meal_type, meal_name, notes, adherence, now),
    )
    conn.commit()
    conn.close()
    return {
        "id": lid,
        "mealType": meal_type,
        "mealName": meal_name,
        "notes": notes,
        "adherence": adherence,
        "createdAt": now,
    }


def get_diet_logs(user_id: str, limit: int = 30) -> List[Dict[str, Any]]:
    conn = get_conn()
    rows = conn.execute(
        "SELECT * FROM diet_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT ?",
        (user_id, limit),
    ).fetchall()
    conn.close()
    return [
        {
            "id": r["id"],
            "mealType": r["meal_type"],
            "mealName": r["meal_name"],
            "notes": r["notes"],
            "adherence": r["adherence"],
            "createdAt": r["created_at"],
        }
        for r in rows
    ]


def delete_diet_log(user_id: str, log_id: str) -> bool:
    conn = get_conn()
    cur = conn.execute(
        "DELETE FROM diet_logs WHERE id = ? AND user_id = ?", (log_id, user_id)
    )
    conn.commit()
    deleted = cur.rowcount > 0
    conn.close()
    return deleted


def get_adherence_boosts(user_id: str) -> Dict[str, float]:
    """Converts meal adherence logs (1-5) into [-1.0..+1.0] feedback weights for RAG reranking."""
    logs = get_diet_logs(user_id, limit=50)
    boosts: Dict[str, float] = {}
    for log in logs:
        name = (log.get("mealName") or "").strip().lower()
        if not name:
            continue
        score = (float(log.get("adherence", 3)) - 3.0) / 2.0
        boosts[name] = boosts.get(name, 0.0) + score
    return boosts
