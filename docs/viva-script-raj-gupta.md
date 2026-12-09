# Viva Presentation Script — Raj Gupta

**Project:** AyurVarta — AI-Powered Personalized Ayurvedic Wellness & Diet Platform  
**Role & Contributions:**
- Conceived the original idea and vision behind AyurVarta.
- Contributed to designing and developing AI/ML components and intelligent recommendation systems.
- Worked on implementing the RAG pipeline and Ayurvedic knowledge retrieval mechanisms.
- Contributed to integrating traditional Ayurvedic knowledge with AI-driven personalized recommendations.

**Target Duration:** ~7.5 minutes (adaptable to 5–10 minutes)

---

## 1. Hook & Original Vision (0:00 – 1:15 | ~1 min)

> "Good morning, respected panel members. I'm **Raj Gupta**, and I conceived the original vision behind **AyurVarta** and led the design and implementation of its **AI/ML recommendation system, RAG pipeline, and Ayurvedic knowledge integration**.
>
> Let me start with the core problem that sparked AyurVarta. Today, most digital diet apps treat every human body like a calorie calculator—'eat 1,800 kcal, 40% carbs.' But classical Ayurveda recognized thousands of years ago that two people with the exact same height and weight can have completely different metabolic responses to the same food.
>
> At the same time, if you ask a generic Large Language Model like ChatGPT or Gemini for an Ayurvedic diet, two dangerous things happen: first, it **hallucinates** dishes that don't fit Indian or regional dietary habits; second, it often violates **Viruddha Ahara**—classical Ayurvedic food incompatibilities, like recommending heated honey, or milk paired with fish or sour fruits.
>
> So my vision for AyurVarta was simple: **Don't let the LLM guess Ayurveda. Ground the AI in verified food data and deterministic classical Ayurvedic rules.** That is why we built a Hybrid Knowledge-Enhanced RAG architecture rather than a plain LLM wrapper."

---

## 2. Translating Traditional Ayurveda into Computable Rules (1:15 – 2:45 | ~1.5 min)

> "To bridge traditional Ayurveda with AI, the first challenge was turning qualitative Sanskrit concepts into structured, computable data. In `backend/babayogi/ontology/`, I structured our classical knowledge base across three core rule files, validated by Pydantic v2 schemas in `schema.py`:
>
> 1. **`dosha_rules.json`** encodes the **Tridosha** model (Vata, Pitta, Kapha), the **Shad-Rasa** (all 6 tastes with numeric dosha impact weights from `-2` strongly pacifying to `+2` strongly aggravating), **Vimshati Guna** (all 10 opposite pairs of 20 qualities like *Sheeta* vs. *Ushna*), **Chaturvidha Agni** (the 4 digestive fire states: *Sama, Vishama, Tikshna, Manda*), **Sapta Dhatu**, and dual-dosha Prakriti profiles.
> 2. **`ritu_charya.json`** models **Ritucharya**—the 6 Ayurvedic seasons across *Uttarayana* and *Dakshinayana*, mapping user seasons or calendar months to dosha aggravation states and seasonal Agni strength.
> 3. **`viruddha_rules.json`** encodes **Viruddha Ahara**—Charaka's 18 incompatibility categories and 20 specific food-combination rules with classical citations, severity levels (`critical`, `high`, `medium`, `low`), and multilingual food aliases like *madhu/shahad* for honey or *dahi/yogurt* for curd.
>
> All of this is exposed through a runtime query engine—`AyurvedicOntology` in `loader.py`—and backed by an automated verification CLI in `verify.py` (`python -m ontology.verify`) so any rule edit is immediately checked for schema and cross-reference consistency."

---

## 3. Walking Through the RAG Pipeline & Knowledge Retrieval (2:45 – 5:00 | ~2.25 min)

