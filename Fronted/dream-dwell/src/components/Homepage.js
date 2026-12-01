import React from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  LANDING_SAMPLE_LOCATIONS,
  LANDING_DATA_SOURCES,
  LANDING_DEMO_LOCATION,
  LANDING_AREA_NAME,
  LANDING_DEMO_SETTLEMENT,
} from '../config/landingConfig';
import './Homepage.css';

/* ─────────────────────────────────────────────────────────────────────────────
 * DESIGN TOKENS
 * ──────────────────────────────────────────────────────────────────────────── */
const T = {
  ink:        '#0b1220',
  text:       '#0f172a',
  textMuted:  '#475569',
  textFaint:  '#94a3b8',
  border:     'rgba(15,23,42,0.08)',
  borderSoft: 'rgba(15,23,42,0.05)',
  surface:    '#ffffff',
  surfaceAlt: '#f8fafc',
  brand:      '#2563eb',
  brandDark:  '#1d4ed8',
  brandLight: '#3b82f6',
  brandSoft:  'rgba(37,99,235,0.08)',
  brandGlow:  'rgba(37,99,235,0.15)',
  good:       '#16a34a',
  goodSoft:   'rgba(22,163,74,0.08)',
  warn:       '#f59e0b',
  bad:        '#dc2626',
  purple:     '#7c3aed',
  purpleSoft: 'rgba(124,58,237,0.08)',
  // shadows
  shadowXs:   '0 1px 2px rgba(15,23,42,0.04)',
  shadowSm:   '0 1px 3px rgba(15,23,42,0.06), 0 1px 6px rgba(15,23,42,0.04)',
  shadowMd:   '0 4px 12px rgba(15,23,42,0.08), 0 12px 32px rgba(15,23,42,0.06)',
  shadowLg:   '0 20px 60px rgba(15,23,42,0.14), 0 8px 24px rgba(15,23,42,0.08)',
  shadowBlue: '0 8px 32px rgba(37,99,235,0.24)',
  // radii
  rSm: '8px', rMd: '12px', rLg: '20px', rXl: '28px',
  // spacing
  s1: 4, s2: 8, s3: 12, s4: 16, s5: 24, s6: 32, s7: 48, s8: 64, s9: 96,
};

const MAX_W = 1200;


const toneColor = (tone) => (tone === 'good' ? T.good : tone === 'warn' ? T.warn : T.bad);
const toneGradient = (tone) =>
  tone === 'good'
    ? 'linear-gradient(135deg, #dcfce7, #bbf7d0)'
    : tone === 'warn'
    ? 'linear-gradient(135deg, #fef9c3, #fde68a)'
    : 'linear-gradient(135deg, #fee2e2, #fecaca)';

/* ─── User pill / avatar dropdown ─────────────────────────────────────────── */
const UserPill = ({ name, onLogout, logoutLabel }) => {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef(null);
  React.useEffect(() => {
    const onDoc = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);
  const initial = (name || '?').trim().slice(0, 1).toUpperCase();
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        style={{
          display: 'flex', alignItems: 'center', gap: T.s2,
          background: T.surface, border: `1px solid ${T.border}`,
          borderRadius: 999, padding: '5px 12px 5px 5px', cursor: 'pointer',
          boxShadow: T.shadowSm, fontSize: 14, color: T.text,
          transition: 'box-shadow .2s',
        }}
        onMouseEnter={(e) => (e.currentTarget.style.boxShadow = T.shadowMd)}
        onMouseLeave={(e) => (e.currentTarget.style.boxShadow = T.shadowSm)}
      >
        <span style={{
          width: 28, height: 28, borderRadius: '50%',
          background: `linear-gradient(135deg, ${T.brand}, ${T.brandDark})`,
          color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontSize: 12, fontWeight: 700, flexShrink: 0,
        }}>{initial}</span>
        <span style={{ fontWeight: 600, color: T.textMuted }}>{name}</span>
        <span style={{ color: T.textFaint, fontSize: 10 }}>▾</span>
      </button>
      {open && (
        <div role="menu" style={{
          position: 'absolute', right: 0, top: 'calc(100% + 8px)', minWidth: 164,
          background: T.surface, border: `1px solid ${T.border}`,
          borderRadius: T.rMd, boxShadow: T.shadowMd, padding: 6, zIndex: 40,
        }}>
          <button
            onClick={onLogout}
            style={{
              display: 'block', width: '100%', textAlign: 'left',
              background: 'transparent', border: 'none', cursor: 'pointer',
              padding: '10px 12px', borderRadius: T.rSm,
              fontSize: 14, color: T.bad, fontWeight: 600, transition: 'background .15s',
            }}
            onMouseEnter={(e) => (e.currentTarget.style.background = '#fef2f2')}
            onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
          >{logoutLabel}</button>
        </div>
      )}
    </div>
  );
};

