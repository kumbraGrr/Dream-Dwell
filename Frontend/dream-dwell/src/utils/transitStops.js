/**
 * Najbliža stajališta javnog prijevoza iz već dohvaćenih POI grupa.
 *
 * ZAŠTO OVDJE, A NE NA SERVERU
 * ────────────────────────────
 * Stajališta već stižu kroz `get-points` kao obična kategorija sa semantičkom
 * oznakom `transport`. Novi endpoint bi značio drugi upit nad istom tablicom i
 * time drugu listu stajališta na dva ekrana o istoj adresi. Ovdje se ista lista
 * samo presloži — pa razlike nema jer izvora nema dva.
 *
 * ZAŠTO SEMANTIČKA OZNAKA, A NE NAZIV
 * ───────────────────────────────────
 * Prepoznavanje po hrvatskom nazivu kategorije („Stajališta ZET-a") radi dok
 * netko kategoriju ne preimenuje u konfiguraciji — a onda javni prijevoz tiho
 * nestane s kupčeve stranice, dok sve ostalo i dalje izgleda ispravno.
 * `categoryEntryLooksTransport` prvo gleda oznaku, a na naziv pada tek kad
 * oznake uopće nema (stare konfiguracije).
 *
 * BRZINA HODA JE PREPISANA, NE ODABRANA
 * ─────────────────────────────────────
 * `ConfigController.GetClosestServices` računa `distM / 80.0` minuta (80 m/min,
 * zračno, bez faktora obilaska). Ista adresa u prodanom izvještaju i na
 * `/analiza` mora dati istu brojku minuta, pa se ovdje ne bira „bolja"
 * pretpostavka nego preslikava postojeća.
 */

import { categoryEntryLooksTransport } from './categoryKeywordMatch';
import { getCategoryDisplayName, getCategoryEntryDisplayLabel } from './categoryLabel';
import { pointGeometryToWgs84 } from './htrs96';
import { distanceMeters } from './solarMath';

/** Metara po minuti hoda — ista pretpostavka kao `GetClosestServices` na serveru. */
export const WALK_METERS_PER_MINUTE = 80;

/** Stupci koji nose ime stajališta; redoslijed je prioritet. */
const NAME_COLUMN_HINTS = ['naziv', 'name', 'ime', 'stajal', 'stop', 'station', 'stanic'];

/** Vrijednosti koje izgledaju kao ime, a nisu (ostaci geometrije, čisti brojevi). */
const NOT_A_NAME = /^(polygon|multipolygon|linestring|point|geometrycollection|—|-)$/i;

/**
 * Ime stajališta bez oznake perona ili smjera.
 *
 * ZET imenuje perone kao „Britanski trg - ulaz linija 103". Sve do prvog ` - `
 * je stajalište; ostatak je koji peron. Razdjelnik je razmak-crtica-razmak, ne
 * gola crtica — inače bi „Črnomerec-Ilica" izgubio pola imena.
 */
export function stopBaseName(name) {
  const s = String(name || '').trim();
  const idx = s.indexOf(' - ');
  return idx > 0 ? s.slice(0, idx).trim() : s;
}

function fold(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[čć]/g, 'c')
    .replace(/[đ]/g, 'd')
    .replace(/[ž]/g, 'z')
    .replace(/[š]/g, 's');
}

function usableValue(v) {
  const s = v == null ? '' : String(v).trim();
  if (s === '' || NOT_A_NAME.test(s)) return null;
  // Čisti broj je gotovo uvijek šifra retka, a ne ime stajališta.
  if (/^-?\d+([.,]\d+)?$/.test(s)) return null;
  return s;
}

/**
 * Ime stajališta iz para `group.columnNames` × `point.columnValues`.
 *
 * Nazivi stupaca stoje na GRUPI (backend ih šalje kao `ColumnDisplayNames`), a
 * vrijednosti na TOČKI — zato `getConfigurableColumnPairs` ovdje ne pomaže: on
 * očekuje oboje na istom objektu.
 *
 * `{ strict: true }` ISKLJUČUJE rezervni put „prva upotrebljiva vrijednost".
 * Rezervni put je pisan za STAJALIŠTA (gdje je prvi stupac gotovo uvijek ime);
 * na proizvoljnom POI sloju on kao ime može vratiti vrstu objekta, oznaku ili
 * „da" — a oblačić to ispisuje kao PODEBLJANI NASLOV. Krivo ime je gore od
 * nikakvog: prikaz bez imena ionako ispravno pokazuje samo kategoriju. Kupčeva
 * karta zato zove striktno; tko sloju treba ime, neka mu stupac dobije
 * imenski naziv (Manager) ili neka se naziv doda u `NAME_COLUMN_HINTS` —
 * konfiguracija rješava sve gradove, grana u kodu jedan.
 */
