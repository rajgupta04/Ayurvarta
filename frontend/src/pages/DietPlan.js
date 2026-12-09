import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import html2canvas from 'html2canvas';
import jsPDF from 'jspdf';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  FileImage,
  Leaf,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Utensils,
} from 'lucide-react';

import styles from './DietPlan.module.css';
import { getHistory, clearAssessmentHistory } from '../utils/assessmentStorage';
import DietPreferencesModal from '../components/DietPreferencesModal';
import { LotusEmblem } from '../components/LiquidGlassTitle';
import {
  createDietLog,
  deleteDietLog,
  getDietJobStatus,
  getDietLogs,
  getLatestDietJob,
  startDietPlanGeneration,
} from '../api/diet';

const POLL_INTERVAL_MS = 2500;
const MEAL_TYPES = ['Breakfast', 'Lunch', 'Snack', 'Dinner'];
const ADHERENCE_LABELS = {
  1: 'Struggled',
  2: 'Partial',
  3: 'Moderate',
  4: 'Aligned',
  5: 'Optimal',
};

const PIPELINE_STAGES = [
  'Analyzing Prakriti, Vikriti & Agni Profile',
  'Querying Ayurvedic Ontology (Shad-Rasa, Gunas & Ritucharya)',
  'Retrieving Foods & Synthesizing Personalized Meal Plan',
  'Running Charaka Viruddha Ahara Safety Guardrails',
];

const toArray = (value) => (Array.isArray(value) ? value.filter(Boolean) : []);

const unique = (items) => {
  const seen = new Set();
  const out = [];
  items.forEach((item) => {
    const label = typeof item === 'object' && item !== null ? (item.name || item.dish || '') : String(item);
    const key = label.trim().toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(label.trim());
  });
  return out;
};

