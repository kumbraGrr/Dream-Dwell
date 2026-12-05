/**
 * Izvještaj — katalog podnaslova (canonical).
 *
 * Ovdje je JEDINI popis ključeva sekcija izvještaja. Manager (tab "Izvještaj")
 * pokazuje checkboxe iz ovog kataloga, backend (ReportSectionSettings) sprema
 * samo override (nema retka = enabled), a DOCX/PDF generatori gate-aju blokove
 * po ključu.
 *
 * Ključevi su STABILNI — mijenjaj samo labele/opise. Nepoznat ključ u bazi je
 * bezopasan (generatori ga ignoriraju).
 */

import API_BASE_URL from './api';

export const REPORT_SECTION_GROUPS = [
  {
    id: 'intro',
    label: 'Uvod',
    sections: [
      { key: 'ai_insight', label: 'AI tumačenje (uvodni sažetak)' },
    ],
  },
  {
    id: 's1',
    label: '1. Dostupnost lokacije',
    sections: [
      { key: 'map_overview', label: 'Karta i pregled lokacije' },
      { key: 'iso_maps', label: 'Izohrone — prostor pješice i autom (5/10/15 min)' },
      { key: 'polygon_coverage', label: 'Pokrivenost poligonima po konfiguracijama' },
      { key: 'objects_in_reach', label: 'Važni objekti u dosegu' },
      { key: 'education', label: 'Obrazovne institucije' },
      { key: 'parks_greenery', label: 'Parkovi i zelenilo' },
      { key: 'solar', label: 'Osunčanost' },
      // Odvojen od `solar` namjerno: osunčanost su brojke (sati po mjesecima),
      // a ovo je interaktivni 3D prikaz okoline sa sjenama. Kupac može dobiti
      // brojke bez prikaza, ili prikaz bez brojki — to su dvije stavke ponude.
      { key: 'map_3d', label: '3D karta okoline sa sjenama' },
      { key: 'zones_membership', label: 'Teritorijalna pripadnost i zone' },
      { key: 'noise', label: 'Buka (SKB tabela)' },
      { key: 'crime', label: 'Indeks kriminala' },
      { key: 'earthquake', label: 'Potresna aktivnost' },
      { key: 'env_risks', label: 'Okolišni rizici (iz ocjena kategorija)' },
      { key: 'spatial_notes', label: 'Napomene iz prostornih podataka' },
      { key: 'info_layers', label: 'Informativni slojevi (kontekst)' },
      { key: 'planned_projects', label: 'Prostorni planovi i budući zahvati' },
    ],
  },
  {
    id: 's2',
    label: '2. Prometna povezanost',
    sections: [
      { key: 'public_transport', label: 'Javni prijevoz u različito doba dana' },
      { key: 'traffic_forecasts', label: 'Prometne prognoze za automobil' },
      { key: 'commute_jobs', label: 'Put do posla (javne rute)' },
    ],
  },
  {
    id: 's3',
    label: '3. Tržišni kontekst',
    sections: [
      { key: 'market_prices', label: 'Cijene nekretnina (€/m²)' },
      { key: 'center_distance', label: 'Udaljenost do centra grada' },
    ],
  },
  {
    id: 's4',
    label: '4. Zaključak i opći dojam',
    sections: [
      { key: 'category_scores', label: 'Ocjene po kategorijama i tumačenje' },
      { key: 'impression', label: 'Opći dojam lokacije' },
      { key: 'wider_context', label: 'Pozicija u širem kontekstu' },
      { key: 'practice_meaning', label: 'Što to znači u praksi' },
      { key: 'walkability_15min', label: '15-minutna četvrt — esencijali pješice' },
      { key: 'lifestyle_profile', label: 'Najbolji profil korisnika' },
      { key: 'swot', label: 'SWOT — sažetak lokacije' },
      { key: 'who_is_it_for', label: 'Za koga (ne)je ova lokacija' },
      { key: 'location_comparison', label: 'Usporedba lokacija (A/B/C)' },
      { key: 'expert_comment', label: 'Stručni komentar' },
      { key: 'context_comparison', label: 'Usporedba (kontekst)' },
    ],
  },
  {
    id: 's5',
    label: '5. Izvori podataka',
    sections: [
      { key: 'sources', label: 'Izvori podataka i obvezatnost izvješća' },
    ],
  },
];