/* ─── Animated score card (hero right panel) ──────────────────────────────── */
const HeroScoreCard = ({ t }) => {
  const rows = [
    { label: t('homepage.scoreTransport'),   value: 9.6, color: T.good },
    { label: t('homepage.scoreSchools'),     value: 9.2, color: T.good },
    { label: t('homepage.scoreRestaurants'), value: 8.8, color: T.good },
    { label: t('homepage.scoreHealth'),      value: 9.0, color: T.good },
    { label: t('homepage.scoreParks'),       value: 6.4, color: T.warn },
    { label: t('homepage.scoreNoise'),       value: 5.3, color: T.warn },
  ];
  return (
    <div style={{
      background: T.surface,
      border: `1px solid ${T.border}`,
      borderRadius: T.rXl,
      boxShadow: T.shadowLg,
      padding: T.s5,
      maxWidth: 400,
      width: '100%',
      position: 'relative',
      overflow: 'hidden',
    }}>
      {/* subtle top accent */}
      <div style={{
        position: 'absolute', top: 0, left: 0, right: 0, height: 3,
        background: `linear-gradient(90deg, ${T.brand}, ${T.brandLight}, ${T.purple})`,
      }} />

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: T.s5, marginTop: T.s1 }}>
        <div>
          <div style={{ fontSize: 11, color: T.brand, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', marginBottom: 4 }}>
            {t('homepage.demoLabel')}
          </div>
          <div style={{ fontSize: 16, color: T.text, fontWeight: 700 }}>
            {LANDING_DEMO_LOCATION}
          </div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <div style={{ fontSize: 36, color: T.good, fontWeight: 900, lineHeight: 1, letterSpacing: '-0.02em' }}>9.4</div>
          <div style={{ fontSize: 11, color: T.textFaint, marginTop: 2, fontWeight: 600 }}>/ 10</div>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {rows.map((r) => (
          <div key={r.label} style={{ display: 'flex', alignItems: 'center', gap: T.s3 }}>
            <div style={{ flex: 1, fontSize: 13, color: T.textMuted, fontWeight: 500 }}>{r.label}</div>
            <div style={{ width: 88, height: 5, background: T.surfaceAlt, borderRadius: 999, overflow: 'hidden', flexShrink: 0 }}>
              <div style={{
                width: `${r.value * 10}%`, height: '100%',
                background: `linear-gradient(90deg, ${r.color}99, ${r.color})`,
                borderRadius: 999,
              }} />
            </div>
            <div style={{ width: 30, fontSize: 13, fontWeight: 700, color: r.color, textAlign: 'right', flexShrink: 0 }}>
              {r.value.toFixed(1)}
            </div>
          </div>
        ))}
      </div>

      <div style={{
        marginTop: T.s4, paddingTop: T.s3, borderTop: `1px solid ${T.borderSoft}`,
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        fontSize: 12,
      }}>
        <span style={{ color: T.textFaint }}>{t('homepage.demoPercentile')}</span>
        <span style={{
          color: T.good, fontWeight: 700,
          background: T.goodSoft, padding: '2px 8px', borderRadius: 999, fontSize: 11,
        }}>{t('homepage.demoTopPct')}</span>
      </div>
    </div>
  );
};

/* ─── Single stat bubble ──────────────────────────────────────────────────── */
const StatBubble = ({ value, label, color = T.brand }) => (
  <div style={{
    display: 'flex', flexDirection: 'column', alignItems: 'center',
    gap: 4, padding: `${T.s4}px ${T.s5}px`,
    background: T.surface, borderRadius: T.rLg,
    border: `1px solid ${T.border}`, boxShadow: T.shadowXs,
  }}>
    <div style={{ fontSize: 28, fontWeight: 900, color, letterSpacing: '-0.03em', lineHeight: 1 }}>{value}</div>
    <div style={{ fontSize: 12, color: T.textMuted, fontWeight: 600, textAlign: 'center' }}>{label}</div>
  </div>
);

