import API_BASE_URL from '../config/api';
import { REPORT_SECTION_GROUPS } from '../config/reportSections';
import { pointGeometryToWgs84 } from './htrs96';
import { fetchSkbNoiseForLocation } from './wmsSkbFetch';
import { fetchClosestServices } from './fetchClosestServices';

/**
 * Kupčeva sesija na `/analiza` — token iz linka i provjera je li još važeći.
 *
 * TOKEN JE U FRAGMENTU, NE U QUERYJU
 * ──────────────────────────────────
 * `/analiza#t=...` umjesto `/analiza?t=...`. Fragment preglednik NE šalje
 * serveru, pa token ne završi ni u access logovima ni u `Referer` zaglavlju kad
 * kupac s te stranice klikne vanjski link. Query bi završio u oboje.
 *
 * FRAGMENT SE NE BRIŠE IZ ADRESNE TRAKE
 * ─────────────────────────────────────
 * Prva zamisao je bila očistiti hash odmah po čitanju, da token ne visi na
 * ekranu. Ali onda osvježavanje stranice gubi pristup i kupac vidi „link nije
 * važeći" nakon običnog F5 — kvar koji izgleda kao prijevara. Link je ionako
 * njegov i stigao mu je e-poštom; skrivanje iz adresne trake ne dodaje
 * sigurnost, samo lomi osvježavanje.
 */

const HEADER = 'X-Customer-Token';

