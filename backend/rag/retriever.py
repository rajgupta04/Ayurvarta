import math
import re
from typing import Any, Dict, List, Optional, Tuple
import networkx as nx
import numpy as np
from sklearn.decomposition import TruncatedSVD
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity

from ontology.loader import AyurvedicOntology


def _tokenize(text: str) -> List[str]:
    return re.findall(r"[a-z0-9]+", (text or "").lower())


class BM25Index:
    """Lightweight BM25Okapi lexical retriever."""

    def __init__(self, docs: List[str], k1: float = 1.5, b: float = 0.75) -> None:
        self.k1 = k1
        self.b = b
        self.tokenized_docs = [_tokenize(d) for d in docs]
        self.doc_count = len(self.tokenized_docs)
        self.avgdl = (
            sum(len(d) for d in self.tokenized_docs) / self.doc_count
            if self.doc_count
            else 1.0
        )
        self.df: Dict[str, int] = {}
        for doc in self.tokenized_docs:
            for term in set(doc):
                self.df[term] = self.df.get(term, 0) + 1

    def score(self, query: str) -> List[float]:
        q_terms = _tokenize(query)
        scores = [0.0] * self.doc_count
        for idx, doc in enumerate(self.tokenized_docs):
            if not doc:
                continue
            tf_map: Dict[str, int] = {}
            for t in doc:
                tf_map[t] = tf_map.get(t, 0) + 1
            dl = len(doc)
            total = 0.0
            for term in q_terms:
                if term not in tf_map:
                    continue
                df = self.df.get(term, 0)
                idf = math.log((self.doc_count - df + 0.5) / (df + 0.5) + 1.0)
                tf = tf_map[term]
                num = tf * (self.k1 + 1.0)
                den = tf + self.k1 * (1.0 - self.b + self.b * (dl / self.avgdl))
                total += idf * (num / den)
            scores[idx] = total
        return scores


