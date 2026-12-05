import React, { useCallback, useEffect, useMemo, useState } from 'react';
import API_BASE_URL from '../config/api';

/**
 * Editor for the report's market-price fallback chain (`MarketPriceLevels`).
 *
 * The report tries levels in order and stops at the first one with enough
 * listings. Everything on this screen is data, not code: order, on/off, minimum
 * sample, which geocode precisions count, and the label the reader sees.
 *
 * The precision checkboxes are the subtle part, so the counts are shown right
 * next to them. Precision marks the FINEST area a listing can honestly be
 * attributed to:
 *   • 'district' — the scraper recognised the district and used its centroid.
 *     The listing genuinely is in that district, so it belongs in a district
 *     median but not in a settlement one.
 *   • 'city' — geocoding failed and the coordinate is the city centre. That
 *     listing could be anywhere; it is honest only city-wide.
 * Treating those two as equally bad is what once excluded thousands of
 * correctly-placed listings, so the distinction is worth surfacing.
 */

const PRECISIONS = [
  { key: 'exact', label: 'exact', hint: 'koordinate objavljene u samom oglasu' },
  { key: 'street', label: 'street', hint: 'geokodirano iz ulice i kućnog broja' },
  { key: 'district', label: 'district', hint: 'centroid četvrti — oglas jest u toj četvrti, ne znamo gdje unutar nje' },
  { key: 'city', label: 'city', hint: 'geokodiranje nije uspjelo; koordinata je centar grada' },
  { key: 'unknown', label: 'unknown', hint: 'naslijeđeni redovi bez zabilježene preciznosti' },
];

const LEVEL_HINT = {
  settlement: 'Sloj naselja (~6.700 u RH). Najuža razina.',
  district: 'Sloj Admin_opcine — zagrebačke gradske četvrti I okolne općine. Za svaku adresu vrijedi točno jedna.',
  overall: 'Cijeli skup oglasa, bez prostornog spajanja. Zadnja linija obrane.',
};