export function stopNameFrom(group, point, { strict = false } = {}) {
  const labels = group?.columnNames ?? group?.ColumnNames ?? [];
  const values = point?.columnValues ?? point?.ColumnValues ?? [];
  const n = Math.min(labels.length, values.length);

  for (const hint of NAME_COLUMN_HINTS) {
    for (let i = 0; i < n; i++) {
      if (!fold(labels[i]).includes(hint)) continue;
      const v = usableValue(values[i]);
      if (v) return v;
    }
  }
  // Rezervni put — SAMO u nestriktnom načinu (v. opis funkcije): za stajališta
  // je bezopasan, za proizvoljan POI sloj bi kao ime ponudio prvi stupac
  // (vrstu, oznaku, „da") i oblačić bi ga ispisao kao naslov.
  if (strict) return null;
  for (let i = 0; i < n; i++) {
    const v = usableValue(values[i]);
    if (v) return v;
  }
  return null;
}

/**
 * Grupa iz `get-points` → oblik koji očekuje `categoryEntryLooksTransport`.
 *
 * ZAŠTO PRIJEVOD, A NE IZMJENA ZAJEDNIČKE FUNKCIJE
 * ───────────────────────────────────────────────
 * `categoryEntryLooksTransport` traži `{ category, items }` — oblik internog
 * izvještaja. Grupe iz `get-points` nose `categoryName` / `userFriendlyName` /
 * `pointGenericModel`. Bez ovog prijevoda rezervni put („nema semantičkih
 * oznaka, gledaj naziv") NIKAD ne bi našao ime: `getCategoryEntryDisplayLabel`
 * bi vratio „—" i stara konfiguracija bez oznaka tiho bi ostala bez javnog
 * prijevoza — dok bi sve ostalo na ekranu izgledalo ispravno.
 *
 * Širenje same zajedničke funkcije bilo bi zavodljivo, ali ona hrani i PDF i
 * DOCX i snimku izvještaja; promjena ondje mijenja ono što piše u već prodanim
 * dokumentima. Prijevod je ovdje, gdje razlika i nastaje.
 */
function groupAsCategoryEntry(group) {
  const label = getCategoryDisplayName(group);
  return {
    categoryId: group?.categoryId,
    category: label && label !== '—' ? label : '',
    items: [],
  };
}

/** Skup `categoryId`-jeva koji su javni prijevoz — karta po njemu boja točke. */
export function transitCategoryIdSet(pointGroups, categoryMetaById = null) {
  const out = new Set();
  for (const g of pointGroups || []) {
    if (g?.categoryId == null) continue;
    if (categoryEntryLooksTransport(groupAsCategoryEntry(g), categoryMetaById)) out.add(g.categoryId);
  }
  return out;
}

/**
 * Najbliža stajališta iz VEĆ razriješenih redaka.
 *
 * Jezgra izbora: poredak, sažimanje smjerova i rezanje na `limit`. Odvojena je
 * od dohvata oblika jer stajališta dolaze DVAMA putevima — kupčeve grupe iz
 * `get-points` i interne kante kategorija — a razlika smije biti samo u tome
 * kako se dođe do retka, nikad u tome koji redak pobijedi.
 *
 * @param {Array<{name:string|null, kind:string, lat:number, lon:number}>} rows
 * @param {{lat:number, lon:number}|null} location
 * @param {number} limit
 */