/* ─── Sample location card ────────────────────────────────────────────────── */
const SampleCard = ({ name, district, score, tone, onClick, hint }) => {
  const c = toneColor(tone);
  return (
    <button
      onClick={onClick}
      style={{
        background: T.surface, border: `1px solid ${T.border}`,
        borderRadius: T.rLg, padding: 0, cursor: 'pointer',
        textAlign: 'left', overflow: 'hidden',
        boxShadow: T.shadowSm, transition: 'all .2s ease',
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.transform = 'translateY(-3px)';
        e.currentTarget.style.boxShadow = T.shadowMd;
        e.currentTarget.style.borderColor = T.brand;
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.transform = 'translateY(0)';
        e.currentTarget.style.boxShadow = T.shadowSm;
        e.currentTarget.style.borderColor = T.border;
      }}
    >
      {/* colour strip top */}
      <div style={{ height: 4, background: toneGradient(tone) }} />
      <div style={{ padding: T.s4, display: 'flex', flexDirection: 'column', gap: T.s2 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div>
            <div style={{ fontSize: 15, fontWeight: 700, color: T.text }}>{name}</div>
            <div style={{ fontSize: 12, color: T.textFaint, marginTop: 2 }}>{district}</div>
          </div>
          <div style={{
            fontSize: 22, fontWeight: 900, color: c, lineHeight: 1,
            background: tone === 'good' ? T.goodSoft : 'rgba(245,158,11,0.08)',
            padding: '4px 10px', borderRadius: T.rMd,
          }}>{score.toFixed(1)}</div>
        </div>
        <div style={{ fontSize: 12, color: T.brand, fontWeight: 600, marginTop: T.s1 }}>{hint}</div>
      </div>
    </button>
  );
};

/* ─── Feature card (grid layout) ─────────────────────────────────────────── */
const FeatureCard = ({ icon, title, desc, color = T.brand, softColor }) => (
  <div style={{
    background: T.surface, border: `1px solid ${T.border}`,
    borderRadius: T.rLg, padding: T.s5,
    boxShadow: T.shadowSm, display: 'flex', flexDirection: 'column', gap: T.s3,
    transition: 'all .2s ease',
  }}
    onMouseEnter={(e) => {
      e.currentTarget.style.boxShadow = T.shadowMd;
      e.currentTarget.style.borderColor = color + '44';
      e.currentTarget.style.transform = 'translateY(-2px)';
    }}
    onMouseLeave={(e) => {
      e.currentTarget.style.boxShadow = T.shadowSm;
      e.currentTarget.style.borderColor = T.border;
      e.currentTarget.style.transform = 'translateY(0)';
    }}
  >
    <div style={{
      width: 44, height: 44, borderRadius: T.rMd,
      background: softColor || `${color}14`,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      fontSize: 22, flexShrink: 0,
    }}>{icon}</div>
    <div>
      <div style={{ fontSize: 15, fontWeight: 700, color: T.text, marginBottom: 6 }}>{title}</div>
      <div style={{ fontSize: 13, color: T.textMuted, lineHeight: 1.6 }}>{desc}</div>
    </div>
  </div>
);

/* ─── Deep-feature block (text + mock visual, alternating) ───────────────── */
const FeatureBlock = ({ index, title, desc, mock, reverse, bullets }) => (
  // Raspored i prelamanje su u Homepage.css: inline stil ne poznaje media query,
  // pa je dvostupčani grid ovdje na telefonu stiskao tekst u pola širine.
  <div className={`hp-feature-block${reverse ? ' hp-reverse' : ''}`}>
    <div className="hp-feature-copy">
      <div style={{
        display: 'inline-block',
        fontSize: 11, color: T.brand, fontWeight: 700, letterSpacing: '0.12em', textTransform: 'uppercase',
        background: T.brandSoft, padding: '4px 10px', borderRadius: 999,
        marginBottom: T.s3,
      }}>
        {String(index).padStart(2, '0')}
      </div>
      <h3 style={{ fontSize: 22, fontWeight: 800, color: T.text, margin: 0, lineHeight: 1.2, letterSpacing: '-0.02em' }}>
        {title}
      </h3>
      <p style={{ fontSize: 15, color: T.textMuted, lineHeight: 1.65, marginTop: T.s3, marginBottom: bullets ? T.s4 : 0 }}>
        {desc}
      </p>
      {bullets && (
        <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: T.s2 }}>
          {bullets.map((b) => (
            <li key={b} style={{ display: 'flex', gap: T.s2, alignItems: 'flex-start', fontSize: 14, color: T.textMuted }}>
              <span style={{
                width: 20, height: 20, borderRadius: '50%',
                background: T.goodSoft, color: T.good,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: 11, fontWeight: 700, flexShrink: 0, marginTop: 1,
              }}>✓</span>
              <span style={{ lineHeight: 1.5 }}>{b}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
    <div className="hp-feature-mock">{mock}</div>
  </div>
);

/* ─── Mock: 15-min walkability table ─────────────────────────────────────── */
const Mock15Min = ({ t }) => {
  const rows = [
    { label: t('homepage.essShops'),   c5: true,  c10: true,  c15: true },
    { label: t('homepage.essFood'),    c5: true,  c10: true,  c15: true },
    { label: t('homepage.essTransit'), c5: false, c10: true,  c15: true },
    { label: t('homepage.essEdu'),     c5: false, c10: true,  c15: true },
    { label: t('homepage.essHealth'),  c5: false, c10: true,  c15: true },
    { label: t('homepage.essParks'),   c5: false, c10: false, c15: true },
  ];
  return (
    <div style={{
      background: T.surface, border: `1px solid ${T.border}`,
      borderRadius: T.rXl, boxShadow: T.shadowMd, padding: T.s5, overflow: 'hidden',
    }}>
      <div style={{
        display: 'grid', gridTemplateColumns: '1fr 52px 52px 52px',
        fontSize: 11, color: T.textFaint, fontWeight: 700, letterSpacing: '0.08em',
        textTransform: 'uppercase', paddingBottom: T.s2, borderBottom: `1px solid ${T.borderSoft}`,
      }}>
        <div>{t('homepage.essCol')}</div>
        {["5'", "10'", "15'"].map((h) => <div key={h} style={{ textAlign: 'center' }}>{h}</div>)}
      </div>
      {rows.map((r) => (
        <div key={r.label} style={{
          display: 'grid', gridTemplateColumns: '1fr 52px 52px 52px',
          padding: '9px 0', borderBottom: `1px solid ${T.borderSoft}`, alignItems: 'center',
        }}>
          <div style={{ fontSize: 13, color: T.text, fontWeight: 500 }}>{r.label}</div>
          {[r.c5, r.c10, r.c15].map((v, i) => (
            <div key={i} style={{ textAlign: 'center' }}>
              {v
                ? <span style={{
                    display: 'inline-flex', width: 22, height: 22, borderRadius: '50%',
                    background: T.goodSoft, color: T.good, alignItems: 'center', justifyContent: 'center',
                    fontSize: 12, fontWeight: 800,
                  }}>✓</span>
                : <span style={{ color: T.textFaint, fontSize: 16 }}>—</span>}
            </div>
          ))}
        </div>
      ))}
      <div style={{ marginTop: T.s3, fontSize: 12, color: T.good, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
        <span style={{ fontSize: 14 }}>●</span> {t('homepage.mock15MinNote')}
      </div>
    </div>
  );
};

/* ─── Mock: compare A/B/C table ──────────────────────────────────────────── */
const MockCompare = ({ t }) => {
  const cats = [
    { name: t('homepage.scoreTransport'),   a: 9.6, b: 7.2, c: 8.8 },
    { name: t('homepage.scoreSchools'),     a: 9.2, b: 6.8, c: 7.4 },
    { name: t('homepage.scoreRestaurants'), a: 8.8, b: 6.1, c: 9.4 },
  ];
  const labels = ['A', 'B', 'C'];
  const colors = [T.brand, T.textMuted, T.purple];
  return (
    <div style={{
      background: T.surface, border: `1px solid ${T.border}`,
      borderRadius: T.rXl, boxShadow: T.shadowMd, padding: T.s5,
    }}>
      <div style={{
        display: 'grid', gridTemplateColumns: '1fr 52px 52px 52px',
        fontSize: 11, color: T.textFaint, fontWeight: 700, letterSpacing: '0.08em',
        textTransform: 'uppercase', paddingBottom: T.s2, borderBottom: `1px solid ${T.borderSoft}`,
      }}>
        <div>{t('homepage.compareCol')}</div>
        {labels.map((l, i) => (
          <div key={l} style={{ textAlign: 'center', color: colors[i], fontWeight: 800 }}>{l}</div>
        ))}
      </div>
      {cats.map((r) => {
        const best = Math.max(r.a, r.b, r.c);
        const cell = (v, i) => (
          <div key={i} style={{
            textAlign: 'center',
            color: v === best ? T.good : T.textMuted,
            fontWeight: v === best ? 800 : 500, fontSize: 14,
          }}>
            {v === best
              ? <span style={{
                  display: 'inline-block',
                  background: T.goodSoft, color: T.good,
                  padding: '1px 6px', borderRadius: 6, fontSize: 13, fontWeight: 800,
                }}>{v.toFixed(1)}</span>
              : v.toFixed(1)}
          </div>
        );
        return (
          <div key={r.name} style={{
            display: 'grid', gridTemplateColumns: '1fr 52px 52px 52px',
            padding: '9px 0', borderBottom: `1px solid ${T.borderSoft}`, alignItems: 'center',
          }}>
            <div style={{ fontSize: 13, color: T.text, fontWeight: 500 }}>{r.name}</div>
            {cell(r.a, 0)}{cell(r.b, 1)}{cell(r.c, 2)}
          </div>
        );
      })}
      <div style={{ marginTop: T.s3, fontSize: 12, color: T.textMuted, fontStyle: 'italic' }}>
        {t('homepage.mockCompareNote')}
      </div>
    </div>
  );
};

/* ─── Mock: market price ─────────────────────────────────────────────────── */
const MockMarket = ({ t }) => (
  <div style={{
    background: T.surface, border: `1px solid ${T.border}`,
    borderRadius: T.rXl, boxShadow: T.shadowMd, padding: T.s5,
  }}>
    <div style={{ display: 'flex', flexDirection: 'column', gap: T.s4 }}>
      {[
        { label: t('homepage.marketSettlement'), name: LANDING_DEMO_SETTLEMENT, value: '4 250 €' },
        { label: t('homepage.marketOpcina'), name: LANDING_AREA_NAME, value: '3 920 €' },
      ].map((row) => (
        <div key={row.name} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontSize: 11, color: T.textFaint, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase' }}>
              {row.label}
            </div>
            <div style={{ fontSize: 15, fontWeight: 700, color: T.text, marginTop: 2 }}>{row.name}</div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 22, fontWeight: 900, color: T.text, lineHeight: 1 }}>{row.value}</div>
            <div style={{ fontSize: 12, color: T.textFaint, marginTop: 2 }}>/m²</div>
          </div>
        </div>
      ))}
      <div style={{
        padding: `${T.s3}px ${T.s4}px`,
        background: T.goodSoft,
        borderRadius: T.rMd, borderLeft: `3px solid ${T.good}`,
        fontSize: 13, color: T.text, display: 'flex', alignItems: 'center', gap: T.s2,
      }}>
        <span style={{ fontSize: 16 }}>↑</span>
        <span><strong>+8.4 %</strong> {t('homepage.marketAboveAvg')}</span>
      </div>
    </div>
  </div>
);

/* ─── Mock: commute times ────────────────────────────────────────────────── */
const MockTransit = ({ t }) => {
  const rows = [
    { time: '08:00', label: t('homepage.transitMorning'), min: 28 },
    { time: '12:00', label: t('homepage.transitMidday'),  min: 24 },
    { time: '17:00', label: t('homepage.transitEvening'), min: 32 },
    { time: '11:00', label: t('homepage.transitWeekend'), min: 26 },
  ];
  return (
    <div style={{
      background: T.surface, border: `1px solid ${T.border}`,
      borderRadius: T.rXl, boxShadow: T.shadowMd, padding: T.s5,
    }}>
      <div style={{
        fontSize: 11, color: T.textFaint, fontWeight: 700, letterSpacing: '0.08em',
        textTransform: 'uppercase', marginBottom: T.s4,
      }}>
        {t('homepage.transitTitle')}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: T.s3 }}>
        {rows.map((r) => (
          <div key={r.time} style={{ display: 'flex', alignItems: 'center', gap: T.s3 }}>
            <div style={{
              width: 52, fontSize: 12, fontWeight: 700, color: T.text,
              background: T.surfaceAlt, padding: '3px 6px', borderRadius: T.rSm, textAlign: 'center',
            }}>{r.time}</div>
            <div style={{ flex: 1, fontSize: 13, color: T.textMuted }}>{r.label}</div>
            <div style={{
              fontSize: 13, fontWeight: 700,
              color: r.min > 30 ? T.warn : T.good,
              background: r.min > 30 ? 'rgba(245,158,11,0.08)' : T.goodSoft,
              padding: '2px 8px', borderRadius: 999,
            }}>{r.min} min</div>
          </div>
        ))}
      </div>
    </div>
  );
};

/* ─────────────────────────────────────────────────────────────────────────────
 * Homepage
 * ──────────────────────────────────────────────────────────────────────────── */
const Homepage = () => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const { t } = useTranslation();

  // Override global body styles from App.css (overflow:hidden, height:100vh)
  // so the homepage can scroll normally.
  React.useEffect(() => {
    const prev = {
      overflow: document.body.style.overflow,
      height: document.body.style.height,
      background: document.body.style.background,
    };
    document.body.style.overflow = 'auto';
    document.body.style.height = 'auto';
    document.body.style.background = T.surfaceAlt;
    return () => {
      document.body.style.overflow = prev.overflow;
      document.body.style.height = prev.height;
      document.body.style.background = prev.background;
    };
  }, []);

  const goToMap     = (q) => navigate(q ? `/map?q=${encodeURIComponent(q)}` : '/map');
  const goToManager = ()  => navigate('/manager');
  const handleLogout = () => { logout(); navigate('/login'); };

  return (
    <div className="homepage-root" style={{
      minHeight: '100vh',
      background: T.surfaceAlt,
      fontFamily: '-apple-system, BlinkMacSystemFont, "Inter", system-ui, sans-serif',
      color: T.text,
    }}>

      {/* ══════ HEADER ══════════════════════════════════════════════════════ */}
      <header style={{
        position: 'sticky', top: 0, zIndex: 30,
        background: 'rgba(248,250,252,0.88)',
        backdropFilter: 'blur(16px)',
        borderBottom: `1px solid ${T.border}`,
      }}>
        <div style={{
          maxWidth: MAX_W, margin: '0 auto',
          padding: `${T.s3}px ${T.s5}px`,
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        }}>
          {/* logo */}
          <div style={{ display: 'flex', alignItems: 'center', gap: T.s2 }}>
            <div style={{
              width: 36, height: 36, borderRadius: T.rMd,
              background: `linear-gradient(135deg, ${T.brand}, ${T.brandDark})`,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              color: 'white', fontWeight: 900, fontSize: 17,
              boxShadow: '0 2px 8px rgba(37,99,235,0.30)',
            }}>D</div>
            <span style={{ fontSize: 18, fontWeight: 800, color: T.text, letterSpacing: '-0.02em' }}>
              DreamDwell
            </span>
          </div>

          {/* nav */}
          <nav style={{ display: 'flex', alignItems: 'center', gap: T.s4 }}>
            {[
              { label: t('homepage.navMap'),     action: () => goToMap() },
              { label: t('homepage.navManager'), action: goToManager },
            ].map(({ label, action }) => (
              <button key={label} onClick={action} className="hp-nav-link" style={{
                background: 'transparent', border: 'none', cursor: 'pointer',
                fontSize: 14, fontWeight: 600, color: T.textMuted,
                padding: '6px 0', transition: 'color .15s',
              }}
                onMouseEnter={(e) => (e.currentTarget.style.color = T.text)}
                onMouseLeave={(e) => (e.currentTarget.style.color = T.textMuted)}
              >{label}</button>
            ))}
            <UserPill
              name={user?.name || t('common.user')}
              onLogout={handleLogout}
              logoutLabel={t('homepage.logout')}
            />
          </nav>
        </div>
      </header>

      <main>

        {/* ══════ HERO ════════════════════════════════════════════════════════ */}
        <div style={{
          position: 'relative',
          overflow: 'hidden',
          background: `
            radial-gradient(ellipse 900px 500px at 70% 60%, rgba(37,99,235,0.07) 0%, transparent 70%),
            radial-gradient(ellipse 600px 400px at 10% 40%, rgba(124,58,237,0.06) 0%, transparent 60%),
            #f0f4ff
          `,
          borderBottom: `1px solid ${T.border}`,
        }}>
          {/* dot pattern overlay */}
          <div style={{
            position: 'absolute', inset: 0, pointerEvents: 'none',
            backgroundImage: 'radial-gradient(circle, rgba(37,99,235,0.10) 1px, transparent 1px)',
            backgroundSize: '28px 28px',
            maskImage: 'linear-gradient(to bottom, transparent, rgba(0,0,0,0.4) 20%, rgba(0,0,0,0.4) 80%, transparent)',
            WebkitMaskImage: 'linear-gradient(to bottom, transparent, rgba(0,0,0,0.4) 20%, rgba(0,0,0,0.4) 80%, transparent)',
          }} />

          <div className="hp-hero-grid hp-hero-pad" style={{
            maxWidth: MAX_W, margin: '0 auto',
            padding: `${T.s9}px ${T.s5}px ${T.s8}px`,
            position: 'relative',
          }}>
            <div>
              <div style={{
                display: 'inline-flex', alignItems: 'center', gap: T.s2,
                background: 'rgba(37,99,235,0.10)', color: T.brandDark,
                border: `1px solid rgba(37,99,235,0.20)`,
                fontSize: 12, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase',
                padding: '6px 14px', borderRadius: 999, marginBottom: T.s5,
              }}>
                <span style={{ width: 6, height: 6, background: T.brand, borderRadius: '50%' }} />
                {t('homepage.heroBadge')}
              </div>

              <h1 style={{
                fontSize: 'clamp(2.2rem, 4.2vw, 3.6rem)',
                fontWeight: 900, lineHeight: 1.04,
                letterSpacing: '-0.04em', color: T.ink,
                margin: 0,
              }}>
                {t('homepage.heroTitle')}
              </h1>

              <p style={{
                fontSize: 18, color: T.textMuted, lineHeight: 1.65,
                marginTop: T.s4, marginBottom: T.s6, maxWidth: 520,
              }}>
                {t('homepage.heroSubtitle')}
              </p>

              <div style={{ display: 'flex', gap: T.s3, flexWrap: 'wrap', marginBottom: T.s6 }}>
                <button onClick={() => goToMap()} style={{
                  background: `linear-gradient(135deg, ${T.brand}, ${T.brandDark})`,
                  color: 'white', border: 'none',
                  padding: '13px 24px', borderRadius: T.rMd,
                  fontSize: 15, fontWeight: 700, cursor: 'pointer',
                  boxShadow: T.shadowBlue,
                  display: 'inline-flex', alignItems: 'center', gap: T.s2,
                  transition: 'transform .15s, box-shadow .15s',
                }}
                  onMouseEnter={(e) => { e.currentTarget.style.transform = 'translateY(-2px)'; e.currentTarget.style.boxShadow = '0 12px 36px rgba(37,99,235,0.35)'; }}
                  onMouseLeave={(e) => { e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.boxShadow = T.shadowBlue; }}
                >{t('homepage.openMap')} →</button>

                <button onClick={goToManager} style={{
                  background: T.surface, color: T.text,
                  border: `1px solid ${T.border}`,
                  padding: '13px 20px', borderRadius: T.rMd,
                  fontSize: 15, fontWeight: 600, cursor: 'pointer',
                  boxShadow: T.shadowSm, transition: 'all .15s',
                }}
                  onMouseEnter={(e) => { e.currentTarget.style.boxShadow = T.shadowMd; e.currentTarget.style.borderColor = T.brand + '44'; }}
                  onMouseLeave={(e) => { e.currentTarget.style.boxShadow = T.shadowSm; e.currentTarget.style.borderColor = T.border; }}
                >{t('homepage.configManager')}</button>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: T.s2, fontSize: 12, color: T.textFaint }}>
                <span>{t('homepage.dataIntro')}</span>
                {LANDING_DATA_SOURCES.map((src, i, arr) => (
                  <React.Fragment key={src}>
                    <span style={{ fontWeight: 700, color: T.textMuted }}>{src}</span>
                    {i < arr.length - 1 && <span>·</span>}
                  </React.Fragment>
                ))}
              </div>
            </div>

            <div className="hp-hero-card" style={{ display: 'flex', justifyContent: 'center' }}>
              <HeroScoreCard t={t} />
            </div>
          </div>
        </div>

        {/* ══════ STATS BAR ═══════════════════════════════════════════════════ */}
        <div style={{ background: T.surface, borderBottom: `1px solid ${T.border}` }}>
          <div style={{
            maxWidth: MAX_W, margin: '0 auto',
            padding: `${T.s5}px ${T.s5}px`,
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
            gap: T.s4,
          }}>
            <StatBubble value="50 +" label={t('homepage.statCategories')} color={T.brand} />
            <StatBubble value={LANDING_AREA_NAME} label={t('homepage.statCity')} color={T.purple} />
            <StatBubble value="15 min" label={t('homepage.statWalk')} color={T.good} />
            <StatBubble value="A/B/C" label={t('homepage.statCompare')} color={T.warn} />
          </div>
        </div>

        <div className="hp-shell" style={{ maxWidth: MAX_W, margin: '0 auto', padding: `${T.s9}px ${T.s5}px` }}>

          {/* ══════ HOW IT WORKS ════════════════════════════════════════════ */}
          <section style={{ marginBottom: T.s9 }}>
            <div style={{ textAlign: 'center', marginBottom: T.s7 }}>
              {/* Bio je <div>: čitač zaslona je preskakao cijelu sekciju jer
                  između h1 i sljedećeg h2 nije bilo naslova. */}
              <h2 style={{
                display: 'inline-block',
                fontSize: 11, color: T.brand, fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase',
                background: T.brandSoft, padding: '5px 14px', borderRadius: 999,
                margin: `0 0 ${T.s3}px`,
              }}>
                {t('homepage.howItWorksTitle')}
              </h2>
              <p style={{ fontSize: 14, color: T.textMuted, margin: 0 }}>
                {t('homepage.howItWorksSub')}
              </p>
            </div>

            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: T.s4,
            }}>
              {[
                { num: '1', title: t('homepage.step1'), desc: t('homepage.step1Desc') },
                { num: '2', title: t('homepage.step2'), desc: t('homepage.step2Desc') },
                { num: '3', title: t('homepage.step3'), desc: t('homepage.step3Desc') },
                { num: '4', title: t('homepage.step4'), desc: t('homepage.step4Desc') },
              ].map((s) => (
                <div key={s.num} style={{
                  background: T.surface, border: `1px solid ${T.border}`,
                  borderRadius: T.rLg, padding: T.s5, boxShadow: T.shadowXs,
                  position: 'relative',
                }}>
                  <div style={{
                    width: 36, height: 36, borderRadius: '50%',
                    background: `linear-gradient(135deg, ${T.brand}, ${T.brandDark})`,
                    color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center',
                    fontWeight: 800, fontSize: 14, marginBottom: T.s3,
                    boxShadow: '0 4px 12px rgba(37,99,235,0.25)',
                  }}>{s.num}</div>
                  <div style={{ fontSize: 15, fontWeight: 700, color: T.text, marginBottom: T.s1 }}>{s.title}</div>
                  <div style={{ fontSize: 13, color: T.textMuted, lineHeight: 1.6 }}>{s.desc}</div>
                </div>
              ))}
            </div>
          </section>

          {/* ══════ SAMPLE LOCATIONS ═══════════════════════════════════════ */}
          <section style={{ marginBottom: T.s9 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: T.s5, flexWrap: 'wrap', gap: T.s3 }}>
              <div>
                <h2 style={{ fontSize: 22, fontWeight: 800, color: T.ink, margin: 0, letterSpacing: '-0.02em' }}>
                  {t('homepage.tryHeading')}
                </h2>
                <p style={{ fontSize: 14, color: T.textMuted, margin: `${T.s1}px 0 0` }}>
                  {t('homepage.trySubheading')}
                </p>
              </div>
              <button onClick={() => goToMap()} style={{
                background: T.brandSoft, border: `1px solid rgba(37,99,235,0.20)`,
                color: T.brand, fontSize: 13, fontWeight: 700, cursor: 'pointer',
                padding: '7px 14px', borderRadius: 999, transition: 'all .15s',
              }}
                // Prije: `(a = x) && (b = y)`. Radilo je slučajno — druga se
                // dodjela izvodi samo zato što je boja truthy string. Prazna
                // vrijednost ili `transparent` tiho bi je preskočila.
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = T.brand;
                  e.currentTarget.style.color = 'white';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = T.brandSoft;
                  e.currentTarget.style.color = T.brand;
                }}
              >{t('homepage.tryOwn')} →</button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: T.s4 }}>
              {LANDING_SAMPLE_LOCATIONS.map((s) => (
                <SampleCard
                  key={s.name}
                  {...s}
                  onClick={() => goToMap(`${s.name}, ${s.district}`)}
                  hint={t('homepage.sampleHint')}
                />
              ))}
            </div>
          </section>

          {/* ══════ FEATURE CARDS GRID (6 cards) ═══════════════════════════ */}
          <section style={{ marginBottom: T.s9 }}>
            <div style={{ textAlign: 'center', marginBottom: T.s6 }}>
              <h2 style={{ fontSize: 28, fontWeight: 900, color: T.ink, margin: 0, letterSpacing: '-0.03em' }}>
                {t('homepage.featuresHeading')}
              </h2>
              <p style={{ fontSize: 15, color: T.textMuted, marginTop: T.s2, maxWidth: 560, marginInline: 'auto' }}>
                {t('homepage.featuresSubheading')}
              </p>
            </div>

            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
              gap: T.s4,
            }}>
              <FeatureCard icon="🗺️" title={t('homepage.featureTitle1')} desc={t('homepage.featureDesc1')} color={T.brand} />
              <FeatureCard icon="📊" title={t('homepage.featureTitle2')} desc={t('homepage.featureDesc2')} color={T.purple} softColor={T.purpleSoft} />
              <FeatureCard icon="🚌" title={t('homepage.featureTitle3')} desc={t('homepage.featureDesc3')} color="#0ea5e9" softColor="rgba(14,165,233,0.08)" />
              <FeatureCard icon="⚖️" title={t('homepage.featureTitle4')} desc={t('homepage.featureDesc4')} color={T.warn} softColor="rgba(245,158,11,0.08)" />
              <FeatureCard icon="📄" title={t('homepage.featureTitle5')} desc={t('homepage.featureDesc5')} color={T.good} softColor={T.goodSoft} />
              <FeatureCard icon="🔔" title={t('homepage.featureTitle6')} desc={t('homepage.featureDesc6')} color="#e11d48" softColor="rgba(225,29,72,0.08)" />
              {/* 7 i 8 su bili prevedeni u oba jezika, ali ih grid nikad nije
                  ispisao — napisan tekst koji nitko nije vidio. */}
              <FeatureCard icon="🔊" title={t('homepage.featureTitle7')} desc={t('homepage.featureDesc7')} color="#0891b2" softColor="rgba(8,145,178,0.08)" />
              <FeatureCard icon="🤖" title={t('homepage.featureTitle8')} desc={t('homepage.featureDesc8')} color={T.purple} softColor={T.purpleSoft} />
              <FeatureCard icon="☀️" title={t('homepage.featureTitleSolar')} desc={t('homepage.featureDescSolar')} color={T.warn} softColor="rgba(245,158,11,0.08)" />
            </div>
          </section>

          {/* ══════ DEEP FEATURE BLOCKS (alternating) ══════════════════════ */}
          <section style={{
            display: 'flex', flexDirection: 'column', gap: T.s9,
            marginBottom: T.s9,
          }}>
            <FeatureBlock
              index={1}
              title={t('homepage.f1Title')}
              desc={t('homepage.f1Desc')}
              mock={<Mock15Min t={t} />}
              bullets={[
                t('homepage.f1Bullet1'),
                t('homepage.f1Bullet2'),
                t('homepage.f1Bullet3'),
              ]}
            />
            <FeatureBlock
              index={2}
              title={t('homepage.f2Title')}
              desc={t('homepage.f2Desc')}
              mock={<MockCompare t={t} />}
              reverse
              bullets={[
                t('homepage.f2Bullet1'),
                t('homepage.f2Bullet2'),
              ]}
            />
            <FeatureBlock
              index={3}
              title={t('homepage.f3Title')}
              desc={t('homepage.f3Desc')}
              mock={<MockTransit t={t} />}
              bullets={[
                t('homepage.f3Bullet1'),
                t('homepage.f3Bullet2'),
                t('homepage.f3Bullet3'),
              ]}
            />
            <FeatureBlock
              index={4}
              title={t('homepage.f4Title')}
              desc={t('homepage.f4Desc')}
              mock={<MockMarket t={t} />}
              reverse
              bullets={[
                t('homepage.f4Bullet1'),
                t('homepage.f4Bullet2'),
              ]}
            />
          </section>

          {/* ══════ CTA BANNER ══════════════════════════════════════════════ */}
          <section className="hp-cta" style={{
            background: `linear-gradient(135deg, ${T.brand} 0%, #1e40af 50%, ${T.purple} 100%)`,
            borderRadius: T.rXl,
            padding: `${T.s8}px ${T.s7}px`,
            color: 'white', textAlign: 'center',
            boxShadow: '0 24px 64px rgba(37,99,235,0.35)',
            position: 'relative', overflow: 'hidden',
          }}>
            {/* subtle noise/pattern overlay */}
            <div style={{
              position: 'absolute', inset: 0, pointerEvents: 'none',
              backgroundImage: 'radial-gradient(circle, rgba(255,255,255,0.08) 1px, transparent 1px)',
              backgroundSize: '22px 22px',
            }} />
            <div style={{ position: 'relative' }}>
              <h2 style={{ fontSize: 32, fontWeight: 900, margin: 0, letterSpacing: '-0.03em', lineHeight: 1.1 }}>
                {t('homepage.ctaTitle')}
              </h2>
              <p style={{ fontSize: 17, opacity: 0.88, margin: `${T.s3}px auto 0`, maxWidth: 520, lineHeight: 1.6 }}>
                {t('homepage.ctaSub')}
              </p>
              <button onClick={() => goToMap()} style={{
                marginTop: T.s6,
                background: 'white', color: T.brandDark,
                border: 'none', padding: '14px 30px', borderRadius: T.rMd,
                fontSize: 16, fontWeight: 800, cursor: 'pointer',
                boxShadow: '0 8px 24px rgba(0,0,0,0.20)',
                transition: 'transform .15s, box-shadow .15s',
              }}
                onMouseEnter={(e) => { e.currentTarget.style.transform = 'translateY(-2px)'; e.currentTarget.style.boxShadow = '0 14px 32px rgba(0,0,0,0.28)'; }}
                onMouseLeave={(e) => { e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.boxShadow = '0 8px 24px rgba(0,0,0,0.20)'; }}
              >{t('homepage.ctaButton')} →</button>
            </div>
          </section>

        </div>
      </main>

      {/* ══════ FOOTER ══════════════════════════════════════════════════════ */}
      <footer style={{
        borderTop: `1px solid ${T.border}`,
        background: T.surface,
        padding: `${T.s6}px ${T.s5}px`,
      }}>
        <div className="hp-footer-row" style={{
          maxWidth: MAX_W, margin: '0 auto',
          display: 'flex', flexWrap: 'wrap', gap: T.s4,
          alignItems: 'center', justifyContent: 'space-between',
          fontSize: 13, color: T.textFaint,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: T.s2 }}>
            <div style={{
              width: 24, height: 24, borderRadius: 7,
              background: `linear-gradient(135deg, ${T.brand}, ${T.brandDark})`,
              color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontWeight: 800, fontSize: 12,
            }}>D</div>
            <span style={{ fontWeight: 700, color: T.text }}>DreamDwell</span>
            <span style={{ color: T.border }}>·</span>
            <span>{t('homepage.footerVersion')}</span>
          </div>
          <div style={{ display: 'flex', gap: T.s4, flexWrap: 'wrap' }}>
            <span>© {new Date().getFullYear()} DreamDwell</span>
            <span style={{ color: T.border }}>·</span>
            <span>app.mapzez.com</span>
          </div>
        </div>
      </footer>
    </div>
  );
};

export default Homepage;
