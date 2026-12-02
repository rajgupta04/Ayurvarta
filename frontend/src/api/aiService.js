/**
 * AyurVarta Backend AI & KE-RAG Client
 * Routes all chat, clinical advice, profile sync, and food corpus queries
 * through the FastAPI KE-RAG backend (powered by Groq openai/gpt-oss-120b).
 */

import { getAccessToken } from '../firebase/auth';
import { getHistory } from '../utils/assessmentStorage';
import { loadProfile } from '../utils/profileStorage';

export const DEFAULT_MODEL = 'openai/gpt-oss-120b';

const API_BASE = (
  process.env.REACT_APP_API_BASE_URL ||
  process.env.REACT_APP_BACKEND_URL ||
  'http://localhost:8000'
).replace(/\/$/, '');

async function backendRequest(path, options = {}) {
  const token = getAccessToken();
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  });

  const text = await response.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { message: text };
    }
  }

  if (!response.ok) {
    const msg = payload?.detail || payload?.message || `API Error (${response.status})`;
    const err = new Error(msg);
    err.status = response.status;
    throw err;
  }
  return payload;
}

export function buildUserAiContext() {
  const history = getHistory();
  const profile = loadProfile() || {};
  return {
    prakriti: history?.prakriti?.[0]?.scores || null,
    vikriti: history?.vikriti?.[0]?.scores || null,
    agni: history?.agni?.[0]?.scores || null,
    disease: history?.vikriti?.[0]?.disease?.disease || null,
    allergies: profile.allergies || [],
    dietType: profile.dietType || null,
    digestionIssues: profile.digestionIssues || [],
  };
}

export async function checkBackendHealth() {
  return backendRequest('/health', { method: 'GET' });
}

export async function sendRagChat(messages) {
  return backendRequest('/ai/chat', {
    method: 'POST',
    body: JSON.stringify({
      messages: messages.map((m) => ({
        role: m.role === 'bot' ? 'assistant' : m.role,
        content: m.text || m.content || '',
      })),
      userContext: buildUserAiContext(),
    }),
  });
}

export async function generatePersonalizedAdvice(userContext) {
  return backendRequest('/ai/advice', {
    method: 'POST',
    body: JSON.stringify(userContext),
  });
}

export async function fetchAyurvedicFoods({ category, dosha, q } = {}) {
  const params = new URLSearchParams();
  if (category) params.set('category', category);
  if (dosha) params.set('dosha', dosha);
  if (q) params.set('q', q);
  const qs = params.toString();
  return backendRequest(`/foods${qs ? `?${qs}` : ''}`, { method: 'GET' });
}

export async function saveMedicalProfileToDb(profile) {
  return backendRequest('/profile', {
    method: 'PUT',
    body: JSON.stringify(profile),
  });
}

export async function getMedicalProfileFromDb() {
  return backendRequest('/profile', { method: 'GET' });
}
