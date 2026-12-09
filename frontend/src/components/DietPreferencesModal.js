import React, { useState } from 'react';
import { Sparkles, X, Plus } from 'lucide-react';
import styles from './DietPreferencesModal.module.css';

const DIET_TYPES = [
  { id: 'vegetarian', label: 'Vegetarian' },
  { id: 'vegan', label: 'Vegan' },
  { id: 'jain', label: 'Jain' },
  { id: 'non-vegetarian', label: 'Non-Vegetarian' },
];

const SEASONS = [
  { value: 'spring', label: 'Vasanta (Spring)' },
  { value: 'summer', label: 'Grishma (Summer)' },
  { value: 'monsoon', label: 'Varsha (Monsoon)' },
  { value: 'autumn', label: 'Sharad (Autumn)' },
  { value: 'winter', label: 'Hemanta / Shishira (Winter)' },
];

const CUISINES = ['North Indian', 'South Indian', 'Gujarati', 'Bengali', 'Punjabi', 'Continental'];
const COMMON_ALLERGIES = ['Dairy', 'Gluten', 'Peanuts', 'Soy', 'Tree Nuts', 'Shellfish'];
const GOAL_PRESETS = [
  'Improve digestion and reduce bloating',
  'Boost daily energy and mental clarity',
  'Calm inflammation and body heat',
  'Restore sleep quality and reduce anxiety',
];

const DietPreferencesModal = ({ isOpen, onClose, onSubmit }) => {
  const [preferences, setPreferences] = useState({
    dietType: 'vegetarian',
    allergies: [],
    cuisine: ['North Indian'],
    season: 'winter',
    primaryGoal: 'Improve digestion and balance doshas',
  });

  const [allergyInput, setAllergyInput] = useState('');

  const handleSubmit = (e) => {
    e.preventDefault();
    onSubmit(preferences);
  };

  const addAllergy = (value) => {
    const clean = (value ?? allergyInput).trim();
    if (!clean) return;
    const exists = preferences.allergies.some((a) => a.toLowerCase() === clean.toLowerCase());
    if (!exists) {
      setPreferences((prev) => ({
        ...prev,
        allergies: [...prev.allergies, clean],
      }));
    }
    if (value === undefined) setAllergyInput('');
  };

  const removeAllergy = (allergy) => {
    setPreferences((prev) => ({
      ...prev,
      allergies: prev.allergies.filter((a) => a !== allergy),
    }));
  };

  const toggleCuisine = (cuisine) => {
    setPreferences((prev) => {
      const exists = prev.cuisine.includes(cuisine);
      const next = exists
        ? prev.cuisine.filter((c) => c !== cuisine)
        : [...prev.cuisine, cuisine];
      return { ...prev, cuisine: next.length ? next : [cuisine] };
    });
  };

  if (!isOpen) return null;

  return (
    <div className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="diet-pref-title">
      <div className={styles.modalContent}>
        <div className={styles.modalHeader}>
          <div>
            <span className={styles.eyebrow}>
              <Sparkles size={13} />
              Personalized RAG Configuration
            </span>
            <h2 id="diet-pref-title">Configure Dietary Preferences</h2>
            <p className={styles.subtitle}>
              Tailor your Ayurvedic meal synthesis to your seasonal Ritu, cuisine, and allergen exclusions.
            </p>
          </div>
          <button type="button" onClick={onClose} className={styles.closeBtn} aria-label="Close modal">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className={styles.form}>
          <div className={styles.section}>
            <h3>Diet Type</h3>
            <div className={styles.pillGrid}>
              {DIET_TYPES.map((type) => {
                const active = preferences.dietType === type.id;
                return (
                  <button
                    key={type.id}
                    type="button"
                    onClick={() => setPreferences((prev) => ({ ...prev, dietType: type.id }))}
                    className={`${styles.choicePill} ${active ? styles.choicePillActive : ''}`}
                  >
                    {type.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className={styles.section}>
            <h3>Current Season (Ritucharya)</h3>
            <select
              value={preferences.season}
              onChange={(e) => setPreferences((prev) => ({ ...prev, season: e.target.value }))}
              className={styles.select}
            >
              {SEASONS.map((s) => (
                <option key={s.value} value={s.value}>{s.label}</option>
              ))}
            </select>
          </div>

          <div className={styles.section}>
            <h3>Cuisine Preferences (Satmaya)</h3>
            <div className={styles.pillGrid}>
              {CUISINES.map((cuisine) => {
                const active = preferences.cuisine.includes(cuisine);
                return (
                  <button
                    key={cuisine}
                    type="button"
                    onClick={() => toggleCuisine(cuisine)}
                    className={`${styles.choicePill} ${active ? styles.choicePillActive : ''}`}
                  >
                    {cuisine}
                  </button>
                );
              })}
            </div>
          </div>

          <div className={styles.section}>
            <h3>Hard Allergen Exclusions</h3>
            <div className={styles.quickTags}>
              {COMMON_ALLERGIES.map((item) => {
                const selected = preferences.allergies.some((a) => a.toLowerCase() === item.toLowerCase());
                return (
                  <button
                    key={item}
                    type="button"
                    onClick={() => (selected ? removeAllergy(item) : addAllergy(item))}
                    className={`${styles.quickChip} ${selected ? styles.quickChipSelected : ''}`}
                  >
                    {selected ? '✓ ' : '+ '}
                    {item}
                  </button>
                );
              })}
            </div>

            <div className={styles.allergyInput}>
              <input
                type="text"
                placeholder="Add custom allergy (e.g., Sesame, Mustard)"
                value={allergyInput}
                onChange={(e) => setAllergyInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addAllergy();
                  }
                }}
                className={styles.input}
              />
              <button type="button" onClick={() => addAllergy()} className={styles.addBtn}>
                <Plus size={15} />
                Add
              </button>
            </div>

            {preferences.allergies.length > 0 && (
              <div className={styles.allergiesList}>
                {preferences.allergies.map((allergy) => (
                  <span key={allergy} className={styles.allergyTag}>
                    {allergy}
                    <button
                      type="button"
                      onClick={() => removeAllergy(allergy)}
                      className={styles.removeBtn}
                      aria-label={`Remove ${allergy}`}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className={styles.section}>
            <h3>Primary Wellness Goal</h3>
            <div className={styles.quickTags}>
              {GOAL_PRESETS.map((goal) => (
                <button
                  key={goal}
                  type="button"
                  onClick={() => setPreferences((prev) => ({ ...prev, primaryGoal: goal }))}
                  className={`${styles.quickChip} ${preferences.primaryGoal === goal ? styles.quickChipSelected : ''}`}
                >
                  {goal}
                </button>
              ))}
            </div>
            <textarea
              value={preferences.primaryGoal}
              onChange={(e) => setPreferences((prev) => ({ ...prev, primaryGoal: e.target.value }))}
              className={styles.textarea}
              rows="2"
              placeholder="Describe your primary health goal..."
            />
          </div>

          <div className={styles.actions}>
            <button type="button" onClick={onClose} className={styles.cancelBtn}>
              Cancel
            </button>
            <button type="submit" className={styles.submitBtn}>
              <Sparkles size={16} />
              Generate Ayurvedic Plan
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default DietPreferencesModal;
