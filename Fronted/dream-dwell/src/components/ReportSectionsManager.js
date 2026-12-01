import React, { useState, useEffect, useMemo } from 'react';
import './CategoryManager.css';
import {
  REPORT_SECTION_GROUPS,
  fetchReportSectionOverrides,
  saveReportSectionOverrides,
} from '../config/reportSections';

/**
 * Manager tab — konfiguracija sadržaja izvještaja.
 *
 * Checkboxes po podnaslovima (grupirano po glavnim sekcijama 1–5). Sprema se
 * u ReportSectionSettings tablicu preko /api/ReportSections. Pritisak na
 * "Spremi" odmah vrijedi za sve buduće generirane DOCX/PDF izvještaje.
 */
const ReportSectionsManager = () => {
  const [toggles, setToggles] = useState(() => {
    const init = {};
    REPORT_SECTION_GROUPS.forEach((g) => g.sections.forEach((s) => { init[s.key] = true; }));
    return init;
  });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(null);
  // Nije učitano ≠ sve uključeno: spremanje iz stanja nakon neuspjelog
  // učitavanja bi cijeli katalog poslao kao isEnabled:true i time trajno
  // obrisao postojeće overridee.
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const overrides = await fetchReportSectionOverrides();
        if (cancelled) return;
        if (!overrides) {
          setLoadFailed(true);
          setError('Postojeća konfiguracija nije učitana (backend nije dostupan ili prijava je istekla). Spremanje je onemogućeno dok se ne učita.');
          return;
        }
        setToggles((prev) => {
          const next = { ...prev };
          overrides.forEach((o) => {
            if (o?.sectionKey && o.sectionKey in next) next[o.sectionKey] = o.isEnabled !== false;
          });
          return next;
        });
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (success || error) {
      const timer = setTimeout(() => { setSuccess(null); setError(null); }, 4000);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [success, error]);

  const disabledCount = useMemo(
    () => Object.values(toggles).filter((v) => v === false).length,
    [toggles]
  );

  const handleToggle = (key) => {
    setToggles((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleGroupToggle = (group, value) => {
    setToggles((prev) => {
      const next = { ...prev };
      group.sections.forEach((s) => { next[s.key] = value; });
      return next;
    });
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const ok = await saveReportSectionOverrides(toggles);
      if (ok) setSuccess('Konfiguracija spremljena — vrijedi za sve nove izvještaje.');
      else setError('Spremanje nije uspjelo (backend nije dostupan ili prijava je istekla).');
    } finally {
      setSaving(false);
    }
  };

  const handleResetAll = () => {
    setToggles((prev) => {
      const next = { ...prev };
      Object.keys(next).forEach((k) => { next[k] = true; });
      return next;
    });
  };

  return (
    <div className="category-manager">
      <div className="category-header">
        <h2>Izvještaj — sadržaj</h2>
        <p>
          Odaberite koje podnaslove generirani DOCX/PDF izvještaj sadrži.
          Detalji na ekranu (Details panel) ostaju uvijek kompletni.
        </p>
      </div>

      {error && (
        <div className="alert alert-error">
          <span>{error}</span>
          <button onClick={() => setError(null)} className="alert-close">×</button>
        </div>
      )}
      {success && (
        <div className="alert alert-success">
          <span>{success}</span>
          <button onClick={() => setSuccess(null)} className="alert-close">×</button>
        </div>
      )}

      {loading ? (
        <div className="category-loading">Učitavam konfiguraciju…</div>
      ) : (
        <>
          <div style={{
            display: 'flex',
            gap: 10,
            alignItems: 'center',
            flexWrap: 'wrap',
            marginBottom: 16,
          }}>
            <button
              className="btn btn-primary"
              onClick={handleSave}
              disabled={saving || loadFailed}
              style={{ padding: '8px 18px', fontWeight: 600 }}
            >
              {saving ? 'Spremam…' : 'Spremi'}
            </button>
            <button
              className="btn btn-secondary"
              onClick={handleResetAll}
              disabled={saving || loadFailed}
              style={{ padding: '8px 14px' }}
            >
              Uključi sve
            </button>
            <span style={{ color: '#64748b', fontSize: 13 }}>
              {disabledCount === 0
                ? 'Sve sekcije su uključene.'
                : `${disabledCount} ${disabledCount === 1 ? 'sekcija je isključena' : 'sekcija je isključeno'}.`}
            </span>
          </div>

          {REPORT_SECTION_GROUPS.map((group) => {
            const groupKeys = group.sections.map((s) => s.key);
            const allOn = groupKeys.every((k) => toggles[k] !== false);
            const allOff = groupKeys.every((k) => toggles[k] === false);
            return (
              <div key={group.id} style={{
                border: '1px solid #e5e7eb',
                borderRadius: 10,
                marginBottom: 14,
                overflow: 'hidden',
                backgroundColor: '#fff',
              }}>
                <div style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '10px 14px',
                  backgroundColor: '#f8fafc',
                  borderBottom: '1px solid #e5e7eb',
                }}>
                  <strong style={{ fontSize: 14, color: '#0f172a' }}>{group.label}</strong>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      onClick={() => handleGroupToggle(group, true)}
                      disabled={allOn}
                      style={{ fontSize: 11.5, padding: '3px 10px', borderRadius: 6, border: '1px solid #e2e8f0', background: allOn ? '#f1f5f9' : '#fff', color: '#334155', cursor: allOn ? 'default' : 'pointer' }}
                    >Sve</button>
                    <button
                      type="button"
                      onClick={() => handleGroupToggle(group, false)}
                      disabled={allOff}
                      style={{ fontSize: 11.5, padding: '3px 10px', borderRadius: 6, border: '1px solid #e2e8f0', background: allOff ? '#f1f5f9' : '#fff', color: '#334155', cursor: allOff ? 'default' : 'pointer' }}
                    >Ništa</button>
                  </div>
                </div>
                <div style={{ padding: '6px 14px' }}>
                  {group.sections.map((s) => (
                    <label key={s.key} style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      padding: '6px 0',
                      cursor: 'pointer',
                      borderBottom: '1px solid #f1f5f9',
                      fontSize: 13.5,
                      color: '#1e293b',
                    }}>
                      <input
                        type="checkbox"
                        checked={toggles[s.key] !== false}
                        onChange={() => handleToggle(s.key)}
                        style={{ width: 15, height: 15, accentColor: '#2563eb', flexShrink: 0 }}
                      />
                      <span>{s.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            );
          })}

          <p style={{ color: '#94a3b8', fontSize: 12, marginTop: 8 }}>
            Napomena: redni brojevi podnaslova u izvještaju ostaju fiksni (npr. isključen 1.3
            ne prebacuje 1.4 u 1.3) kako bi citiranje po brojevima ostalo konzistentno.
          </p>
        </>
      )}
    </div>
  );
};

export default ReportSectionsManager;
