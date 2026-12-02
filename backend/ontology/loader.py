import json
import math
import re
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from rapidfuzz import fuzz

ONTOLOGY_DIR = Path(__file__).resolve().parent


class AyurvedicOntology:
    """
    Deterministic Ayurvedic clinical ontology engine.
    Encodes Tridosha math, Shad-Rasa modulation matrix, Vimshati Guna,
    Chaturvidha Agni, Ritucharya seasons, and Charaka's 18 Viruddha Ahara rules.
    """

    def __init__(self) -> None:
        with open(ONTOLOGY_DIR / "dosha_rules.json", "r", encoding="utf-8") as f:
            self.dosha_rules = json.load(f)
        with open(ONTOLOGY_DIR / "viruddha_rules.json", "r", encoding="utf-8") as f:
            self.viruddha_rules = json.load(f)
        with open(ONTOLOGY_DIR / "ritu_charya.json", "r", encoding="utf-8") as f:
            self.ritu_charya = json.load(f)
        with open(ONTOLOGY_DIR / "food_corpus.json", "r", encoding="utf-8") as f:
            self.food_corpus: List[Dict[str, Any]] = json.load(f)

        self.foods_by_name: Dict[str, Dict[str, Any]] = {
            item["name"].lower(): item for item in self.food_corpus
        }

    @staticmethod
    def normalize_dosha_vector(scores: Dict[str, Any]) -> Dict[str, float]:
        v = float(scores.get("vata") or scores.get("Vata") or 0.0)
        p = float(scores.get("pitta") or scores.get("Pitta") or 0.0)
        k = float(scores.get("kapha") or scores.get("Kapha") or 0.0)
        total = v + p + k
        if total <= 0:
            return {"vata": 0.34, "pitta": 0.33, "kapha": 0.33}
        return {
            "vata": round(v / total, 4),
            "pitta": round(p / total, 4),
            "kapha": round(k / total, 4),
        }

    def compute_displacement(
        self, prakriti: Dict[str, Any], vikriti: Dict[str, Any]
    ) -> Tuple[Dict[str, float], Dict[str, float], Dict[str, float], str, str]:
        """
        Computes normalized Prakriti P, normalized Vikriti V, and displacement Delta = V - P.
        Returns (P_vec, V_vec, delta_vec, dominant_dosha, secondary_dosha).
        """
        p_vec = self.normalize_dosha_vector(prakriti)
        v_raw_sum = (
            float(vikriti.get("vata") or vikriti.get("Vata") or 0)
            + float(vikriti.get("pitta") or vikriti.get("Pitta") or 0)
            + float(vikriti.get("kapha") or vikriti.get("Kapha") or 0)
        )
        v_vec = self.normalize_dosha_vector(vikriti) if v_raw_sum > 0 else dict(p_vec)

        delta = {
            d: round(v_vec[d] - p_vec[d], 4) for d in ("vata", "pitta", "kapha")
        }

        # Combined therapeutic priority weights: current vikriti + baseline prakriti
        priority = {
            d: (0.65 * v_vec[d] + 0.35 * p_vec[d]) for d in ("vata", "pitta", "kapha")
        }
        ordered = sorted(priority.items(), key=lambda x: x[1], reverse=True)
        dominant = ordered[0][0].capitalize()
        secondary = ordered[1][0].capitalize()
        return p_vec, v_vec, delta, dominant, secondary

    def resolve_agni_state(self, agni_raw: str, vikriti_agni4: Optional[Dict[str, Any]] = None) -> str:
        if vikriti_agni4:
            mapped = {
                "sama": float(vikriti_agni4.get("sama") or vikriti_agni4.get("Sama") or 0),
                "vishama": float(vikriti_agni4.get("vishama") or vikriti_agni4.get("Vishama") or 0),
                "tikshna": float(vikriti_agni4.get("tikshna") or vikriti_agni4.get("Tikshna") or 0),
                "manda": float(vikriti_agni4.get("manda") or vikriti_agni4.get("Manda") or 0),
            }
            if max(mapped.values()) > 0:
                return max(mapped.items(), key=lambda x: x[1])[0]

        val = (agni_raw or "").strip().lower()
        mapping = {
            "irregular": "vishama",
            "vishama": "vishama",
            "strong": "tikshna",
            "tikshna": "tikshna",
            "sharp": "tikshna",
            "weak": "manda",
            "manda": "manda",
            "balanced": "sama",
            "sama": "sama",
        }
        return mapping.get(val, "sama")

    def resolve_season(self, season_input: Optional[str] = None) -> Dict[str, Any]:
        s_map = self.ritu_charya["english_season_map"]
        ritus = self.ritu_charya["ritus"]

        ritu_key = None
        if season_input:
            cleaned = season_input.strip().lower().replace(" ", "_")
            if cleaned in ritus:
                ritu_key = cleaned
            elif cleaned in s_map:
                ritu_key = s_map[cleaned]

        if not ritu_key:
            month = datetime.now().month
            for k, info in ritus.items():
                if month in info["months"]:
                    ritu_key = k
                    break
        ritu_key = ritu_key or "hemanta"
        info = dict(ritus[ritu_key])
        info["ritu"] = ritu_key
        return info

    def get_pacifying_rasas(self, dosha: str) -> List[str]:
        d = dosha.lower()
        return self.dosha_rules["doshas"].get(d, {}).get("pacifying_rasas", ["madhura"])

    def get_aggravating_rasas(self, dosha: str) -> List[str]:
        d = dosha.lower()
        return self.dosha_rules["doshas"].get(d, {}).get("aggravating_rasas", [])

    def get_pacifying_gunas(self, dosha: str) -> List[str]:
        d = dosha.lower()
        return self.dosha_rules["doshas"].get(d, {}).get("pacifying_gunas", [])

    def score_food_dosha_alignment(
        self, food: Dict[str, Any], p_vec: Dict[str, float], v_vec: Dict[str, float]
    ) -> float:
        """
        Computes cosine-like alignment between food's dosha_effect I_f and pacification target -T_dosha.
        """
        eff = food.get("dosha_effect", {})
        i_vec = [float(eff.get("vata", 0)), float(eff.get("pitta", 0)), float(eff.get("kapha", 0))]
        target = [
            -(0.65 * v_vec["vata"] + 0.35 * p_vec["vata"]),
            -(0.65 * v_vec["pitta"] + 0.35 * p_vec["pitta"]),
            -(0.65 * v_vec["kapha"] + 0.35 * p_vec["kapha"]),
        ]
        dot = sum(a * b for a, b in zip(i_vec, target))
        norm_i = math.sqrt(sum(a * a for a in i_vec)) or 1.0
        norm_t = math.sqrt(sum(b * b for b in target)) or 1.0
        return round(dot / (norm_i * norm_t), 4)

    @staticmethod
    def _token_match(text_lower: str, aliases: List[str]) -> Optional[str]:
        for alias in aliases:
            pattern = r"\b" + re.escape(alias.lower()) + r"\b"
            if re.search(pattern, text_lower):
                return alias
            if len(alias) >= 5 and fuzz.partial_ratio(alias.lower(), text_lower) >= 92:
                return alias
        return None

    def check_viruddha(
        self,
        food_items: List[str],
        season_ritu: Optional[str] = None,
        meal_texts: Optional[List[str]] = None,
    ) -> Dict[str, Any]:
        """
        Evaluates all recommended items and meal text blocks against Charaka's Viruddha rules.
        """
        items_lower = [str(f).strip().lower() for f in food_items if f]
        combined_blob = " | ".join(items_lower + [t.lower() for t in (meal_texts or []) if t])

        violations: List[Dict[str, Any]] = []
        checked_pairs = 0

        for rule in self.viruddha_rules["combination_rules"]:
            checked_pairs += 1
            # Check explicit phrases first (e.g., "heated honey")
            if rule.get("phrases"):
                for phrase in rule["phrases"]:
                    if phrase.lower() in combined_blob:
                        violations.append({
                            "rule_id": rule["id"],
                            "rule": rule["name"],
                            "severity": rule["severity"],
                            "citation": rule["citation"],
                            "reason": rule["reason"],
                            "matched": phrase,
                        })
                        break

            # Pairwise checks within individual meal descriptions or across global list
            blocks_to_scan = [t.lower() for t in (meal_texts or []) if t]
            if not blocks_to_scan:
                blocks_to_scan = [combined_blob]

            for block in blocks_to_scan:
                m_a = self._token_match(block, rule["group_a"])
                m_b = self._token_match(block, rule["group_b"])
                if m_a and m_b:
                    if not any(v["rule_id"] == rule["id"] for v in violations):
                        violations.append({
                            "rule_id": rule["id"],
                            "rule": rule["name"],
                            "severity": rule["severity"],
                            "citation": rule["citation"],
                            "reason": rule["reason"],
                            "matched": f"{m_a} + {m_b}",
                        })

        if season_ritu:
            for s_rule in self.viruddha_rules.get("seasonal_rules", []):
                if season_ritu in s_rule["seasons"]:
                    m = self._token_match(combined_blob, [s_rule["food"]])
                    if m:
                        violations.append({
                            "rule_id": f"seasonal_{s_rule['food']}",
                            "rule": f"Kala Viruddha ({s_rule['food']} in {season_ritu})",
                            "severity": s_rule["severity"],
                            "citation": s_rule["citation"],
                            "reason": s_rule["note"],
                            "matched": m,
                        })

        has_critical = any(v["severity"] == "critical" for v in violations)
        return {
            "passed": not has_critical,
            "checked_rules": checked_pairs,
            "violations": violations,
        }

    def build_context(self, diet_request: Dict[str, Any]) -> Dict[str, Any]:
        profile = diet_request.get("profile", {})
        health = diet_request.get("health", {})
        prefs = diet_request.get("dietPreferences", {})
        env = diet_request.get("environment", {})

        p_vec, v_vec, delta, dominant, secondary = self.compute_displacement(
            profile.get("prakriti", {}),
            profile.get("vikriti", {}),
        )
        agni_state = self.resolve_agni_state(
            health.get("agni", ""),
            profile.get("vikritiAgni4"),
        )
        season_info = self.resolve_season(env.get("season"))
        pacifying_rasas = self.get_pacifying_rasas(dominant)
        aggravating_rasas = self.get_aggravating_rasas(dominant)
        pacifying_gunas = self.get_pacifying_gunas(dominant)

        return {
            "p_vec": p_vec,
            "v_vec": v_vec,
            "delta": delta,
            "dominant_dosha": dominant,
            "secondary_dosha": secondary,
            "agni_state": agni_state,
            "agni_info": self.dosha_rules["agni_states"].get(agni_state, {}),
            "dosha_guidance": self.dosha_rules["doshas"].get(dominant.lower(), {}).get("clinical_guidance", ""),
            "season_info": season_info,
            "pacifying_rasas": pacifying_rasas,
            "aggravating_rasas": aggravating_rasas,
            "pacifying_gunas": pacifying_gunas,
            "allergies": [a.strip().lower() for a in prefs.get("allergies", []) if a],
            "diet_type": (prefs.get("dietType") or "vegetarian").lower(),
            "cuisines": prefs.get("cuisine") or ["North Indian"],
            "disease": profile.get("disease") or {},
            "digestion_issues": health.get("digestionIssues") or [],
        }