/** Token iz `#t=...`, ili null. */
export function readTokenFromHash(hash = window.location.hash) {
  if (!hash) return null;
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  // URLSearchParams podnosi i `t=abc` i `foo=1&t=abc`.
  const value = new URLSearchParams(raw).get('t');
  const trimmed = (value || '').trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Svi ključevi sekcija iz kataloga — šalju se backendu da vrati presjek. */
export function allSectionKeys() {
  return REPORT_SECTION_GROUPS.flatMap((g) => g.sections.map((s) => s.key));
}

/**
 * Dohvati stanje linka.
 *
 * @returns {Promise<{ok: true, session: object} | {ok: false, reason: string}>}
 *
 * Namjerno NE razlikuje „nepostojeći", „povučen" i „istekao" prema van — sva
 * tri daju `invalid`. Razlika bi onome tko pogađa tokene rekla je li pogodio
 * postojeći.
 */
export async function fetchCustomerSession(token) {
  if (!token) return { ok: false, reason: 'missing' };

  const url = `${API_BASE_URL}/customer/session?sections=${encodeURIComponent(allSectionKeys().join(','))}`;

  let res;
  try {
    res = await fetch(url, { headers: { [HEADER]: token } });
  } catch {
    // Mreža, a ne token. Kupcu treba drukčija poruka — „pokušaj ponovno"
    // umjesto „link nije važeći".
    return { ok: false, reason: 'network' };
  }

  if (res.status === 401 || res.status === 403 || res.status === 404) {
    return { ok: false, reason: 'invalid' };
  }
  if (!res.ok) return { ok: false, reason: 'server' };

  try {
    return { ok: true, session: await res.json() };
  } catch {
    return { ok: false, reason: 'server' };
  }
}

/** Zaglavlja za svaki kasniji kupčev poziv. */
export function customerHeaders(token, analysisId = null) {
  return {
    'Content-Type': 'application/json',
    [HEADER]: token,
    ...(analysisId ? { 'X-Analysis-Id': analysisId } : {}),
  };
}

/**
 * Pokreni analizu — jedini poziv koji TROŠI kvotu.
 *
 * Vraća propusnicu (`analysisId`) koju svi kasniji dohvati nose u zaglavlju.
 * Propusnica vrijedi za JEDNU lokaciju i kratko; kad istekne, backend javi
 * `analysis_expired` i frontend pokreće novu analizu (i troši kvotu).
 */
export async function startCustomerAnalysis(token, { address, lat, lon }) {
  if (!token) return { ok: false, reason: 'missing' };

  let res;
  try {
    res = await fetch(`${API_BASE_URL}/customer/analysis`, {
      method: 'POST',
      headers: customerHeaders(token),
      body: JSON.stringify({
        address: address ?? null,
        lat: lat ?? null,
        lon: lon ?? null,
        sections: allSectionKeys(),
      }),
    });
  } catch {
    return { ok: false, reason: 'network' };
  }

  if (res.ok) {
    try {
      return { ok: true, analysis: await res.json() };
    } catch {
      return { ok: false, reason: 'server' };
    }
  }

  // Razlozi se razlikuju jer traže RAZLIČITU reakciju korisnika: potrošena
  // kvota se rješava kupnjom, nenađena adresa preformuliranjem, prečesto
  // traženje čekanjem. Jedna generička poruka bi sva tri pretvorila u
  // „nešto ne radi".
  let body = null;
  try { body = await res.json(); } catch { /* bez tijela */ }

  if (res.status === 429) return { ok: false, reason: 'too_many', body };
  if (body?.error === 'quota_exhausted') return { ok: false, reason: 'quota', body };
  if (body?.error === 'address_not_found') return { ok: false, reason: 'not_found' };
  // Adresa postoji, ali izvan područja koje pokrivamo. Druga poruka od „nije
  // nađeno": preformuliranje ne pomaže. Naziv područja stiže s backenda
  // (konfiguracija), da ovdje ne stoji zakucano ime grada.
  if (body?.error === 'outside_service_area') {
    return { ok: false, reason: 'outside_area', area: body?.area ?? null };
  }
  if (body?.error === 'missing_location') return { ok: false, reason: 'empty' };
  if (res.status === 401 || res.status === 403) return { ok: false, reason: 'invalid' };
  return { ok: false, reason: 'server' };
}

/* ─────────────────────── Dohvat podataka nakon analize ───────────────────────
 *
 * Svaki poziv nosi token I propusnicu. Backend odbija:
 *   403 section_disabled          → kupac tu sekciju nije platio → TIHO izostavi
 *   403 analysis_expired          → propusnica istekla → treba nova analiza
 *   403 analysis_location_mismatch→ koordinate izvan analizirane lokacije
 *
 * `section_disabled` NIJE greška nego odgovor. Zato ovdje ne baca — vraća null,
 * a pozivatelj sekciju jednostavno ne nacrta. Poruka „nemate pristup" rekla bi
 * kupcu što postoji a on nema.
 * ────────────────────────────────────────────────────────────────────────── */

/**
 * @returns {Promise<{data: any}|{omitted: true}|{expired: true}|{failed: true}>}
 */
export async function customerFetch(token, analysisId, path, options = {}) {
  let res;
  try {
    // Zaglavlja se STVARNO nadopunjuju: preslikavanje `options` preko
    // `headers` bi pustilo pozivatelja da nenamjerno izbriše token i propusnicu.
    res = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      headers: { ...customerHeaders(token, analysisId), ...(options.headers || {}) },
    });
  } catch {
    return { failed: true };
  }

  if (res.ok) {
    try {
      return { data: await res.json() };
    } catch {
      return { failed: true };
    }
  }

  if (res.status === 403) {
    let body = null;
    try { body = await res.json(); } catch { /* bez tijela */ }
    if (body?.error === 'section_disabled') return { omitted: true };
    if (body?.error === 'analysis_expired') return { expired: true };
  }
  return { failed: true };
}

/** Sadržaji u okolici (POI po kategorijama), već filtrirani na backendu. */
export const fetchCustomerPoints = (token, analysisId, lat, lon) =>
  customerFetch(token, analysisId, '/Config/get-points', {
    method: 'POST',
    body: JSON.stringify({ Lat: lat, Lon: lon }),
  });

/**
 * Poligoni pokrivenosti (zone, parkovi, rizična područja) — SAMO za prikaz na
 * karti.
 *
 * Ista brava kao kod točaka: `ICustomerCategoryFilter` odbacuje retke sekcija
 * koje kupac nije platio prije nego odgovor izađe sa servera, pa se ovdje ništa
 * dodatno ne prosijava. Druga brava u pregledniku značila bi dvije koje se mogu
 * raziću.
 *
 * NE ULAZE U OCJENU. Ulaz u ocjenjivanje gradi backend sam
 * (`POST /api/customer/score`, BLOK 2). Ako se ikad uhvatiš da ove poligone
 * šalješ u izračun, to je isti put koji je već jednom dao kupcu drugu ocjenu
 * ovisno o paketu.
 */