> "Now let's walk through what happens under the hood when a user submits their Prakriti, Vikriti, Agni, season, cuisine preference, and allergies.
>
> I implemented the core pipeline in `DietGenerationLogic` inside `backend/babayogi/logic.py`, orchestrated by our FastAPI backend in `main.py`. It works in four distinct stages:
>
> - **Stage 1 — Ontology-Driven Query Expansion:** Instead of sending a raw user string straight to the vector database, `_retrieve_suitable_foods_from_pinecone()` first identifies the user's dominant **Vikriti** (current dosha imbalance) and queries our ontology via `get_pacifying_rasas()` and `get_pacifying_qualities()`. For instance, if Pitta is aggravated, the query is automatically enriched with *Madhura, Tikta, and Kashaya* tastes and cooling qualities, alongside their Agni, season, health goal, and regional cuisine (*Satmaya*).
> - **Stage 2 — Dense Vector Retrieval with Hard Metadata Filtering:** We embed this enriched query into a **384-dimensional vector** using `gemini-embedding-001` (`RETRIEVAL_QUERY` task type) and query our curated **Pinecone** index (`ayurvedic-foods-v2`) with `top_k=15`. Crucially, user allergies aren't left as soft text suggestions—they are enforced as a hard Pinecone metadata exclusion filter: `Allergen Info: {"$nin": allergies}`.
> - **Stage 3 — Grounded Context & Structured LLM Generation:** Using `ontology.build_context()`, we inject the deterministic Ayurvedic rules—what tastes to favor, what to reduce, and Viruddha rules—alongside the 15 retrieved food candidates into a structured prompt for **Gemini 2.5 Pro**, enforcing a strict JSON schema covering food guidelines across 7 categories, macro ratios, meal timings, portion sizes, and dosha alerts.
> - **Stage 4 — Post-Generation Clinical Safety Guardrails:** Once the LLM returns the JSON plan, we don't blindly trust it. Our pipeline extracts all recommended food items via `_extract_all_recommended_foods()` and runs `ontology.check_viruddha()` using word-boundary and alias matching. Any incompatible pairs get flagged in `viruddha_safety_checks` alongside the exact `ayurvedic_principles` applied."

---

## 4. Intelligent Cohort Caching & Performance Optimization (5:00 – 6:00 | ~1 min)

> "One practical ML engineering challenge in LLM-based healthcare apps is latency and API cost. To solve this, we implemented an intelligent **Profile Cohort Similarity Engine** in `backend/babayogi/main.py`.
>
> Every incoming request is converted into:
> 1. A discrete **cohort signature** (`_build_profile_signature`: dominant Prakriti, dominant Vikriti, Agni, diet type, and season), and
> 2. A **9-dimensional normalized feature vector** (`_build_profile_vector`: 3 normalized Prakriti ratios, 3 normalized Vikriti ratios, and a 3-dimensional Agni encoding).
>
> Before triggering a fresh Pinecone + LLM pipeline in `_run_diet_job()`, `_find_matching_completed_job()` computes the **cosine similarity** against recent completed plans in the same signature cohort. If similarity is **≥ 0.97**, we instantly serve the matched plan with its match score—cutting latency from several seconds to milliseconds while preserving clinical personalization."

---

## 5. Roadmap & Evolution to Distributed ML Microservice (6:00 – 7:00 | ~1 min)

> "As our project matured, I also analyzed our pipeline against enterprise Clinical RAG standards—documented in [`docs/architecture/gap-analysis.md`](architecture/gap-analysis.md) and [`docs/architecture/implementation-plan.md`](architecture/implementation-plan.md)—and designed our next-generation decoupled ML service under [`ml-service/`](../ml-service) and [`docs/services/ml-inference-service.md`](services/ml-inference-service.md).
>
> That evolution separates heavy ML inference from API gateway traffic, introduces local 384-dim embeddings (`BAAI/bge-small-en-v1.5`) and ultra-low-latency **Groq LPU** inference (`llama-3.3-70b-versatile`), and lays the roadmap for hybrid Dense + BM25 search, a cross-encoder reranker, MongoDB Knowledge Graph traversal, and CRAG (Corrective RAG) hallucination loops."

---

## 6. Crisp Closing (7:00 – 7:30 | ~30 sec)

> "To summarize my contribution: I originated the AyurVarta concept, built the computable Ayurvedic ontology from classical texts, engineered the ontology-guided RAG retrieval and Viruddha Ahara safety layer, and contributed to vector-based cohort caching for scalability. In short, AyurVarta brings **Ayurvedic precision together with grounded AI**. Thank you—I'd be happy to take your questions."

