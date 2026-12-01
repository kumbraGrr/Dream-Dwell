import React, { useState, useCallback, useRef, useEffect } from 'react';
import Map, { Marker, NavigationControl } from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  parseNjuskaloListingHtml,
  parsePriceEur,
  extractAreaM2FromBlob,
} from '../utils/njuskaloHtmlListParser';
import { parseGohomeListingHtml } from '../utils/gohomeHtmlListParser';
import {
  inferPropertyTypeFromListing,
  nominatimMatchConfidence,
  computeListingReadConfidence,
  buildGeocodeQueryForListing,
  nominatimSearch,
  pickFirstAutoApplyNominatimResult,
} from '../utils/listingPropertyTypeInference';
import './CategoryManager.css';
import API_BASE_URL from '../config/api';

const PROPERTY_TYPES = [
  { value: 'stan', label: 'Stan' },
  { value: 'kuca', label: 'Kuća' },
  { value: 'zemljiste', label: 'Zemljište' },
  { value: 'poslovni_prostor', label: 'Poslovni prostor' },
];

const todayStr = () => new Date().toISOString().substring(0, 10);

function extraFromNjuskaloDescription(text) {
  let rooms = null;
  let floor = null;
  if (!text) return { rooms, floor };
  const rm = text.match(/(\d+[,.]?\d*)\s*sob/i);
  if (rm) rooms = parseFloat(rm[1].replace(',', '.'));
  const fm = text.match(/(\d+)\.\s*kat/i);
  if (fm) floor = parseInt(fm[1], 10);
  if (/\bprizemlje\b/i.test(text)) floor = 0;
  return { rooms, floor };
}

/** Usporedba s MarketPrice.sourceUrl u API-ju */
function normalizeListingUrl(url) {
  if (!url) return '';
  try {
    const u = new URL(url);
    u.hash = '';
    const path = u.pathname.replace(/\/+$/, '') || '/';
    u.pathname = path;
    return u.href;
  } catch {
    return String(url).trim();
  }
}

function listingKey(row) {
  if (row.url) return normalizeListingUrl(row.url);
  if (row.ad_id) return `ad:${row.ad_id}`;
  return `title:${row.title || ''}`;
}

function buildFormFromListing(listing) {
  const desc = listing.description_text || '';
  const { rooms, floor } = extraFromNjuskaloDescription(desc);
  const blob = `${listing.title || ''} ${desc}`;
  const isNew = /novogradnja/i.test(blob);

  let priceNum = listing.price_eur;
  if (priceNum == null && listing.price_display) {
    const p = parsePriceEur(listing.price_display);
    if (p.priceEur != null) priceNum = p.priceEur;
  }

  let areaNum = listing.area_m2;
  if (areaNum == null) {
    const blobA = [listing.description_text, listing.title].filter(Boolean).join('\n');
    areaNum = extractAreaM2FromBlob(blobA);
  }

  const inferred = inferPropertyTypeFromListing(listing);
  const listingReadConfidence = computeListingReadConfidence(listing, inferred);

  return {
    propertyType: inferred.propertyType,
    propertyTypeConfidence: inferred.confidence,
    propertyTypeReasons: inferred.reasons.join(' · '),
    listingReadConfidence,
    geocodeAutoPct: null,
    priceEur: priceNum != null ? String(priceNum) : '',
    areaM2: areaNum != null ? String(areaNum) : '',
    rooms: rooms != null ? String(rooms) : '',
    floor: floor != null ? String(floor) : '',
    isNewBuild: isNew,
    listingDate: listing.published_iso ? listing.published_iso.substring(0, 10) : todayStr(),
    latitude: '',
    longitude: '',
    sourceUrl: listing.url || '',
  };
}

/** auto: GoHome ako HTML sadrži redirect + listing; inače Njuškalo */
function resolveListParserMode(html, mode) {
  if (mode === 'njuskalo') return 'njuskalo';
  if (mode === 'gohome') return 'gohome';
  if (/RedirectTo(?:Real)?\.aspx\?data=/i.test(html) && /RealEstateListing|JQEstateUrl/i.test(html)) {
    return 'gohome';
  }
  return 'njuskalo';
}

