import proj4 from 'proj4';

/**
 * HTRS96 / Croatia TM (EPSG:3765) → WGS84.
 *
 * ZAŠTO JE OVO IZDVOJENO
 * ──────────────────────
 * Definicija projekcije je dosad postojala kao lokalna konstanta u
 * `SearchBox.js`. Kupčeva stranica treba istu pretvorbu, a druga kopija
 * niza s `+lon_0=16.5 +k=0.9999 +x_0=500000` je poziv na katastrofu: tipfeler
 * u jednoj znamenki pomakne SVE točke za stotine metara, ništa ne pukne, a
 * ocjena lokacije tiho postane netočna.
 *
 * Sva hrvatska geometrija u PostGIS-u je SRID 3765 (vidi AGENTS.md §2.5), pa
 * svaka točka koja dolazi s backenda prolazi kroz ovo.
 */

/** Proj4 definicija HTRS96 / Croatia TM. Jedina u projektu. */
export const HTRS96 =
  '+proj=tmerc +lat_0=0 +lon_0=16.5 +k=0.9999 +x_0=500000 +y_0=0 ' +
  '+ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs';

/**
 * [x, y] u HTRS96 → `{ lat, lon }` u WGS84.
 *
 * @returns {{lat: number, lon: number} | null} null za neispravan ulaz —
 *          jedna loša točka ne smije srušiti cijelu analizu.
 */
export function htrs96ToWgs84(x, y) {
  // `Number(null)` je 0, a 0 JEST konačan broj — pa bi točka bez koordinate
  // tiho pala na ishodište projekcije (Gvinejski zaljev, ali u Hrvatskoj bi
  // ispalo negdje kraj Slovenije). Ista zamka je već jednom pustila izmišljen
  // verdikt u izvještaj; zato izričita provjera prije pretvorbe.
  if (x === null || x === undefined || x === '') return null;
  if (y === null || y === undefined || y === '') return null;

  const nx = Number(x);
  const ny = Number(y);
  if (!Number.isFinite(nx) || !Number.isFinite(ny)) return null;

  try {
    // proj4 vraća [lon, lat] — obrnuto od uobičajenog govornog reda, pa je
    // zamjena mjesta najčešća greška pri korištenju.
    const [lon, lat] = proj4(HTRS96, 'EPSG:4326', [nx, ny]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return { lat, lon };
  } catch {
    return null;
  }
}

/**
 * GeoJSON Point koji stiže s backenda → `{ lat, lon }`.
 *
 * Geometrija se serijalizira kroz `GeoJsonConverterFactory`, pa dolazi kao
 * `{ type: 'Point', coordinates: [x, y] }` u SRID 3765.
 */
export function pointGeometryToWgs84(geometry) {
  const c = geometry?.coordinates;
  if (!Array.isArray(c) || c.length < 2) return null;
  return htrs96ToWgs84(c[0], c[1]);
}

/**
 * GeoJSON Polygon ili MultiPolygon s backenda → VANJSKI prsten u WGS84.
 *
 * @returns {Array<Array<number>> | null} `[[lon, lat], …]`, ili null kad prsten
 *          nema barem tri upotrebljive točke.
 *
 * ZAŠTO SAMO VANJSKI PRSTEN
 * ─────────────────────────
 * Rupe (unutarnji prsteni) bile bi točnije, ali ih nijedan postojeći prikaz ne
 * crta — `SearchBox.js` uzima vanjski prsten i predaje ga `ConfigPolygonLayer`-u.
 * Crtanje rupa samo ovdje značilo bi da isti poligon na kupčevoj karti ima oblik
 * kakav interna karta nikad ne pokaže, pa bi razlika izgledala kao greška u
 * podacima umjesto kao razlika u prikazu.
 *
 * MULTIPOLYGON DAJE PRVI POLIGON — isto pravilo koje `SearchBox.js` već
 * primjenjuje. Nije savršeno (naselje razdvojeno rijekom izgubi drugi dio), ali
 * je ISTO na oba ekrana, a to je ovdje važnije od potpunosti na jednom.
 *
 * Ulaz je namjerno velikodušan: geometrija stiže i kao `coordinates` i kao
 * `Coordinates` (PascalCase iz starijih odgovora).
 */
export function polygonGeometryToWgs84(geometry) {
  const raw = geometry?.coordinates ?? geometry?.Coordinates;
  if (!Array.isArray(raw) || raw.length === 0) return null;

  const first = raw[0];
  let ring = null;
  if (Array.isArray(first) && Array.isArray(first[0]) && Array.isArray(first[0][0])) {
    ring = first[0];          // MultiPolygon → vanjski prsten prvog poligona
  } else if (Array.isArray(first) && Array.isArray(first[0])) {
    ring = first;             // Polygon → vanjski prsten
  }
  if (!Array.isArray(ring)) return null;

  const out = [];
  for (const coord of ring) {
    if (!Array.isArray(coord) || coord.length < 2) continue;
    const p = htrs96ToWgs84(coord[0], coord[1]);
    // Jedna loša točka se preskače; poligon otpada tek ako ih ostane premalo
    // za oblik.
    if (p) out.push([p.lon, p.lat]);
  }
  return out.length >= 3 ? out : null;
}
