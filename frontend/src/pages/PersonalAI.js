import React, { useMemo, useState } from 'react';
import styles from './PersonalAI.module.css';
import { Link } from 'react-router-dom';
import { getHistory } from '../utils/assessmentStorage';
import { loadProfile } from '../utils/profileStorage';
import { Line, Doughnut } from 'react-chartjs-2';
import { generatePersonalizedAdvice, DEFAULT_MODEL } from '../api/aiService';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  ArcElement,
  Tooltip,
  Legend
} from 'chart.js';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, ArcElement, Tooltip, Legend);

function renderBold(str) {
  const parts = str.split(/(\*\*.*?\*\*)/g);
  return parts.map((part, i) =>
    part.startsWith('**') && part.endsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong> : part
  );
}

function FormattedAdvice({ text }) {
  if (!text) return null;
  return (
    <div>
      {text.split('\n').map((line, i) => {
        const t = line.trim();
        if (!t) return <div key={i} style={{ height: 6 }} />;
        if (t.startsWith('#')) {
          return <h4 key={i} style={{ margin: '10px 0 4px', color: 'var(--primary-green)' }}>{t.replace(/^#+\s*/, '')}</h4>;
        }
        if (t.startsWith('- ') || t.startsWith('* ') || t.startsWith('•')) {
          return (
            <div key={i} style={{ display: 'flex', gap: 6, margin: '2px 0 2px 6px' }}>
              <span style={{ color: 'var(--secondary-orange)', fontWeight: 700 }}>•</span>
              <span>{renderBold(t.replace(/^[-*•]\s*/, ''))}</span>
            </div>
          );
        }
        return <p key={i} style={{ margin: '4px 0' }}>{renderBold(t)}</p>;
      })}
    </div>
  );
}

export default function PersonalAI() {
  const history = useMemo(() => getHistory(), []);
  const profile = useMemo(() => loadProfile(), []);
  const [advice, setAdvice] = useState('');
  const [citations, setCitations] = useState([]);
  const [ragMeta, setRagMeta] = useState(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const latest = {
    prakriti: history.prakriti?.[0]?.scores || null,
    vikriti: history.vikriti?.[0]?.scores || null,
    agni: history.agni?.[0]?.scores || null,
  };

  const doshaBlend = latest.prakriti || { Vata: 0, Pitta: 0, Kapha: 0 };
  const doshaData = {
    labels: ['Vata', 'Pitta', 'Kapha'],
    datasets: [{ data: [doshaBlend.Vata||0, doshaBlend.Pitta||0, doshaBlend.Kapha||0], backgroundColor: ['#7f8c8d', '#e67e22', '#16a085'], borderWidth: 0 }]
  };

  const timeline = (arr) => arr?.slice(0, 8).reverse();
  const vikritiSeries = timeline(history.vikriti || []);
  const lineData = {
    labels: vikritiSeries?.map(v => new Date(v.ts).toLocaleDateString()) || [],
    datasets: [
      { label: 'Sama', data: vikritiSeries?.map(v => v.scores?.Sama||0) || [], borderColor: '#3d5a46', backgroundColor: 'rgba(61,90,70,0.12)', tension: 0.3, fill: true },
      { label: 'Vishama', data: vikritiSeries?.map(v => v.scores?.Vishama||0) || [], borderColor: '#7f8c8d', backgroundColor: 'rgba(127,140,141,0.12)', tension: 0.3, fill: true },
      { label: 'Tikshna', data: vikritiSeries?.map(v => v.scores?.Tikshna||0) || [], borderColor: '#e67e22', backgroundColor: 'rgba(230,126,34,0.12)', tension: 0.3, fill: true },
      { label: 'Manda', data: vikritiSeries?.map(v => v.scores?.Manda||0) || [], borderColor: '#16a085', backgroundColor: 'rgba(22,160,133,0.12)', tension: 0.3, fill: true },
    ]
  };

  const makeAdviceInput = () => ({ profile, latest, historyPreview: {
    prakriti: history.prakriti?.slice(0,5),
    vikriti: history.vikriti?.slice(0,5),
    agni: history.agni?.slice(0,5),
  }});

  const generateAdvice = async () => {
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await generatePersonalizedAdvice(makeAdviceInput());
      setAdvice(res.advice || 'No advice generated.');
      setCitations(res.citations || []);
      setRagMeta({ model: res.model, dominant: res.dominant_dosha, agni: res.agni_state });
    } catch (e) {
      setErrorMsg(e.message || 'Unable to reach KE-RAG backend API.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={styles.page} data-reveal>
      <div className={styles.headerRow}>
        <div>
          <h1 className={styles.title}>Your Personal KE-RAG AI</h1>
          <div className={styles.subtitle}>
            Ontology-grounded guidance powered by Groq (<code>{ragMeta?.model || DEFAULT_MODEL}</code>)
          </div>
        </div>
        <Link className={styles.backLink} to="/dashboard">← Back to Dashboard</Link>
      </div>

      <div className={styles.grid}>
        <div className={styles.card}>
          <h3>Current Snapshot</h3>
          <div className={styles.kpis}>
            <div className={styles.kpi}><span>{(doshaBlend.Vata||0)}</span><small>Vata</small></div>
            <div className={styles.kpi}><span>{(doshaBlend.Pitta||0)}</span><small>Pitta</small></div>
            <div className={styles.kpi}><span>{(doshaBlend.Kapha||0)}</span><small>Kapha</small></div>
          </div>
          <div style={{ maxWidth: 380, marginTop: 6 }}>
            <Doughnut data={doshaData} options={{ plugins: { legend: { position: 'bottom' } } }} />
          </div>
          {latest.vikriti && (
            <ul className={styles.list}>
              <li>Vikriti: {Object.entries(latest.vikriti).map(([k,v])=>`${k}:${v}`).join(', ')}</li>
            </ul>
          )}
        </div>

        <div className={styles.card}>
          <h3>Guided Clinical Advice</h3>
          <div className={styles.actions}>
            <button className={styles.btn} onClick={generateAdvice} disabled={busy}>
              {busy ? 'Running KE-RAG + Groq…' : 'Generate Grounded Advice'}
            </button>
            {ragMeta && (
              <span className={styles.notice} style={{ background: '#eef7f1', color: '#215435' }}>
                Dosha: <strong>{ragMeta.dominant}</strong> • Agni: <strong>{ragMeta.agni}</strong>
              </span>
            )}
          </div>
          {errorMsg && <div className={styles.notice} style={{ marginTop: 8 }}>{errorMsg}</div>}
          <div className={styles.advice} style={{ marginTop: 10 }}>
            {advice ? <FormattedAdvice text={advice} /> : 'Click “Generate Grounded Advice” to synthesize a personalized brief from your assessments & Ayurvedic food corpus.'}
          </div>
          {citations.length > 0 && (
            <div style={{ marginTop: 10, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {citations.map((c, idx) => (
                <span key={idx} className={styles.notice} style={{ background: '#f7f5ec', color: '#3d5a46' }}>
                  📖 {c.food} — {c.source}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className={styles.card}>
          <h3>Recent Vikriti Trends</h3>
          {vikritiSeries?.length ? (
            <Line data={lineData} options={{ responsive: true, plugins: { legend: { position: 'bottom' } } }} />
          ) : (
            <div className={styles.notice}>Take Vikriti a few times to see your trend.</div>
          )}
        </div>
      </div>

      <div className={styles.card} style={{ marginTop: 10 }}>
        <h3>What to do next</h3>
        <div className={styles.row}>
          <div className={styles.card}>
            <strong>Retake Vikriti</strong>
            <p>Track changes weekly, especially after diet/lifestyle tweaks.</p>
          </div>
          <div className={styles.card}>
            <strong>Daily Agni Check</strong>
            <p>Use the dashboard’s Daily Agni to align meals and timings.</p>
          </div>
          <div className={styles.card}>
            <strong>Review Diet Plan</strong>
            <p>Adjust foods for your dominant tendencies and current state.</p>
          </div>
        </div>
      </div>
    </section>
  );
}
