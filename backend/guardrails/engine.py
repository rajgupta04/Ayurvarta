from typing import Any, Dict, List
from rapidfuzz import fuzz
from ontology.loader import AyurvedicOntology


class GuardrailsEngine:
    """
    Multi-layer Clinical Safety & Verification Engine:
    1. Allergy Cross-Check (hard removal + violation logging)
    2. Viruddha Ahara Incompatibility Check (Charaka's 18 rules)
    3. CRAG Grounding Score Evaluation (fraction grounded in retrieved corpus)
    4. Classical Citation & Virya/Rasa Provenance Injection
    """

    def __init__(self, ontology: AyurvedicOntology) -> None:
        self.ontology = ontology

    @staticmethod
    def _extract_names(items: List[Any]) -> List[str]:
        out: List[str] = []
        for it in items or []:
            if isinstance(it, dict):
                name = it.get("name") or ""
            else:
                name = str(it)
            if name.strip():
                out.append(name.strip())
        return out

    def _match_corpus_item(
        self, name: str, retrieved_foods: List[Dict[str, Any]]
    ) -> Dict[str, Any] | None:
        nl = name.lower()
        for rf in retrieved_foods:
            rname = rf["name"].lower()
            if rname == nl or rname in nl or nl in rname:
                return rf
            if fuzz.token_set_ratio(rname, nl) >= 82:
                return rf
        # Also check full ontology corpus
        for rf in self.ontology.food_corpus:
            rname = rf["name"].lower()
            if rname == nl or rname in nl or nl in rname:
                return rf
            if fuzz.token_set_ratio(rname, nl) >= 85:
                return rf
        return None

    def validate_and_enrich(
        self,
        plan: Dict[str, Any],
        ctx: Dict[str, Any],
        retrieved_foods: List[Dict[str, Any]],
        latency_ms: int = 0,
        engine_used: str = "groq",
        model_name: str = "openai/gpt-oss-120b",
    ) -> Dict[str, Any]:
        allergies = [a.lower() for a in ctx.get("allergies", []) if a]
        allergy_blocked: List[Dict[str, str]] = []

        # 1. Allergy Cross-Check & Citation Injection on Recommended Foods
        raw_rec_sec = plan.get("recommendedFoods")
        if isinstance(raw_rec_sec, dict):
            rec_items = raw_rec_sec.get("items", [])
        elif isinstance(raw_rec_sec, list):
            rec_items = raw_rec_sec
        else:
            rec_items = []
        if not rec_items:
            rec_items = [f["name"] for f in retrieved_foods[:8]]
        safe_rec_items: List[Any] = []
        grounded_count = 0
        citations_collected: List[Dict[str, str]] = []

        for raw_item in rec_items:
            name = raw_item.get("name") if isinstance(raw_item, dict) else str(raw_item)
            matched = self._match_corpus_item(name, retrieved_foods)
            item_allergens = {a.lower() for a in (matched or {}).get("allergens", [])}
            name_lower = name.lower()

            flagged_allergen = None
            for al in allergies:
                if al in item_allergens or al in name_lower:
                    flagged_allergen = al
                    break
                if al in ("milk", "dairy", "lactose") and (item_allergens & {"dairy", "lactose"}):
                    flagged_allergen = al
                    break

            if flagged_allergen:
                allergy_blocked.append({"item": name, "allergen": flagged_allergen})
                continue

            if matched:
                grounded_count += 1
                citation = matched.get("source_citation", "Curated Ayurvedic Corpus")
                safe_rec_items.append(
                    {
                        "name": name,
                        "virya": matched.get("virya", "").capitalize(),
                        "rasas": [r.capitalize() for r in matched.get("rasas", [])],
                        "source": citation,
                    }
                )
                if not any(c["source"] == citation for c in citations_collected):
                    citations_collected.append(
                        {"food": name, "source": citation}
                    )
            else:
                safe_rec_items.append(
                    {
                        "name": name,
                        "source": raw_item.get("source", "Clinical LLM Synthesis")
                        if isinstance(raw_item, dict)
                        else "Clinical LLM Synthesis",
                    }
                )

        if "recommendedFoods" not in plan or not isinstance(plan["recommendedFoods"], dict):
            plan["recommendedFoods"] = {"title": "Foods to Favor", "icon": "programs-icon.png", "items": []}
        plan["recommendedFoods"]["items"] = safe_rec_items

        # 2. Extract meal descriptions & check Viruddha Ahara
        raw_meal_sec = plan.get("dailyMealPlan")
        if isinstance(raw_meal_sec, dict):
            meals = raw_meal_sec.get("meals", [])
        elif isinstance(raw_meal_sec, list):
            meals = raw_meal_sec
            plan["dailyMealPlan"] = {"title": "Daily Meal Rhythm", "meals": meals}
        else:
            meals = []
            plan["dailyMealPlan"] = {"title": "Daily Meal Rhythm", "meals": []}
        meal_texts = [
            f"{m.get('name', '')}: {m.get('description', '')}"
            for m in meals
            if isinstance(m, dict)
        ]
        all_food_names = self._extract_names(safe_rec_items)

        viruddha_res = self.ontology.check_viruddha(
            food_items=all_food_names,
            season_ritu=ctx["season_info"]["ritu"],
            meal_texts=meal_texts,
        )

        # 3. CRAG Grounding Score
        total_rec = max(len(safe_rec_items), 1)
        grounding_score = round(grounded_count / total_rec, 2)

        # Inject allergy exclusions into foodsToAvoid if any were caught
        raw_avoid_sec = plan.get("foodsToAvoid")
        if isinstance(raw_avoid_sec, dict):
            avoid_items = list(raw_avoid_sec.get("items", []))
        elif isinstance(raw_avoid_sec, list):
            avoid_items = list(raw_avoid_sec)
        else:
            avoid_items = []
        for blk in allergy_blocked:
            tag = f"{blk['item']} (Excluded: {blk['allergen']} allergy)"
            if tag not in avoid_items:
                avoid_items.insert(0, tag)
        plan["foodsToAvoid"] = {
            "title": raw_avoid_sec.get("title", "Reduce or Avoid") if isinstance(raw_avoid_sec, dict) else "Reduce or Avoid",
            "icon": "support-icon.png",
            "items": avoid_items,
        }

        plan["viruddha_safety_checks"] = {
            "passed": viruddha_res["passed"] and len(allergy_blocked) == 0,
            "checked_rules": viruddha_res["checked_rules"],
            "warnings": viruddha_res["violations"],
            "allergy_blocked": allergy_blocked,
        }

        plan["rag_metadata"] = {
            "engine": engine_used,
            "model": model_name,
            "retrieved_count": len(retrieved_foods),
            "grounding_score": grounding_score,
            "crag_status": "grounded" if grounding_score >= 0.7 else "re_retrieve_advised",
            "citations": citations_collected[:8],
            "season_ritu": f"{ctx['season_info']['ritu'].capitalize()} ({ctx['season_info']['english']})",
            "latency_ms": latency_ms,
        }
        return plan
