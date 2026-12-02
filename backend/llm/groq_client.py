import asyncio
import json
import os
import re
from typing import Any, Dict, List, Optional
import httpx

GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"


def _extract_json(text: str) -> Dict[str, Any]:
    text = (text or "").strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", text)
    if fence:
        text = fence.group(1).strip()
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        start = text.find("{")
        end = text.rfind("}")
        if start != -1 and end != -1 and end > start:
            parsed = json.loads(text[start : end + 1])
        else:
            raise
    if isinstance(parsed, list) and parsed and isinstance(parsed[0], dict):
        return parsed[0]
    if not isinstance(parsed, dict):
        raise ValueError("LLM output JSON root must be an object")
    return parsed


class GroqClient:
    """Async Groq API client targeting openai/gpt-oss-120b."""

    def __init__(self) -> None:
        self.api_key = os.getenv("GROQ_API_KEY", "").strip()
        self.model = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b").strip() or "openai/gpt-oss-120b"

    def refresh_env(self) -> None:
        self.api_key = os.getenv("GROQ_API_KEY", "").strip()
        self.model = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b").strip() or "openai/gpt-oss-120b"

    async def chat_completion(
        self,
        messages: List[Dict[str, str]],
        temperature: float = 0.5,
        max_tokens: int = 1800,
        json_mode: bool = False,
    ) -> str:
        self.refresh_env()
        if not self.api_key:
            raise RuntimeError("GROQ_API_KEY is not configured in backend/.env")

        payload: Dict[str, Any] = {
            "model": self.model,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
        }
        if "gpt-oss" in self.model.lower():
            payload["reasoning_effort"] = "low"
        if json_mode:
            payload["response_format"] = {"type": "json_object"}

        async with httpx.AsyncClient(timeout=45.0) as client:
            for attempt in range(4):
                resp = await client.post(
                    GROQ_URL,
                    headers={
                        "Authorization": f"Bearer {self.api_key}",
                        "Content-Type": "application/json",
                    },
                    json=payload,
                )
                if resp.status_code == 400:
                    err_txt = resp.text.lower()
                    if "response_format" in err_txt or json_mode:
                        payload.pop("response_format", None)
                        json_mode = False
                        continue
                    if "reasoning_effort" in err_txt:
                        payload.pop("reasoning_effort", None)
                        continue
                if resp.status_code == 429 and attempt < 3:
                    wait_match = re.search(r"try again in\s*([0-9.]+)s", resp.text, re.I)
                    wait_sec = min(float(wait_match.group(1)) + 0.5, 8.0) if wait_match else 3.0
                    await asyncio.sleep(wait_sec)
                    continue
                if resp.status_code >= 400:
                    raise RuntimeError(f"Groq API error ({resp.status_code}): {resp.text}")

                data = resp.json()
                choice = data.get("choices", [{}])[0]
                msg = choice.get("message", {})
                content = (msg.get("content") or "").strip()
                if not content:
                    # Reasoning consumed completion tokens; boost budget & ensure low reasoning effort
                    if attempt < 3:
                        payload["max_tokens"] = min(int(payload.get("max_tokens", 1600)) + 1000, 4096)
                        if "gpt-oss" in self.model.lower():
                            payload["reasoning_effort"] = "low"
                        continue
                    raise RuntimeError("Empty response from Groq API")
                return content

            raise RuntimeError("Groq API retry limit exceeded")

    async def generate_diet_plan_json(
        self,
        ctx: Dict[str, Any],
        retrieved_foods: List[Dict[str, Any]],
        avoid_candidates: List[Dict[str, Any]],
        diet_request: Dict[str, Any],
        correction_hint: Optional[str] = None,
    ) -> Dict[str, Any]:
        grounded_foods_text = "\n".join(
            f"- {f['name']} | {f['category']} | rasas={','.join(f.get('rasas', []))} | virya={f.get('virya', '')}"
            for f in retrieved_foods[:14]
        )
        avoid_text = ", ".join(f["name"] for f in avoid_candidates[:6])

        system_prompt = (
            "You are AyurVarta Clinical AI (Charaka/Sushruta Ayurveda). Output ONLY valid JSON.\n"
            "Rules: Use EXACT food names from GROUNDED FOODS in recommendedFoods.items; "
            "exclude allergies and dietType conflicts; never pair Viruddha Ahara (milk+fish, milk+sour fruit, heated honey, curd at night, iced drinks+hot meal)."
        )

        schema_compact = (
            '{"summary":"str","doshaProfile":{"dominant":"str","secondary":"str","agni":"str","goals":["3 items"]},'
            '"rasaFocus":{"favor":["str"],"reduce":["str"]},"gunaFocus":{"favor":["str"],"reduce":["str"]},'
            '"dailyMealPlan":{"title":"Daily Meal Rhythm","meals":[{"name":"Early Morning (6:30 AM)","description":"str"},'
            '{"name":"Breakfast (8:00 AM)","description":"str"},{"name":"Lunch (12:30 PM)","description":"str"},'
            '{"name":"Snack (4:00 PM)","description":"str"},{"name":"Dinner (7:00 PM)","description":"str"}]},'
            '"recommendedFoods":{"title":"Foods to Favor","icon":"programs-icon.png","items":["8-10 EXACT names from GROUNDED FOODS"]},'
            '"foodsToAvoid":{"title":"Reduce or Avoid","icon":"support-icon.png","items":["5-7 items"]},'
            '"lifestyleTips":{"title":"Lifestyle & Dinacharya","icon":"consultation-icon.png","items":["4 items"]},'
            '"seasonalTips":{"title":"Seasonal Guidance","tips":[{"season":"str","note":"str"}]},'
            '"hydration":{"title":"Hydration","points":["2 items"]},'
            '"spices":{"title":"Spices","favor":["str"],"moderate":["str"],"reduce":["str"]}}'
        )

        user_prompt = (
            f"PROFILE: Dominant={ctx['dominant_dosha']}, Secondary={ctx['secondary_dosha']}, "
            f"Agni={ctx['agni_state']} ({ctx['agni_info'].get('directive', '')}), "
            f"Condition={ctx.get('disease', {}).get('disease', 'None')}, Issues={ctx.get('digestion_issues', [])}, "
            f"Diet={ctx['diet_type']}, Allergies(EXCLUDE)={ctx['allergies']}, Cuisine={ctx['cuisines']}, "
            f"Season={ctx['season_info']['ritu']}({ctx['season_info']['english']}), "
            f"PacifyingRasas={ctx['pacifying_rasas']}, PacifyingGunas={ctx['pacifying_gunas']}, "
            f"Goal={diet_request.get('goals', {}).get('primaryGoal', 'Balance doshas')}\n"
            f"GROUNDED FOODS:\n{grounded_foods_text}\n"
            f"AVOID CANDIDATES: {avoid_text}\n"
            f"JSON SCHEMA: {schema_compact}"
        )
        if correction_hint:
            user_prompt += f"\nFIX REQUIRED: {correction_hint}"

        raw = await self.chat_completion(
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            temperature=0.3,
            max_tokens=2400,
            json_mode=True,
        )
        return _extract_json(raw)