const authHeaders = () => {
  const token = typeof window !== 'undefined' ? window.keycloak?.token : null;
  return {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
};

const MarketPriceLevelsManager = () => {
  const [levels, setLevels] = useState([]);
  const [counts, setCounts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [lvlRes, cntRes] = await Promise.all([
        fetch(`${API_BASE_URL}/MarketPrice/levels?includeDisabled=true`, { headers: authHeaders() }),
        fetch(`${API_BASE_URL}/MarketPrice/precision-summary`, { headers: authHeaders() }),
      ]);
      if (!lvlRes.ok) throw new Error(`Razine: HTTP ${lvlRes.status}`);
      const lvls = await lvlRes.json();
      setLevels(
        (Array.isArray(lvls) ? lvls : [])
          .map((l) => ({
            levelKey: l.levelKey ?? l.LevelKey,
            sortOrder: l.sortOrder ?? l.SortOrder ?? 0,
            displayLabel: l.displayLabel ?? l.DisplayLabel ?? '',
            minListings: l.minListings ?? l.MinListings ?? 5,
            allowedPrecisions: l.allowedPrecisions ?? l.AllowedPrecisions ?? [],
            isEnabled: (l.isEnabled ?? l.IsEnabled) !== false,
            notes: l.notes ?? l.Notes ?? '',
          }))
          .sort((a, b) => a.sortOrder - b.sortOrder)
      );
      if (cntRes.ok) setCounts(await cntRes.json());
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const countFor = useMemo(() => {
    const map = {};
    (counts || []).forEach((c) => {
      map[c.geocodePrecision ?? c.GeocodePrecision] = c.listingCount ?? c.ListingCount ?? 0;
    });
    return map;
  }, [counts]);

  const totalListings = useMemo(
    () => Object.values(countFor).reduce((a, b) => a + b, 0),
    [countFor]
  );

  /** How many listings a level would draw on with its current precision set. */
  const eligibleFor = (level) =>
    (level.allowedPrecisions || []).reduce((sum, p) => sum + (countFor[p] || 0), 0);

  const patch = (key, changes) =>
    setLevels((prev) => prev.map((l) => (l.levelKey === key ? { ...l, ...changes } : l)));

  const togglePrecision = (key, precision) =>
    setLevels((prev) =>
      prev.map((l) => {
        if (l.levelKey !== key) return l;
        const has = l.allowedPrecisions.includes(precision);
        return {
          ...l,
          allowedPrecisions: has
            ? l.allowedPrecisions.filter((p) => p !== precision)
            : [...l.allowedPrecisions, precision],
        };
      })
    );

  const move = (index, delta) => {
    const target = index + delta;
    if (target < 0 || target >= levels.length) return;
    const next = [...levels];
    [next[index], next[target]] = [next[target], next[index]];
    setLevels(next.map((l, i) => ({ ...l, sortOrder: i + 1 })));
  };

  // Mirrors the server-side checks so problems surface before a round trip.
  const validation = useMemo(() => {
    const problems = [];
    if (!levels.some((l) => l.isEnabled)) {
      problems.push('Barem jedna razina mora biti uključena — inače izvještaj nikad ne bi prikazao cijenu.');
    }
    levels.forEach((l) => {
      if (l.isEnabled && l.allowedPrecisions.length === 0) {
        problems.push(`„${l.displayLabel || l.levelKey}" je uključena a ne prihvaća nijednu preciznost — nikad ne bi vratila podatke.`);
      }
      if (!String(l.displayLabel).trim()) {
        problems.push(`„${l.levelKey}" nema naziv za prikaz.`);
      }
      if (!(l.minListings >= 1)) {
        problems.push(`„${l.displayLabel || l.levelKey}": minimalni uzorak mora biti barem 1.`);
      }
    });
    return problems;
  }, [levels]);

  const save = async () => {
    if (validation.length > 0) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`${API_BASE_URL}/MarketPrice/levels`, {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify(
          levels.map((l, i) => ({
            levelKey: l.levelKey,
            sortOrder: i + 1,
            displayLabel: l.displayLabel,
            minListings: Number(l.minListings) || 1,
            allowedPrecisions: l.allowedPrecisions,
            isEnabled: l.isEnabled,
            notes: l.notes || null,
          }))
        ),
      });
      if (!res.ok) throw new Error((await res.text()) || `HTTP ${res.status}`);
      setNotice('Spremljeno. Vrijedi za izvještaje koji se od sada generiraju — već podijeljeni linkovi su zamrznuti snimci i ostaju kakvi jesu.');
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div style={{ padding: 20 }}>Učitavanje…</div>;

  const box = {
    border: '1px solid #e2e8f0', borderRadius: 10, padding: 16,
    marginBottom: 14, background: '#fff',
  };

  return (
    <div style={{ padding: 20, maxWidth: 1000 }}>
      <h2 style={{ marginTop: 0 }}>Razine cijena u izvještaju</h2>
      <p style={{ color: '#475569', marginTop: 4 }}>
        Izvještaj pokušava razine <strong>redom odozgo</strong> i staje na prvoj koja ima dovoljno
        oglasa. Promjene vrijede za nove izvještaje; već podijeljeni linkovi su zamrznuti snimci.
      </p>

      {/* Data quality — the context needed to judge the precision checkboxes */}
      <div style={{ ...box, background: '#f8fafc' }}>
        <strong>Kvaliteta geokodiranja</strong>
        <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginTop: 8 }}>
          {PRECISIONS.map((p) => {
            const n = countFor[p.key] || 0;
            const pct = totalListings ? Math.round((n / totalListings) * 100) : 0;
            return (
              <div key={p.key} title={p.hint} style={{ minWidth: 110 }}>
                <div style={{ fontSize: 12, color: '#64748b' }}>{p.label}</div>
                <div style={{ fontSize: 18, fontWeight: 700, color: n === 0 ? '#94a3b8' : '#0f172a' }}>
                  {n.toLocaleString('hr-HR')}
                </div>
                <div style={{ fontSize: 11, color: '#94a3b8' }}>{pct} %</div>
              </div>
            );
          })}
        </div>
      </div>

      {levels.map((l, i) => {
        const eligible = eligibleFor(l);
        return (
          <div key={l.levelKey} style={{ ...box, opacity: l.isEnabled ? 1 : 0.55 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
              <span style={{
                width: 26, height: 26, borderRadius: '50%', background: '#2563eb', color: '#fff',
                display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 13,
              }}>{i + 1}</span>
              <strong style={{ fontSize: 15 }}>{l.levelKey}</strong>
              <span style={{ color: '#64748b', fontSize: 12 }}>{LEVEL_HINT[l.levelKey]}</span>
              <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                <button onClick={() => move(i, -1)} disabled={i === 0} title="Pomakni gore">↑</button>
                <button onClick={() => move(i, 1)} disabled={i === levels.length - 1} title="Pomakni dolje">↓</button>
              </span>
            </div>

            <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input type="checkbox" checked={l.isEnabled}
                       onChange={(e) => patch(l.levelKey, { isEnabled: e.target.checked })} />
                Uključena
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                <span style={{ fontSize: 12, color: '#64748b' }}>Naziv u izvještaju</span>
                <input type="text" value={l.displayLabel} style={{ width: 220, padding: '4px 8px' }}
                       onChange={(e) => patch(l.levelKey, { displayLabel: e.target.value })} />
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                <span style={{ fontSize: 12, color: '#64748b' }}>Min. broj oglasa</span>
                <input type="number" min="1" value={l.minListings} style={{ width: 90, padding: '4px 8px' }}
                       onChange={(e) => patch(l.levelKey, { minListings: Number(e.target.value) })} />
              </label>
            </div>

            <div style={{ marginTop: 12 }}>
              <div style={{ fontSize: 12, color: '#64748b', marginBottom: 4 }}>
                Preciznosti koje se broje na ovoj razini
              </div>
              <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                {PRECISIONS.map((p) => (
                  <label key={p.key} title={p.hint}
                         style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 13 }}>
                    <input type="checkbox"
                           checked={l.allowedPrecisions.includes(p.key)}
                           onChange={() => togglePrecision(l.levelKey, p.key)} />
                    {p.label}
                    <span style={{ color: '#94a3b8' }}>({(countFor[p.key] || 0).toLocaleString('hr-HR')})</span>
                  </label>
                ))}
              </div>
              <div style={{
                marginTop: 6, fontSize: 12,
                color: eligible >= l.minListings ? '#15803d' : '#b45309',
              }}>
                {eligible >= l.minListings
                  ? `Ova razina može koristiti ${eligible.toLocaleString('hr-HR')} oglasa (prag ${l.minListings}).`
                  : `Samo ${eligible.toLocaleString('hr-HR')} oglasa uz ovaj odabir — ispod praga ${l.minListings}, pa će se razina preskočiti.`}
                {' '}Broj je za cijeli skup; po pojedinom području bit će manji.
              </div>
            </div>
          </div>
        );
      })}

      {validation.length > 0 && (
        <div style={{ ...box, borderColor: '#fca5a5', background: '#fef2f2' }}>
          {validation.map((v, i) => <div key={i} style={{ color: '#b91c1c' }}>• {v}</div>)}
        </div>
      )}
      {error && <div style={{ ...box, borderColor: '#fca5a5', background: '#fef2f2', color: '#b91c1c' }}>{error}</div>}
      {notice && <div style={{ ...box, borderColor: '#86efac', background: '#f0fdf4', color: '#166534' }}>{notice}</div>}

      <div style={{ display: 'flex', gap: 10 }}>
        <button onClick={save} disabled={saving || validation.length > 0}
                style={{
                  background: validation.length > 0 ? '#cbd5e1' : '#2563eb', color: '#fff',
                  border: 'none', borderRadius: 8, padding: '8px 18px', fontWeight: 600,
                  cursor: validation.length > 0 ? 'default' : 'pointer',
                }}>
          {saving ? 'Spremanje…' : 'Spremi'}
        </button>
        <button onClick={load} disabled={saving}
                style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 8, padding: '8px 18px' }}>
          Odbaci promjene
        </button>
      </div>
    </div>
  );
};

export default MarketPriceLevelsManager;