class HybridAyurvedicRetriever:
    """
    Hybrid KE-RAG Retriever combining:
    1. Dense Vector Search (TF-IDF + SVD latent semantic space)
    2. Sparse Lexical BM25 Search
    3. Ayurvedic Knowledge Graph Traversal (NetworkX triples)
    4. Reciprocal Rank Fusion (RRF) + Dosha Cosine Alignment + Adherence Feedback
    """

    def __init__(self, ontology: AyurvedicOntology) -> None:
        self.ontology = ontology
        self.corpus = ontology.food_corpus

        # Build textual chunks for indexing
        self.doc_texts = [
            " ".join(
                [
                    item["name"],
                    item.get("sanskrit", ""),
                    item.get("category", ""),
                    " ".join(item.get("rasas", [])),
                    " ".join(item.get("gunas", [])),
                    item.get("virya", ""),
                    item.get("vipaka", ""),
                    item.get("benefits", ""),
                    item.get("text_chunk", ""),
                ]
            )
            for item in self.corpus
        ]

        # Sparse BM25 index
        self.bm25 = BM25Index(self.doc_texts)

        # Dense semantic index (TF-IDF + TruncatedSVD)
        self.vectorizer = TfidfVectorizer(ngram_range=(1, 2), stop_words="english")
        tfidf_matrix = self.vectorizer.fit_transform(self.doc_texts)
        n_components = min(32, tfidf_matrix.shape[0] - 1, tfidf_matrix.shape[1] - 1)
        if n_components >= 4:
            self.svd: Optional[TruncatedSVD] = TruncatedSVD(
                n_components=n_components, random_state=42
            )
            self.dense_matrix = self.svd.fit_transform(tfidf_matrix)
        else:
            self.svd = None
            self.dense_matrix = tfidf_matrix.toarray()

        # Build Ayurvedic Knowledge Graph
        self.kg = self._build_knowledge_graph()

    def _build_knowledge_graph(self) -> nx.DiGraph:
        g = nx.DiGraph()
        # Rasa <-> Dosha edges
        for rasa, r_info in self.ontology.dosha_rules["rasas"].items():
            g.add_node(f"rasa:{rasa}", kind="rasa")
            for dosha, eff in r_info["dosha_effect"].items():
                if eff < 0:
                    g.add_edge(f"rasa:{rasa}", f"dosha:{dosha}", relation="pacifies", weight=abs(eff))
                elif eff > 0:
                    g.add_edge(f"rasa:{rasa}", f"dosha:{dosha}", relation="aggravates", weight=eff)

        # Food <-> Rasa, Agni, Season edges
        for item in self.corpus:
            f_node = f"food:{item['id']}"
            g.add_node(f_node, kind="food", category=item["category"], name=item["name"])
            for rasa in item.get("rasas", []):
                g.add_edge(f_node, f"rasa:{rasa}", relation="has_rasa")
            for agni in item.get("agni_suitability", []):
                g.add_edge(f_node, f"agni:{agni}", relation="suits_agni")
            for ritu in item.get("seasons_favor", []):
                g.add_edge(f_node, f"ritu:{ritu}", relation="favors_season")
        return g

    def _dense_scores(self, query: str) -> List[float]:
        q_tfidf = self.vectorizer.transform([query])
        q_vec = self.svd.transform(q_tfidf) if self.svd is not None else q_tfidf.toarray()
        sims = cosine_similarity(q_vec, self.dense_matrix)[0]
        return [float(x) for x in sims]

    def _graph_score(
        self,
        item: Dict[str, Any],
        dominant_dosha: str,
        agni_state: str,
        season_ritu: str,
        pacifying_rasas: List[str],
    ) -> float:
        f_node = f"food:{item['id']}"
        if f_node not in self.kg:
            return 0.0
        score = 0.0
        # Traverse Food -> Rasa -> Dosha pacification paths
        for _, target, data in self.kg.out_edges(f_node, data=True):
            if data.get("relation") == "has_rasa":
                rasa_name = target.split(":", 1)[1]
                if rasa_name in pacifying_rasas:
                    score += 1.5
                if self.kg.has_edge(target, f"dosha:{dominant_dosha.lower()}"):
                    edge = self.kg.get_edge_data(target, f"dosha:{dominant_dosha.lower()}")
                    if edge.get("relation") == "pacifies":
                        score += 1.0 * edge.get("weight", 1)
            elif data.get("relation") == "suits_agni" and target == f"agni:{agni_state}":
                score += 1.5
            elif data.get("relation") == "favors_season" and target == f"ritu:{season_ritu}":
                score += 1.2
        return score

    @staticmethod
    def _is_excluded(
        item: Dict[str, Any], allergies: List[str], diet_type: str
    ) -> bool:
        if item.get("category") == "avoid":
            return True
        if diet_type and diet_type not in item.get("diet_types", []):
            return True
        item_allergens = {a.lower() for a in item.get("allergens", [])}
        item_text = f"{item['name']} {item.get('text_chunk', '')}".lower()
        for allergen in allergies:
            a = allergen.strip().lower()
            if not a:
                continue
            if a in item_allergens or a in item_text:
                return True
            if a in ("milk", "dairy", "lactose") and item_allergens & {"dairy", "lactose"}:
                return True
            if a in ("nut", "nuts", "almond", "almonds") and item_allergens & {"nuts", "tree nuts", "almonds"}:
                return True
        return False

    def build_expanded_query(self, ctx: Dict[str, Any], extra_query: str = "") -> str:
        disease_name = ctx.get("disease", {}).get("disease") or ""
        issues = " ".join(ctx.get("digestion_issues") or [])
        parts = [
            f"{ctx['dominant_dosha']} pacifying",
            f"secondary {ctx['secondary_dosha']}",
            " ".join(ctx["pacifying_rasas"]),
            " ".join(ctx["pacifying_gunas"]),
            f"{ctx['agni_state']} agni",
            f"{ctx['season_info']['ritu']} {ctx['season_info']['english']}",
            " ".join(ctx["cuisines"]),
            disease_name,
            issues,
            extra_query,
        ]
        return " ".join(p for p in parts if p).strip()

    def retrieve_for_diet(
        self,
        ctx: Dict[str, Any],
        adherence_boosts: Optional[Dict[str, float]] = None,
        top_k: int = 18,
        extra_query: str = "",
    ) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]], str]:
        """
        Executes Hybrid RAG retrieval with RRF fusion + KG traversal + adherence feedback.
        Returns (recommended_candidates, avoid_candidates, expanded_query).
        """
        expanded_query = self.build_expanded_query(ctx, extra_query=extra_query)
        bm25_scores = self.bm25.score(expanded_query)
        dense_scores = self._dense_scores(expanded_query)

        # Rank indices for RRF (k=60)
        bm25_ranks = {
            idx: r
            for r, (idx, _) in enumerate(
                sorted(enumerate(bm25_scores), key=lambda x: x[1], reverse=True), start=1
            )
        }
        dense_ranks = {
            idx: r
            for r, (idx, _) in enumerate(
                sorted(enumerate(dense_scores), key=lambda x: x[1], reverse=True), start=1
            )
        }

        kg_scores = [
            self._graph_score(
                item,
                ctx["dominant_dosha"],
                ctx["agni_state"],
                ctx["season_info"]["ritu"],
                ctx["pacifying_rasas"],
            )
            for item in self.corpus
        ]
        kg_ranks = {
            idx: r
            for r, (idx, _) in enumerate(
                sorted(enumerate(kg_scores), key=lambda x: x[1], reverse=True), start=1
            )
        }

        adherence_boosts = adherence_boosts or {}
        scored_items: List[Tuple[float, Dict[str, Any]]] = []
        avoid_candidates: List[Dict[str, Any]] = []

        for idx, item in enumerate(self.corpus):
            if item.get("category") == "avoid":
                avoid_candidates.append(dict(item))
                continue

            if self._is_excluded(item, ctx["allergies"], ctx["diet_type"]):
                continue

            rrf = (
                1.0 / (60.0 + dense_ranks[idx])
                + 1.0 / (60.0 + bm25_ranks[idx])
                + 1.3 / (60.0 + kg_ranks[idx])
            )
            dosha_align = self.ontology.score_food_dosha_alignment(
                item, ctx["p_vec"], ctx["v_vec"]
            )
            cuisine_bonus = (
                0.012
                if any(c in item.get("cuisines", []) for c in ctx["cuisines"])
                else 0.0
            )
            # Adherence feedback loop from /diet-logs
            feedback_bonus = adherence_boosts.get(item["name"].lower(), 0.0) * 0.015

            final_score = rrf + 0.03 * dosha_align + cuisine_bonus + feedback_bonus
            enriched = dict(item)
            enriched["retrieval_score"] = round(final_score, 5)
            enriched["dosha_alignment"] = dosha_align
            scored_items.append((final_score, enriched))

        scored_items.sort(key=lambda x: x[0], reverse=True)

        # Ensure category diversity across grains, proteins, vegetables, fruits, dairy, spices, beverages
        selected: List[Dict[str, Any]] = []
        selected_ids = set()
        for cat in ("grains", "proteins", "vegetables", "fruits", "dairy", "spices", "beverages"):
            cat_matches = [it for _, it in scored_items if it["category"] == cat][:3]
            for it in cat_matches:
                if it["id"] not in selected_ids:
                    selected.append(it)
                    selected_ids.add(it["id"])

        for _, it in scored_items:
            if len(selected) >= top_k:
                break
            if it["id"] not in selected_ids:
                selected.append(it)
                selected_ids.add(it["id"])

        # Add foods that aggravate the dominant dosha to avoid_candidates
        dom_key = ctx["dominant_dosha"].lower()
        for item in self.corpus:
            if item.get("category") == "avoid":
                continue
            if item.get("dosha_effect", {}).get(dom_key, 0) >= 2:
                avoid_candidates.append(dict(item))

        return selected[:top_k], avoid_candidates[:10], expanded_query

    def retrieve_for_chat(
        self,
        query: str,
        user_context: Optional[Dict[str, Any]] = None,
        top_k: int = 6,
    ) -> List[Dict[str, Any]]:
        """Retrieves the most relevant food & classical Ayurvedic snippets for conversational QA."""
        user_context = user_context or {}
        aug_query = query
        if user_context.get("disease"):
            aug_query += f" {user_context['disease']}"
        if user_context.get("season"):
            aug_query += f" {user_context['season']}"

        bm25_scores = self.bm25.score(aug_query)
        dense_scores = self._dense_scores(aug_query)

        bm25_ranks = {
            idx: r
            for r, (idx, _) in enumerate(
                sorted(enumerate(bm25_scores), key=lambda x: x[1], reverse=True), start=1
            )
        }
        dense_ranks = {
            idx: r
            for r, (idx, _) in enumerate(
                sorted(enumerate(dense_scores), key=lambda x: x[1], reverse=True), start=1
            )
        }

        ranked = []
        for idx, item in enumerate(self.corpus):
            rrf = 1.0 / (60.0 + dense_ranks[idx]) + 1.0 / (60.0 + bm25_ranks[idx])
            ranked.append((rrf, item))
        ranked.sort(key=lambda x: x[0], reverse=True)
        return [dict(item, score=round(sc, 5)) for sc, item in ranked[:top_k]]
