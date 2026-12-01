/**
 * Zamrznuta 3D scena.
 *
 * Tri stvari koje ovi testovi čuvaju:
 *
 * 1. SNIMKA NE SMIJE NARASTI BEZ GRANICE. Scena putuje u bazu unutar
 *    `scoreDataJson`. Bez tvrde granice jedna gusta gradska lokacija ubacila bi
 *    stotine tlocrta i izvještaj bi postao neupotrebljivo velik — a nitko to ne
 *    bi primijetio dok se ne uspori spremanje.
 *
 * 2. POJEDNOSTAVLJENJE NE SMIJE POJESTI ZGRADU. RDP nad ZATVORENIM prstenom
 *    degenerira: prva i zadnja točka su ista, pa se cijeli prsten sroza na
 *    dvije točke. Zgrada bi tiho nestala s karte.
 *
 * 3. PREDMET ANALIZE NIKAD NE OTPADA. Zgrada koju izvještaj opisuje mora
 *    preživjeti i najstroži proračun, inače karta pokazuje susjede oko rupe.
 */

import {
  simplifyRing,
  buildSceneSnapshot,
  sceneToBuildings,
  radiusRingGeoJson,
  sceneSource,
  SCENE_DEFAULTS,
} from './reportScene';

const LAT = 45.81;
const LON = 15.97;
const M_PER_LON = 111132 * Math.cos((LAT * Math.PI) / 180);
const P = (eM, nM) => [LON + eM / M_PER_LON, LAT + nM / 111132];

/** Pravokutnik s dodatnim točkama na ravnim stranicama. */
const NOISY_RECT = [
  P(0, 0), P(5, 0), P(10, 0), P(15, 0), P(20, 0),
  P(20, 5), P(20, 10),
  P(10, 10), P(0, 10),
  P(0, 0),
];

const building = (id, ring, height = 12, distM = 10, areaM2 = 200) => ({
  id, ring, height, distM, areaM2, cLat: LAT, cLon: LON,
});

describe('pojednostavljenje tlocrta', () => {
  it('miče suvišne točke s ravnih stranica', () => {
    const out = simplifyRing(NOISY_RECT, LAT);
    // Četiri ugla + zatvaranje.
    expect(out.length).toBeLessThanOrEqual(5);
    expect(out.length).toBeGreaterThanOrEqual(4);
  });

  it('prsten ostaje zatvoren', () => {
    const out = simplifyRing(NOISY_RECT, LAT);
    expect(out[0]).toEqual(out[out.length - 1]);
  });

  it('ne pojede zgradu — nikad manje od tri različite točke', () => {
    const tiny = [P(0, 0), P(0.2, 0), P(0.2, 0.2), P(0, 0.2), P(0, 0)];
    const out = simplifyRing(tiny, LAT, 5); // tolerancija veća od same zgrade
    expect(new Set(out.map(String)).size).toBeGreaterThanOrEqual(3);
  });

  it('zaokružuje koordinate na zadanu preciznost', () => {
    const out = simplifyRing(NOISY_RECT, LAT, 1, 4);
    for (const [x, y] of out) {
      expect(String(x).split('.')[1]?.length ?? 0).toBeLessThanOrEqual(4);
      expect(String(y).split('.')[1]?.length ?? 0).toBeLessThanOrEqual(4);
    }
  });

  it('degenerirani ulaz vraća sam sebe umjesto da baci iznimku', () => {
    expect(simplifyRing(null, LAT)).toBeNull();
    expect(simplifyRing([P(0, 0), P(1, 0)], LAT)).toHaveLength(2);
  });
});

