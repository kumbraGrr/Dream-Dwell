/**
 * Osunčanost za izvještaj — BEZ karte i bez ijednog klika.
 *
 * ZAŠTO POSTOJI
 * ─────────────
 * Sekcija osunčanosti dolazila je isključivo s karte: `SolarLayer` je računao,
 * gurao snimku u `App`, `App` u `Details`, `Details` u model. Lanac od pet
 * karika, u kojem je dovoljno da jedna nedostaje pa sekcija tiho izostane —
 * što se i dogodilo (`onSolarReportChange` nikad nije bio predan karti).
 *
 * Kupca ne zanima je li operater otvorio sloj. Zanima ga na koju stranu gleda
 * stan. Zato se ovdje isti izračun radi iz onoga što izvještaj ionako ima:
 * koordinate adrese.
 *
 * ŠTO SE RAČUNA
 * ─────────────
 *   1. okolne zgrade (isti izvor kao karta: DGU visine, pa OSM kao rezerva)
 *   2. zgrada koja SADRŽI adresu
 *   3. pročelja iz tlocrta (`buildingFacades`)
 *   4. dnevni profil i mjesečna izloženost za zgradu u cjelini
 *   5. mjesečna izloženost za SVAKO pročelje — usporedba strana
 *
 * KAD TLOCRTA NEMA — DVIJE RAZINE ODGOVORA
 * ────────────────────────────────────────
 * Podaci o zgradama imaju rupe: male i novije zgrade znaju nedostajati i u DGU
 * i u OSM-u, a geokodirana točka zna pasti na pločnik. Prije se u tom slučaju
 * vraćalo `null` i cijela sekcija bi nestala.
 *
 * Ali izostanak tlocrta nije izostanak podatka. Susjedne zgrade su poznate, pa
 * se zna koliko sunca dopire do same adrese. Tada se vraća UŽA snimka: dnevni
 * profil i mjesečna izloženost za TOČKU, bez pročelja, bez kata i bez
 * usporedbe strana. `building` je `null`, a naslov i napomena izrijekom kažu
 * što je mjereno — v. `solarSectionTitle` i `solarNotes`.
 *
 * ŠTO SE NE RADI
 * ──────────────
 * Ne izmišlja se ništa. Osunčanost se NE pripisuje susjednoj zgradi, kat se ne
 * tvrdi kad se ne zna na kojoj je zgradi, a ako dohvat padne ili okolnih
 * zgrada uopće nema — vraća se `null` i sekcija izostaje. Prazna tablica gora
 * je od nikakve.
 *
 * CIJENA
 * ──────
 * Jedan dohvat zgrada plus (1 + broj pročelja) × 12 dnevnih profila. Radi se
 * JEDNOM po izvještaju, u `reportModel`, a ne pri svakom pomaku na karti.
 * Kad karta već ima snimku (operater je otvorio sloj i odabrao zgradu),
 * njezina ima prednost — ona nosi konkretan kat i odabranu stranu.
 */

import { fetchBuildingsForScene, fetchInternalBuildingHeights } from './buildingSources';
import { buildingFacades } from './facades';
import { computeDayProfile, computeMonthlyExposure, pointInRing } from './solarMath';
import { buildSolarReportSnapshot } from './solarReport';
import { renderShadowPanels } from './solarShadowImage';

/**
 * Isti obuhvat koji koristi i karta (`SolarLayer.FETCH_RADIUS_M`).
 *
 * Poznato ograničenje: kraće je od najdužih zimskih sjena, pa osunčanost može
 * ispasti viša nego u stvarnosti. Povećanje plaća se dohvatom, zato ista
 * vrijednost na oba mjesta umjesto tihe razlike između karte i izvještaja.
 */
const FETCH_RADIUS_M = 250;

/**
 * Referentni dan za dnevni profil: proljetna ravnodnevnica.
 *
 * Ne „danas": izvještaj generiran u prosincu i isti izvještaj u lipnju
 * pokazivali bi različite brojke za istu nekretninu, a razlika ne bi bila u
 * nekretnini. Ravnodnevnica je neutralna — ni najduži ni najkraći dan — a
 * godišnju sliku ionako nosi mjesečna tablica.
 */
const REFERENCE_MONTH = 3;
const REFERENCE_DAY = 21;

/**
 * Kat na kojem se mjeri kad ga nitko nije odabrao.
 *
 * Prizemlje je najzasjenjenije, vrh najmanje; prvi kat je najbliži tipičnom
 * stanu i ne laska. Ista zadana vrijednost kao na karti.
 */
const DEFAULT_FLOOR = 1;

/** Visina mjerne točke iznad tla za zadani kat. */
const floorHeightM = (floor) => floor * 3 + 1.5;