export const fetchCustomerPolygons = (token, analysisId, lat, lon) =>
  customerFetch(token, analysisId, '/Config/get-polygons', {
    method: 'POST',
    body: JSON.stringify({ Lat: lat, Lon: lon }),
  });

/**
 * Razina buke — ISTIM putem kojim je računa interni alat (uski BBOX + I/J po
 * slojevu, `fetchSkbNoiseForLocation`), samo s kupčevim zaglavljima.
 *
 * Prva verzija je slala `?lat=&lon=` na endpoint koji prima layer/wsen/i/j —
 * svaki poziv bi pao na 400 i plaćena sekcija bi bila mrtva.
 *
 * `section_disabled`/`analysis_expired` se očituju kao sve-null vrijednosti:
 * sloj tada ne vraća ništa pa sekcija prirodno izostane.
 */
export async function fetchCustomerNoise(token, analysisId, lat, lon) {
  try {
    const res = await fetchSkbNoiseForLocation(lat, lon, 'Lday', customerHeaders(token, analysisId));
    return { data: res };
  } catch {
    return { failed: true };
  }
}

/**
 * Ocjene po kategorijama — ista jezgra kojom ih računa interni alat.
 *
 * NE ŠALJE POI-je ni koordinate: tijelo je prazno, a backend sam dohvaća
 * NEFILTRIRANE POI-je i poligone iz baze oko lokacije iz evidencije analize
 * (PLAN-analiza-v2, BLOK 2). Ranije je frontend slao POI-je iz `get-points`
 * odgovora — a on je već filtriran po sekcijama koje je kupac platio, pa je
 * kategorija bez poslanih POI-ja ulazila u izračun kao ODSUTNA i ista adresa
 * dobivala drugu ocjenu ovisno o paketu. Ulaz kroz preglednik nije mogao
 * biti istovremeno nefiltriran (kupac ne smije vidjeti sve) i potpun (ocjena
 * mora biti nad svime) — zato je preseljen na server.
 *
 * `get-points` se i dalje dohvaća za PRIKAZ (Sadržaji u okolici, 15-minutna
 * četvrt, semantičke oznake) — ti pozivi ostaju, samo više ne hrane ocjenu.
 */
export function fetchCustomerScores(token, analysisId) {
  return customerFetch(token, analysisId, '/customer/score', {
    method: 'POST',
    // Prazno tijelo, bez ijednog ključa — čuva to customerSession.test.js.
    body: JSON.stringify({}),
  });
}

/**
 * Meta kategorija iz odgovora `get-points` — bez Manager endpointa.
 *
 * Interni alat gradi `categoryMetaById` iz `getAllConfigurations()`, koji je
 * samo za prijavljene. Kupac ga ne smije doseći, ali treba iste semantičke
 * oznake: bez njih SWOT i profili prepoznaju kategorije po hrvatskim NAZIVIMA,
 * pa isti stan dobije drukčiji zaključak nego u prodanom izvještaju — a tekst
 * i dalje izgleda suvislo, što je najgora vrsta greške.
 *
 * Zato `get-points` sada vraća `semanticTags`, a ovdje se samo presloži.
 */
export function categoryMetaFromGroups(groups) {
  const map = {};
  for (const g of groups || []) {
    const id = g?.categoryId;
    if (id == null || map[id]) continue;
    map[id] = {
      Id: id,
      id,
      Name: g.categoryName || '',
      UserFriendlyName: g.userFriendlyName || g.categoryName || '',
      SemanticTags: Array.isArray(g.semanticTags) ? g.semanticTags : null,
      semanticTags: Array.isArray(g.semanticTags) ? g.semanticTags : null,
    };
  }
  return map;
}