describe('snimka scene', () => {
  const anchor = { lat: LAT, lon: LON };

  it('bez zgrada nema scene', () => {
    expect(buildSceneSnapshot({ buildings: [], anchor, radiusM: 250 })).toBeNull();
    expect(buildSceneSnapshot({ buildings: [building(1, NOISY_RECT)], anchor: null, radiusM: 250 })).toBeNull();
  });

  it('poštuje granicu broja zgrada', () => {
    const many = Array.from({ length: 500 }, (_, i) => building(i, NOISY_RECT, 12, i));
    const scene = buildSceneSnapshot({ buildings: many, anchor, radiusM: 250 });
    expect(scene.buildings.length).toBeLessThanOrEqual(SCENE_DEFAULTS.maxBuildings);
    expect(scene.omitted).toBeGreaterThan(0);
  });

  it('poštuje granicu veličine i prijavi koliko je izostavljeno', () => {
    const many = Array.from({ length: 200 }, (_, i) => building(i, NOISY_RECT, 12, i));
    const scene = buildSceneSnapshot({
      buildings: many, anchor, radiusM: 250, options: { maxBytes: 2000 },
    });
    expect(JSON.stringify(scene.buildings).length).toBeLessThanOrEqual(4000);
    expect(scene.omitted).toBe(200 - scene.buildings.length);
  });

  it('bliže zgrade imaju prednost pred daljima', () => {
    const b = [building(9, NOISY_RECT, 12, 200), building(1, NOISY_RECT, 12, 5)];
    const scene = buildSceneSnapshot({ buildings: b, anchor, radiusM: 250 });
    expect(scene.buildings[0].i).toBe(1);
  });

  // Bez ovoga karta pokazuje susjede oko rupe.
  it('predmet analize preživi i najstroži proračun', () => {
    const many = Array.from({ length: 300 }, (_, i) => building(i, NOISY_RECT, 12, i + 10));
    many.push(building(777, NOISY_RECT, 30, 900)); // najdalja od svih
    const scene = buildSceneSnapshot({
      buildings: many, anchor, radiusM: 250, subjectBuildingId: 777, options: { maxBytes: 1200 },
    });
    expect(scene.buildings[0].i).toBe(777);
    expect(scene.buildings[0].s).toBe(1);
    expect(scene.subjectId).toBe(777);
  });

  it('izbacuje šupe, ali ne i predmet analize', () => {
    const b = [building(1, NOISY_RECT, 3, 5, 4), building(2, NOISY_RECT, 12, 8, 300)];
    const plain = buildSceneSnapshot({ buildings: b, anchor, radiusM: 250 });
    expect(plain.buildings.map((x) => x.i)).toEqual([2]);

    const kept = buildSceneSnapshot({ buildings: b, anchor, radiusM: 250, subjectBuildingId: 1 });
    expect(kept.buildings.map((x) => x.i)).toContain(1);
  });

  it('nosi zonu lokacije, ne pretpostavlja čitateljevu', () => {
    const scene = buildSceneSnapshot({
      buildings: [building(1, NOISY_RECT)], anchor, radiusM: 250,
      options: { timeZone: 'Europe/Zagreb' },
    });
    expect(scene.timeZone).toBe('Europe/Zagreb');
  });

  it('verzija oblika je zapisana', () => {
    const scene = buildSceneSnapshot({ buildings: [building(1, NOISY_RECT)], anchor, radiusM: 250 });
    expect(scene.v).toBe(1);
  });
});

describe('povratak iz snimke', () => {
  const anchor = { lat: LAT, lon: LON };
  const scene = buildSceneSnapshot({
    buildings: [building(1, NOISY_RECT, 18, 5), building(2, NOISY_RECT, 9, 40)],
    anchor,
    radiusM: 250,
    subjectBuildingId: 1,
  });

  it('vraća oblik koji solarMath razumije', () => {
    const b = sceneToBuildings(scene);
    expect(b).toHaveLength(2);
    for (const x of b) {
      expect(Array.isArray(x.ring)).toBe(true);
      expect(Number.isFinite(x.height)).toBe(true);
      expect(Number.isFinite(x.cLat)).toBe(true);
      expect(Number.isFinite(x.rMeters)).toBe(true);
    }
  });

  it('pamti koja je zgrada predmet', () => {
    expect(sceneToBuildings(scene).filter((x) => x.isSubject)).toHaveLength(1);
  });

  it('prazna ili neispravna scena daje prazno polje', () => {
    expect(sceneToBuildings(null)).toEqual([]);
    expect(sceneToBuildings({})).toEqual([]);
  });
});