const normalizeDietPlan = (rawPlan, fallbackSummary) => {
  if (!rawPlan || typeof rawPlan !== 'object') {
    return {
      summary: fallbackSummary || '',
      doshaProfile: { dominant: 'Unknown', secondary: 'Unknown', agni: 'Unknown', goals: [] },
      rasaFocus: { favor: [], reduce: [] },
      gunaFocus: { favor: [], reduce: [] },
      dailyMealPlan: { title: 'Daily Meal Rhythm', meals: [] },
      recommendedFoods: { title: 'Recommended Foods', icon: '', items: [] },
      foodsToAvoid: { title: 'Foods To Avoid', icon: '', items: [] },
      lifestyleTips: { title: 'Lifestyle & Dinacharya', icon: '', items: [] },
      seasonalTips: { title: 'Seasonal Guidance', tips: [] },
      hydration: { title: 'Hydration Guidance', points: [] },
      spices: { title: 'Spice Guidance', favor: [], moderate: [], reduce: [] },
      ayurvedicPrinciples: null,
      viruddhaSafetyChecks: null,
    };
  }

  if (rawPlan.doshaProfile || rawPlan.dailyMealPlan || rawPlan.recommendedFoods) {
    return {
      summary: rawPlan.summary || fallbackSummary || '',
      doshaProfile: rawPlan.doshaProfile || { dominant: 'Unknown', secondary: 'Unknown', agni: 'Unknown', goals: [] },
      rasaFocus: rawPlan.rasaFocus || { favor: [], reduce: [] },
      gunaFocus: rawPlan.gunaFocus || { favor: [], reduce: [] },
      dailyMealPlan: rawPlan.dailyMealPlan || { title: 'Daily Meal Rhythm', meals: [] },
      recommendedFoods: rawPlan.recommendedFoods || { title: 'Recommended Foods', icon: '', items: [] },
      foodsToAvoid: rawPlan.foodsToAvoid || { title: 'Foods To Avoid', icon: '', items: [] },
      lifestyleTips: rawPlan.lifestyleTips || { title: 'Lifestyle & Dinacharya', icon: '', items: [] },
      seasonalTips: rawPlan.seasonalTips || { title: 'Seasonal Guidance', tips: [] },
      hydration: rawPlan.hydration || { title: 'Hydration Guidance', points: [] },
      spices: rawPlan.spices || { title: 'Spices', favor: [], moderate: [], reduce: [] },
      ayurvedicPrinciples: rawPlan.ayurvedic_principles || null,
      viruddhaSafetyChecks: rawPlan.viruddha_safety_checks || null,
    };
  }

  const userProfile = rawPlan.user_profile || {};
  const foodGuidelines = rawPlan.food_guidelines || {};
  const nutrientGuidelines = rawPlan.nutrient_guidelines || {};
  const mealTiming = rawPlan.meal_timing || {};
  const lifestyle = rawPlan.lifestyle_recommendations || {};
  const flexibility = rawPlan.flexibility_options || {};
  const doshaAlerts = toArray(rawPlan.dosha_alerts);
  const principles = rawPlan.ayurvedic_principles || null;

  const dominant = String(userProfile.dosha || 'Unknown').replace(/-dominant$/i, '') || 'Unknown';
  const secondary = toArray(userProfile.secondary_doshas).join(', ') || 'Balanced';

  const categories = ['grains', 'vegetables', 'fruits', 'proteins', 'dairy'];
  const canEat = unique(categories.flatMap((key) => toArray(foodGuidelines[key]?.can_eat)));
  const avoid = unique([
    ...categories.flatMap((key) => toArray(foodGuidelines[key]?.avoid)),
    ...toArray(foodGuidelines.beverages?.avoid),
    ...toArray(foodGuidelines.spices?.avoid),
  ]);

  const meals = [
    { name: 'Breakfast', description: mealTiming.breakfast || '7–9 AM · Warm, light nourishment' },
    { name: 'Lunch', description: mealTiming.lunch || '12–2 PM · Main meal when Agni peaks' },
    { name: 'Snack', description: mealTiming.snack || '3–4 PM · Seasonal fruit or herbal infusion' },
    { name: 'Dinner', description: mealTiming.dinner || '6–8 PM · Light, easily digestible meal' },
  ];
  if (mealTiming.notes) {
    meals.push({ name: 'Timing Note', description: mealTiming.notes });
  }

  const lifestyleItems = unique(
    Object.entries(lifestyle)
      .filter(([, value]) => value)
      .map(([key, value]) => `${key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}: ${value}`)
  );

  const hydrationPoints = unique([
    nutrientGuidelines.hydration?.water_intake_liters
      ? `Target intake: ${nutrientGuidelines.hydration.water_intake_liters} liters/day`
      : null,
    nutrientGuidelines.hydration?.notes || null,
    ...toArray(foodGuidelines.beverages?.can_drink).slice(0, 6).map((b) => `Recommended beverage: ${b}`),
  ]);

  const favorRasas = principles?.pacifying_rasas?.length
    ? principles.pacifying_rasas.map((r) => r.charAt(0).toUpperCase() + r.slice(1))
    : unique(toArray(foodGuidelines.spices?.can_use).slice(0, 8));

  const reduceRasas = principles?.aggravating_rasas?.length
    ? principles.aggravating_rasas.map((r) => r.charAt(0).toUpperCase() + r.slice(1))
    : unique(toArray(foodGuidelines.spices?.avoid).slice(0, 8));

  const favorGunas = principles?.pacifying_gunas?.length
    ? principles.pacifying_gunas.map((g) => g.charAt(0).toUpperCase() + g.slice(1))
    : unique(canEat.slice(0, 8));

  return {
    summary:
      fallbackSummary ||
      `Tailored ${dominant}-balancing protocol combining classical Shad-Rasa principles with seasonal Ritucharya alignment.`,
    doshaProfile: {
      dominant,
      secondary,
      agni: principles?.agni_type ? `${principles.agni_type} Agni` : 'Personalized',
      season: principles?.season || null,
      goals: unique(doshaAlerts.map((d) => (d?.alert ? `${d.dosha}: ${d.alert}` : null)).filter(Boolean)),
    },
    rasaFocus: {
      favor: favorRasas,
      reduce: reduceRasas,
    },
    gunaFocus: {
      favor: favorGunas,
      reduce: unique(avoid.slice(0, 8)),
    },
    dailyMealPlan: {
      title: 'Daily Meal Rhythm',
      meals,
    },
    recommendedFoods: {
      title: 'Foods to Favor',
      icon: 'programs-icon.png',
      items: canEat,
    },
    foodsToAvoid: {
      title: 'Foods to Reduce or Avoid',
      icon: 'support-icon.png',
      items: avoid,
    },
    lifestyleTips: {
      title: 'Lifestyle & Dinacharya',
      icon: 'support-icon.png',
      items: lifestyleItems,
    },
    seasonalTips: {
      title: 'Seasonal Adjustments (Ritucharya)',
      tips: [
        flexibility?.seasonal_adjustments ? { season: principles?.season || 'Season', note: flexibility.seasonal_adjustments } : null,
        flexibility?.food_rotation ? { season: 'Rotation', note: flexibility.food_rotation } : null,
        flexibility?.spice_variations ? { season: 'Spices', note: flexibility.spice_variations } : null,
      ].filter(Boolean),
    },
    hydration: {
      title: 'Hydration & Beverages',
      points: hydrationPoints,
    },
    spices: {
      title: 'Therapeutic Spices',
      favor: unique(toArray(foodGuidelines.spices?.can_use)),
      moderate: [],
      reduce: unique(toArray(foodGuidelines.spices?.avoid)),
    },
    ayurvedicPrinciples: principles,
    viruddhaSafetyChecks: rawPlan.viruddha_safety_checks || null,
  };
};

const formatLogDate = (isoString) => {
  if (!isoString) return 'Just now';
  try {
    return new Date(isoString).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return 'Recent';
  }
};