function pickNearestStops(rows, location, limit) {
  if (!location || location.lat == null || location.lon == null) return [];

  const measured = rows.map((r) => {
    const d = distanceMeters(location.lat, location.lon, r.lat, r.lon);
    return {
      ...r,
      distanceMeters: d,
      walkingMinutes: Math.round(d / WALK_METERS_PER_MINUTE),
    };
  });

  measured.sort((a, b) => a.distanceMeters - b.distanceMeters);

  /* Isto stajalište zna doći VIŠE puta: smjer A i smjer B su dva retka, a ZET
     uz to imenuje pojedine perone i ulaze zasebno. Na Ilici 100 je to dalo šest
     redaka istog stajališta:

       Britanski trg - jug
       Britanski trg - sjever
       Britanski trg - ulaz linija 101 i 138
       Britanski trg - izlaz za linije 101,102,103,105 i 138
       Britanski trg - ulaz linija 102 i 105
       Britanski trg - ulaz linija 103

     Prva verzija je uspoređivala CIJELO ime, pa nijedan par nije bio jednak i
     sažimanje nije uhvatilo ništa. Kupcu je to jedno stajalište — šest redaka
     čita kao grešku u podacima, a ne kao šest perona.

     Zato se uspoređuje ime do prvog razdjelnika (` - `), a ostatak se pamti kao
     napomena: kupac i dalje vidi da postoji više ulaza, samo u jednom retku. */
  const seen = new Map();
  const unique = [];
  for (const r of measured) {
    const key = r.name ? `${fold(stopBaseName(r.name))}|${r.kind}` : null;
    if (key && seen.has(key)) {
      /* Peron koji je otpao nije nestao — pribraja se retku koji je ostao, pa
         „Britanski trg" nosi „6 perona/smjerova" umjesto da pet redaka tiho
         ispari. Tiho brisanje bi značilo da tablica tvrdi manje nego što na
         terenu postoji. */
      const kept = seen.get(key);
      kept.platformCount = (kept.platformCount || 1) + 1;
      continue;
    }
    /* U `seen` ide KOPIJA koja stvarno ide u tablicu, ne izvorni redak — inače
       `platformCount` naraste na objektu koji nitko ne prikazuje. Uhvatio test,
       ne pregled. */
    // Ime se skraćuje TEK OVDJE: mjerenje i poredak idu nad izvornim retkom.
    const row = r.name ? { ...r, name: stopBaseName(r.name), fullName: r.name } : { ...r };
    if (key) seen.set(key, row);
    unique.push(row);
    if (unique.length >= limit) break;
  }
  return unique;
}

/**
 * Najbliža stajališta iz grupa `get-points` (kupčev put).
 *
 * @param {Array} pointGroups grupe iz `get-points`
 * @param {object|null} categoryMetaById meta iz `categoryMetaFromGroups`
 * @param {{lat:number, lon:number}|null} location analizirana lokacija
 * @param {number} limit koliko ih najviše vratiti
 * @returns {Array<{name:string|null, kind:string, distanceMeters:number,
 *                  walkingMinutes:number, lat:number, lon:number}>}
 */
export function selectTransitStops(pointGroups, categoryMetaById, location, limit = 8) {
  const rows = [];
  for (const g of pointGroups || []) {
    if (!categoryEntryLooksTransport(groupAsCategoryEntry(g), categoryMetaById)) continue;
    const kindName = getCategoryDisplayName(g);
    for (const p of g?.pointGenericModel || []) {
      const c = pointGeometryToWgs84(p?.geometry);
      // Stajalište bez upotrebljive geometrije se preskače: bez koordinate nema
      // ni udaljenosti, a redak „—" u tablici udaljenosti ne govori ništa.
      if (!c) continue;
      rows.push({
        name: stopNameFrom(g, p),
        kind: kindName && kindName !== '—' ? kindName : 'Stajalište',
        lat: c.lat,
        lon: c.lon,
      });
    }
  }
  return pickNearestStops(rows, location, limit);
}

/**
 * Najbliža stajališta iz KANTI KATEGORIJA — put kojim ide model izvještaja.
 *
 * ZAŠTO POSTOJI DRUGI ULAZ
 * ────────────────────────
 * `buildShareReportSnapshot` ne vidi sirove grupe `get-points`; vidi
 * `categoryEntries`, gdje je svaka stavka već poravnata na `reprojectedX/Y`
 * (WGS84) i nosi vlastite `columnValues`. Time isti izračun hrani i prodani
 * dokument i kupčevu stranicu iz JEDNOG mjesta — snimke — umjesto da svaki
 * ekran računa svoje.
 *
 * Ovdje se NE reprojicira: koordinate su već WGS84. Ponovna reprojekcija je
 * upravo greška koja je jednom poslala točke na ekvator.
 */
export function selectTransitStopsFromEntries(categoryEntries, categoryMetaById, location, limit = 8) {
  const rows = [];
  for (const entry of categoryEntries || []) {
    if (!categoryEntryLooksTransport(entry, categoryMetaById)) continue;
    const kindName = getCategoryEntryDisplayLabel(entry);
    for (const item of entry?.items || []) {
      const lat = item?.reprojectedY;
      const lon = item?.reprojectedX;
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      rows.push({
        // Stavka nosi i imena stupaca i vrijednosti, pa je „grupa" ona sama.
        name: stopNameFrom(item, item),
        kind: kindName && kindName !== '—' ? kindName : 'Stajalište',
        lat,
        lon,
      });
    }
  }
  return pickNearestStops(rows, location, limit);
}
