# AyurVarta Frontend (`frontend-service`)

This is the React 19 Single Page Application for the AyurVarta Ayurvedic Wellness & Diet Planner platform.

The frontend communicates with the decoupled backend API over REST + JWT:

- **Frontend Client (React 19)**: `Ayurvarta/frontend`
- **Active RAG & Database Backend (Python / FastAPI)**: `../backend/babayogi` (handles live auth, MongoDB/Cosmos DB persistence, assessments, diet jobs, diet logs, and ontology-grounded RAG)
- **Microservice Gateway (Node.js / Express)**: `Ayurvarta/backend` (microservice gateway scaffold)
- **ML Inference Service (Python / FastAPI + Groq)**: `Ayurvarta/ml-service`

## Endpoints Used by the Frontend

- `POST /auth/signup`, `POST /auth/login`, `POST /auth/google`, `GET /auth/me`, `POST /auth/logout`
- `POST /generate-diet-plan`, `POST /diet-jobs/start`, `GET /diet-jobs/latest`, `GET /diet-jobs/{job_id}`
- `POST /diet-logs`, `GET /diet-logs`, `DELETE /diet-logs/{log_id}`
- `POST /assessments`, `GET /assessments/latest`
- `POST /api/v1/ai/chat` (optional backend Groq AI proxy, with direct client fallback when `REACT_APP_GROQ_API_KEY` is set)

## Environment

Create `.env` in `Ayurvarta/frontend/` (or copy from `.env.example`):

```env
REACT_APP_API_BASE_URL=http://localhost:8000
REACT_APP_GOOGLE_CLIENT_ID=
REACT_APP_GEMINI_API_KEY=
REACT_APP_GROQ_API_KEY=
REACT_APP_GROQ_MODEL=openai/gpt-oss-120b
REACT_APP_AGORA_APP_ID=
```

## Available Commands

### 1. Start Active Backend (`../backend/babayogi`)
```bash
cd ../../backend/babayogi
pip install -r requirements.txt
python -m ontology.verify
python -m uvicorn main:app --reload --port 8000
```

*(Alternatively, to run the Node.js gateway scaffold from `Ayurvarta/backend`: `npm install && npm run dev`.)*

### 2. Run Frontend Locally (`Ayurvarta/frontend`)
```bash
cd frontend
npm install
npm start                     # Start dev server on http://localhost:3000 (alias: npm run dev)
```

### 3. Test & Production Build (`Ayurvarta/frontend`)
```bash
npm test -- --watchAll=false  # Run Jest unit tests
npm run build                 # Build optimized static bundle into build/
npx serve -s build            # Preview production build locally
```
