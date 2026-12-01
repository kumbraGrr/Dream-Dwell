/**
 * Tablica „Sadržaji u okolici" — jedan redak po nazivu, bez ponavljanja.
 *
 * ŠTO JE BILO KRIVO
 * ─────────────────
 * Nađeno na produkciji (Ilica 100): tablica je imala SEDAM redaka
 * „Kulturna i povijesna mjesta — 81" jedan ispod drugoga, uz „Javni prijevoz"
 * tri puta (48, 33, 1), „Obrazovne ustanove" tri puta i tako dalje.
 *
 * PROVJERENO NA ŽIVOM ODGOVORU `get-points` (Ilica 100), ne pretpostavljeno:
 * kategorija 1 „Kulturna i povijesna mjesta" ima OSAM konfiguracija, od kojih
 * sedam gađa istu tablicu `Culture` i svaka vraća istih 81 točaka:
 *
 *   1 | Kulturna i povijesna mjesta | Koncertna dvorana        | Culture | 81
 *   1 | Kulturna i povijesna mjesta | Muzeji i zbirke          | Culture | 81
 *   1 | Kulturna i povijesna mjesta | Kazališta                | Culture | 81
 *   … (Galerija, Kinematografi, Knjižnica, Centar za kulturu)  | Culture | 81
 *   1 | Kulturna i povijesna mjesta | Kulturno … područje  | POI_fresh   | 37
 *
 * Tablica je crtala redak po GRUPI i imenovala ga `categoryName`, pa je isto
 * ime izašlo sedam puta. React je uz to dobivao duplicirane ključeve.
 *
 * ZAŠTO SE NE ZBRAJA
 * ──────────────────
 * Jer bi zbroj bio neistina. Tih sedam kategorija na Ilici vraćaju po 81
 * sadržaj — i to su ISTE točke, ne različite. Zbroj bi dao 567 kulturnih
 * sadržaja u krugu od par stotina metara, što je očito besmisleno, a izgleda
 * uvjerljivo jer je samo veći broj.
 *
 * Zato se broje RAZLIČITE TOČKE: dvije konfiguracije koje vraćaju isti objekt
 * daju jedan sadržaj, a dvije koje vraćaju različite daju dva. Ispravno je u
 * oba slučaja, pa popravak ne ovisi o tome kako je konfiguracija složena danas.
 *
 * UZROK I POPRAVAK (A8 — prije ovdje je stajalo „NE RJEŠAVA UZROK")
 * ─────────────────────────────────────────────────────────────────
 * Uzrok je bio u BACKEND UPITU: `ConfigurationPointFilter` je višestrukim
 * konfiguracijama puštao isti skup točaka (v. `KONFIGURACIJA-kultura.md`) —
 * popravljeno, potvrđeno na živom odgovoru nakon deploya: Koncertna dvorana
 * 81 → 2. Ovaj modul je time ostao ono što jest: jedini brojač sadržaja koji
 * broji RAZLIČITE točke, pa ništa od onoga što je popravak u konfiguraciji
 * promašio više ne curi kupcu u tablicu.
 */

/**
 * Ime pod kojim se sadržaj prikazuje — KATEGORIJA, ne konfiguracija.
 *
 * Ovo je bilo `userFriendlyName || categoryName`, i to je bila moja greška:
 * `userFriendlyName` je ime KONFIGURACIJE („Koncertna dvorana"), a
 * `categoryName` ime KATEGORIJE („Kulturna i povijesna mjesta"). Sa
 * `userFriendlyName` bi tablica umjesto sedam istih redaka dobila sedam
 * RAZLIČITIH, svaki s istih 81 sadržaja — dakle gore nego prije.
 *
 * Kategorija je i ono čime barata tablica ocjena, pa dva popisa sada govore
 * istim rječnikom. Pojedinačne konfiguracije i dalje stoje u legendi karte,
 * gdje i pripadaju: ondje je pitanje „što je ova boja", a ne „koliko čega ima".
 */
function displayName(group) {
  return group?.categoryName || group?.userFriendlyName || group?.tableName || '—';
}

/**
 * Identitet točke — koordinate iz geometrije.
 *
 * Koordinate su jedino što sigurno postoji na svakoj točki (`columnValues` zna
 * izostati, `id` nije zajamčen). Zaokružuju se na cijeli metar: iste točke iz
 * dvije konfiguracije stižu istim putem i imaju identične koordinate, a
 * zaokruživanje čuva od razlike u zadnjoj decimali.
 *
 * Bez upotrebljive geometrije točka dobiva vlastiti ključ (indeks) — radije
 * dvaput brojana točka bez koordinata nego tiho izgubljena.
 */