const DietPlan = () => {
  const [showRegenerateConfirm, setShowRegenerateConfirm] = useState(false);
  const [showPreferencesModal, setShowPreferencesModal] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [pipelineStage, setPipelineStage] = useState(0);
  const [apiDietPlan, setApiDietPlan] = useState(null);
  const [error, setError] = useState(null);
  const [jobState, setJobState] = useState({ id: null, status: 'none', message: '' });
  const [jobNotice, setJobNotice] = useState('');

  // Diet Logger State
  const [dietLogs, setDietLogs] = useState([]);
  const [logForm, setLogForm] = useState({ mealType: 'Breakfast', mealName: '', notes: '', adherence: 4 });
  const [logBusy, setLogBusy] = useState(false);
  const [logFeedback, setLogFeedback] = useState({ type: '', text: '' });
  const [mealFilter, setMealFilter] = useState('All');

  const captureRef = useRef(null);
  const loggerRef = useRef(null);

  const history = useMemo(() => getHistory(), []);
  const hasPrakriti = history?.prakriti?.length > 0;
  const hasVikriti = history?.vikriti?.length > 0;
  const hasAgni = history?.agni?.length > 0;
  const completedCount = [hasPrakriti, hasVikriti, hasAgni].filter(Boolean).length;
  const canAccessDiet = hasPrakriti && hasVikriti && hasAgni;

  useEffect(() => {
    let mounted = true;
    const loadInitial = async () => {
      try {
        const [latestJob, logsResponse] = await Promise.all([getLatestDietJob(), getDietLogs(50)]);
        if (!mounted) return;

        if (latestJob?.id && latestJob?.status !== 'none') {
          setJobState({
            id: latestJob.id,
            status: latestJob.status,
            message: latestJob.message || '',
          });

          if (latestJob.status === 'completed' && latestJob.result) {
            setApiDietPlan(latestJob.result);
            if (latestJob.message) setJobNotice(latestJob.message);
          }
        }
        setDietLogs(logsResponse?.items || []);
      } catch {
        // Ignore unauthenticated or startup errors on initial load
      }
    };
    loadInitial();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!isLoading) {
      setPipelineStage(0);
      return undefined;
    }
    const stageTimer = window.setInterval(() => {
      setPipelineStage((prev) => (prev < PIPELINE_STAGES.length - 1 ? prev + 1 : prev));
    }, 2400);
    return () => window.clearInterval(stageTimer);
  }, [isLoading]);

  useEffect(() => {
    if (!jobState.id || !['queued', 'running'].includes(jobState.status)) return undefined;
    setIsLoading(true);

    const timer = window.setInterval(async () => {
      try {
        const next = await getDietJobStatus(jobState.id);
        setJobState({ id: next.id, status: next.status, message: next.message || '' });

        if (next.status === 'completed') {
          setApiDietPlan(next.result || null);
          setIsLoading(false);
          setJobNotice(next.message || 'Your personalized Ayurvedic diet plan is ready.');
          window.clearInterval(timer);
        } else if (next.status === 'failed') {
          setError(next?.error?.message || next?.message || 'Diet generation failed. Please try again.');
          setIsLoading(false);
          window.clearInterval(timer);
        }
      } catch (pollError) {
        setError(pollError.message || 'Unable to check diet generation status.');
        setIsLoading(false);
        window.clearInterval(timer);
      }
    }, POLL_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [jobState.id, jobState.status]);

  const getAgniType = (agniScores) => {
    const { Vishama = 0, Tikshna = 0, Manda = 0 } = agniScores;
    const max = Math.max(Vishama, Tikshna, Manda);
    if (max === 0) return 'weak';
    if (Vishama === max) return 'irregular';
    if (Tikshna === max) return 'strong';
    return 'weak';
  };

  const getDominantLabel = (scores, fallback = 'Pending') => {
    if (!scores || typeof scores !== 'object') return fallback;
    const entries = Object.entries(scores).filter(([, v]) => Number(v) > 0);
    if (!entries.length) return fallback;
    entries.sort((a, b) => Number(b[1]) - Number(a[1]));
    return entries[0][0];
  };

  const buildDietPayload = (preferences) => ({
    profile: {
      prakriti: {
        vata: history.prakriti[0]?.scores?.Vata || 0,
        pitta: history.prakriti[0]?.scores?.Pitta || 0,
        kapha: history.prakriti[0]?.scores?.Kapha || 0,
      },
      vikriti: {
        vata: history.vikriti[0]?.scores?.Vata ?? history.vikriti[0]?.scores?.Vishama ?? 0,
        pitta: history.vikriti[0]?.scores?.Pitta ?? history.vikriti[0]?.scores?.Tikshna ?? 0,
        kapha: history.vikriti[0]?.scores?.Kapha ?? history.vikriti[0]?.scores?.Manda ?? 0,
      },
    },
    health: {
      agni: getAgniType(history.agni[0]?.scores || {}),
      ama: 'moderate',
    },
    dietPreferences: {
      dietType: preferences.dietType,
      allergies: preferences.allergies,
      cuisine: preferences.cuisine,
    },
    environment: {
      season: preferences.season,
    },
    goals: {
      primaryGoal: preferences.primaryGoal,
    },
  });

  const handleGeneratePlan = async (preferences) => {
    setShowPreferencesModal(false);
    setIsLoading(true);
    setError(null);
    setJobNotice('');

    try {
      const payload = buildDietPayload(preferences);
      const job = await startDietPlanGeneration(payload);
      setJobState({ id: job.id, status: job.status, message: job.message || '' });
    } catch (err) {
      setError(err.message || 'Failed to start diet generation.');
      setIsLoading(false);
    }
  };

  const onCreateDietLog = async (event) => {
    event.preventDefault();
    if (!logForm.mealName.trim()) {
      setLogFeedback({ type: 'error', text: 'Please enter a meal name or pick one from the suggestions.' });
      return;
    }

    setLogBusy(true);
    setLogFeedback({ type: '', text: '' });
    try {
      const created = await createDietLog({
        mealType: logForm.mealType,
        mealName: logForm.mealName.trim(),
        notes: logForm.notes.trim(),
        adherence: Number(logForm.adherence),
      });
      setDietLogs((prev) => [created, ...prev]);
      setLogForm((prev) => ({ ...prev, mealName: '', notes: '', adherence: 4 }));
      setLogFeedback({ type: 'success', text: `Logged ${created.mealType}: ${created.mealName}` });
    } catch (err) {
      setLogFeedback({ type: 'error', text: err.message || 'Failed to save diet log.' });
    } finally {
      setLogBusy(false);
    }
  };

  const onDeleteDietLog = async (id) => {
    setLogFeedback({ type: '', text: '' });
    try {
      await deleteDietLog(id);
      setDietLogs((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      setLogFeedback({ type: 'error', text: err.message || 'Failed to delete diet log.' });
    }
  };

  const prefillLoggerFromMeal = (mealName, description) => {
    const matchedType = MEAL_TYPES.find((t) => mealName.toLowerCase().includes(t.toLowerCase())) || 'Lunch';
    setLogForm((prev) => ({
      ...prev,
      mealType: matchedType,
      mealName: `${matchedType} Plan Meal`,
      notes: description || '',
    }));
    loggerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleDownloadPNG = async () => {
    if (!captureRef.current) return;
    const canvas = await html2canvas(captureRef.current, { scale: 2, useCORS: true, backgroundColor: '#f5f3ea' });
    const link = document.createElement('a');
    link.href = canvas.toDataURL('image/png');
    link.download = 'ayurvarta-diet-plan.png';
    link.click();
  };

  const handleDownloadPDF = async () => {
    if (!captureRef.current) return;
    const canvas = await html2canvas(captureRef.current, { scale: 2, useCORS: true, backgroundColor: '#f5f3ea' });
    const imgData = canvas.toDataURL('image/png');
    const pdf = new jsPDF('p', 'mm', 'a4');
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    let imgWidth = pageWidth - 16;
    let imgHeight = (canvas.height * imgWidth) / canvas.width;
    if (imgHeight > pageHeight - 16) {
      imgHeight = pageHeight - 16;
      imgWidth = (canvas.width * imgHeight) / canvas.height;
    }
    pdf.addImage(imgData, 'PNG', (pageWidth - imgWidth) / 2, 8, imgWidth, imgHeight, undefined, 'FAST');
    pdf.save('ayurvarta-diet-plan.pdf');
  };

  const handleRegeneratePlan = () => {
    clearAssessmentHistory();
    setShowRegenerateConfirm(false);
    setApiDietPlan(null);
    setError(null);
    setJobState({ id: null, status: 'none', message: '' });
    window.location.reload();
  };

  // Adherence analytics
  const logStats = useMemo(() => {
    const total = dietLogs.length;
    const scored = dietLogs.filter((l) => Number(l.adherence) > 0);
    const avg = scored.length
      ? (scored.reduce((acc, item) => acc + Number(item.adherence), 0) / scored.length).toFixed(1)
      : '—';
    const onPlan = scored.filter((item) => Number(item.adherence) >= 4).length;
    const onPlanRate = scored.length ? `${Math.round((onPlan / scored.length) * 100)}%` : '—';
    const todayKey = new Date().toDateString();
    const todayCount = dietLogs.filter((item) => {
      const ts = item.loggedAt || item.createdAt;
      return ts && new Date(ts).toDateString() === todayKey;
    }).length;
    return { total, avg, onPlanRate, todayCount };
  }, [dietLogs]);

  const filteredLogs = useMemo(() => {
    if (mealFilter === 'All') return dietLogs;
    return dietLogs.filter((item) => (item.mealType || '').toLowerCase() === mealFilter.toLowerCase());
  }, [dietLogs, mealFilter]);

  const dietData = useMemo(() => normalizeDietPlan(apiDietPlan, jobNotice), [apiDietPlan, jobNotice]);

  const renderHeaderBanner = (showReportActions = false) => (
    <header className={styles.heroStudioBanner}>
      <div className={styles.bannerLeft}>
        <div className={styles.bannerBadge}>
          <LotusEmblem size={16} />
          <span>Ontology-Grounded RAG • Viruddha Guardrails</span>
        </div>
        <h1 className={styles.bannerTitle}>Ayurvedic Diet &amp; Adherence Studio</h1>
        <p className={styles.bannerSubtitle}>
          Personalized nutrition synthesized from your Prakriti, Vikriti, Agni, seasonal Ritucharya, and Charaka safety rules.
        </p>
      </div>
      {showReportActions && (
        <div className={styles.bannerActions}>
          <button type="button" onClick={() => setShowPreferencesModal(true)} className={`${styles.glassActionBtn} ${styles.glassActionPrimary}`}>
            <SlidersHorizontal size={15} />
            New Preferences
          </button>
          <button type="button" onClick={handleDownloadPDF} className={styles.glassActionBtn}>
            <Download size={15} />
            Export PDF
          </button>
          <button type="button" onClick={handleDownloadPNG} className={styles.glassActionBtn}>
            <FileImage size={15} />
            PNG
          </button>
          <button type="button" onClick={() => setShowRegenerateConfirm(true)} className={`${styles.glassActionBtn} ${styles.glassActionWarn}`}>
            <RefreshCw size={15} />
            Reset
          </button>
        </div>
      )}
    </header>
  );

  const renderListSection = (sectionData) => {
    const items = sectionData?.items || [];
    if (!items.length) return null;
    return (
      <section className={styles.planSection}>
        <div className={styles.sectionHeader}>
          <div className={styles.sectionTitleGroup}>
            <span className={styles.sectionIconBadge}>
              <Leaf size={18} />
            </span>
            <h2>{sectionData?.title || 'Guidance'}</h2>
          </div>
          <span className={styles.auditBadgePass}>{items.length} items</span>
        </div>
        <ul className={styles.itemList}>
          {items.map((item, index) => (
            <li key={index}>
              <span className={styles.itemBullet}>✓</span>
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </section>
    );
  };

  if (!canAccessDiet) {
    return (
      <div className={styles.dietPlanPage}>
        {renderHeaderBanner(false)}
        <div className={styles.centerStateCard}>
          <h2>Complete Your Core Assessments</h2>
          <p className={styles.subtle}>
            Our RAG engine requires Prakriti, Vikriti, and Agni scores to compute pacifying tastes and safety constraints.
          </p>

          <div className={styles.progressMeterWrap}>
            <div className={styles.progressLabelRow}>
              <span>Assessment Readiness</span>
              <span>{completedCount} / 3 Completed</span>
            </div>
            <div className={styles.progressTrack}>
              <div className={styles.progressFill} style={{ width: `${(completedCount / 3) * 100}%` }} />
            </div>
          </div>

          <div className={styles.assessmentStatus}>
            <div className={`${styles.statusItem} ${hasPrakriti ? styles.completed : styles.pending}`}>
              <span className={styles.statusIcon}>{hasPrakriti ? '✓' : '1'}</span>
              <div>
                <h3>Prakriti Assessment</h3>
                <p>Establish your constitutional dosha baseline</p>
              </div>
              {!hasPrakriti && <Link to="/assessment/prakriti" className={styles.assessmentBtn}>Take Prakriti</Link>}
            </div>

            <div className={`${styles.statusItem} ${hasVikriti ? styles.completed : styles.pending}`}>
              <span className={styles.statusIcon}>{hasVikriti ? '✓' : '2'}</span>
              <div>
                <h3>Vikriti Assessment</h3>
                <p>Identify current dosha imbalances</p>
              </div>
              {!hasVikriti && <Link to="/assessment/vikriti" className={styles.assessmentBtn}>Take Vikriti</Link>}
            </div>

            <div className={`${styles.statusItem} ${hasAgni ? styles.completed : styles.pending}`}>
              <span className={styles.statusIcon}>{hasAgni ? '✓' : '3'}</span>
              <div>
                <h3>Agni Assessment</h3>
                <p>Measure digestive fire strength</p>
              </div>
              {!hasAgni && <Link to="/assessment/agni" className={styles.assessmentBtn}>Take Agni</Link>}
            </div>
          </div>

          <div className={styles.actions}>
            <Link to="/assessment/combined" className={styles.primaryBtn}>
              <Sparkles size={16} />
              Take All Assessments
            </Link>
            <Link to="/dashboard" className={styles.secondaryBtn}>Back to Dashboard</Link>
          </div>
        </div>
      </div>
    );
  }

  if (!apiDietPlan && !isLoading && !error) {
    return (
      <div className={styles.dietPlanPage}>
        {renderHeaderBanner(false)}
        <div className={styles.centerStateCard}>
          <h2>Ready to Synthesize Your Diet Plan</h2>
          <p className={styles.subtle}>
            Your constitutional profile is loaded. Configure your seasonal Ritu, cuisine, and allergies to generate your chart.
          </p>

          <div className={styles.readyPreviewGrid}>
            <div className={styles.previewMetric}>
              <small>Dominant Prakriti</small>
              <strong>{getDominantLabel(history.prakriti[0]?.scores)}</strong>
            </div>
            <div className={styles.previewMetric}>
              <small>Active Vikriti</small>
              <strong>{getDominantLabel(history.vikriti[0]?.scores)}</strong>
            </div>
            <div className={styles.previewMetric}>
              <small>Agni State</small>
              <strong>{getDominantLabel(history.agni[0]?.scores, getAgniType(history.agni[0]?.scores || {}))}</strong>
            </div>
          </div>

          <div className={styles.actions}>
            <button onClick={() => setShowPreferencesModal(true)} className={styles.primaryBtn}>
              <Sparkles size={16} />
              Configure Preferences &amp; Generate
            </button>
            <Link to="/dashboard" className={styles.secondaryBtn}>Back to Dashboard</Link>
          </div>
        </div>

        <DietPreferencesModal
          isOpen={showPreferencesModal}
          onClose={() => setShowPreferencesModal(false)}
          onSubmit={handleGeneratePlan}
        />
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className={styles.dietPlanPage}>
        {renderHeaderBanner(false)}
        <div className={styles.centerStateCard}>
          <h2>Synthesizing Your Personalized Diet Plan</h2>
          <p className={styles.subtle}>{jobState.message || 'Running ontology-guided retrieval and safety verification...'}</p>

          <div className={styles.pipelineSteps}>
            {PIPELINE_STAGES.map((label, idx) => {
              const isDone = idx < pipelineStage;
              const isCurrent = idx === pipelineStage;
              return (
                <div
                  key={label}
                  className={`${styles.pipelineStep} ${isCurrent ? styles.pipelineStepActive : ''} ${isDone ? styles.pipelineStepDone : ''}`}
                >
                  {isDone ? (
                    <CheckCircle2 size={18} />
                  ) : isCurrent ? (
                    <Loader2 size={18} className={styles.spinIcon} />
                  ) : (
                    <Clock size={18} />
                  )}
                  <span>{label}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className={styles.dietPlanPage}>
        {renderHeaderBanner(false)}
        <div className={styles.centerStateCard}>
          <h2>Diet Generation Issue</h2>
          <p className={styles.subtle}>{error}</p>
          <div className={styles.actions}>
            <button onClick={() => setShowPreferencesModal(true)} className={styles.primaryBtn}>
              <RefreshCw size={15} />
              Try Again
            </button>
            <Link to="/dashboard" className={styles.secondaryBtn}>Back to Dashboard</Link>
          </div>
        </div>

        <DietPreferencesModal
          isOpen={showPreferencesModal}
          onClose={() => setShowPreferencesModal(false)}
          onSubmit={handleGeneratePlan}
        />
      </div>
    );
  }

  const {
    summary = '',
    doshaProfile = { dominant: 'Unknown', secondary: 'Unknown', agni: 'Unknown', goals: [] },
    rasaFocus = { favor: [], reduce: [] },
    gunaFocus = { favor: [], reduce: [] },
    dailyMealPlan = { title: '', meals: [] },
    recommendedFoods = { title: '', icon: '', items: [] },
    foodsToAvoid = { title: '', icon: '', items: [] },
    lifestyleTips = { title: '', icon: '', items: [] },
    seasonalTips = { title: '', tips: [] },
    hydration = { title: '', points: [] },
    spices = { title: '', favor: [], moderate: [], reduce: [] },
    viruddhaSafetyChecks = null,
  } = dietData;

  const viruddhaWarnings = viruddhaSafetyChecks?.warnings || [];
  const quickPickFoods = (recommendedFoods?.items || []).slice(0, 8);

  return (
    <div className={styles.dietPlanPage}>
      {renderHeaderBanner(true)}

      {/* Exportable Clinical Diet Report */}
      <div className={styles.reportCanvas} ref={captureRef}>
        <section className={styles.profileCard}>
          <div className={styles.profileHeader}>
            <div className={styles.profileTitleRow}>
              <img src="/images/pitta.png" alt="Dosha profile" className={styles.sectionIcon} />
              <div>
                <h2 style={{ margin: '0 0 4px' }}>Constitutional &amp; Clinical Summary</h2>
                <p className={styles.subtle}>{jobNotice || summary}</p>
              </div>
            </div>
            <div className={styles.kpiPillRow}>
              <span className={styles.kpiPill}>Dominant: {doshaProfile?.dominant || 'Unknown'}</span>
              <span className={styles.kpiPill}>Secondary: {doshaProfile?.secondary || 'Balanced'}</span>
              <span className={styles.kpiPill}>Agni: {doshaProfile?.agni || 'Personalized'}</span>
              {doshaProfile?.season && <span className={styles.kpiPill}>Ritu: {doshaProfile.season}</span>}
            </div>
          </div>
          {(doshaProfile?.goals || []).length > 0 && (
            <ul className={styles.goalList}>
              {doshaProfile.goals.map((goal, idx) => (
                <li key={idx}>{goal}</li>
              ))}
            </ul>
          )}
        </section>

        {/* Viruddha Ahara Safety Guardrails & Ayurvedic Principles */}
        {viruddhaSafetyChecks && (
          <section className={styles.safetySection}>
            <div className={styles.sectionHeader}>
              <div className={styles.sectionTitleGroup}>
                <span className={styles.sectionIconBadge}>
                  <ShieldCheck size={18} />
                </span>
                <div>
                  <h2>Viruddha Ahara Safety Audit</h2>
                  <p className={styles.subtle}>
                    Cross-checked {viruddhaSafetyChecks.checked_foods_count || 0} recommended foods against Charaka Samhita incompatibility rules.
                  </p>
                </div>
              </div>
              {viruddhaWarnings.length === 0 ? (
                <span className={styles.auditBadgePass}>
                  <CheckCircle2 size={14} />
                  0 Conflicts Detected
                </span>
              ) : (
                <span className={styles.auditBadgeWarn}>
                  <AlertTriangle size={14} />
                  {viruddhaWarnings.length} Pairing Advisories
                </span>
              )}
            </div>

            {viruddhaWarnings.length > 0 && (
              <div className={styles.viruddhaGrid}>
                {viruddhaWarnings.map((w, idx) => (
                  <div key={w.id || idx} className={styles.viruddhaCard}>
                    <div className={styles.viruddhaTop}>
                      <span className={styles.viruddhaTitle}>
                        {(w.foods || []).join(' + ').replace(/_/g, ' ')}
                      </span>
                      <span className={styles.severityPill}>{w.severity || 'advisory'}</span>
                    </div>
                    <p className={styles.viruddhaNote}>
                      {w.note || (w.effects || [])[0] || 'Avoid consuming these items together in the same meal.'}
                    </p>
                    {w.source && <span className={styles.viruddhaSource}>Source: {w.source}</span>}
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        <section className={styles.chipsRow}>
          <div className={styles.chipsCol}>
            <h3>Shad-Rasa (Taste) Balance</h3>
            <div className={styles.chips}>
              {(rasaFocus?.favor || []).map((r) => (
                <span key={r} className={`${styles.chip} ${styles.chipGood}`}>Favor: {r}</span>
              ))}
            </div>
            <h4>Minimize</h4>
            <div className={styles.chips}>
              {(rasaFocus?.reduce || []).map((r) => (
                <span key={r} className={`${styles.chip} ${styles.chipWarn}`}>Reduce: {r}</span>
              ))}
            </div>
          </div>

          <div className={styles.chipsCol}>
            <h3>Vimshati Guna (Quality) Focus</h3>
            <div className={styles.chips}>
              {(gunaFocus?.favor || []).map((g) => (
                <span key={g} className={`${styles.chip} ${styles.chipGood}`}>{g}</span>
              ))}
            </div>
            <h4>Avoid Excess</h4>
            <div className={styles.chips}>
              {(gunaFocus?.reduce || []).map((g) => (
                <span key={g} className={`${styles.chip} ${styles.chipWarn}`}>{g}</span>
              ))}
            </div>
          </div>
        </section>

        <section className={styles.planSection}>
          <div className={styles.sectionHeader}>
            <div className={styles.sectionTitleGroup}>
              <span className={styles.sectionIconBadge}>
                <Utensils size={18} />
              </span>
              <h2>{dailyMealPlan?.title || 'Daily Meal Rhythm'}</h2>
            </div>
          </div>
          <div className={styles.mealGrid}>
            {(dailyMealPlan?.meals || []).map((meal, index) => (
              <div key={index} className={styles.mealCard}>
                <div>
                  <h4>{meal?.name || 'Meal'}</h4>
                  <p>{meal?.description || 'No description available'}</p>
                </div>
                {MEAL_TYPES.some((t) => (meal?.name || '').toLowerCase().includes(t.toLowerCase())) && (
                  <button
                    type="button"
                    className={styles.quickLogBtn}
                    onClick={() => prefillLoggerFromMeal(meal.name, meal.description)}
                  >
                    <Plus size={13} />
                    Log {meal.name}
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>

        <div className={styles.gridContainer}>
          {renderListSection(recommendedFoods)}
          {renderListSection(foodsToAvoid)}
        </div>

        {renderListSection(lifestyleTips)}

        {(seasonalTips.tips || []).length > 0 && (
          <section className={styles.planSection}>
            <div className={styles.sectionHeader}>
              <div className={styles.sectionTitleGroup}>
                <img src="/images/programs-icon.png" alt="Seasonal tips" className={styles.sectionIcon} />
                <h2>{seasonalTips.title || 'Seasonal Guidance'}</h2>
              </div>
            </div>
            <div className={styles.seasonList}>
              {seasonalTips.tips.map((tip, idx) => (
                <div key={idx} className={styles.seasonItem}>
                  <div className={styles.seasonBadge}>{tip.season}</div>
                  <div className={styles.seasonNote}>{tip.note}</div>
                </div>
              ))}
            </div>
          </section>
        )}

        <div className={styles.gridContainer}>
          {(hydration.points || []).length > 0 && (
            <section className={styles.planSection}>
              <div className={styles.sectionHeader}>
                <div className={styles.sectionTitleGroup}>
                  <img src="/images/support-icon.png" alt="Hydration" className={styles.sectionIcon} />
                  <h2>{hydration.title || 'Hydration'}</h2>
                </div>
              </div>
              <ul className={styles.itemList}>
                {hydration.points.map((point, idx) => (
                  <li key={idx}>
                    <span className={styles.itemBullet}>•</span>
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className={styles.planSection}>
            <div className={styles.sectionHeader}>
              <div className={styles.sectionTitleGroup}>
                <img src="/images/programs-icon.png" alt="Spices" className={styles.sectionIcon} />
                <h2>{spices.title || 'Spices'}</h2>
              </div>
            </div>
            <div className={styles.spiceGrid}>
              <div>
                <h4>Favor</h4>
                <div className={styles.chips}>
                  {(spices.favor || []).map((s) => <span key={s} className={`${styles.chip} ${styles.chipGood}`}>{s}</span>)}
                </div>
              </div>
              <div>
                <h4>Moderate</h4>
                <div className={styles.chips}>
                  {(spices.moderate || []).length > 0
                    ? spices.moderate.map((s) => <span key={s} className={styles.chip}>{s}</span>)
                    : <span className={styles.subtle}>As tolerated</span>}
                </div>
              </div>
              <div>
                <h4>Reduce</h4>
                <div className={styles.chips}>
                  {(spices.reduce || []).map((s) => <span key={s} className={`${styles.chip} ${styles.chipWarn}`}>{s}</span>)}
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* Interactive Diet Logger & Adherence Tracker */}
      <section className={styles.loggerSection} ref={loggerRef}>
        <div className={styles.sectionHeader}>
          <div className={styles.sectionTitleGroup}>
            <span className={styles.sectionIconBadge}>
              <Clock size={18} />
            </span>
            <div>
              <h2>Daily Meal Logger &amp; Adherence Tracker</h2>
              <p className={styles.subtle}>
                Track what you eat against your Ayurvedic plan to monitor digestive alignment and build consistency.
              </p>
            </div>
          </div>
        </div>

        <div className={styles.kpiRow}>
          <div className={styles.kpiCard}>
            <small>Total Logged</small>
            <strong>{logStats.total}</strong>
          </div>
          <div className={styles.kpiCard}>
            <small>Avg Adherence</small>
            <strong>{logStats.avg}{logStats.avg !== '—' ? ' / 5' : ''}</strong>
          </div>
          <div className={styles.kpiCard}>
            <small>On-Plan Rate</small>
            <strong>{logStats.onPlanRate}</strong>
          </div>
          <div className={styles.kpiCard}>
            <small>Logged Today</small>
            <strong>{logStats.todayCount}</strong>
          </div>
        </div>

        <form className={styles.loggerComposer} onSubmit={onCreateDietLog}>
          <div className={styles.composerTopRow}>
            <div className={styles.segmentedPills} role="group" aria-label="Meal type">
              {MEAL_TYPES.map((type) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => setLogForm((p) => ({ ...p, mealType: type }))}
                  className={`${styles.segmentBtn} ${logForm.mealType === type ? styles.segmentBtnActive : ''}`}
                >
                  {type}
                </button>
              ))}
            </div>

            <div className={styles.adherencePicker}>
              <span className={styles.adherenceLabel}>Adherence:</span>
              <div className={styles.ratingPills}>
                {[1, 2, 3, 4, 5].map((score) => (
                  <button
                    key={score}
                    type="button"
                    onClick={() => setLogForm((p) => ({ ...p, adherence: score }))}
                    className={`${styles.ratingBtn} ${Number(logForm.adherence) === score ? styles.ratingBtnActive : ''}`}
                    aria-label={`Adherence ${score} of 5`}
                  >
                    {score}
                  </button>
                ))}
              </div>
              <span className={styles.ratingHint}>{ADHERENCE_LABELS[Number(logForm.adherence)] || ''}</span>
            </div>
          </div>

          <div className={styles.composerInputs}>
            <input
              type="text"
              className={styles.composerInput}
              placeholder="Meal name (e.g., Warm Moong Dal Khichdi)"
              value={logForm.mealName}
              onChange={(e) => setLogForm((p) => ({ ...p, mealName: e.target.value }))}
            />
            <input
              type="text"
              className={styles.composerInput}
              placeholder="Digestion notes (e.g., felt light, no bloating)"
              value={logForm.notes}
              onChange={(e) => setLogForm((p) => ({ ...p, notes: e.target.value }))}
            />
            <button className={styles.primaryBtn} type="submit" disabled={logBusy}>
              {logBusy ? <Loader2 size={15} className={styles.spinIcon} /> : <Plus size={15} />}
              {logBusy ? 'Saving...' : 'Log Meal'}
            </button>
          </div>

          {quickPickFoods.length > 0 && (
            <div className={styles.quickFillRow}>
              <span className={styles.quickFillLabel}>Quick pick from plan:</span>
              {quickPickFoods.map((food) => (
                <button
                  key={food}
                  type="button"
                  className={styles.quickFillChip}
                  onClick={() => setLogForm((p) => ({ ...p, mealName: food }))}
                >
                  + {food}
                </button>
              ))}
            </div>
          )}

          {logFeedback.text && (
            <div
              className={`${styles.feedbackBanner} ${
                logFeedback.type === 'error' ? styles.feedbackError : styles.feedbackSuccess
              }`}
            >
              {logFeedback.text}
            </div>
          )}
        </form>

        <div className={styles.timelineHeader}>
          <h3>Meal Log History</h3>
          <div className={styles.segmentedPills}>
            {['All', ...MEAL_TYPES].map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setMealFilter(tab)}
                className={`${styles.segmentBtn} ${mealFilter === tab ? styles.segmentBtnActive : ''}`}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>

        <div className={styles.logTimeline}>
          {filteredLogs.length === 0 ? (
            <div className={styles.emptyLogState}>
              {dietLogs.length === 0
                ? 'No meals logged yet. Use the composer above or click "Log" on any meal card to start tracking.'
                : `No ${mealFilter} logs found yet.`}
            </div>
          ) : (
            filteredLogs.map((item) => {
              const score = Number(item.adherence || 0);
              return (
                <div key={item.id} className={styles.logEntryCard}>
                  <div className={styles.logEntryMain}>
                    <span className={styles.mealTypeBadge}>{item.mealType}</span>
                    <div className={styles.logEntryBody}>
                      <h4>{item.mealName}</h4>
                      <div className={styles.logEntryMeta}>
                        <span>{formatLogDate(item.loggedAt || item.createdAt)}</span>
                        {item.notes && <span>• {item.notes}</span>}
                      </div>
                    </div>
                  </div>
                  <div className={styles.logEntryRight}>
                    <div className={styles.adherenceDots} title={`Adherence ${score || '-'} / 5`}>
                      {[1, 2, 3, 4, 5].map((n) => (
                        <span key={n} className={`${styles.dot} ${n <= score ? styles.dotFilled : ''}`} />
                      ))}
                      <span className={styles.subtle} style={{ marginLeft: 6, fontSize: '0.78rem' }}>
                        {score || '-'}/5
                      </span>
                    </div>
                    <button
                      type="button"
                      className={styles.deleteIconBtn}
                      onClick={() => onDeleteDietLog(item.id)}
                      aria-label={`Delete ${item.mealName}`}
                      title="Delete log"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {showRegenerateConfirm && (
        <div className={styles.modal}>
          <div className={styles.modalContent}>
            <h3>Reset &amp; Regenerate Diet Plan?</h3>
            <p>This clears your current assessment history and requires re-taking your core Prakriti, Vikriti, and Agni assessments.</p>
            <div className={styles.modalActions}>
              <button className={styles.confirmBtn} onClick={handleRegeneratePlan}>Yes, Reset</button>
              <button className={styles.cancelBtn} onClick={() => setShowRegenerateConfirm(false)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      <DietPreferencesModal
        isOpen={showPreferencesModal}
        onClose={() => setShowPreferencesModal(false)}
        onSubmit={handleGeneratePlan}
      />
    </div>
  );
};

export default DietPlan;