const NjuskaloListImport = () => {
  const [htmlInput, setHtmlInput] = useState('');
  const [parserMode, setParserMode] = useState('auto');
  const [listSource, setListSource] = useState('njuskalo');
  const [meta, setMeta] = useState(null);
  const [rows, setRows] = useState([]);
  const [parseError, setParseError] = useState(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [activeListing, setActiveListing] = useState(null);
  const [formData, setFormData] = useState(null);
  const [formErrors, setFormErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [savingLinkKey, setSavingLinkKey] = useState(null);
  const [success, setSuccess] = useState(null);
  const [error, setError] = useState(null);

  const [mapSearch, setMapSearch] = useState('');
  const [mapSearchResults, setMapSearchResults] = useState([]);
  const [mapSearching, setMapSearching] = useState(false);
  const [autoGeocodeStatus, setAutoGeocodeStatus] = useState(null);
  const mapRef = useRef(null);
  const searchTimeout = useRef(null);

  const flyMapTo = useCallback((lon, lat, zoom = 15.5) => {
    const ref = mapRef.current;
    if (!ref) return;
    const map = typeof ref.getMap === 'function' ? ref.getMap() : ref;
    map?.flyTo?.({ center: [lon, lat], zoom, duration: 900 });
  }, []);

  const API_URL = `${API_BASE_URL}/MarketPrice`;

  const getJsonHeaders = () => ({ 'Content-Type': 'application/json' });
  const fetchHeadersForRead = () => {
    const k = typeof window !== 'undefined' ? window.keycloak : null;
    return k?.token ? { Authorization: `Bearer ${k.token}` } : {};
  };

  useEffect(() => {
    if (success || error) {
      const t = setTimeout(() => {
        setSuccess(null);
        setError(null);
      }, 5000);
      return () => clearTimeout(t);
    }
  }, [success, error]);

  const loadSourceUrlsInDb = useCallback(async () => {
    const set = new Set();
    const marketUrl = `${API_BASE_URL}/MarketPrice`;
    const savedLinksUrl = `${API_BASE_URL}/SavedListingLink`;
    try {
      const [resMp, resSl] = await Promise.all([
        fetch(marketUrl, { headers: fetchHeadersForRead() }),
        fetch(savedLinksUrl, { headers: fetchHeadersForRead() }),
      ]);
      if (resMp.ok) {
        const prices = await resMp.json();
        if (Array.isArray(prices)) {
          prices.forEach((p) => {
            const u = p.sourceUrl ?? p.SourceUrl;
            if (u) set.add(normalizeListingUrl(u));
          });
        }
      }
      if (resSl.ok) {
        const links = await resSl.json();
        if (Array.isArray(links)) {
          links.forEach((row) => {
            const u = row.url ?? row.Url;
            if (u) set.add(normalizeListingUrl(u));
          });
        }
      }
    } catch {
      /* ignore */
    }
    return set;
  }, [API_BASE_URL]);

  const handleParse = async () => {
    setParseError(null);
    setMeta(null);
    setRows([]);
    if (!htmlInput.trim()) {
      setParseError('Zalijepite HTML ili učitajte .html datoteku.');
      return;
    }
    try {
      const which = resolveListParserMode(htmlInput, parserMode);
      const data =
        which === 'gohome'
          ? parseGohomeListingHtml(htmlInput)
          : parseNjuskaloListingHtml(htmlInput);
      setListSource(which);
      const rawListings = data.listings || [];
      const seenInHtml = new Set();
      const parsed = [];
      for (const r of rawListings) {
        if (!r.url) {
          parsed.push(r);
          continue;
        }
        const k = normalizeListingUrl(r.url);
        if (!k || seenInHtml.has(k)) continue;
        seenInHtml.add(k);
        parsed.push(r);
      }
      const skippedDuplicateInParse = rawListings.length - parsed.length;

      const inDb = await loadSourceUrlsInDb();
      const filtered = parsed.filter((r) => {
        if (!r.url) return true;
        return !inDb.has(normalizeListingUrl(r.url));
      });
      const skippedDb = parsed.length - filtered.length;

      setMeta({
        page_title: data.page_title,
        total_ad_count: data.total_ad_count,
        form_action: data.form_action,
        query_q: data.query_q,
        parser: which,
        parsed_total: rawListings.length,
        unique_in_parse: parsed.length,
        skipped_duplicate_in_parse: skippedDuplicateInParse,
        skipped_already_in_db: skippedDb,
      });
      setRows(filtered);
    } catch (e) {
      setParseError(e.message || 'Parsiranje nije uspjelo.');
    }
  };

  const handleRemoveFromList = (row) => {
    const key = listingKey(row);
    if (modalOpen && activeListing && listingKey(activeListing) === key) {
      closeModal();
    }
    setRows((prev) => prev.filter((r) => listingKey(r) !== key));
  };

  const handleSaveLinkOnly = async (row) => {
    const url = row.url?.trim();
    if (!url) {
      setError('Nema URL-a za spremanje.');
      return;
    }
    const key = listingKey(row);
    setSavingLinkKey(key);
    setError(null);
    try {
      const response = await fetch(`${API_BASE_URL}/SavedListingLink`, {
        method: 'POST',
        headers: { ...getJsonHeaders(), ...fetchHeadersForRead() },
        body: JSON.stringify({
          url,
          title: row.title || null,
          source: listSource,
        }),
      });
      if (response.status === 409) {
        let msg = 'Ovaj link je već u bazi.';
        try {
          const body = await response.json();
          const dupId = body.id ?? body.Id;
          const savedLinkId = body.savedLinkId ?? body.SavedLinkId;
          if (dupId != null) msg = `Link je već u Tržišnim cijenama (ID ${dupId}) — ne treba ga ponovno spremati.`;
          else if (savedLinkId != null) msg = `Link je već spremljen (ID ${savedLinkId}).`;
        } catch (_) { /* ignore */ }
        throw new Error(msg);
      }
      if (!response.ok) {
        const text = await response.text();
        throw new Error(text || `HTTP ${response.status}`);
      }
      setRows((prev) => prev.filter((r) => listingKey(r) !== key));
      setSuccess('Link spremljen.');
    } catch (err) {
      setError(err.message || 'Greška pri spremanju linka.');
    } finally {
      setSavingLinkKey(null);
    }
  };

  const handleFile = (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      setHtmlInput(typeof r.result === 'string' ? r.result : '');
      setParseError(null);
    };
    r.readAsText(f, 'UTF-8');
    e.target.value = '';
  };

  const openModal = (listing) => {
    setActiveListing(listing);
    setFormData(buildFormFromListing(listing));
    setFormErrors({});
    const geoQ = buildGeocodeQueryForListing(listing);
    setMapSearch(geoQ ?? (listing.location ? String(listing.location).trim() : '') ?? '');
    setMapSearchResults([]);
    setAutoGeocodeStatus(geoQ && geoQ.length >= 3 ? 'Tražim lokaciju (Nominatim)…' : 'Dopišite lokaciju u polje ispod ili kliknite kartu.');
    setModalOpen(true);
  };

  const closeModal = () => {
    setModalOpen(false);
    setActiveListing(null);
    setFormData(null);
    setMapSearch('');
    setMapSearchResults([]);
    setAutoGeocodeStatus(null);
  };

  useEffect(() => {
    if (!modalOpen || !activeListing) return undefined;
    let cancelled = false;
    const q = buildGeocodeQueryForListing(activeListing);
    if (!q || q.length < 3) {
      setMapSearchResults([]);
      return undefined;
    }

    setMapSearching(true);
    (async () => {
      try {
        const results = await nominatimSearch(q, { limit: 8 });
        if (cancelled) return;
        setMapSearchResults(results);

        if (results.length === 0) {
          setAutoGeocodeStatus(
            'Nema rezultata za ovaj upit — probajte drugačije riječi ili kliknite kartu.'
          );
          return;
        }

        const picked = pickFirstAutoApplyNominatimResult(results);
        if (picked) {
          const best = picked.result;
          const latN = parseFloat(best.lat);
          const lonN = parseFloat(best.lon);
          if (!Number.isFinite(latN) || !Number.isFinite(lonN)) {
            setAutoGeocodeStatus('Nevažeći odgovor geokodera — odaberite redak ispod.');
            return;
          }
          const geoPct = nominatimMatchConfidence(best);
          const shortName = (best.display_name || '').trim();
          const short =
            shortName.length > 90 ? `${shortName.slice(0, 90).trim()}…` : shortName;
          setFormData((prev) =>
            prev
              ? {
                  ...prev,
                  latitude: latN.toFixed(6),
                  longitude: lonN.toFixed(6),
                  geocodeAutoPct: geoPct,
                }
              : null
          );
          setFormErrors((prev) => ({ ...prev, latitude: undefined, longitude: undefined }));
          setAutoGeocodeStatus(
            `Automatski postavljeno: „${short}” — ${picked.reason} (Nominatim ~${geoPct}%). Možete spremiti ili podesiti pin.`
          );
          setTimeout(() => flyMapTo(lonN, latN, 15.5), 120);
        } else {
          setAutoGeocodeStatus(
            'Nije automatski: nijedan od prvih rezultata nije u Gradu Zagrebu / Zagrebačkoj županiji (prema Nominatimu). Kliknite točan redak ispod za brzi odabir ili kartu.'
          );
        }
      } catch {
        if (!cancelled) {
          setAutoGeocodeStatus('Geokodiranje nije uspjelo — odaberite adresu ručno.');
        }
      } finally {
        if (!cancelled) setMapSearching(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [modalOpen, activeListing, flyMapTo]);

  const handleChange = (field, value) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
    if (formErrors[field]) setFormErrors((prev) => ({ ...prev, [field]: undefined }));
  };

  const handleMapSearch = useCallback((query) => {
    setMapSearch(query);
    if (searchTimeout.current) clearTimeout(searchTimeout.current);
    if (!query || query.length < 3) {
      setMapSearchResults([]);
      return;
    }
    searchTimeout.current = setTimeout(async () => {
      setMapSearching(true);
      try {
        const data = await nominatimSearch(query, { limit: 5 });
        setMapSearchResults(data);
      } catch (_) {
        /* ignore */
      }
      setMapSearching(false);
    }, 400);
  }, []);

  const handleSearchSelect = useCallback((result) => {
    const latN = parseFloat(result.lat);
    const lonN = parseFloat(result.lon);
    const geoPct = nominatimMatchConfidence(result);
    setFormData((prev) => ({
      ...prev,
      latitude: latN.toFixed(6),
      longitude: lonN.toFixed(6),
      geocodeAutoPct: geoPct,
    }));
    setFormErrors((prev) => ({ ...prev, latitude: undefined, longitude: undefined }));
    setMapSearch(result.display_name.split(',').slice(0, 2).join(','));
    setMapSearchResults([]);
    setAutoGeocodeStatus(`Odabrana adresa iz popisa (~${geoPct}% podudaranje).`);
    flyMapTo(lonN, latN, 16);
  }, [flyMapTo]);

  const validate = () => {
    const errs = {};
    if (!formData.priceEur || Number(formData.priceEur) <= 0) errs.priceEur = 'Cijena je obavezna';
    if (!formData.latitude || Number.isNaN(Number(formData.latitude))) errs.latitude = 'Lat je obavezan';
    if (!formData.longitude || Number.isNaN(Number(formData.longitude))) errs.longitude = 'Lon je obavezan';
    setFormErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!validate()) return;
    setSaving(true);
    setError(null);
    try {
      const link = (formData.sourceUrl || '').trim();
      if (link) {
        const params = new URLSearchParams({ url: link });
        const check = await fetch(`${API_BASE_URL}/MarketPrice/exists-by-url?${params}`, {
          headers: fetchHeadersForRead(),
        });
        if (check.ok) {
          const dup = await check.json();
          const exists = dup.exists ?? dup.Exists;
          const dupId = dup.id ?? dup.Id;
          const savedLinkId = dup.savedLinkId ?? dup.SavedLinkId;
          if (exists) {
            if (dupId != null) {
              setError(`Ovaj oglas je već u Tržišnim cijenama (ID ${dupId}).`);
            } else if (savedLinkId != null) {
              setError(
                `Ovaj link je već u spremljenim linkovima (ID ${savedLinkId}) — uklonite ga ili dodajte kao tržišnu cijenu nakon brisanja zapisa.`
              );
            } else {
              setError('Ovaj oglas je već u bazi (isti link).');
            }
            setSaving(false);
            return;
          }
        }
      }

      const payload = {
        propertyType: formData.propertyType,
        priceEur: Number(formData.priceEur),
        areaM2: formData.areaM2 ? Number(formData.areaM2) : null,
        rooms: formData.rooms ? Number(formData.rooms) : null,
        floor: formData.floor !== '' ? Number(formData.floor) : null,
        isNewBuild: formData.isNewBuild,
        listingDate: formData.listingDate || null,
        latitude: Number(formData.latitude),
        longitude: Number(formData.longitude),
        source: listSource,
        sourceUrl: formData.sourceUrl || null,
      };

      const response = await fetch(API_URL, {
        method: 'POST',
        headers: { ...getJsonHeaders(), ...fetchHeadersForRead() },
        body: JSON.stringify(payload),
      });

      if (response.status === 409) {
        let msg = 'Ovaj oglas je već u bazi (isti link).';
        try {
          const body = await response.json();
          const dupId = body.id ?? body.Id;
          const savedLinkId = body.savedLinkId ?? body.SavedLinkId;
          if (dupId != null) msg = `Ovaj oglas je već u Tržišnim cijenama (ID ${dupId}).`;
          else if (savedLinkId != null) {
            msg = `Ovaj link je već u spremljenim linkovima (ID ${savedLinkId}).`;
          }
        } catch (_) { /* ignore */ }
        throw new Error(msg);
      }

      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      const k = listingKey(activeListing);
      setRows((prev) => prev.filter((r) => listingKey(r) !== k));
      setSuccess('Unos spremljen u Tržišne cijene.');
      closeModal();
    } catch (err) {
      setError(err.message || 'Greška pri spremanju.');
    } finally {
      setSaving(false);
    }
  };

  const fmtPrice = (v) => (v != null ? `${Number(v).toLocaleString('hr-HR')} €` : null);
  const displayPriceCell = (row) =>
    fmtPrice(row.price_eur) || row.price_display?.trim() || '—';

  const rowTypeBadge = (row) => {
    const inf = inferPropertyTypeFromListing(row);
    const label = PROPERTY_TYPES.find((t) => t.value === inf.propertyType)?.label || inf.propertyType;
    const readPct = computeListingReadConfidence(row, inf);
    return { label, pct: inf.confidence, type: inf.propertyType, readPct };
  };

  return (
    <div className="category-manager">
      <div className="category-header">
        <h2>Njuškalo / GoHome — lista oglasa → MarketPrices</h2>
        <p>
          Zalijepite HTML stranice s liste (npr. spremljenu stranicu iz preglednika ili „View Page
          Source“). Podržani su Njuškalo i GoHome (meta-tražilica); parser se bira automatski ili
          ručno. Parsiraju se oglasi iz glavnih blokova; zatim jedan po jedan dodajte u bazu nakon
          pregleda. Lokacija se pokušava postaviti automatski (Nominatim); provjerite pin prije
          spremanja. Oglasi koji već postoje u bazi (isti link) i oni
          koje ste upravo spremili nestaju s liste. „Spremi link“ sprema samo URL u tablicu
          spremljenih linkova (bez cijene i karte). Redak možete ukloniti gumbom „Ukloni“ ako ga ne
          želite vidjeti.
        </p>
      </div>

      {error && (
        <div className="alert alert-error">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="alert-close">
            ×
          </button>
        </div>
      )}
      {success && (
        <div className="alert alert-success">
          <span>{success}</span>
          <button type="button" onClick={() => setSuccess(null)} className="alert-close">
            ×
          </button>
        </div>
      )}

      <div
        className="category-toolbar"
        style={{ flexWrap: 'wrap', gap: '12px', alignItems: 'center' }}
      >
        <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '14px' }}>
          Parser:
          <select
            value={parserMode}
            onChange={(e) => setParserMode(e.target.value)}
            style={{ padding: '6px 10px', borderRadius: '6px', border: '1px solid #cbd5e1' }}
          >
            <option value="auto">Automatski (Njuškalo / GoHome)</option>
            <option value="njuskalo">Samo Njuškalo</option>
            <option value="gohome">Samo GoHome</option>
          </select>
        </label>
        <label className="btn btn-secondary" style={{ cursor: 'pointer', margin: 0 }}>
          Učitaj .html datoteku
          <input type="file" accept=".html,.htm,text/html" onChange={handleFile} hidden />
        </label>
        <button type="button" className="btn btn-primary" onClick={handleParse}>
          Parsiraj HTML
        </button>
      </div>

      <div style={{ marginBottom: '16px' }}>
        <textarea
          value={htmlInput}
          onChange={(e) => setHtmlInput(e.target.value)}
          placeholder="Zalijepite ovdje cijeli HTML liste (Njuškalo ili GoHome / nekretnine.aspx)…"
          rows={12}
          style={{
            width: '100%',
            padding: '12px',
            border: '1px solid #d1d5db',
            borderRadius: '8px',
            fontSize: '12px',
            fontFamily: 'ui-monospace, monospace',
            boxSizing: 'border-box',
          }}
        />
      </div>

      {parseError && (
        <div className="alert alert-error" style={{ marginBottom: '12px' }}>
          {parseError}
        </div>
      )}

      {meta && (
        <div
          style={{
            marginBottom: '16px',
            padding: '12px 16px',
            background: '#f8fafc',
            borderRadius: '8px',
            border: '1px solid #e2e8f0',
            fontSize: '14px',
          }}
        >
          <strong>Parser:</strong> {meta.parser === 'gohome' ? 'GoHome' : 'Njuškalo'} ·{' '}
          <strong>Stranica:</strong> {meta.page_title || '—'} ·{' '}
          {meta.query_q != null && meta.query_q !== '' && (
            <>
              <strong>Upit:</strong> {meta.query_q} ·{' '}
            </>
          )}
          <strong>Ukupno oglasa (zaglavlje):</strong> {meta.total_ad_count ?? '—'} ·{' '}
          <strong>Na listi:</strong> {rows.length}
          {meta.parsed_total != null && (
            <span style={{ color: '#64748b' }}>
              {' '}
              (iz HTML-a {meta.parsed_total}
              {meta.unique_in_parse != null && meta.unique_in_parse !== meta.parsed_total
                ? `, jedinstvenih po linku ${meta.unique_in_parse}`
                : ''}
              {meta.skipped_duplicate_in_parse > 0
                ? `, ${meta.skipped_duplicate_in_parse} duplikat u istom HTML-u`
                : ''}
              {meta.skipped_already_in_db > 0
                ? `, ${meta.skipped_already_in_db} već u bazi (MarketPrices ili spremljeni link)`
                : ''}
              )
            </span>
          )}
        </div>
      )}

      {rows.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ textAlign: 'left', borderBottom: '2px solid #e5e7eb' }}>
                <th style={{ padding: '8px' }}>ID</th>
                <th style={{ padding: '8px' }}>Grupa</th>
                <th style={{ padding: '8px' }}>Naslov</th>
                <th style={{ padding: '8px' }}>Cijena</th>
                <th style={{ padding: '8px' }}>m²</th>
                <th style={{ padding: '8px' }}>Tip (procjena)</th>
                <th style={{ padding: '8px' }} title="Ukupna pouzdanost parsiranog oglasa">
                  Čitanje oglasa
                </th>
                <th style={{ padding: '8px' }}>Lokacija</th>
                <th style={{ padding: '8px' }}>Akcije</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, idx) => {
                const tb = rowTypeBadge(row);
                return (
                <tr
                  key={`${listingKey(row)}-${idx}`}
                  style={{ borderBottom: '1px solid #eee' }}
                >
                  <td style={{ padding: '8px', fontSize: '12px' }}>{row.ad_id || '—'}</td>
                  <td style={{ padding: '8px', fontSize: '12px', maxWidth: '140px' }}>
                    {row.group_title || '—'}
                    {row.list_row_kind ? (
                      <span style={{ color: '#64748b' }}> ({row.list_row_kind})</span>
                    ) : null}
                  </td>
                  <td style={{ padding: '8px', maxWidth: '320px' }}>
                    <div style={{ fontWeight: 500 }}>{row.title}</div>
                    {row.url && (
                      <a href={row.url} target="_blank" rel="noopener noreferrer" style={{ fontSize: '12px' }}>
                        Otvori oglas
                      </a>
                    )}
                  </td>
                  <td style={{ padding: '8px' }}>{displayPriceCell(row)}</td>
                  <td style={{ padding: '8px' }}>{row.area_m2 != null ? `${row.area_m2}` : '—'}</td>
                  <td style={{ padding: '8px', fontSize: '12px', whiteSpace: 'nowrap' }} title="Heuristika stan/kuća/…">
                    <strong>{tb.label}</strong>
                    <span style={{ color: tb.pct >= 55 ? '#15803d' : '#b45309' }}> {tb.pct}%</span>
                  </td>
                  <td
                    style={{ padding: '8px', fontSize: '12px', whiteSpace: 'nowrap' }}
                    title="Cijena, m², lokacija, opis, tip, URL"
                  >
                    <strong style={{ color: tb.readPct >= 60 ? '#1d4ed8' : '#b45309' }}>{tb.readPct}%</strong>
                  </td>
                  <td style={{ padding: '8px', fontSize: '13px', maxWidth: '200px' }}>
                    {row.location || '—'}
                  </td>
                  <td style={{ padding: '8px' }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ fontSize: '13px', padding: '6px 12px' }}
                        onClick={() => openModal(row)}
                      >
                        Pregledaj i dodaj
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ fontSize: '13px', padding: '6px 12px' }}
                        onClick={() => handleSaveLinkOnly(row)}
                        disabled={!row.url || savingLinkKey === listingKey(row)}
                        title="Sprema samo URL u bazu (bez MarketPrices)"
                      >
                        {savingLinkKey === listingKey(row) ? 'Spremam…' : 'Spremi link'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ fontSize: '13px', padding: '6px 12px' }}
                        onClick={() => handleRemoveFromList(row)}
                        title="Ukloni s ove liste (ne briše iz baze)"
                      >
                        Ukloni
                      </button>
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {modalOpen && formData && activeListing && (
        <div
          className="category-form-container"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 2000,
            background: 'rgba(15,23,42,0.45)',
            overflow: 'auto',
            padding: '24px',
            boxSizing: 'border-box',
          }}
        >
          <div
            style={{
              maxWidth: '720px',
              margin: '0 auto',
              background: '#fff',
              borderRadius: '12px',
              padding: '24px',
              boxShadow: '0 25px 50px rgba(0,0,0,0.15)',
            }}
          >
            <h3 style={{ marginTop: 0 }}>Dodaj u MarketPrices</h3>
            <p style={{ color: '#475569', fontSize: '14px', marginBottom: '16px' }}>
              <strong>{activeListing.title}</strong>
            </p>

            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: '12px',
                alignItems: 'center',
                marginBottom: '12px',
                padding: '12px 14px',
                background: '#eff6ff',
                border: '1px solid #bfdbfe',
                borderRadius: '8px',
                fontSize: '13px',
              }}
            >
              <span>
                <strong>Ukupna pouzdanost čitanja oglasa:</strong>{' '}
                <span
                  style={{
                    fontWeight: 800,
                    fontSize: '1.1em',
                    color: (formData.listingReadConfidence ?? 0) >= 65 ? '#1d4ed8' : '#c2410c',
                  }}
                >
                  {formData.listingReadConfidence ?? '—'}%
                </span>
              </span>
              <span style={{ color: '#64748b' }}>
                (cijena, m², lokacija, opis, tip, URL)
              </span>
              {formData.geocodeAutoPct != null && (
                <span style={{ color: '#0f766e' }}>
                  · Geokod: <strong>{formData.geocodeAutoPct}%</strong>
                </span>
              )}
            </div>

            {autoGeocodeStatus && (
              <p
                style={{
                  fontSize: '13px',
                  color: '#334155',
                  marginBottom: '14px',
                  padding: '10px 12px',
                  background: '#f8fafc',
                  borderRadius: '8px',
                  border: '1px solid #e2e8f0',
                }}
              >
                {autoGeocodeStatus}
              </p>
            )}

            <p style={{ fontSize: '13px', color: '#64748b', marginBottom: '16px' }}>
              Polja su usklađena s tablicom MarketPrices. Lokacija i pin pokušavaju se postaviti
              automatski; provjerite kartu prije spremanja.
            </p>

            <form onSubmit={handleSubmit} className="category-form">
              <div className="form-row">
                <div className="form-group">
                  <label>Tip nekretnine *</label>
                  <select
                    value={formData.propertyType}
                    onChange={(e) => handleChange('propertyType', e.target.value)}
                  >
                    {PROPERTY_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                  {formData.propertyTypeConfidence != null && (
                    <p
                      style={{
                        fontSize: '12px',
                        color: formData.propertyTypeConfidence >= 55 ? '#166534' : '#9a3412',
                        margin: '6px 0 0',
                      }}
                    >
                      Automatska procjena: <strong>{formData.propertyTypeConfidence}%</strong>
                      {formData.propertyTypeReasons ? (
                        <span style={{ color: '#475569' }}> — {formData.propertyTypeReasons}</span>
                      ) : null}
                    </p>
                  )}
                </div>
                <div className="form-group">
                  <label>Cijena (EUR) *</label>
                  <input
                    type="number"
                    step="0.01"
                    value={formData.priceEur}
                    onChange={(e) => handleChange('priceEur', e.target.value)}
                    className={formErrors.priceEur ? 'input-error' : ''}
                  />
                  {formErrors.priceEur && <span className="field-error">{formErrors.priceEur}</span>}
                </div>
                <div className="form-group">
                  <label>Površina (m²)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={formData.areaM2}
                    onChange={(e) => handleChange('areaM2', e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label>Sobe</label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    value={formData.rooms}
                    onChange={(e) => handleChange('rooms', e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label>Kat</label>
                  <input
                    type="number"
                    value={formData.floor}
                    onChange={(e) => handleChange('floor', e.target.value)}
                  />
                </div>
              </div>

              <div className="form-row">
                <div className="form-group">
                  <label>Datum oglasa</label>
                  <input
                    type="date"
                    value={formData.listingDate}
                    onChange={(e) => handleChange('listingDate', e.target.value)}
                  />
                </div>
                <div className="form-group" style={{ display: 'flex', alignItems: 'center', paddingTop: '24px' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={formData.isNewBuild}
                      onChange={(e) => handleChange('isNewBuild', e.target.checked)}
                    />
                    Novogradnja
                  </label>
                </div>
                <div className="form-group" style={{ flex: 2, minWidth: '200px' }}>
                  <label>SourceUrl (link na oglas)</label>
                  <input
                    type="url"
                    value={formData.sourceUrl}
                    onChange={(e) => handleChange('sourceUrl', e.target.value)}
                    placeholder="https://… (Njuškalo, GoHome redirect ili izvorni portal)"
                  />
                </div>
              </div>

              <div className="form-row">
                <div className="form-group" style={{ flex: 1 }}>
                  <label>Pretraga lokacije (Nominatim)</label>
                  <p style={{ fontSize: '12px', color: '#64748b', margin: '0 0 6px' }}>
                    Jedan klik na redak postavlja pin. Ako nije automatski (samo ZG / ZG županija), odaberite
                    ovdje.
                  </p>
                  <input
                    type="text"
                    value={mapSearch}
                    onChange={(e) => handleMapSearch(e.target.value)}
                    placeholder="npr. Ilica 10, Donji grad"
                    style={{ width: '100%', padding: '8px', border: '1px solid #d1d5db', borderRadius: '6px' }}
                  />
                  {mapSearching && (
                    <span style={{ fontSize: '12px', color: '#64748b' }}>Tražim…</span>
                  )}
                  {mapSearchResults.length > 0 && (
                    <div
                      style={{
                        border: '1px solid #e5e7eb',
                        borderRadius: '6px',
                        marginTop: '6px',
                        maxHeight: '160px',
                        overflowY: 'auto',
                        background: '#fff',
                      }}
                    >
                      {mapSearchResults.map((r, i) => {
                        const geoPct = nominatimMatchConfidence(r);
                        return (
                        <button
                          key={i}
                          type="button"
                          onClick={() => handleSearchSelect(r)}
                          style={{
                            display: 'block',
                            width: '100%',
                            textAlign: 'left',
                            padding: '8px 10px',
                            border: 'none',
                            borderBottom: '1px solid #f1f5f9',
                            background: '#fff',
                            cursor: 'pointer',
                            fontSize: '13px',
                          }}
                        >
                          <span
                            style={{
                              fontWeight: 700,
                              color: geoPct >= 50 ? '#0f766e' : '#64748b',
                              marginRight: '8px',
                            }}
                          >
                            {geoPct}%
                          </span>
                          {r.display_name}
                        </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              <div style={{ marginBottom: '12px' }}>
                <label style={{ fontSize: '13px', fontWeight: 600 }}>Klik na kartu za točku *</label>
                <div
                  style={{
                    width: '100%',
                    height: '380px',
                    borderRadius: '8px',
                    overflow: 'hidden',
                    border: formData.latitude ? '2px solid #16a34a' : '2px solid #d1d5db',
                    marginTop: '8px',
                  }}
                >
                  <Map
                    key={listingKey(activeListing)}
                    ref={mapRef}
                    initialViewState={{
                      latitude: formData.latitude ? Number(formData.latitude) : 45.815,
                      longitude: formData.longitude ? Number(formData.longitude) : 15.9819,
                      zoom: formData.latitude ? 15 : 8,
                    }}
                    style={{ width: '100%', height: '100%' }}
                    mapStyle="https://basemaps.cartocdn.com/gl/positron-gl-style/style.json"
                    onClick={(ev) => {
                      const lat = ev.lngLat.lat;
                      const lon = ev.lngLat.lng;
                      handleChange('latitude', lat.toFixed(6));
                      handleChange('longitude', lon.toFixed(6));
                      setAutoGeocodeStatus('Pin postavljen ručno na karti.');
                    }}
                    cursor="crosshair"
                  >
                    <NavigationControl position="top-right" />
                    {formData.latitude && formData.longitude && (
                      <Marker
                        latitude={Number(formData.latitude)}
                        longitude={Number(formData.longitude)}
                        anchor="bottom"
                      >
                        <div
                          style={{
                            width: '26px',
                            height: '26px',
                            background: '#e74c3c',
                            borderRadius: '50% 50% 50% 0',
                            transform: 'rotate(-45deg)',
                            border: '3px solid #fff',
                            boxShadow: '0 2px 8px rgba(0,0,0,0.35)',
                          }}
                        />
                      </Marker>
                    )}
                  </Map>
                </div>
                {(formErrors.latitude || formErrors.longitude) && (
                  <span className="field-error">Odaberite točku na karti ili rezultat pretrage.</span>
                )}
              </div>

              <div className="form-actions">
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Spremam…' : 'Spremi u bazu'}
                </button>
                <button type="button" className="btn btn-secondary" onClick={closeModal} disabled={saving}>
                  Odustani
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default NjuskaloListImport;