/**
 * Izokrone (pješice i autom) u obliku koji `buildReportModel` očekuje.
 *
 * Oblik `{ type, timeMinutes, coordinates }` preslikan je iz `SearchBox.js` —
 * ne izmišljen. Uključujući fallback na indeks: backend šalje
 * `properties.minutes`, ali stariji nije, a bez fallbacka bi tablice
 * dostupnosti tiho ispale obrnuto ako Valhalla vrati ljuske od najveće prema
 * najmanjoj.
 */
const PED_FALLBACK_MINUTES = [5, 10, 15, 30];
const CAR_FALLBACK_MINUTES = [5, 10, 15];

/**
 * Pretvorba značajki u izokrone, ali BEZ tihih gubitaka (PLAN-analiza-v3, BLOK A).
 *
 * Ranije je značajka bez `properties.minutes` i bez odgovarajućeg fallbacka
 * (`fallback[i]` je `undefined` kad ih stigne više nego elemenata u nizu)
 * ispadala bez traga — `fetchCustomerContours` bi vratio prazan uspjeh, a
 * prazna lista je tvrdnja „nema dosega", dok je ovo kvar. Zato se sada
 * odbacivanja broje po razlogu i javljaju u konzolu, a pozivatelj odlučuje
 * je li gubitak potpun.
 */
function featuresToContours(features, type, fallback) {
  if (!Array.isArray(features)) return { contours: [], total: 0 };
  const out = [];
  const dropped = [];
  features.forEach((feat, i) => {
    const m = feat?.properties?.minutes;
    const timeMinutes = typeof m === 'number' ? m : fallback[i];
    const coordinates = feat?.geometry?.coordinates?.[0];
    if (!Array.isArray(coordinates) || timeMinutes == null) {
      dropped.push(
        !Array.isArray(coordinates)
          ? `${type}[${i}]: bez geometrije`
          : `${type}[${i}]: bez properties.minutes i fallback[${i}] ne postoji`
      );
      return;
    }
    out.push({ type, timeMinutes, coordinates });
  });
  if (dropped.length > 0) {
    console.warn(`[izokrone] odbačeno ${dropped.length}/${features.length}: ${dropped.join('; ')}`);
  }
  return { contours: out, total: features.length };
}

export async function fetchCustomerContours(token, analysisId, lat, lon) {
  const [ped, car] = await Promise.all([
    customerFetch(token, analysisId, `/Contours/pedestrian-contours?lat=${lat}&lon=${lon}`),
    customerFetch(token, analysisId, `/Contours/car-contours?lat=${lat}&lon=${lon}`),
  ]);

  // Sekcija nije plaćena — nije greška, samo nema izokrona.
  if (ped.omitted || car.omitted) return { omitted: true };
  if (ped.expired || car.expired) return { expired: true };
  // Oba poziva pala — kvar, ne "nema izokrona". Bez ovoga bi se prazna lista
  // zamrznula kao legitimna i 15-minutna četvrt bi ostala 0/6 zauvijek.
  if (ped.failed && car.failed) return { failed: true };

  const pedOut = featuresToContours(ped.data, 'pedestrian', PED_FALLBACK_MINUTES);
  const carOut = featuresToContours(car.data, 'car', CAR_FALLBACK_MINUTES);
  const contours = [...pedOut.contours, ...carOut.contours];

  // Stigle su značajke, a NIJEDNA nije preživjela pretvorbu — to je kvar u
  // podatku, ne „nema dosega". Prazan uspjeh bi kupcu pokazao prazan prostor
  // bez objašnjenja i zamrznuo 15-minutnu četvrt na 0/6.
  if (pedOut.total + carOut.total > 0 && contours.length === 0) {
    return { failed: true };
  }

  return { data: contours };
}

/**
 * Put do posla — jedno odredište po pozivu.
 *
 * ISHODIŠTE SE NE ŠALJE. Backend ga čita iz evidencije analize; da ga primi iz
 * zahtjeva, propusnica za jedan stan vrijedila bi za rutu bilo gdje u zemlji, a
 * TomTom se plaća po pozivu. Zato tijelo nosi SAMO odredište.
 *
 * @returns {Promise<{data: object}|{omitted: true}|{expired: true}|{limit: true}
 *                   |{notFound: true}|{outsideArea: true, area: string|null}|{failed: true}>}
 */
