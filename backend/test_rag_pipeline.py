import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from guardrails.engine import GuardrailsEngine
from ontology.loader import AyurvedicOntology
from rag.retriever import HybridAyurvedicRetriever


def test_ontology_and_rag() -> None:
    ont = AyurvedicOntology()
    retriever = HybridAyurvedicRetriever(ont)
    guardrails = GuardrailsEngine(ont)

    req = {
        "profile": {
            "prakriti": {"vata": 2, "pitta": 4, "kapha": 1},
            "vikriti": {"vata": 1, "pitta": 4, "kapha": 0},
            "vikritiAgni4": {"Sama": 1, "Vishama": 0, "Tikshna": 4, "Manda": 0},
            "disease": {"category": "Digestive Disorders", "disease": "GERD (acid reflux)"},
        },
        "health": {"agni": "strong", "digestionIssues": ["Acidity"]},
        "dietPreferences": {"dietType": "vegetarian", "allergies": ["lactose"], "cuisine": ["North Indian"]},
        "environment": {"season": "summer"},
        "goals": {"primaryGoal": "Cool Pitta"},
    }

    ctx = ont.build_context(req)
    assert ctx["dominant_dosha"] == "Pitta", f"Expected Pitta, got {ctx['dominant_dosha']}"
    assert ctx["agni_state"] == "tikshna", f"Expected tikshna, got {ctx['agni_state']}"

    foods, avoid, q = retriever.retrieve_for_diet(ctx, top_k=12)
    assert len(foods) >= 8, "Should retrieve >= 8 grounded foods"
    assert all("lactose" not in f.get("allergens", []) for f in foods), "Allergen lactose leaked!"

    # Viruddha check must catch milk + fish and heated honey
    v_bad = ont.check_viruddha(["Milk", "Fish", "Heated honey"])
    assert not v_bad["passed"], "Should flag critical Viruddha violations!"
    assert len(v_bad["violations"]) >= 2

    # Guardrail verification test
    sample_plan = {
        "recommendedFoods": {"items": [foods[0]["name"], foods[1]["name"], "Warm Milk with Cardamom"]},
        "foodsToAvoid": {"items": ["Chili"]},
        "dailyMealPlan": {"meals": [{"name": "Lunch", "description": f"{foods[0]['name']} with {foods[1]['name']}"}]},
    }
    res = guardrails.validate_and_enrich(sample_plan, ctx, foods, latency_ms=120)
    assert len(res["viruddha_safety_checks"]["allergy_blocked"]) == 1, "Should strip milk for lactose allergy!"
    assert res["rag_metadata"]["grounding_score"] == 1.0
    print("ALL BACKEND ONTOLOGY + HYBRID RAG + GUARDRAIL TESTS PASSED!")


if __name__ == "__main__":
    test_ontology_and_rag()
