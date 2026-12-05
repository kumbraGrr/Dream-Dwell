import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import Map, { Marker, NavigationControl, Source, Layer } from 'react-map-gl/maplibre';
import * as turf from '@turf/turf';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHeaderCell,
  TableCell,
  ActionButtons
} from './shared/TableComponents';
import './CategoryManager.css';
import './MarketPriceManager.css';
import API_BASE_URL from '../config/api';

const PROPERTY_TYPES = [
  { value: 'stan', label: 'Stan' },
  { value: 'kuca', label: 'Kuća' },
  { value: 'zemljiste', label: 'Zemljište' },
  { value: 'poslovni_prostor', label: 'Poslovni prostor' }
];

const PASTE_SOURCES = [
  { value: 'njuskalo', label: 'Njuškalo' },
  { value: 'nekretnine', label: 'Nekretnine.hr' },
  { value: 'auto', label: 'Auto-detect' },
];

function parseCroatianNumber(str) {
  if (!str) return null;
  const cleaned = str.replace(/[^\d,.\-]/g, '').replace(/\./g, '').replace(',', '.');
  const num = parseFloat(cleaned);
  return isNaN(num) ? null : num;
}

function extractField(text, ...labels) {
  for (const label of labels) {
    const re = new RegExp(label + '\\s*\\n\\s*(.+)', 'i');
    const m = text.match(re);
    if (m) return m[1].trim();
  }
  return null;
}

function parseListingText(text, source) {
  const result = {
    propertyType: 'stan',
    priceEur: null,
    areaM2: null,
    rooms: null,
    floor: null,
    isNewBuild: false,
    address: null,
  };

  if (source === 'auto') {
    if (/njuškalo|njuskalo/i.test(text) || /Stambena površina/i.test(text)) source = 'njuskalo';
    else if (/nekretnine\.hr/i.test(text)) source = 'nekretnine';
    else source = 'njuskalo';
  }

  const priceMatch = text.match(/(\d[\d.\s]*(?:\.\d{3})*(?:,\d{1,2})?)\s*€/);
  if (priceMatch) {
    result.priceEur = parseCroatianNumber(priceMatch[1]);
  }

  if (source === 'njuskalo') {
    const area = extractField(text, 'Stambena površina', 'Površina', 'Korisna površina', 'Površina zemljišta');
    if (area) result.areaM2 = parseCroatianNumber(area);

    const rooms = extractField(text, 'Broj soba');
    if (rooms) {
      const rm = rooms.match(/(\d+(?:[.,]\d+)?)/);
      if (rm) result.rooms = parseFloat(rm[1].replace(',', '.'));
    }

    const floor = extractField(text, '^Kat');
    if (floor) {
      const fm = floor.match(/(\d+)/);
      if (fm) result.floor = parseInt(fm[1], 10);
    }

    const year = extractField(text, 'Godina izgradnje', 'Godina gradnje');
    if (year) {
      const ym = year.match(/(\d{4})/);
      if (ym && parseInt(ym[1], 10) >= new Date().getFullYear()) result.isNewBuild = true;
    }

    const street = extractField(text, 'Ulica');
    const location = extractField(text, 'Lokacija');
    result.address = street || location || null;

    const tipMatch = text.match(/Tip\s+(?:stana|nekretnine)\s*\n\s*(.+)/i);
    if (tipMatch) {
      const tip = tipMatch[1].toLowerCase();
      if (/kuć|obiteljsk/i.test(tip)) result.propertyType = 'kuca';
      else if (/zemljišt|parcela/i.test(tip)) result.propertyType = 'zemljiste';
      else if (/poslovni|ured|lokal/i.test(tip)) result.propertyType = 'poslovni_prostor';
    }
  } else if (source === 'nekretnine') {
    const area = extractField(text, 'Stambena površina', 'Površina', 'Korisna površina', 'Ukupna površina');
    if (area) result.areaM2 = parseCroatianNumber(area);

    const rooms = extractField(text, 'Broj soba', 'Sobe');
    if (rooms) {
      const rm = rooms.match(/(\d+(?:[.,]\d+)?)/);
      if (rm) result.rooms = parseFloat(rm[1].replace(',', '.'));
    }

    const floor = extractField(text, 'Kat', 'Etaža');
    if (floor) {
      const fm = floor.match(/(\d+)/);
      if (fm) result.floor = parseInt(fm[1], 10);
    }

    const year = extractField(text, 'Godina izgradnje', 'Godina gradnje', 'Godina');
    if (year) {
      const ym = year.match(/(\d{4})/);
      if (ym && parseInt(ym[1], 10) >= new Date().getFullYear()) result.isNewBuild = true;
    }

    const location = extractField(text, 'Lokacija', 'Adresa', 'Ulica');
    result.address = location || null;
  }

  return result;
}

const todayStr = () => new Date().toISOString().substring(0, 10);

const EMPTY_FORM = {
  propertyType: 'stan',
  priceEur: '',
  areaM2: '',
  rooms: '',
  floor: '',
  isNewBuild: false,
  listingDate: todayStr(),
  latitude: '',
  longitude: '',
  sourceUrl: '',
};