export async function fetchCustomerCommute(token, analysisId, destination, label = null, destinationPoint = null) {
  let res;
  try {
    res = await fetch(`${API_BASE_URL}/customer/commute`, {
      method: 'POST',
      headers: customerHeaders(token, analysisId),
      /* Koordinata ODREDIŠTA samo kad je kupac odabrao prijedlog — tada se
         ispis prijedloga ne pretražuje ponovno. Ključevi su izričito
         `destinationLat`/`destinationLon`: ishodište se NIKAD ne šalje (v. test
         „ne šalje ishodište"), i ime ne smije ostaviti sumnju. */
      body: JSON.stringify({
        destination,
        label,
        ...(destinationPoint
          ? { destinationLat: destinationPoint.lat, destinationLon: destinationPoint.lon }
          : {}),
      }),
    });
  } catch {
    return { failed: true };
  }

  if (res.ok) {
    try {
      return { data: await res.json() };
    } catch {
      return { failed: true };
    }
  }

  let body = null;
  try { body = await res.json(); } catch { /* bez tijela */ }

  // Ishodi se razdvajaju jer traže različitu reakciju: potrošena odredišta se
  // rješavaju novom analizom, kriva adresa preformuliranjem, kvar dobavljača
  // čekanjem. Jedna poruka bi sva tri pretvorila u „ne radi".
  if (body?.error === 'commute_limit') return { limit: true, max: body.max };
  if (body?.error === 'destination_not_found') return { notFound: true };
  if (body?.error === 'destination_outside_service_area') {
    return { outsideArea: true, area: body?.area ?? null };
  }
  if (body?.error === 'section_disabled') return { omitted: true };
  // Istekla i nedostajuća propusnica traže istu radnju od kupca — novu analizu.
  if (body?.error === 'analysis_expired') return { expired: true };
  if (body?.error === 'analysis_required') return { expired: true };
  // 429 od rate limitera nema tijelo, pa pada ovamo i dobiva „pokušajte za koju
  // minutu" — što je točan savjet.
  return { failed: true };
}

/**
 * Najbliže javne usluge (bolnica, ljekarna, policija, vatrogasci).
 *
 * ISTI DOHVAT KOJIM IH VUČE I INTERNI ALAT, samo s propusnicom umjesto
 * Keycloak zaglavlja — `fetchClosestServices` zato prima zaglavlja, ne token.
 * Druga funkcija ovdje značila bi dvije liste najbližih bolnica za istu adresu.
 *
 * Endpoint je kupcu bio otvoren i prije (`ConfigController` nosi kupčevu shemu
 * i `RequiresAnalysis` na razini klase, a `latitude`/`longitude` su na popisu
 * imena u `CustomerAnalysisGuard`), samo ga kupčeva stranica nije zvala.
 *
 * Brava na retcima je `ICustomerCategoryFilter`: hitne službe nemaju semantičke
 * oznake pa padaju pod `objects_in_reach`. Ako kupac tu sekciju nije platio,
 * server vrati prazno — a prazno se ovdje ne razlikuje od „nema ih u krugu",
 * i to je u redu: u oba slučaja se sekcija ne prikazuje.
 */
export async function fetchCustomerClosestServices(token, analysisId, lat, lon) {
  try {
    const data = await fetchClosestServices({
      latitude: lat,
      longitude: lon,
      headers: customerHeaders(token, analysisId),
    });
    return { data: Array.isArray(data) ? data : [] };
  } catch {
    // Dodatak uz sekciju sadržaja; njegov kvar ne smije srušiti ostatak ekrana.
    return { failed: true };
  }
}

