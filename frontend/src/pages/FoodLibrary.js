import React, { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import styles from './FoodLibrary.module.css';
import { fetchAyurvedicFoods } from '../api/aiService';

function normalizeSections(raw) {
  const out = {};
  Object.keys(raw || {}).forEach((cat) => {
    const val = raw[cat] || {};
    const arr = val.can_eat || val.can_use || val.can_drink || [];
    out[cat] = arr.map((name) => ({ name }));
  });
  return out;
}

export default function FoodLibrary({ embed = false }) {
  const [data, setData] = useState({});
  const [search, setSearch] = useState('');
  const [doshaFilter, setDoshaFilter] = useState('');
  const [selected, setSelected] = useState(() => {
    try {
      const raw = localStorage.getItem('foodLibrarySelection');
      return raw ? JSON.parse(raw) : {};
    } catch { return {}; }
  });
  const { pathname } = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const load = async () => {
      try {
        const res = await fetchAyurvedicFoods({ dosha: doshaFilter || undefined });
        const grouped = {};
        (res.items || []).forEach((item) => {
          const cat = item.category || 'other';
          if (!grouped[cat]) grouped[cat] = [];
          grouped[cat].push(item);
        });
        setData(grouped);
      } catch {
        try {
          const resp = await fetch('/data/foodlibrary.txt');
          const json = await resp.json();
          setData(normalizeSections(json));
        } catch (e) {
          console.error('Failed to load food library', e);
        }
      }
    };
    load();
  }, [doshaFilter]);

  useEffect(() => {
    try { localStorage.setItem('foodLibrarySelection', JSON.stringify(selected)); } catch {}
  }, [selected]);

  const filtered = useMemo(() => {
    if (!search) return data;
    const q = search.toLowerCase();
    const out = {};
    Object.keys(data).forEach((cat) => {
      const items = (data[cat] || []).filter(
        (i) =>
          (i.name || '').toLowerCase().includes(q) ||
          (i.sanskrit || '').toLowerCase().includes(q) ||
          (i.benefits || '').toLowerCase().includes(q)
      );
      if (items.length) out[cat] = items;
    });
    return out;
  }, [data, search]);

  const toggleItem = (cat, itemName) => {
    setSelected((prev) => {
      const set = new Set(prev[cat] || []);
      if (set.has(itemName)) set.delete(itemName); else set.add(itemName);
      return { ...prev, [cat]: Array.from(set) };
    });
  };

  const selectAllInCategory = (cat) => {
    setSelected((prev) => ({
      ...prev,
      [cat]: (data[cat] || []).map((i) => i.name),
    }));
  };
  const clearCategory = (cat) => {
    setSelected((prev) => ({ ...prev, [cat]: [] }));
  };
  const clearAll = () => setSelected({});

  const resultArray = useMemo(() => {
    const arr = [];
    Object.keys(selected).forEach((cat) => {
      (selected[cat] || []).forEach((item) => arr.push({ category: cat, item }));
    });
    return arr;
  }, [selected]);

  const copyJson = async () => {
    try { await navigator.clipboard.writeText(JSON.stringify(resultArray, null, 2)); } catch {}
  };

  const handleSaveAndGo = () => {
    try { localStorage.setItem('foodLibrarySelection', JSON.stringify(selected)); } catch {}
    navigate('/dashboard');
  };

  const topBar = (
    <div className={styles.topBar}>
      {!pathname.startsWith('/dashboard') && (
        <Link to="/dashboard" className={styles.link}>← Back to Dashboard</Link>
      )}
    </div>
  );

  const content = (
    <>
      <div className={styles.card}>
        <h2 className={styles.title}>Ayurvedic Food & Dravyaguna Corpus</h2>
        <div className={styles.searchRow}>
          <input
            className={styles.input}
            placeholder="Search foods, Sanskrit names, benefits..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {['', 'vata', 'pitta', 'kapha'].map((d) => (
            <button
              key={d || 'all'}
              type="button"
              className={`${styles.btn} ${styles.small} ${doshaFilter === d ? '' : styles.ghost}`}
              onClick={() => setDoshaFilter(d)}
            >
              {d ? `Pacifies ${d.charAt(0).toUpperCase() + d.slice(1)}` : 'All Doshas'}
            </button>
          ))}
          <button className={`${styles.btn} ${styles.ghost}`} onClick={clearAll}>Clear</button>
        </div>

        <div className={styles.catGrid}>
          {Object.keys(filtered).map((cat) => {
            const total = (data[cat] || []).length;
            const count = (selected[cat] || []).length;
            return (
              <div key={cat} className={styles.catCard}>
                <div className={styles.categoryHeader}>
                  <strong style={{ textTransform: 'capitalize' }}>{cat}</strong>
                  <div className={styles.row}>
                    <span className={styles.badge}>{count}/{total} selected</span>
                    <button className={`${styles.btn} ${styles.small}`} onClick={() => selectAllInCategory(cat)}>Select all</button>
                    <button className={`${styles.btn} ${styles.ghost} ${styles.small}`} onClick={() => clearCategory(cat)}>Clear</button>
                  </div>
                </div>
                <div className={styles.items}>
                  {(filtered[cat] || []).map((item) => {
                    const checked = (selected[cat] || []).includes(item.name);
                    return (
                      <div
                        key={item.name}
                        className={`${styles.chip} ${checked ? styles.selected : ''}`}
                        role="button"
                        tabIndex={0}
                        onClick={() => toggleItem(cat, item.name)}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleItem(cat, item.name); } }}
                        aria-pressed={checked}
                        aria-label={`Select ${item.name}`}
                        style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 3 }}
                      >
                        <span style={{ fontWeight: 700 }}>{item.name}</span>
                        {item.sanskrit && (
                          <small style={{ color: '#666', fontSize: 11 }}>
                            {item.sanskrit} {item.virya ? `· ${item.virya}` : ''}
                          </small>
                        )}
                        {item.source_citation && (
                          <small style={{ color: '#3d5a46', fontSize: 10 }}>📖 {item.source_citation}</small>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className={`${styles.card} ${styles.sticky}`}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <h3 className={styles.title} style={{ margin: 0 }}>Your Selection</h3>
          <div className={styles.row}>
            <span className={styles.badge}>{resultArray.length} items</span>
            <button className={`${styles.btn} ${styles.small}`} onClick={copyJson}>Copy JSON</button>
          </div>
        </div>
        <div className={styles.jsonBox}>{JSON.stringify(resultArray, null, 2)}</div>
        {!pathname.startsWith('/dashboard') && (
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
            <button className={styles.btn} onClick={handleSaveAndGo}>Save your Food Library → Dashboard</button>
          </div>
        )}
      </div>
    </>
  );

  if (embed) {
    return (
      <section className={styles.wrap}>
        {topBar}
        <div className={styles.grid} style={{ gridTemplateColumns: '1fr 360px' }}>
          <div>{content.props.children[0]}</div>
          <div>{content.props.children[1]}</div>
        </div>
      </section>
    );
  }

  return (
    <section className={styles.wrap}>
      {topBar}
      <div className={styles.grid}>
        <div style={{ gridColumn: '1 / -1' }}>
          {content}
        </div>
      </div>
    </section>
  );
}