/** Flat map key → { key, label, group } */
export const REPORT_SECTION_CATALOG = Object.fromEntries(
  REPORT_SECTION_GROUPS.flatMap((g) =>
    g.sections.map((s) => [s.key, { ...s, group: g.label }])
  )
);

function authHeaders() {
  const k = typeof window !== 'undefined' ? window.keycloak : null;
  return {
    'Content-Type': 'application/json',
    ...(k?.token ? { Authorization: `Bearer ${k.token}` } : {}),
  };
}

let _cache = null;
let _inFlight = null;

/** Invalidate nakon prijave/odjave ili nakon spremanja iz Managera. */
export function invalidateReportSectionsCache() {
  _cache = null;
  _inFlight = null;
}

/**
 * Override retci iz baze: [{sectionKey, isEnabled}]. Null kad backend nije
 * dostupan (tada se koriste defaulti — sve uključeno).
 */
export async function fetchReportSectionOverrides() {
  if (_cache !== null) return _cache;
  if (_inFlight) return _inFlight;
  const p = fetch(`${API_BASE_URL}/ReportSections`, { headers: authHeaders() })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then((data) => {
      const rows = Array.isArray(data) ? data : null;
      // GET koji je krenuo PRIJE spremanja ne smije pregaziti `_cache` koji je
      // save već postavio — zato se rezultat piše samo dok je ovaj promise
      // još trenutni let.
      if (_inFlight === p) {
        _cache = rows;
        _inFlight = null;
      }
      return rows;
    });
  _inFlight = p;
  return p;
}

/**
 * Spremi kompletan popis overridea (sve sekcije iz kataloga).
 * Vraća true/false ovisno o uspjehu.
 */
export async function saveReportSectionOverrides(toggleMap) {
  const sections = Object.keys(toggleMap).map((key) => ({
    sectionKey: key,
    isEnabled: toggleMap[key] !== false,
  }));
  try {
    const res = await fetch(`${API_BASE_URL}/ReportSections`, {
      method: 'PUT',
      headers: authHeaders(),
      body: JSON.stringify(sections),
    });
    if (!res.ok) return false;
    let rows = null;
    try { rows = await res.json(); } catch { /* odgovor bez tijela */ }

    // Save pobjeđuje nad GET-om koji je možda još u letu: ukida ga i postavlja
    // svježi keš iz odgovora.
    _inFlight = null;

    // Odgovor koji NIJE polje mora obrisati keš, ne ostaviti stari.
    //
    // Ranije se `_cache` samo preskakao, pa je nakon spremanja ostajala
    // konfiguracija od PRIJE spremanja — i svaki DOCX/PDF generiran do
    // odjave sadržavao je sekciju koju je operater upravo ugasio. Backend je
    // vraćao omotani ActionResult umjesto polja (popravljeno u
    // ReportSectionsController), ali greška je bila tiha upravo zato što je
    // ovdje neispravan oblik značio „zadrži staro". Sada znači „ne znam više
    // ništa" — sljedeći čitatelj pita bazu.
    _cache = Array.isArray(rows) ? rows : null;
    return true;
  } catch {
    return false;
  }
}

/**
 * Set onemogućenih ključeva za generatore (reportContext). Ne mijenja se dok
 * se ne pozove invalidate — generacija jednog izvještaja čita jednom.
 */
export async function getDisabledReportSectionKeys() {
  const overrides = await fetchReportSectionOverrides();
  if (!overrides) return new Set();
  const disabled = new Set();
  overrides.forEach((o) => {
    if (o?.sectionKey && o.isEnabled === false) disabled.add(o.sectionKey);
  });
  return disabled;
}
