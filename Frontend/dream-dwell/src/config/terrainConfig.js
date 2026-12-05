/**
 * Zasjenjenje terena (hillshade) na kupčevoj karti.
 *
 * ZAŠTO POSTOJI OVA DATOTEKA
 * ──────────────────────────
 * URL izvora visina bio je konstanta u `components/report/ReadOnlyMap.js`:
 *
 *     const TERRAIN_TILES = 'https://s3.amazonaws.com/elevation-tiles-prod/…';
 *
 * Za Zagreb radi. Ali test iz `AI_CONTEXT.md` glasi: „Što se dogodi kad netko
 * učita Split, Graz ili Ljubljanu?" — a odgovor je bio da isti globalni skup
 * visina i dalje pokriva svijet, pa se ne bi ni primijetilo. Problem je drugi:
 * **plaćeni proizvod je vezan uz tuđi javni bucket bez ugovora**, a promjena
 * izvora (vlastiti DEM, nacionalni servis, gašenje zasjenjenja) tražila bi
 * izmjenu koda i novi build svake instalacije.
 *
 * Zato je URL sada podatak. Grana u `.js` rješava jedan grad; varijabla rješava
 * sve.
 *
 *   REACT_APP_TERRAIN_TILES_URL   XYZ predložak s {z}/{x}/{y}
 *   REACT_APP_TERRAIN_ENCODING    'terrarium' (zadano) ili 'mapbox'
 *   REACT_APP_TERRAIN_MAXZOOM     najveći zum s pločicama (zadano 14)
 *
 * GAŠENJE
 * ───────
 * Prazan `REACT_APP_TERRAIN_TILES_URL` gasi zasjenjenje u cijelosti. To je
 * podržan izbor, ne kvar: instalacija koja nema pravo na DEM izvor mora moći
 * isporučiti kartu bez njega, a da nitko ne dira kod.
 *
 * ZAŠTO SU ZADANE VRIJEDNOSTI I DALJE AWS
 * ───────────────────────────────────────
 * Jer je to zatečeno ponašanje, a ova izmjena mijenja GDJE se odluka donosi, ne
 * KOJA je. Mijenjati oboje odjednom znači da se pri kvaru ne zna koje je od
 * dvoje krivo.
 */

/** Terrarium kodiranje AWS-ovog otvorenog skupa visina — zatečeni izvor. */
const DEFAULT_TERRAIN_TILES =
  'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

/**
 * URL pločica visina, ili `null` kad je zasjenjenje isključeno.
 *
 * ⚠ Razlikuje se NEPOSTAVLJENO od PRAZNOG. Nepostavljena varijabla znači „nitko
 * nije odlučio" → zadani izvor; izričito prazna znači „odlučeno je da ga nema"
 * → `null`. Bez te razlike se zasjenjenje ne bi dalo ugasiti drukčije nego
 * izmjenom koda, što je upravo ono što se ovime miče.
 */
export const TERRAIN_TILES_URL = (() => {
  const raw = process.env.REACT_APP_TERRAIN_TILES_URL;
  if (raw === undefined) return DEFAULT_TERRAIN_TILES;
  const trimmed = String(raw).trim();
  return trimmed === '' ? null : trimmed;
})();

/** Kodiranje visine u pločici. Krivo kodiranje daje brda ondje gdje su doline. */
export const TERRAIN_ENCODING =
  (process.env.REACT_APP_TERRAIN_ENCODING || 'terrarium').trim();

/**
 * Najveći zum na kojem izvor ima pločice.
 *
 * Ne smije biti `NaN`: maplibre s `NaN` maxzoomom prestane tražiti pločice bez
 * ijedne poruke, pa zasjenjenje tiho nestane. `parseInt` na smeću vraća `NaN`,
 * zato izričita provjera umjesto `||` (koji bi progutao i legitimnu nulu).
 */
export const TERRAIN_MAXZOOM = (() => {
  const n = parseInt(process.env.REACT_APP_TERRAIN_MAXZOOM || '', 10);
  return Number.isFinite(n) && n > 0 ? n : 14;
})();

/** Ima li se zasjenjenje uopće iz čega crtati. */
export const hasTerrainSource = () => TERRAIN_TILES_URL != null;

/**
 * Izvor visina za 3D TEREN — namjerno ZASEBAN od izvora zasjenjenja.
 *
 * maplibre upozorava kad hillshade i teren dijele izvor („Please consider
 * using two separate sources to improve rendering quality"): teren svoje
 * pločice prerenderira u teksture, a dijeljeni izvor tada daje lošije
 * zasjenjenje. Isti URL, dva izvora — preglednik ih ionako vuče iz cachea.
 */
export const TERRAIN_3D_SOURCE_ID = 'dd-terrain-3d';

/**
 * Pretjerivanje visina u 3D prikazu. Zadano 1 = stvarne visine.
 *
 * Namjerno ne veće: ovo je prikaz kraj kojeg kupac donosi odluku o stanu, a
 * „napuhano" brdo iza zgrade sugerira zaklon od sunca kojeg u izračunu nema.
 * Instalacija u ravnici može ga podići (`REACT_APP_TERRAIN_EXAGGERATION`).
 */
export const TERRAIN_EXAGGERATION = (() => {
  const n = parseFloat(process.env.REACT_APP_TERRAIN_EXAGGERATION || '');
  return Number.isFinite(n) && n > 0 && n <= 5 ? n : 1;
})();

/** Propsi za `<Source>` izvora visina — jedan opis, tri karte. */
export function terrainDemSourceProps() {
  return {
    type: 'raster-dem',
    tiles: [TERRAIN_TILES_URL],
    tileSize: 256,
    maxzoom: TERRAIN_MAXZOOM,
    encoding: TERRAIN_ENCODING,
  };
}