/**
 * Tlocrti i IZMJERENE visine građevina iz naše baze (DGU snimanje).
 *
 * Endpoint je već gatan sekcijom `map_3d` i propusnicom (`RequiresSection` i
 * `RequiresAnalysis` na `BuildingsController`), pa se ovdje ne provjerava
 * ništa dodatno.
 *
 * PRAZNO I KVAR SE NE RAZLIKUJU NA OVOJ RAZINI, i to je namjerno.
 * Oba znače „ovim putem nema podataka", a odluku što onda donosi
 * `fetchBuildingsForScene` — na jednom mjestu, umjesto da svaki pozivatelj
 * ima svoju verziju pravila o rezervi.
 *
 * @returns {Promise<Array>} redci ili prazan niz; baca samo ako mreža padne.
 */
export async function fetchCustomerBuildingHeights(token, analysisId, { lat, lon, radiusM }) {
  const res = await customerFetch(
    token,
    analysisId,
    `/Buildings/heights-near?latitude=${lat}&longitude=${lon}&radiusMeters=${Math.round(radiusM)}`
  );
  return Array.isArray(res.data) ? res.data : [];
}

/**
 * Jedan upit voznom redu javnog prijevoza (OTP), s kupčevim zaglavljima.
 *
 * ISHODIŠTE JE VEZANO, ODREDIŠTE NIJE — i to je namjerno.
 * `CustomerAnalysisGuard` u popisu imena ima `fromlat`/`fromlon`, pa propusnica
 * prikuje polazište uz plaćenu adresu. `tolat`/`tolon` nisu na popisu, jer put
 * do posla po definiciji ide preko grada; kad bi odredište moralo biti unutar
 * 2 km, mjerili bismo šetnju do trafike.
 *
 * ŠTO OVO NE RJEŠAVA (i mora se znati): `/otp2/trip-plan` nema
 * `[EnableRateLimiting]`. Kupčeva stranica ga zove samo za odredišta koja su
 * već prošla `POST /customer/commute` — a ono TROŠI mjesto iz
 * `Customer:MaxCommuteDestinations` — pa kroz sučelje broj upita ostaje
 * omeđen. Tko zove endpoint izravno, nije omeđen ničim. To je rupa koja je
 * postojala i prije ove značajke; popravak je jedan atribut na kontroleru i
 * zapisan je u PLAN-analiza-v3.
 *
 * Vraća goli OTP odgovor (ili `null`) jer ga `utils/otpSchedules` čita istim
 * kodom kojim čita i odgovor internog alata.
 */
export async function fetchCustomerTripPlan(token, analysisId, vars) {
  const res = await customerFetch(token, analysisId, '/otp2/trip-plan', {
    method: 'POST',
    body: JSON.stringify(vars),
  });
  return res?.data ?? null;
}

/**
 * POI grupe → oblik koji `groupItemsByCategory()` vraća internom putu.
 *
 * Ključne stavke po retku: `reprojectedX/Y` (lon/lat u WGS84, ne u HTRS96 —
 * vidi utils/htrs96.js) i `type` različit od 'polygon'. Bez njih 15-minutna
 * četvrt tiho ispadne prazna jer nijedna točka ne padne u izokronu.
 */
export function groupItemsFromPoints(groups) {
  const byCategory = {};
  for (const g of groups || []) {
    const name = g?.categoryName || g?.tableName;
    if (!name) continue;
    const items = (g.pointGenericModel || [])
      .map((p) => {
        const c = pointGeometryToWgs84(p?.geometry);
        if (!c) return null;
        return {
          type: 'point',
          categoryId: g.categoryId,
          categoryName: name,
          userFriendlyName: g.userFriendlyName,
          includeInTotals: g.includeInTotals !== false,
          isInformationOnly: g.isInformationOnly === true,
          reprojectedX: c.lon,
          reprojectedY: c.lat,
          /* Imena stupaca i vrijednosti idu ZAJEDNO sa stavkom, jer model iz
             njih izvodi ime stajališta (`selectTransitStopsFromEntries`).
             Bez njih bi kupčev izvještaj imao stajališta bez imena, a interni
             s imenima — ista adresa, dvije tablice. */
          columnNames: g.columnNames ?? g.columnDisplayNames ?? null,
          columnValues: p?.columnValues ?? null,
        };
      })
      .filter(Boolean);
    if (items.length > 0) byCategory[name] = [...(byCategory[name] || []), ...items];
  }
  return byCategory;
}
