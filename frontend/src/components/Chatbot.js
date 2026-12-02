import React, { useRef, useState, useEffect } from 'react';
import styles from './Chatbot.module.css';
import {
  sendRagChat,
  checkBackendHealth,
  DEFAULT_MODEL,
} from '../api/aiService';

const SUGGESTIONS = [
  'Can I drink mango milk smoothie?',
  'Suggest a cooling Pitta lunch',
  'Daily routine for Vata',
  'Is heated honey safe?',
  'Best spices for Manda Agni',
  'Prakriti vs Vikriti explained',
];

function renderBold(str) {
  const parts = str.split(/(\*\*.*?\*\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    return part;
  });
}

function FormattedText({ text }) {
  if (!text) return null;
  const lines = text.split('\n');

  return (
    <div className={styles.msgContent}>
      {lines.map((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={idx} style={{ height: '6px' }} />;

        if (trimmed.startsWith('•') || trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
          const content = trimmed.replace(/^([•*-])\s*/, '');
          return (
            <div key={idx} style={{ display: 'flex', gap: '6px', margin: '2px 0 2px 4px' }}>
              <span style={{ color: 'var(--secondary-orange)', fontWeight: 'bold' }}>•</span>
              <span>{renderBold(content)}</span>
            </div>
          );
        }

        const numMatch = trimmed.match(/^(\d+)\.\s*(.*)/);
        if (numMatch) {
          return (
            <div key={idx} style={{ display: 'flex', gap: '6px', margin: '2px 0 2px 4px' }}>
              <span style={{ color: 'var(--primary-green)', fontWeight: 'bold', fontSize: '12px' }}>
                {numMatch[1]}.
              </span>
              <span>{renderBold(numMatch[2])}</span>
            </div>
          );
        }

        return <p key={idx}>{renderBold(line)}</p>;
      })}
    </div>
  );
}

const Chatbot = () => {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [backendOnline, setBackendOnline] = useState(false);
  const [activeModel, setActiveModel] = useState(DEFAULT_MODEL);

  const [messages, setMessages] = useState([
    {
      role: 'bot',
      text: 'Namaste! I am AyurVarta KE-RAG AI, grounded in classical Ayurvedic texts and Viruddha Ahara safety rules. Ask about doshas, food pairings, or daily routines!',
      citations: [],
      safetyFlags: [],
    },
  ]);

  const listRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    checkBackendHealth()
      .then((h) => {
        if (!alive) return;
        setBackendOnline(Boolean(h?.groq_configured));
        if (h?.model) setActiveModel(h.model);
      })
      .catch(() => {
        if (alive) setBackendOnline(false);
      });
    return () => {
      alive = false;
    };
  }, [open]);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages, busy]);

  const send = async (text) => {
    if (!text || busy) return;
    const userText = text.trim();
    if (!userText) return;

    const newMessages = [...messages, { role: 'user', text: userText }];
    setMessages(newMessages);
    setInput('');
    setBusy(true);

    try {
      const res = await sendRagChat(newMessages);
      setBackendOnline(true);
      setMessages((m) => [
        ...m,
        {
          role: 'bot',
          text: res.reply,
          citations: res.citations || [],
          safetyFlags: res.safety_flags || [],
        },
      ]);
    } catch (err) {
      setBackendOnline(false);
      setMessages((m) => [
        ...m,
        {
          role: 'bot',
          text: `⚠️ Unable to reach the AyurVarta RAG API (${err.message}). Make sure the FastAPI backend is running on port 8000.`,
          citations: [],
          safetyFlags: [],
        },
      ]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.chatbotRoot}>
      <div className={styles.launcher}>
        {!open && (
          <button className={styles.bubbleLabel} onClick={() => setOpen(true)} aria-label="Open chatbot">
            Chat with AyurVarta
          </button>
        )}
        <button
          className={styles.bubbleBtn}
          onClick={() => setOpen((v) => !v)}
          aria-label={open ? 'Close chatbot' : 'Open chatbot'}
        >
          <img src="/images/logo.png" alt="AyurVarta" className={styles.bubbleLogo} />
        </button>
      </div>

      {open && (
        <div className={styles.panel}>
          <div className={styles.header}>
            <div className={styles.headerLeft}>
              <span className={styles.miniLogoWrap}>
                <span className={styles.miniLogoRing} />
                <img src="/images/logo.png" alt="AyurVarta" className={styles.miniLogoImg} />
              </span>
              <div className={styles.titleArea}>
                <div className={styles.title}>
                  AyurVarta KE-RAG
                  <span className={styles.modelBadge}>{activeModel.replace('openai/', '')}</span>
                </div>
                <div className={styles.statusSub}>
                  <span className={backendOnline ? styles.dotLive : styles.dotOff} />
                  {backendOnline ? 'RAG + Viruddha Guardrail Active' : 'Checking API...'}
                </div>
              </div>
            </div>

            <div className={styles.headerRight}>
              <button className={styles.closeBtn} onClick={() => setOpen(false)} aria-label="Close chatbot">
                ×
              </button>
            </div>
          </div>

          <div className={styles.suggestions}>
            {SUGGESTIONS.map((s, idx) => (
              <button key={idx} className={styles.chip} onClick={() => send(s)}>
                {s}
              </button>
            ))}
          </div>

          <div className={styles.messages} ref={listRef}>
            {messages.map((m, i) => (
              <div key={i} className={`${styles.msg} ${m.role === 'user' ? styles.user : styles.bot}`}>
                <FormattedText text={m.text} />

                {m.safetyFlags && m.safetyFlags.length > 0 && (
                  <div className={styles.safetyBox}>
                    <strong>⚠️ Viruddha Ahara Alert:</strong>
                    {m.safetyFlags.map((flag, fi) => (
                      <div key={fi} className={styles.safetyItem}>
                        <span>{flag.rule}</span>
                        <small> ({flag.citation})</small>
                      </div>
                    ))}
                  </div>
                )}

                {m.citations && m.citations.length > 0 && (
                  <div className={styles.citationRow}>
                    {m.citations.map((c, ci) => (
                      <span key={ci} className={styles.citationPill} title={c.source}>
                        📖 {c.food}: {c.source}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}

            {busy && (
              <div className={`${styles.msg} ${styles.bot}`}>
                <div className={styles.typingIndicator}>
                  <div className={styles.dot} />
                  <div className={styles.dot} />
                  <div className={styles.dot} />
                </div>
              </div>
            )}
          </div>

          <div className={styles.inputRow}>
            <input
              className={styles.input}
              placeholder="Ask about doshas, food pairings, agni..."
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') send(input);
              }}
              disabled={busy}
            />
            <button
              className={styles.sendBtn}
              onClick={() => send(input)}
              disabled={busy || !input.trim()}
            >
              Send
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default Chatbot;