function pointKey(point, fallbackIndex) {
  const c = point?.geometry?.coordinates ?? point?.Geometry?.coordinates;
  if (!Array.isArray(c) || c.length < 2) return `#${fallbackIndex}`;
  const [x, y] = c;
  if (!Number.isFinite(Number(x)) || !Number.isFinite(Number(y))) return `#${fallbackIndex}`;
  return `${Math.round(Number(x))}|${Math.round(Number(y))}`;
}

/**
 * Grupe iz `get-points` → redci tablice, po jedan po nazivu.
 *
 * @param {Array} groups grupe iz `get-points`
 * @returns {Array<{name: string, count: number, groupCount: number}>}
 *          `groupCount` je koliko je konfiguracija sažeto u redak — korisno
 *          operateru pri traženju uzroka, ne prikazuje se kupcu.
 */
export function summarizePointGroups(groups) {
  const byName = new Map();

  (groups || []).forEach((g) => {
    const name = displayName(g);
    const entry = byName.get(name) || { name, keys: new Set(), groupCount: 0 };
    entry.groupCount += 1;
    (g?.pointGenericModel || []).forEach((p, i) => entry.keys.add(pointKey(p, `${name}:${entry.groupCount}:${i}`)));
    byName.set(name, entry);
  });

  return [...byName.values()]
    .map((e) => ({ name: e.name, count: e.keys.size, groupCount: e.groupCount }))
    .filter((r) => r.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/**
 * Brojanje sadržaja iz KANTI KATEGORIJA (put izvještaja) — A6.
 *
 * Do sada je tekst (stručni komentar, SWOT) brojke uzimao iz
 * `categoryEntries[].count`, koji broji SVAKI redak iz SVAKE konfiguracije:
 * ista točka iz dvije konfiguracije brojala se dvaput (obrazovanje 42 u
 * komentaru naspram 37 u tablici), a `.find()` je za „obrazovne" uzimao PRVU
 * od više kategorija i predstavljao je kao sve. Ovo je jedini brojač: isto
 * načelo različitih točaka kao `summarizePointGroups`, ali nad stavkama
 * kanti kategorija, gdje je koordinata već WGS84 (`reprojectedX/Y`).
 *
 * Isti brojač hrani i SWOT dokaz (A1), pa tablica sadržaja, ocjena i tekst
 * o istoj adresi ne mogu više govoriti različite brojke.
 *
 * @param {Array} categoryEntries kantice kategorija (`{category, items}`)
 * @returns {Array<{category: string, count: number,
 *                  minDistanceM: number|null, avgDistanceM: number|null}>}
 *          udaljenosti su u METRIMA, medijan 5 najbližih (isti oblik koji je
 *          prije nosio `amenitiesByCategory`).
 * @param {(item: object) => boolean} [include] ograničenje na podskup (npr.
 *          stavke unutar izokrone od 15 min) — isti brojač, ne druga kopija.
 */
export function summarizeCategoryEntries(categoryEntries, include = null) {
  const out = [];
  for (const entry of categoryEntries || []) {
    const seen = new Set();
    let count = 0;
    const distances = [];
    let i = 0;
    for (const item of entry?.items || []) {
      if (include && !include(item)) continue;
      const x = Number(item?.reprojectedX);
      const y = Number(item?.reprojectedY);
      /* Identitet = zaokružene koordinate, ali NA MJERU: ovdje su stupnjevi
         (WGS84), pa cijeli broj znači ~100 km i sažme bi SVE točke u jednu
         (uhvatio test: 5 različitih sadržaja → „1"). Pet decimala je ~1 m —
         ista preciznost koju `pointKey` ima nad HTRS96 metrima. */
      const key = Number.isFinite(x) && Number.isFinite(y)
        ? `${x.toFixed(5)}|${y.toFixed(5)}`
        : `#${entry?.category ?? '—'}:${i}`;
      i += 1;
      if (seen.has(key)) continue;
      seen.add(key);
      count += 1;
      const d = item?.distance;
      if (typeof d === 'number' && d > 0) distances.push(d);
    }
    const sorted = [...distances].sort((a, b) => a - b);
    const minDistanceM = sorted.length > 0 ? Math.round(sorted[0] * 1000) : null;
    const avgDistanceM = (() => {
      if (sorted.length === 0) return null;
      const nearest5 = sorted.slice(0, 5);
      const mid = Math.floor(nearest5.length / 2);
      const median = nearest5.length % 2 === 0
        ? (nearest5[mid - 1] + nearest5[mid]) / 2
        : nearest5[mid];
      return Math.round(median * 1000);
    })();
    out.push({ category: entry?.category ?? '—', count, minDistanceM, avgDistanceM });
  }
  return out;
}