const MarketPriceManager = () => {
  const [prices, setPrices] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(null);

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [formData, setFormData] = useState({ ...EMPTY_FORM });
  const [formErrors, setFormErrors] = useState({});

  const [showMapPicker, setShowMapPicker] = useState(false);
  const [mapSearch, setMapSearch] = useState('');
  const [mapSearchResults, setMapSearchResults] = useState([]);
  const [mapSearching, setMapSearching] = useState(false);
  const mapRef = useRef(null);
  const searchTimeout = useRef(null);

  /** Nakon geokoda: točka adrese za povrat „samo adresa“ i krug 200 m */
  const [searchAnchor, setSearchAnchor] = useState(null);
  const [nearbyBuildings, setNearbyBuildings] = useState([]);
  const [buildingsLoading, setBuildingsLoading] = useState(false);
  const [selectedBuildingId1, setSelectedBuildingId1] = useState(null);
  const [buildingsFetchHint, setBuildingsFetchHint] = useState(null);

  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteSource, setPasteSource] = useState('njuskalo');
  const [pasteStatus, setPasteStatus] = useState(null);
  const [pasteGeoStatus, setPasteGeoStatus] = useState(null);

  const [sortField, setSortField] = useState('createdAt');
  const [sortDirection, setSortDirection] = useState('desc');

  // ── Filters ────────────────────────────────────────────────────────────────
  const [showFilters,    setShowFilters]    = useState(false);
  const [filterType,     setFilterType]     = useState('');
  const [filterMinPrice, setFilterMinPrice] = useState('');
  const [filterMaxPrice, setFilterMaxPrice] = useState('');
  const [filterMinPpm,   setFilterMinPpm]   = useState('');
  const [filterMaxPpm,   setFilterMaxPpm]   = useState('');
  const [filterNewBuild, setFilterNewBuild] = useState(''); // '' | 'true' | 'false'

  // ── Bulk selection ─────────────────────────────────────────────────────────
  const [selectedIds,  setSelectedIds]  = useState(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);

  const API_URL = `${API_BASE_URL}/MarketPrice`;

  /** Samo Content-Type — JWT dodaje globalni fetch wrapper (Keycloak) za pozive na API_BASE_URL. */
  const getJsonHeaders = () => ({
    'Content-Type': 'application/json',
  });

  const fetchHeadersForRead = () => ({});

  const fetchNearbyBuildings = useCallback(async (lat, lon) => {
    setBuildingsLoading(true);
    setBuildingsFetchHint(null);
    setSelectedBuildingId1(null);
    setSearchAnchor({ lat, lon });
    try {
      const q = new URLSearchParams({
        latitude: String(lat),
        longitude: String(lon),
        radiusMeters: '200',
        limit: '40',
      });
      const res = await fetch(`${API_BASE_URL}/Buildings/near?${q}`, { headers: fetchHeadersForRead() });
      if (!res.ok) {
        setNearbyBuildings([]);
        if (res.status === 401) {
          setBuildingsFetchHint('Za prikaz građevina potrebna je prijava (istekla sesija?).');
        } else {
          setBuildingsFetchHint('Građevine trenutačno nisu učitane. Lokaciju i dalje možete odabrati na karti.');
        }
        return;
      }
      const data = await res.json();
      setNearbyBuildings(Array.isArray(data) ? data : []);
    } catch {
      setNearbyBuildings([]);
      setBuildingsFetchHint('Građevine nisu učitane (mreža ili poslužitelj). Koristite kartu.');
    } finally {
      setBuildingsLoading(false);
    }
  }, [API_BASE_URL]);

  const loadPrices = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(API_URL, { headers: fetchHeadersForRead() });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      setPrices(data);
    } catch (err) {
      setError(`Greška pri učitavanju: ${err.message}`);
    } finally {
      setLoading(false);
    }
  }, [API_URL]);

  useEffect(() => { loadPrices(); }, [loadPrices]);

  useEffect(() => {
    if (success || error) {
      const t = setTimeout(() => { setSuccess(null); setError(null); }, 4000);
      return () => clearTimeout(t);
    }
  }, [success, error]);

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
        const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query + ', Zagreb, Croatia')}&limit=5&addressdetails=1`;
        const res = await fetch(url, { headers: { 'Accept-Language': 'hr' } });
        if (res.ok) setMapSearchResults(await res.json());
      } catch (_) { /* ignore */ }
      setMapSearching(false);
    }, 400);
  }, []);

  const handleSearchSelect = useCallback((result) => {
    const latN = parseFloat(result.lat);
    const lonN = parseFloat(result.lon);
    setFormData((prev) => ({
      ...prev,
      latitude: latN.toFixed(6),
      longitude: lonN.toFixed(6),
    }));
    setFormErrors((prev) => ({ ...prev, latitude: undefined, longitude: undefined }));
    setMapSearch(result.display_name.split(',').slice(0, 2).join(','));
    setMapSearchResults([]);
    fetchNearbyBuildings(latN, lonN);
    if (mapRef.current) {
      mapRef.current.flyTo({ center: [lonN, latN], zoom: 17, duration: 1000 });
    }
  }, [fetchNearbyBuildings]);

  const handleParsePaste = useCallback(async () => {
    if (!pasteText.trim()) return;
    setPasteStatus(null);
    setPasteGeoStatus(null);
    const parsed = parseListingText(pasteText, pasteSource);

    const filled = [];
    if (parsed.priceEur) { handleChange('priceEur', parsed.priceEur); filled.push('cijena'); }
    if (parsed.areaM2) { handleChange('areaM2', parsed.areaM2); filled.push('površina'); }
    if (parsed.rooms) { handleChange('rooms', parsed.rooms); filled.push('sobe'); }
    if (parsed.floor != null) { handleChange('floor', parsed.floor); filled.push('kat'); }
    if (parsed.isNewBuild) { handleChange('isNewBuild', true); filled.push('novogradnja'); }
    if (parsed.propertyType) handleChange('propertyType', parsed.propertyType);

    const urlMatch =
      pasteText.match(/https?:\/\/[^\s<>"']+njuskalo\.hr[^\s<>"']*/i) ||
      pasteText.match(/https?:\/\/[^\s<>"']+nekretnine\.hr[^\s<>"']*/i);
    if (urlMatch) {
      const u = urlMatch[0].replace(/[.,;)\]]+$/, '');
      handleChange('sourceUrl', u);
      filled.push('link');
    }

    if (filled.length > 0) {
      setPasteStatus(`Popunjeno: ${filled.join(', ')}`);
    } else {
      setPasteStatus('Nije pronađen nijedan podatak. Provjerite tekst.');
    }

    if (parsed.address) {
      setPasteGeoStatus('Tražim adresu...');
      try {
        const q = encodeURIComponent(parsed.address + ', Zagreb, Croatia');
        const res = await fetch(
          `https://nominatim.openstreetmap.org/search?format=json&q=${q}&limit=1&addressdetails=1`,
          { headers: { 'Accept-Language': 'hr' } }
        );
        if (res.ok) {
          const data = await res.json();
          if (data.length > 0) {
            const latN = parseFloat(data[0].lat);
            const lonN = parseFloat(data[0].lon);
            handleChange('latitude', latN.toFixed(6));
            handleChange('longitude', lonN.toFixed(6));
            setShowMapPicker(true);
            setPasteGeoStatus(`Adresa pronađena: ${parsed.address}`);
            fetchNearbyBuildings(latN, lonN);
            setTimeout(() => {
              if (mapRef.current) {
                mapRef.current.flyTo({ center: [lonN, latN], zoom: 17, duration: 1000 });
              }
            }, 400);
          } else {
            setPasteGeoStatus(`Adresa "${parsed.address}" nije pronađena – odaberite ručno na karti.`);
            setShowMapPicker(true);
          }
        }
      } catch (_) {
        setPasteGeoStatus('Greška pri geokodiranju – odaberite ručno na karti.');
        setShowMapPicker(true);
      }
    } else if (pasteText.trim()) {
      setPasteGeoStatus(
        'U tekstu nema prepoznate adrese — odaberite lokaciju pretragom iznad karte ili klikom na kartu.'
      );
      setShowMapPicker(true);
    }
  }, [pasteText, pasteSource, fetchNearbyBuildings]);

  const validate = () => {
    const errs = {};
    if (!formData.priceEur || Number(formData.priceEur) <= 0) errs.priceEur = 'Cijena je obavezna';
    if (!formData.latitude || isNaN(Number(formData.latitude))) errs.latitude = 'Lat je obavezan';
    if (!formData.longitude || isNaN(Number(formData.longitude))) errs.longitude = 'Lon je obavezan';
    setFormErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!validate()) return;

    const link = (formData.sourceUrl || '').trim();
    const isEdit = editingId != null;

    if (link) {
      const params = new URLSearchParams({ url: link });
      if (isEdit) params.set('excludeId', String(editingId));
      const check = await fetch(`${API_URL}/exists-by-url?${params}`, { headers: fetchHeadersForRead() });
      if (check.ok) {
        const dup = await check.json();
        const exists = dup.exists ?? dup.Exists;
        const dupId = dup.id ?? dup.Id;
        const savedLinkId = dup.savedLinkId ?? dup.SavedLinkId;
        if (exists) {
          if (dupId != null) {
            setError(`Ovaj link je već dodan kao tržišna cijena (ID ${dupId}).`);
          } else if (savedLinkId != null) {
            setError(
              `Ovaj link je već u spremljenim linkovima (ID ${savedLinkId}). Obrišite ga tamo ili uvezite kao tržišnu cijenu nakon što uklonite duplikat.`
            );
          } else {
            setError('Ovaj link je već u bazi.');
          }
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
      source: formData.sourceUrl?.trim() ? 'manager' : null,
      sourceUrl: formData.sourceUrl?.trim() || null,
    };

    try {
      const url = isEdit ? `${API_URL}/${editingId}` : API_URL;
      const method = isEdit ? 'PUT' : 'POST';

      if (isEdit) payload.id = editingId;

      const response = await fetch(url, {
        method,
        headers: getJsonHeaders(),
        body: JSON.stringify(payload)
      });

      if (response.status === 409) {
        let msg = 'Ovaj link je već u bazi.';
        try {
          const body = await response.json();
          const dupId = body.id ?? body.Id ?? body.existingId;
          const savedLinkId = body.savedLinkId ?? body.SavedLinkId;
          if (dupId != null) msg = `Ovaj link je već u tržišnim cijenama (ID ${dupId}).`;
          else if (savedLinkId != null) {
            msg = `Ovaj link je već u spremljenim linkovima (ID ${savedLinkId}).`;
          }
        } catch (_) { /* ignore */ }
        setError(msg);
        return;
      }

      if (!response.ok) throw new Error(`HTTP ${response.status}`);

      setSuccess(isEdit ? 'Cijena ažurirana.' : 'Cijena dodana.');
      setShowForm(false);
      setEditingId(null);
      setFormData({ ...EMPTY_FORM });
      setSearchAnchor(null);
      setNearbyBuildings([]);
      setSelectedBuildingId1(null);
      setBuildingsFetchHint(null);
      loadPrices();
    } catch (err) {
      setError(`Greška: ${err.message}`);
    }
  };

  const handleEdit = (price) => {
    setEditingId(price.id);
    setFormData({
      propertyType: price.propertyType || 'stan',
      priceEur: price.priceEur ?? '',
      areaM2: price.areaM2 ?? '',
      rooms: price.rooms ?? '',
      floor: price.floor ?? '',
      isNewBuild: price.isNewBuild ?? false,
      listingDate: price.listingDate ? price.listingDate.substring(0, 10) : '',
      latitude: price.latitude ?? '',
      longitude: price.longitude ?? '',
      sourceUrl: price.sourceUrl ?? price.SourceUrl ?? '',
    });
    setShowForm(true);
    setShowMapPicker(true);
    setFormErrors({});
    if (price.latitude && price.longitude) {
      const plat = Number(price.latitude);
      const plon = Number(price.longitude);
      fetchNearbyBuildings(plat, plon);
      setTimeout(() => {
        if (mapRef.current) {
          mapRef.current.flyTo({ center: [plon, plat], zoom: 17, duration: 1000 });
        }
      }, 300);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Obrisati ovu cijenu?')) return;
    try {
      const response = await fetch(`${API_URL}/${id}`, { method: 'DELETE', headers: fetchHeadersForRead() });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setSuccess('Cijena obrisana.');
      loadPrices();
    } catch (err) {
      setError(`Greška pri brisanju: ${err.message}`);
    }
  };

  const handleCancel = () => {
    setShowForm(false);
    setShowMapPicker(false);
    setEditingId(null);
    setFormData({ ...EMPTY_FORM });
    setFormErrors({});
    setMapSearch('');
    setMapSearchResults([]);
    setShowPasteBox(false);
    setPasteText('');
    setPasteStatus(null);
    setPasteGeoStatus(null);
    setSearchAnchor(null);
    setNearbyBuildings([]);
    setSelectedBuildingId1(null);
    setBuildingsFetchHint(null);
  };

  const handleChange = (field, value) => {
    setFormData(prev => ({ ...prev, [field]: value }));
    if (formErrors[field]) setFormErrors(prev => ({ ...prev, [field]: undefined }));
  };

  const handleSort = (field) => {
    if (sortField === field) {
      setSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
  };

  const sorted = [...prices].sort((a, b) => {
    let va = a[sortField], vb = b[sortField];
    if (va == null) return 1;
    if (vb == null) return -1;
    if (typeof va === 'string') va = va.toLowerCase();
    if (typeof vb === 'string') vb = vb.toLowerCase();
    if (va < vb) return sortDirection === 'asc' ? -1 : 1;
    if (va > vb) return sortDirection === 'asc' ? 1 : -1;
    return 0;
  });

  // ── Filtered view ──────────────────────────────────────────────────────────
  const filtered = useMemo(() => {
    return sorted.filter(p => {
      if (filterType && p.propertyType !== filterType) return false;
      if (filterMinPrice !== '' && Number(p.priceEur) < Number(filterMinPrice)) return false;
      if (filterMaxPrice !== '' && Number(p.priceEur) > Number(filterMaxPrice)) return false;
      const ppm = p.pricePerM2 ?? (p.areaM2 ? Math.round(p.priceEur / p.areaM2) : null);
      if (filterMinPpm !== '' && (ppm == null || ppm < Number(filterMinPpm))) return false;
      if (filterMaxPpm !== '' && (ppm == null || ppm > Number(filterMaxPpm))) return false;
      if (filterNewBuild === 'true'  && !p.isNewBuild) return false;
      if (filterNewBuild === 'false' &&  p.isNewBuild) return false;
      return true;
    });
  }, [sorted, filterType, filterMinPrice, filterMaxPrice, filterMinPpm, filterMaxPpm, filterNewBuild]);

  const hasFilters = filterType || filterMinPrice || filterMaxPrice || filterMinPpm || filterMaxPpm || filterNewBuild;

  const resetFilters = () => {
    setFilterType(''); setFilterMinPrice(''); setFilterMaxPrice('');
    setFilterMinPpm(''); setFilterMaxPpm(''); setFilterNewBuild('');
    setSelectedIds(new Set());
  };

  // ── Bulk selection helpers ─────────────────────────────────────────────────
  const toggleSelect = (id) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const allVisibleSelected = filtered.length > 0 && filtered.every(p => selectedIds.has(p.id));

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filtered.map(p => p.id)));
    }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    if (!window.confirm(`Obrisati ${selectedIds.size} odabranih unosa? Ova akcija je nepovratna.`)) return;
    setBulkDeleting(true);
    let deleted = 0;
    for (const id of selectedIds) {
      try {
        const res = await fetch(`${API_URL}/${id}`, { method: 'DELETE', headers: fetchHeadersForRead() });
        if (res.ok) deleted++;
      } catch (_) {}
    }
    setBulkDeleting(false);
    setSelectedIds(new Set());
    setSuccess(`Obrisano ${deleted} unosa.`);
    loadPrices();
  };

  // ── Stats ──────────────────────────────────────────────────────────────────
  const stats = useMemo(() => {
    const withPpm = filtered.filter(p => {
      const ppm = p.pricePerM2 ?? (p.areaM2 ? p.priceEur / p.areaM2 : null);
      return ppm != null;
    });
    const ppms = withPpm.map(p => p.pricePerM2 ?? Math.round(p.priceEur / p.areaM2));
    const avgPpm  = ppms.length ? Math.round(ppms.reduce((s, v) => s + v, 0) / ppms.length) : null;
    const minPpm  = ppms.length ? Math.min(...ppms) : null;
    const suspicious = filtered.filter(p => {
      const ppm = p.pricePerM2 ?? (p.areaM2 ? Math.round(p.priceEur / p.areaM2) : null);
      return ppm != null && ppm < 800;
    }).length;
    return { avgPpm, minPpm, suspicious };
  }, [filtered]);

  // ── Price/m² badge style ───────────────────────────────────────────────────
  const ppmStyle = (ppm) => {
    if (ppm == null) return null;
    if (ppm < 500)  return 'mpm-ppm--critical';
    if (ppm < 800)  return 'mpm-ppm--low';
    if (ppm < 1500) return 'mpm-ppm--mid';
    if (ppm < 3000) return 'mpm-ppm--good';
    return 'mpm-ppm--high';
  };

  const SortHeader = ({ field, children }) => (
    <TableHeaderCell
      onClick={() => handleSort(field)}
      style={{ cursor: 'pointer', userSelect: 'none' }}
    >
      {children} {sortField === field ? (sortDirection === 'asc' ? '▲' : '▼') : ''}
    </TableHeaderCell>
  );

  const MpmSortHeader = ({ field, children }) => (
    <th className={`mpm-th mpm-th--sortable${sortField === field ? ' mpm-th--sorted' : ''}`}
      onClick={() => handleSort(field)}>
      {children}
      <span className="mpm-sort-icon">
        {sortField === field ? (sortDirection === 'asc' ? '↑' : '↓') : '↕'}
      </span>
    </th>
  );

  const fmtPrice = (v) => v != null ? `${Number(v).toLocaleString('hr-HR')} €` : '-';
  const fmtDate = (v) => v ? new Date(v).toLocaleDateString('hr-HR') : '-';

  const radius200GeoJson = useMemo(() => {
    if (!searchAnchor) return { type: 'FeatureCollection', features: [] };
    try {
      const poly = turf.circle([searchAnchor.lon, searchAnchor.lat], 200, { steps: 64, units: 'meters' });
      return { type: 'FeatureCollection', features: [poly] };
    } catch {
      return { type: 'FeatureCollection', features: [] };
    }
  }, [searchAnchor]);

  const buildingsGeoJson = useMemo(() => {
    const features = nearbyBuildings
      .map((b) => {
        const g = b.geometry || b.Geometry;
        const id = b.id1 ?? b.Id1;
        if (!g || !g.type) return null;
        return {
          type: 'Feature',
          properties: { id1: id, sel: id === selectedBuildingId1 },
          geometry: g,
        };
      })
      .filter(Boolean);
    return { type: 'FeatureCollection', features };
  }, [nearbyBuildings, selectedBuildingId1]);

  const selectNearbyBuilding = (b) => {
    const id = b.id1 ?? b.Id1;
    const clat = b.centroidLat ?? b.CentroidLat;
    const clon = b.centroidLon ?? b.CentroidLon;
    setSelectedBuildingId1(id);
    handleChange('latitude', Number(clat).toFixed(6));
    handleChange('longitude', Number(clon).toFixed(6));
  };

  const useAddressPointOnly = () => {
    setSelectedBuildingId1(null);
    if (searchAnchor) {
      handleChange('latitude', searchAnchor.lat.toFixed(6));
      handleChange('longitude', searchAnchor.lon.toFixed(6));
    }
  };

  return (
    <div className="category-manager">
      <div className="category-header">
        <h2>Tržišne cijene nekretnina</h2>
        <p>Unos cijena nekretnina s oglasa za tržišnu analizu</p>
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

      {/* ── Toolbar ── */}
      <div className="mpm-toolbar">
        <div className="mpm-toolbar-left">
          <button
            className="btn btn-primary"
            onClick={() => {
              setShowForm(true);
              setEditingId(null);
              setFormData({ ...EMPTY_FORM });
              setSearchAnchor(null);
              setNearbyBuildings([]);
              setSelectedBuildingId1(null);
              setBuildingsFetchHint(null);
            }}
          >
            + Dodaj cijenu
          </button>
          <button
            className={`mpm-btn-filter${showFilters ? ' mpm-btn-filter--active' : ''}${hasFilters ? ' mpm-btn-filter--has' : ''}`}
            onClick={() => setShowFilters(v => !v)}
          >
            <span>⚙ Filteri</span>
            {hasFilters && <span className="mpm-filter-dot" />}
          </button>
          {hasFilters && (
            <button className="mpm-btn-reset" onClick={resetFilters} title="Resetiraj filtere">
              ✕ Reset
            </button>
          )}
        </div>
        <div className="mpm-toolbar-right">
          <span className="mpm-count">
            {filtered.length !== prices.length
              ? <><strong>{filtered.length}</strong> / {prices.length} unosa</>
              : <><strong>{prices.length}</strong> unosa</>}
          </span>
        </div>
      </div>

      {/* ── Filter panel ── */}
      {showFilters && (
        <div className="mpm-filter-panel">
          {/* Property type pills */}
          <div className="mpm-filter-row">
            <span className="mpm-filter-label">Tip</span>
            <div className="mpm-pill-group">
              {[{ value: '', label: 'Sve' }, ...PROPERTY_TYPES].map(t => (
                <button
                  key={t.value}
                  className={`mpm-pill${filterType === t.value ? ' mpm-pill--active' : ''}`}
                  onClick={() => setFilterType(t.value)}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {/* Gradnja */}
          <div className="mpm-filter-row">
            <span className="mpm-filter-label">Gradnja</span>
            <div className="mpm-pill-group">
              {[{ value: '', label: 'Sve' }, { value: 'true', label: 'Novogradnja' }, { value: 'false', label: 'Stara gradnja' }].map(t => (
                <button
                  key={t.value}
                  className={`mpm-pill${filterNewBuild === t.value ? ' mpm-pill--active' : ''}`}
                  onClick={() => setFilterNewBuild(t.value)}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {/* Price range */}
          <div className="mpm-filter-row">
            <span className="mpm-filter-label">Cijena (€)</span>
            <div className="mpm-range-inputs">
              <input type="number" className="mpm-range-input" placeholder="Min" value={filterMinPrice}
                onChange={e => setFilterMinPrice(e.target.value)} />
              <span className="mpm-range-sep">–</span>
              <input type="number" className="mpm-range-input" placeholder="Max" value={filterMaxPrice}
                onChange={e => setFilterMaxPrice(e.target.value)} />
            </div>
          </div>

          {/* Price/m² range — the key filter for finding bad entries */}
          <div className="mpm-filter-row">
            <span className="mpm-filter-label">Cijena/m² (€)</span>
            <div className="mpm-range-inputs">
              <input type="number" className="mpm-range-input" placeholder="Min" value={filterMinPpm}
                onChange={e => setFilterMinPpm(e.target.value)} />
              <span className="mpm-range-sep">–</span>
              <input type="number" className="mpm-range-input" placeholder="Max" value={filterMaxPpm}
                onChange={e => setFilterMaxPpm(e.target.value)} />
            </div>
            <div className="mpm-filter-presets">
              <button className="mpm-preset mpm-preset--warn"
                onClick={() => { setFilterMaxPpm('800'); setShowFilters(true); }}>
                ⚠ Podozrive niske (&lt; 800 €/m²)
              </button>
              <button className="mpm-preset mpm-preset--warn"
                onClick={() => { setFilterMaxPpm('500'); setShowFilters(true); }}>
                ⚠ Kritično niske (&lt; 500 €/m²)
              </button>
            </div>
          </div>
        </div>
      )}

      {showForm && (
        <div className="category-form-container">
          <h3>{editingId ? 'Uredi cijenu' : 'Nova cijena nekretnine'}</h3>

          {/* Paste-and-parse section */}
          <div style={{
            marginBottom: '16px',
            border: '1px solid #e5e7eb',
            borderRadius: '8px',
            overflow: 'hidden',
          }}>
            <button
              type="button"
              onClick={() => setShowPasteBox(prev => !prev)}
              style={{
                width: '100%',
                padding: '10px 16px',
                background: showPasteBox ? '#f0f9ff' : '#f9fafb',
                border: 'none',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                fontSize: '14px',
                fontWeight: 500,
                color: '#374151',
                textAlign: 'left',
              }}
            >
              <span style={{ fontSize: '16px' }}>{showPasteBox ? '▼' : '▶'}</span>
              Zalijepi tekst s oglasa (Njuškalo, Nekretnine.hr...)
            </button>

            {showPasteBox && (
              <div style={{ padding: '12px 16px', borderTop: '1px solid #e5e7eb' }}>
                <div style={{ display: 'flex', gap: '10px', marginBottom: '8px', alignItems: 'center' }}>
                  <label style={{ fontSize: '13px', color: '#555', whiteSpace: 'nowrap' }}>Izvor:</label>
                  <select
                    value={pasteSource}
                    onChange={e => setPasteSource(e.target.value)}
                    style={{
                      padding: '5px 8px',
                      border: '1px solid #d1d5db',
                      borderRadius: '4px',
                      fontSize: '13px',
                    }}
                  >
                    {PASTE_SOURCES.map(s => (
                      <option key={s.value} value={s.value}>{s.label}</option>
                    ))}
                  </select>
                </div>
                <textarea
                  value={pasteText}
                  onChange={e => { setPasteText(e.target.value); setPasteStatus(null); setPasteGeoStatus(null); }}
                  placeholder={'Zalijepite tekst s oglasa ovdje...\n\nNpr. kopirajte "Osnovne informacije" sekciju s Njuškala,\nili cijeli opis nekretnine.\n\nCijena se očitava iz formata: 125.000 €'}
                  rows={8}
                  style={{
                    width: '100%',
                    padding: '10px',
                    border: '1px solid #d1d5db',
                    borderRadius: '6px',
                    fontSize: '13px',
                    fontFamily: 'monospace',
                    resize: 'vertical',
                    boxSizing: 'border-box',
                    lineHeight: 1.5,
                  }}
                />
                <div style={{ display: 'flex', gap: '10px', marginTop: '8px', alignItems: 'center' }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={handleParsePaste}
                    disabled={!pasteText.trim()}
                    style={{ padding: '7px 20px', fontSize: '13px' }}
                  >
                    Parsiraj i popuni formu
                  </button>
                  {pasteText && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => { setPasteText(''); setPasteStatus(null); setPasteGeoStatus(null); }}
                      style={{ padding: '7px 14px', fontSize: '13px' }}
                    >
                      Očisti
                    </button>
                  )}
                </div>
                {pasteStatus && (
                  <div style={{
                    marginTop: '8px',
                    padding: '8px 12px',
                    borderRadius: '6px',
                    fontSize: '13px',
                    background: pasteStatus.startsWith('Nije') ? '#fef2f2' : '#f0fdf4',
                    color: pasteStatus.startsWith('Nije') ? '#991b1b' : '#166534',
                    border: `1px solid ${pasteStatus.startsWith('Nije') ? '#fecaca' : '#bbf7d0'}`,
                  }}>
                    {pasteStatus}
                  </div>
                )}
                {pasteGeoStatus && (
                  <div style={{
                    marginTop: '6px',
                    padding: '8px 12px',
                    borderRadius: '6px',
                    fontSize: '13px',
                    background: pasteGeoStatus.includes('pronađena:') ? '#f0fdf4' : '#fffbeb',
                    color: pasteGeoStatus.includes('pronađena:') ? '#166534' : '#92400e',
                    border: `1px solid ${pasteGeoStatus.includes('pronađena:') ? '#bbf7d0' : '#fde68a'}`,
                  }}>
                    {pasteGeoStatus}
                  </div>
                )}
              </div>
            )}
          </div>

          <form onSubmit={handleSubmit} className="category-form">
            <div className="form-row">
              <div className="form-group">
                <label>Tip nekretnine *</label>
                <select
                  value={formData.propertyType}
                  onChange={e => handleChange('propertyType', e.target.value)}
                >
                  {PROPERTY_TYPES.map(t => (
                    <option key={t.value} value={t.value}>{t.label}</option>
                  ))}
                </select>
              </div>
              <div className="form-group">
                <label>Cijena (EUR) *</label>
                <input
                  type="number"
                  step="0.01"
                  value={formData.priceEur}
                  onChange={e => handleChange('priceEur', e.target.value)}
                  className={formErrors.priceEur ? 'input-error' : ''}
                  placeholder="139000"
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
                  onChange={e => handleChange('areaM2', e.target.value)}
                  placeholder="65.5"
                />
              </div>
              <div className="form-group">
                <label>Sobe</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={formData.rooms}
                  onChange={e => handleChange('rooms', e.target.value)}
                  placeholder="3"
                />
              </div>
              <div className="form-group">
                <label>Kat</label>
                <input
                  type="number"
                  value={formData.floor}
                  onChange={e => handleChange('floor', e.target.value)}
                  placeholder="2"
                />
              </div>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label>Datum oglasa</label>
                <input
                  type="date"
                  value={formData.listingDate}
                  onChange={e => handleChange('listingDate', e.target.value)}
                />
              </div>
              <div className="form-group" style={{ display: 'flex', alignItems: 'center', paddingTop: '24px' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={formData.isNewBuild}
                    onChange={e => handleChange('isNewBuild', e.target.checked)}
                  />
                  Novogradnja
                </label>
              </div>
            </div>

            <div className="form-row">
              <div className="form-group" style={{ flex: 1, minWidth: '240px' }}>
                <label>Link na oglas (opcionalno)</label>
                <input
                  type="url"
                  value={formData.sourceUrl}
                  onChange={(e) => handleChange('sourceUrl', e.target.value)}
                  placeholder="https://www.njuskalo.hr/…"
                  style={{ width: '100%' }}
                />
                <span style={{ fontSize: '12px', color: '#64748b' }}>
                  Ako je unesen, provjerava se duplikat prije spremanja.
                </span>
              </div>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label>Lokacija *
                  {formData.latitude && formData.longitude && (
                    <span style={{ fontWeight: 400, color: '#16a34a', fontSize: '0.85em', marginLeft: '8px' }}>
                      {Number(formData.latitude).toFixed(5)}, {Number(formData.longitude).toFixed(5)}
                    </span>
                  )}
                </label>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setShowMapPicker((prev) => {
                      const next = !prev;
                      if (next) {
                        const la = Number(formData.latitude);
                        const lo = Number(formData.longitude);
                        if (!Number.isNaN(la) && !Number.isNaN(lo)) {
                          queueMicrotask(() => fetchNearbyBuildings(la, lo));
                        }
                      }
                      return next;
                    });
                  }}
                  style={{ width: '100%' }}
                >
                  {showMapPicker ? 'Sakrij kartu' : 'Odaberi na karti'}
                </button>
                {(formErrors.latitude || formErrors.longitude) && <span className="field-error">Odaberite lokaciju na karti</span>}
              </div>
            </div>

            {showMapPicker && (
              <div style={{ marginBottom: '16px' }}>
                {/* Address search */}
                <div style={{ position: 'relative', marginBottom: '8px' }}>
                  <input
                    type="text"
                    value={mapSearch}
                    onChange={e => handleMapSearch(e.target.value)}
                    placeholder="Pretražite adresu (npr. Ilica 100, Zagreb)..."
                    style={{
                      width: '100%',
                      padding: '9px 12px',
                      border: '1px solid #d1d5db',
                      borderRadius: '6px',
                      fontSize: '14px',
                      boxSizing: 'border-box',
                    }}
                  />
                  {mapSearching && (
                    <span style={{ position: 'absolute', right: '12px', top: '10px', fontSize: '13px', color: '#999' }}>...</span>
                  )}
                  {mapSearchResults.length > 0 && (
                    <div style={{
                      position: 'absolute',
                      top: '100%',
                      left: 0,
                      right: 0,
                      background: '#fff',
                      border: '1px solid #d1d5db',
                      borderRadius: '0 0 6px 6px',
                      boxShadow: '0 4px 12px rgba(0,0,0,0.12)',
                      zIndex: 1000,
                      maxHeight: '200px',
                      overflowY: 'auto',
                    }}>
                      {mapSearchResults.map((r, i) => (
                        <div
                          key={i}
                          onClick={() => handleSearchSelect(r)}
                          style={{
                            padding: '8px 12px',
                            cursor: 'pointer',
                            fontSize: '13px',
                            borderBottom: i < mapSearchResults.length - 1 ? '1px solid #f3f4f6' : 'none',
                            color: '#374151',
                          }}
                          onMouseEnter={e => e.currentTarget.style.background = '#f3f4f6'}
                          onMouseLeave={e => e.currentTarget.style.background = '#fff'}
                        >
                          {r.display_name}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {searchAnchor && (
                  <div
                    style={{
                      marginBottom: '10px',
                      padding: '10px 12px',
                      background: '#f0f9ff',
                      border: '1px solid #bae6fd',
                      borderRadius: '8px',
                      fontSize: '13px',
                      color: '#0c4a6e',
                    }}
                  >
                    <div style={{ fontWeight: 600, marginBottom: '6px' }}>Odabir lokacije</div>
                    <p style={{ margin: '0 0 8px', lineHeight: 1.45 }}>
                      Nakon adrese možete odabrati građevinu u radijusu 200 m, kliknuti drugu točku na karti ili
                      potvrditi samo geokodiranu adresu.
                    </p>
                    {buildingsLoading && <div style={{ color: '#0369a1' }}>Učitavam građevine…</div>}
                    {buildingsFetchHint && (
                      <div
                        style={{
                          color: '#b45309',
                          background: '#fffbeb',
                          border: '1px solid #fcd34d',
                          borderRadius: '6px',
                          padding: '8px',
                          marginBottom: '8px',
                          fontSize: '12px',
                        }}
                      >
                        {buildingsFetchHint}
                      </div>
                    )}
                    {!buildingsLoading && nearbyBuildings.length === 0 && (
                      <div style={{ color: '#64748b', marginBottom: '8px' }}>
                        Nema građevina iz baze u radijusu 200 m — koristite točku na karti ili potvrdite adresu.
                      </div>
                    )}
                    {!buildingsLoading && nearbyBuildings.length > 0 && (
                      <ul
                        style={{
                          margin: '0 0 8px',
                          paddingLeft: '18px',
                          maxHeight: '160px',
                          overflowY: 'auto',
                        }}
                      >
                        {nearbyBuildings.map((b) => {
                          const bid = b.id1 ?? b.Id1;
                          const dist = b.distanceMeters ?? b.DistanceMeters ?? 0;
                          const nm = b.name ?? b.Name;
                          const fc = b.fclass ?? b.Fclass;
                          const tp = b.type ?? b.Type;
                          return (
                          <li key={bid} style={{ marginBottom: '6px' }}>
                            <button
                              type="button"
                              onClick={() => selectNearbyBuilding(b)}
                              style={{
                                background: selectedBuildingId1 === bid ? '#dbeafe' : '#fff',
                                border: '1px solid #cbd5e1',
                                borderRadius: '6px',
                                padding: '6px 10px',
                                fontSize: '12px',
                                cursor: 'pointer',
                                textAlign: 'left',
                                width: '100%',
                              }}
                            >
                              <strong>{nm || fc || 'Građevina'}</strong>
                              {tp ? ` · ${tp}` : ''}
                              <span style={{ color: '#64748b' }}>
                                {' '}
                                (~{Math.round(dist)} m)
                              </span>
                            </button>
                          </li>
                          );
                        })}
                      </ul>
                    )}
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={useAddressPointOnly}
                      style={{ fontSize: '12px', padding: '6px 12px' }}
                    >
                      Samo adresa (geokod)
                    </button>
                  </div>
                )}

                {/* Map */}
                <div style={{
                  width: '100%',
                  height: '420px',
                  borderRadius: '8px',
                  overflow: 'hidden',
                  border: formData.latitude ? '2px solid #16a34a' : '2px solid #d1d5db',
                  position: 'relative',
                  transition: 'border-color 0.2s',
                }}>
                  <Map
                    ref={mapRef}
                    initialViewState={{
                      latitude: formData.latitude ? Number(formData.latitude) : 45.815,
                      longitude: formData.longitude ? Number(formData.longitude) : 15.9819,
                      zoom: formData.latitude ? 16 : 12,
                    }}
                    style={{ width: '100%', height: '100%' }}
                    mapStyle="https://basemaps.cartocdn.com/gl/positron-gl-style/style.json"
                    onClick={(e) => {
                      const lat = e.lngLat.lat;
                      const lon = e.lngLat.lng;
                      setSelectedBuildingId1(null);
                      handleChange('latitude', lat.toFixed(6));
                      handleChange('longitude', lon.toFixed(6));
                      fetchNearbyBuildings(lat, lon);
                    }}
                    cursor="crosshair"
                  >
                    <NavigationControl position="top-right" />

                    {searchAnchor && (
                      <Source id="mp-near-radius" type="geojson" data={radius200GeoJson}>
                        <Layer
                          id="mp-near-radius-line"
                          type="line"
                          paint={{
                            'line-color': '#2563eb',
                            'line-width': 2,
                            'line-dasharray': [2, 2],
                            'line-opacity': 0.85,
                          }}
                        />
                      </Source>
                    )}

                    {buildingsGeoJson.features.length > 0 && (
                      <Source id="mp-near-buildings" type="geojson" data={buildingsGeoJson}>
                        <Layer
                          id="mp-near-buildings-fill"
                          type="fill"
                          paint={{
                            'fill-color': [
                              'case',
                              ['get', 'sel'],
                              '#2563eb',
                              '#64748b',
                            ],
                            'fill-opacity': [
                              'case',
                              ['get', 'sel'],
                              0.38,
                              0.22,
                            ],
                          }}
                        />
                        <Layer
                          id="mp-near-buildings-outline"
                          type="line"
                          paint={{
                            'line-color': '#334155',
                            'line-width': 1,
                            'line-opacity': 0.7,
                          }}
                        />
                      </Source>
                    )}

                    {prices.filter(p => p.id !== editingId).map(p => (
                      <Marker key={`existing-${p.id}`} latitude={p.latitude} longitude={p.longitude} anchor="center">
                        <div style={{
                          width: '7px',
                          height: '7px',
                          borderRadius: '50%',
                          background: '#94a3b8',
                          border: '1px solid #fff',
                          opacity: 0.6,
                        }} />
                      </Marker>
                    ))}

                    {formData.latitude && formData.longitude && (
                      <Marker
                        latitude={Number(formData.latitude)}
                        longitude={Number(formData.longitude)}
                        anchor="bottom"
                      >
                        <div style={{
                          width: '28px',
                          height: '28px',
                          background: '#e74c3c',
                          borderRadius: '50% 50% 50% 0',
                          transform: 'rotate(-45deg)',
                          border: '3px solid #fff',
                          boxShadow: '0 2px 8px rgba(0,0,0,0.35)',
                        }} />
                      </Marker>
                    )}
                  </Map>

                  {!formData.latitude && (
                    <div style={{
                      position: 'absolute',
                      top: '50%',
                      left: '50%',
                      transform: 'translate(-50%, -50%)',
                      background: 'rgba(0,0,0,0.6)',
                      color: '#fff',
                      padding: '10px 20px',
                      borderRadius: '8px',
                      fontSize: '14px',
                      fontWeight: 500,
                      pointerEvents: 'none',
                      textAlign: 'center',
                      maxWidth: '280px',
                    }}>
                      Kliknite na kartu za točku ili odaberite adresu / građevinu iznad
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="form-actions">
              <button type="submit" className="btn btn-primary">
                {editingId ? 'Spremi' : 'Dodaj'}
              </button>
              <button type="button" className="btn btn-secondary" onClick={handleCancel}>
                Odustani
              </button>
            </div>
          </form>
        </div>
      )}

      {loading ? (
        <div className="loading">Učitavanje...</div>
      ) : prices.length === 0 ? (
        <div className="empty-state">
          <p>Nema unesenih cijena. Kliknite "Dodaj cijenu" za unos.</p>
        </div>
      ) : (
        <>
          {/* ── Stats bar ── */}
          <div className="mpm-stats-bar">
            <div className="mpm-stat">
              <span className="mpm-stat-label">Prikazano</span>
              <span className="mpm-stat-value">{filtered.length}</span>
            </div>
            {stats.avgPpm != null && (
              <div className="mpm-stat">
                <span className="mpm-stat-label">Prosj. €/m²</span>
                <span className="mpm-stat-value">{stats.avgPpm.toLocaleString('hr-HR')}</span>
              </div>
            )}
            {stats.minPpm != null && (
              <div className="mpm-stat">
                <span className="mpm-stat-label">Min €/m²</span>
                <span className={`mpm-stat-value${stats.minPpm < 800 ? ' mpm-stat-value--warn' : ''}`}>
                  {stats.minPpm.toLocaleString('hr-HR')}
                </span>
              </div>
            )}
            {stats.suspicious > 0 && (
              <div className="mpm-stat mpm-stat--alert">
                <span>⚠ {stats.suspicious} podozrivih unosa (&lt; 800 €/m²)</span>
                <button className="mpm-stat-link" onClick={() => { setFilterMaxPpm('800'); setShowFilters(true); }}>
                  Prikaži samo njih
                </button>
              </div>
            )}
          </div>

          {/* ── Bulk action bar ── */}
          {selectedIds.size > 0 && (
            <div className="mpm-bulk-bar">
              <span className="mpm-bulk-count">{selectedIds.size} odabrano</span>
              <button className="mpm-bulk-delete" onClick={handleBulkDelete} disabled={bulkDeleting}>
                {bulkDeleting ? 'Brišem…' : `🗑 Obriši odabrano (${selectedIds.size})`}
              </button>
              <button className="mpm-bulk-cancel" onClick={() => setSelectedIds(new Set())}>Odustani</button>
            </div>
          )}

          {/* ── Table ── */}
          {filtered.length === 0 ? (
            <div className="mpm-empty-filter">
              <span>Nema unosa koji odgovaraju filterima.</span>
              <button className="mpm-btn-reset" onClick={resetFilters}>Resetiraj filtere</button>
            </div>
          ) : (
            <div className="mpm-table-wrapper">
              <table className="mpm-table">
                <thead>
                  <tr>
                    <th className="mpm-th mpm-th--check">
                      <input type="checkbox" className="mpm-checkbox"
                        checked={allVisibleSelected}
                        onChange={toggleSelectAll}
                        title="Odaberi sve vidljive" />
                    </th>
                    <MpmSortHeader field="propertyType">Tip</MpmSortHeader>
                    <MpmSortHeader field="priceEur">Cijena</MpmSortHeader>
                    <MpmSortHeader field="areaM2">m²</MpmSortHeader>
                    <MpmSortHeader field="pricePerM2">€/m²</MpmSortHeader>
                    <MpmSortHeader field="rooms">Sobe</MpmSortHeader>
                    <MpmSortHeader field="floor">Kat</MpmSortHeader>
                    <MpmSortHeader field="isNewBuild">Gradnja</MpmSortHeader>
                    <MpmSortHeader field="listingDate">Datum</MpmSortHeader>
                    <th className="mpm-th mpm-th--actions">Akcije</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map(p => {
                    const ppm = p.pricePerM2 ?? (p.areaM2 ? Math.round(p.priceEur / p.areaM2) : null);
                    const suspicious = ppm != null && ppm < 800;
                    const isSelected = selectedIds.has(p.id);
                    return (
                      <tr key={p.id}
                        className={`mpm-row${isSelected ? ' mpm-row--selected' : ''}${suspicious ? ' mpm-row--suspicious' : ''}`}
                      >
                        <td className="mpm-td mpm-td--check">
                          <input type="checkbox" className="mpm-checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelect(p.id)} />
                        </td>
                        <td className="mpm-td">
                          <span className={`mpm-type-badge mpm-type--${p.propertyType}`}>
                            {PROPERTY_TYPES.find(t => t.value === p.propertyType)?.label || p.propertyType}
                          </span>
                        </td>
                        <td className="mpm-td mpm-td--num">
                          <strong>{fmtPrice(p.priceEur)}</strong>
                        </td>
                        <td className="mpm-td mpm-td--num">
                          {p.areaM2 != null ? `${p.areaM2} m²` : <span className="mpm-na">—</span>}
                        </td>
                        <td className="mpm-td">
                          {ppm != null ? (
                            <span className={`mpm-ppm-badge ${ppmStyle(ppm)}`}>
                              {suspicious && <span className="mpm-warn-icon" title="Podozrivo niska cijena">⚠</span>}
                              {ppm.toLocaleString('hr-HR')} €/m²
                            </span>
                          ) : <span className="mpm-na">—</span>}
                        </td>
                        <td className="mpm-td mpm-td--num">{p.rooms ?? <span className="mpm-na">—</span>}</td>
                        <td className="mpm-td mpm-td--num">{p.floor ?? <span className="mpm-na">—</span>}</td>
                        <td className="mpm-td">
                          <span className={`mpm-build-badge${p.isNewBuild ? ' mpm-build--new' : ' mpm-build--old'}`}>
                            {p.isNewBuild ? 'Novo' : 'Staro'}
                          </span>
                        </td>
                        <td className="mpm-td mpm-td--date">{fmtDate(p.listingDate)}</td>
                        <td className="mpm-td mpm-td--actions">
                          <div className="mpm-actions">
                            {(p.sourceUrl || p.SourceUrl) && (
                              <a
                                href={p.sourceUrl || p.SourceUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="mpm-link-btn"
                                title="Otvori oglas"
                              >🔗</a>
                            )}
                            <button className="mpm-action-btn mpm-action-btn--edit"
                              onClick={() => handleEdit(p)}>Uredi</button>
                            <button className="mpm-action-btn mpm-action-btn--delete"
                              onClick={() => handleDelete(p.id)}>Obriši</button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default MarketPriceManager;