---

## Architecture Quick-Reference Diagram (For Slide / Board Sketch)

```mermaid
flowchart LR
    User["User Profile\n(Prakriti, Vikriti, Agni,\nAllergies, Season)"] --> Cache{"Cohort Cache\nCosine >= 0.97?"}
    Cache -->|Hit| Out["Instant Matched Plan"]
    Cache -->|Miss| Onto["AyurvedicOntology\n(Rasas, Gunas, Ritucharya)"]
    Onto -->|Expand Query| Embed["384-dim Embedding\n(gemini-embedding-001)"]
    Embed -->|"$nin Allergies Filter"| Pine[("Pinecone\nayurvedic-foods-v2\ntop_k = 15")]
    Pine -->|Candidates| LLM["Gemini 2.5 Pro\n(Grounded JSON Prompt)"]
    Onto -->|Deterministic Rules| LLM
    LLM --> Guard["Viruddha Ahara Guardrail\n(check_viruddha + Alias Match)"]
    Guard --> Out2["Verified Plan +\nSafety Checks & Principles"]
```

---

## Likely Examiner Viva Questions & Crisp Answers

| Question | Crisp Answer |
| :--- | :--- |
| **Why use RAG + Ontology instead of just prompting Gemini/LLMs directly?** | LLMs alone hallucinate regional dishes, ignore allergies probabilistically, and miss classical food incompatibilities (*Viruddha Ahara*). Our pipeline combines **hard metadata filtering** (`$nin` in Pinecone), **deterministic ontology rules** (Shad-Rasa, Gunas, Ritucharya), and **post-generation safety scanning** (`check_viruddha()`). |
| **How does your system handle allergies safely?** | Allergies are passed into Pinecone as a metadata exclusion filter (`Allergen Info: {"$nin": allergies}`) during retrieval so allergenic dishes never enter the candidate pool, and are also explicitly constrained in the generation prompt. |
| **What is the difference between Prakriti and Vikriti in your model?** | **Prakriti** is the person's innate baseline constitution; **Vikriti** is their current dosha imbalance. Our retrieval query and pacifying Rasa/Guna selection prioritize **Vikriti** to restore balance, while both Prakriti and Vikriti ratios feed into the 9-dim cohort similarity vector. |
| **Why 384 dimensions for embeddings?** | Our Pinecone index `ayurvedic-foods-v2` is configured for 384-dim vectors, so we pass `output_dimensionality=384` to `gemini-embedding-001` (and likewise target 384-dim `BAAI/bge-small-en-v1.5` in the decoupled ML service) for fast cosine search with minimal memory footprint. |
| **How does your cohort caching avoid serving the wrong diet?** | `_find_matching_completed_job()` first requires an exact categorical match on `profile_signature` (dominant Prakriti, Vikriti, Agni, diet type, season) and then requires cosine similarity **≥ 0.97** on the 9-dimensional ratio vector. |
| **What would you improve next in your RAG pipeline?** | As outlined in our gap analysis: (1) adding **hybrid Dense + BM25** search, (2) a **cross-encoder reranker** over top-K candidates, (3) **CRAG** (Corrective RAG) to automatically re-retrieve if grounding falls below threshold, and (4) **inline citations** linking each dish back to classical texts. |

---

## Pacing Tips (5 min vs 10 min)

- **If given 5 minutes:** Keep **Sections 1, 3, and 6** intact; summarize **Section 2** in 3 sentences (`dosha_rules.json`, `ritu_charya.json`, `viruddha_rules.json`), and mention **Sections 4 & 5** briefly ("9-dim cosine cache ≥ 0.97" + "decoupled `ml-service/` roadmap").
- **If given 10 minutes:** Walk through one concrete example in **Section 3** (e.g., *Pitta-aggravated user in summer with peanut allergy → query expands with Madhura/Tikta/Kashaya + cooling Gunas → Pinecone filters out peanuts → Gemini generates plan → `check_viruddha()` verifies no heated honey or milk+citrus*) and draw the Mermaid flow on the board.
