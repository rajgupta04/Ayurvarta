import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import styles from './Assessment.module.css';
import { PRAKRITI_QUESTIONS, VIKRITI_QUESTIONS, AGNI_QUESTIONS } from '../data/assessment';
import DiseaseSelector from '../components/DiseaseSelector';
import { saveAssessmentResult, saveAssessmentResultInDb } from '../utils/assessmentStorage';

const steps = [
  { key: 'prakriti', title: 'Prakriti (Innate Constitution)', questions: PRAKRITI_QUESTIONS },
  { key: 'vikriti', title: 'Vikriti (Current Imbalance & Condition)', questions: VIKRITI_QUESTIONS },
  { key: 'agni', title: 'Agni (Digestive Fire)', questions: AGNI_QUESTIONS },
];

export default function AssessmentCombined() {
  const [step, setStep] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [answers, setAnswers] = useState({
    prakriti: {},
    vikriti: {},
    agni: {},
    disease: { category: null, disease: null },
  });
  const navigate = useNavigate();

  const current = steps[step];
  const onChange = (qid, val) =>
    setAnswers((a) => ({ ...a, [current.key]: { ...a[current.key], [qid]: val } }));

  const next = () => setStep((s) => Math.min(s + 1, steps.length - 1));
  const prev = () => setStep((s) => Math.max(s - 1, 0));

  const isStepComplete = current.questions.every((q) => Boolean(answers[current.key][q.id]));

  const finish = async () => {
    setSubmitting(true);
    try {
      // 1. Compute Prakriti
      const prakritiCounts = { Vata: 0, Pitta: 0, Kapha: 0 };
      PRAKRITI_QUESTIONS.forEach((qq) => {
        const opt = answers.prakriti[qq.id];
        const pos = qq.options.indexOf(opt);
        if (pos === 0) prakritiCounts.Vata += 1;
        else if (pos === 1) prakritiCounts.Pitta += 1;
        else if (pos === 2) prakritiCounts.Kapha += 1;
      });
      const pEntry = saveAssessmentResult('prakriti', { scores: prakritiCounts });

      // 2. Compute Vikriti
      const vikritiCounts = { Sama: 0, Vishama: 0, Tikshna: 0, Manda: 0 };
      VIKRITI_QUESTIONS.forEach((qq) => {
        const opt = answers.vikriti[qq.id] || '';
        if (opt.includes('(Sama)')) vikritiCounts.Sama += 1;
        else if (opt.includes('(Vishama)')) vikritiCounts.Vishama += 1;
        else if (opt.includes('(Tikshna)')) vikritiCounts.Tikshna += 1;
        else if (opt.includes('(Manda)')) vikritiCounts.Manda += 1;
      });
      const vEntry = saveAssessmentResult('vikriti', {
        scores: vikritiCounts,
        disease: answers.disease?.disease ? answers.disease : null,
        schema: 'agni-4',
      });

      // 3. Compute Agni
      const agniCounts = { Vishama: 0, Tikshna: 0, Manda: 0 };
      AGNI_QUESTIONS.forEach((qq) => {
        const opt = answers.agni[qq.id];
        const pos = qq.options.indexOf(opt);
        if (pos === 0) agniCounts.Vishama += 1;
        else if (pos === 1) agniCounts.Tikshna += 1;
        else if (pos === 2) agniCounts.Manda += 1;
      });
      const aEntry = saveAssessmentResult('agni', { scores: agniCounts });

      await Promise.allSettled([
        saveAssessmentResultInDb('prakriti', pEntry),
        saveAssessmentResultInDb('vikriti', vEntry),
        saveAssessmentResultInDb('agni', aEntry),
      ]);

      navigate('/diet-plan');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className={styles.page} data-reveal>
      <h1 className={styles.title}>Combined Ayurvedic Assessment</h1>
      <p className={styles.subtitle}>Complete Prakriti → Vikriti → Agni to unlock your KE-RAG diet plan</p>

      <div className={styles.quizWrap}>
        <div className={styles.qCard} style={{ marginBottom: 12 }}>
          <strong>Step {step + 1} of {steps.length}:</strong> {current.title}
        </div>

        {current.key === 'vikriti' && (
          <div className={styles.qCard} style={{ marginBottom: 12 }}>
            <DiseaseSelector
              value={answers.disease}
              onChange={(val) => setAnswers((a) => ({ ...a, disease: val }))}
            />
          </div>
        )}

        {current.questions.map((q) => (
          <div key={q.id} className={styles.qCard}>
            <div className={styles.q}>{q.q}</div>
            <div className={styles.options}>
              {q.options.map((opt) => (
                <label key={opt} className={styles.optLabel}>
                  <input
                    type="radio"
                    name={q.id}
                    value={opt}
                    checked={answers[current.key][q.id] === opt}
                    onChange={() => onChange(q.id, opt)}
                  />
                  {opt}
                </label>
              ))}
            </div>
          </div>
        ))}

        <div className={styles.actions}>
          <button className={`${styles.btn} ${styles.alt}`} onClick={prev} disabled={step === 0 || submitting}>
            Back
          </button>
          {step < steps.length - 1 ? (
            <button className={styles.btn} onClick={next} disabled={!isStepComplete}>
              Next
            </button>
          ) : (
            <button className={styles.btn} onClick={finish} disabled={!isStepComplete || submitting}>
              {submitting ? 'Saving Assessments...' : 'Complete & Go to Diet Plan →'}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