/**
 * @param {object} p
 * @param {{lat:number, lon:number}} p.location analizirana adresa
 * @param {number} [p.floor]
 * @param {number} [p.year]
 * @returns {Promise<object|null>} snimka u obliku `buildSolarReportSnapshot`, ili null
 */
export async function buildSolarForReport({
  location,
  floor = DEFAULT_FLOOR,
  year = new Date().getFullYear(),
} = {}) {
  const lat = Number(location?.lat);
  const lon = Number(location?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  try {
    const { buildings } = await fetchBuildingsForScene({
      lat,
      lon,
      radiusM: FETCH_RADIUS_M,
      fetchFromDb: fetchInternalBuildingHeights,
    });
    if (!Array.isArray(buildings) || buildings.length === 0) return null;

    /* Zgrada subjekta je ona u čijem tlocrtu adresa leži. Ne pripisuje se
       susjedna: geokodirana točka zna pasti na pločnik, a i podaci o zgradama
       imaju rupe — male i novije zgrade znaju nedostajati i u DGU i u OSM-u. */
    const subject = buildings.find((b) => Array.isArray(b?.ring) && pointInRing([lon, lat], b.ring));

    const point = { lat, lon };
    const pointH = floorHeightM(floor);

    /* BEZ TLOCRTA — mjeri se TOČKA, ne zgrada.
       Prije se ovdje vraćalo `null` i sekcija je izostajala. Ali izostanak
       tlocrta ne znači izostanak podatka: susjedne zgrade su poznate, pa se
       zna koliko sunca dopire do same adrese. To je manje od onoga što nosi
       puna analiza — nema pročelja, nema kata, nema usporedbe strana — ali je
       mjereno, a ne procijenjeno.

       Vlastita zgrada se NE izuzima iz sjenčanja (`excludeId` je null) jer je
       nema u podacima; sjene padaju samo od susjeda. Naslov i napomena to
       izrijekom kažu — v. `solarSectionTitle` / `solarNotes`. */
    if (!subject) {
      const monthly = computeMonthlyExposure(
        buildings, point, pointH, year, REFERENCE_DAY, null, null
      );
      return buildSolarReportSnapshot({
        building: null,
        point,
        // Kat se ne tvrdi kad se ne zna na kojoj je zgradi.
        floor: null,
        facade: null,
        exposure: {
          dayProfile: computeDayProfile(
            buildings, point, pointH, year, REFERENCE_MONTH, REFERENCE_DAY, null, 20, null
          ),
          monthly,
        },
        facadeExposures: null,
        shadowPanels: renderShadowPanels({
          buildings, subjectId: null, point,
          year, month: REFERENCE_MONTH, day: REFERENCE_DAY,
        }),
        year,
        month: REFERENCE_MONTH,
        day: REFERENCE_DAY,
        stepMin: 20,
        neighbourCount: buildings.length,
      });
    }

    /* `excludeId` izbacuje VLASTITU zgradu iz sjenčanja. Za cjelinu (krov) to
       je točno; za pojedino pročelje ispod se Sunce iza njega broji kao sjena
       preko `facade.azimuth`, pa se vlastita zgrada ne mora vraćati. */
    const exposure = {
      dayProfile: computeDayProfile(
        buildings, point, pointH, year, REFERENCE_MONTH, REFERENCE_DAY, subject.id, 20, null
      ),
      monthly: computeMonthlyExposure(
        buildings, point, pointH, year, REFERENCE_DAY, subject.id, null
      ),
    };

    const facades = buildingFacades(subject.ring, lat);
    const facadeExposures = facades.map((f) => ({
      facade: f,
      monthly: computeMonthlyExposure(
        buildings, f.sample, pointH, year, REFERENCE_DAY, subject.id, f.azimuth
      ),
    }));

    return buildSolarReportSnapshot({
      building: subject,
      point,
      floor,
      // Bez odabrane strane: brojke vrijede za zgradu u cjelini, a usporedba
      // pročelja ispod njih kaže koliko se strane međusobno razlikuju.
      facade: null,
      exposure,
      facadeExposures,
      /* Slike sjena: crtaju se iz iste geometrije, bez karte. Zgrada subjekta
         je istaknuta, pa čitatelj odmah vidi pada li sjena na nju ili s nje. */
      shadowPanels: renderShadowPanels({
        buildings, subjectId: subject.id, point,
        year, month: REFERENCE_MONTH, day: REFERENCE_DAY,
      }),
      year,
      month: REFERENCE_MONTH,
      day: REFERENCE_DAY,
      stepMin: 20,
      neighbourCount: Math.max(0, buildings.length - 1),
    });
  } catch (err) {
    /* Izvještaj se mora izgraditi i bez ovoga. Ali ne tiho: sekcija koja
       nestane bez traga je upravo ono što je ovaj modul i trebao riješiti. */
    // eslint-disable-next-line no-console
    console.warn('Osunčanost nije izračunata za izvještaj; sekcija izostaje', err);
    return null;
  }
}