describe('koliko scena stvarno košta', () => {
  /* Determinističan generator — bez njega bi test bio ćudljiv, a mjera veličine
     mora biti usporediva između pokretanja. */
  function seeded(seed) {
    let s = seed;
    return () => {
      s = (s * 1103515245 + 12345) % 2147483648;
      return s / 2147483648;
    };
  }

  /** Tlocrt kakav OSM stvarno daje: 6–24 točke, nepravilan. */
  function denseBuilding(id, distM, rnd) {
    const a = rnd() * Math.PI * 2;
    const cLat = LAT + (Math.cos(a) * distM) / 111132;
    const cLon = LON + (Math.sin(a) * distM) / M_PER_LON;
    const n = 6 + Math.floor(rnd() * 18);
    const ring = [];
    for (let i = 0; i < n; i++) {
      const t = (i / n) * Math.PI * 2;
      const r = 8 + rnd() * 14;
      ring.push([cLon + (Math.cos(t) * r) / M_PER_LON, cLat + (Math.sin(t) * r) / 111132]);
    }
    ring.push(ring[0]);
    return { id, ring, height: 6 + rnd() * 30, cLat, cLon, distM, areaM2: 300 };
  }

  const rnd = seeded(42);
  const dense = Array.from({ length: 320 }, (_, i) => denseBuilding(i, 10 + rnd() * 240, rnd));
  const scene = buildSceneSnapshot({
    buildings: dense, anchor: { lat: LAT, lon: LON }, radiusM: 250, subjectBuildingId: 5,
  });
  const packedKb = JSON.stringify(scene).length / 1024;

  it('gusta gradska lokacija stane ispod 300 KB', () => {
    // Scena putuje u bazu unutar scoreDataJson. Ako ovo padne, netko je
    // popustio granicu ili preciznost — provjeri je li namjerno.
    expect(packedKb).toBeLessThan(300);
  });

  it('pojednostavljenje stvarno smanjuje, a ne samo prepakirava', () => {
    const raw = JSON.stringify(dense.map((b) => ({ i: b.id, h: b.height, r: b.ring }))).length / 1024;
    expect(packedKb).toBeLessThan(raw * 0.6);
  });

  it('zgrade ostaju upotrebljive nakon pojednostavljenja', () => {
    const avgPoints = scene.buildings.reduce((s, b) => s + b.r.length, 0) / scene.buildings.length;
    expect(avgPoints).toBeGreaterThan(3);
  });
});

describe('prsten radijusa', () => {
  it('zatvoren je i na traženoj udaljenosti', () => {
    const fc = radiusRingGeoJson({ lat: LAT, lon: LON }, 250);
    const c = fc.features[0].geometry.coordinates;
    expect(c[0]).toEqual(c[c.length - 1]);
    const dN = (c[Math.floor(c.length / 4)][1] - LAT) * 111132;
    expect(Math.abs(dN)).toBeGreaterThan(240);
    expect(Math.abs(dN)).toBeLessThan(260);
  });

  it('bez sidra ne ruši ništa', () => {
    expect(radiusRingGeoJson(null, 250).features).toEqual([]);
  });
});

/* ── Izvor podataka u snimci ──────────────────────────────────────────────── */

/**
 * Snimka nosi TVRDNJU o porijeklu visina, ne samo brojke.
 *
 * Napomena ispod 3D karte piše jesu li visine izmjerene ili procijenjene, a ta
 * rečenica putuje s dokumentom koji je netko platio. Zato izvor mora u snimku,
 * i zato stare snimke moraju dobiti točan odgovor, a ne „nepoznato".
 *
 * PROVJERENO DA PADA: `sceneSource` vraćen na `scene?.source ?? null` obara
 * test o starim linkovima.
 */
describe('izvor podataka', () => {
  const ring = [[15.97, 45.81], [15.9702, 45.81], [15.9702, 45.8102], [15.97, 45.81]];
  const build = (source) => buildSceneSnapshot({
    buildings: [{ id: 1, ring, height: 12, cLat: 45.81, cLon: 15.97, distM: 5, areaM2: 240 }],
    anchor: { lat: 45.81, lon: 15.97 },
    radiusM: 250,
    ...(source === undefined ? {} : { source }),
  });

  it('zamrzava se uz zgrade', () => {
    expect(build('dgu').source).toBe('dgu');
    expect(build('osm').source).toBe('osm');
  });

  it('snimka BEZ izvora čita se kao OpenStreetMap — jer to i jest', () => {
    /* Linkovi izdani prije vlastite tablice nemaju polje `source`. To nije
       nepoznanica: tada je postojao jedan izvor. Vratiti „nepoznato" značilo bi
       promijeniti tvrdnju u već prodanom dokumentu, i to u lošijem smjeru. */
    const stara = { v: 1, anchor: { lat: 45.81, lon: 15.97 }, radiusM: 250, buildings: [] };
    expect(sceneSource(stara)).toBe('osm');
  });

  it('nepoznata vrijednost ne prolazi kao izmjereno', () => {
    // Tvrdnja „izmjereno zračnim snimanjem" je jača i mora se zaslužiti.
    expect(sceneSource({ source: 'nesto-trece' })).toBe('osm');
    expect(sceneSource(null)).toBe('osm');
  });

  it('izmjereni izvor se prepoznaje', () => {
    expect(sceneSource(build('dgu'))).toBe('dgu');
  });
});
