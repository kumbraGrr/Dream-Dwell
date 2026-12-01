/**
 * The report model — one async entry point that every output renders from.
 *
 * WHY
 * ───
 * The share flow built a snapshot through `buildShareReportSnapshot`, but the
 * DOCX and the PDF each assembled their own data on the way to the page. The
 * DOCX went furthest: it issued three fetches of its own and printed an
 * unfiltered **mean** €/m² from `stats-by-settlement`, while the web report
 * printed a **median** resolved through the configured `MarketPriceLevels`
 * chain with a geocode-precision filter. Two documents about one address,
 * quoting two different prices, both labelled "prosječne cijene".
 *
 * Resolving the market context is asynchronous, and `buildShareReportSnapshot`
 * is deliberately synchronous, so that step lives here. Everything else is the
 * snapshot as-is: this module is a thin async shell, not a second model.
 *
 * Renderers must not fetch. If a renderer needs a number, it belongs here.
 */

import {
  buildShareReportSnapshot,
  resolveAdministrativeUnits,
} from './buildShareReportSnapshot';
import { resolveMarketContext, DEFAULT_PROPERTY_TYPE } from './marketPrices';
import {
  REPORT_SECTION_CATALOG,
  getDisabledReportSectionKeys,
} from '../config/reportSections';
import { fetchScoreBenchmark } from './scoreBenchmark';
import { findSettlementPolygon } from './reportContent';
import { fetchCarReachCounts } from './carReach';
import { getEffectiveScoringConfig } from '../config/scoringConfig';
import { buildSolarForReport } from './solarAuto';
import { fetchCityConnections } from './cityConnections';
import { fetchPlannedProjectsNear } from './plannedProjectsFetch';

/**
 * Koje sekcije ovaj dokument DOISTA ispisuje.
 *
 * ZAŠTO JE OVO OVDJE
 * ──────────────────
 * `buildSwot` izostavlja priliku koja samo prepričava sekciju koju čitatelj
 * ionako vidi — ali o vidljivosti zaključuje iz `visibleSections`, a interni
 * put (Word/PDF iz `Details`) to polje nikad nije slao. `null` se ondje čita
 * kao „ništa nije vidljivo", pa su ulazile SVE takve prilike, uključujući
 *
 *     „Gusta mreža obrazovnih ustanova — vrtići i škole uglavnom u pješačkom
 *      dometu."
 *
 * tri kartice ispod tablice koja za istu adresu piše 0, 0, 0, 0. Tvrdnja nije
 * bila samo ponovljena nego i neistinita, jer je izvedena iz OCJENE
 * kategorije (široki radijus), a tablica iz BROJA u dosegu.
 *
 * Interni izvještaj ispisuje cijeli katalog osim onoga što je operater ugasio
 * u Manageru — dakle točno to je njegov popis vidljivih sekcija.
 *
 * Kad se popis ne može dohvatiti, vraća se `null` i vrijedi staro ponašanje:
 * ne znati nije isto što i znati da je prazno.
 */
async function resolveRenderedSections() {
  try {
    const disabled = await getDisabledReportSectionKeys();
    return Object.keys(REPORT_SECTION_CATALOG).filter((key) => !disabled.has(key));
  } catch {
    return null;
  }
}

/**
 * Resolve the market context for a location.
 *
 * Two subtleties, both of which silently produced "no data" before:
 *
 *  - The settlement name must come from the SAME layer the price aggregation
 *    joins against (`Settlements`), not from Nominatim. Nominatim returns the
 *    mjesni odbor ("Stenjevec - sjever") in `suburb`, which need not exist in
 *    the price layer, and a name mismatch reads exactly like an empty area.
 *  - `address.city_district` is, for many Zagreb addresses, literally "Zagreb".
 *    `resolveAdministrativeUnits` digs the real "Gradska četvrt …" out of the
 *    display name, the same way the cover page does.
 *
 * Returns null on any failure — the report then says so, rather than printing
 * a figure it cannot stand behind.
 */
export async function resolveMarketContextForLocation({
  configPolygons,
  selectedAddress,
  selectedAddressDetails,
  selectedLocation = null,
  propertyType = DEFAULT_PROPERTY_TYPE,
  authHeaders,
}) {
  try {
    const settlementPolygon = findSettlementPolygon(configPolygons, selectedLocation);
    const settlementForMarket =
      settlementPolygon?.columnValues?.[0] ||
      selectedAddressDetails?.suburb ||
      selectedAddressDetails?.neighbourhood ||
      '';

    const cityForMarket =
      selectedAddressDetails?.city || selectedAddressDetails?.town || '';
    const { cityDistrict: resolvedDistrict } = resolveAdministrativeUnits(
      selectedAddressDetails || {},
      selectedAddress,
      cityForMarket
    );

    return await resolveMarketContext({
      settlementName: settlementForMarket,
      cityDistrict: resolvedDistrict || selectedAddressDetails?.city_district || '',
      city: cityForMarket,
      propertyType,
      authHeaders,
    });
  } catch (err) {
    console.warn('Market price resolution failed; report will note missing data', err);
    return null;
  }
}

/**
 * Build the full report model.
 *
 * Same arguments as `buildShareReportSnapshot`, minus `marketContext` (resolved
 * here) and plus `propertyType`. Pass an already-resolved `marketContext` to
 * skip the network round-trip when the caller has one.
 *
 * @returns {Promise<object>} the model — see buildShareReportSnapshot for shape
 */
export async function buildReportModel({
  marketContext = undefined,
  propertyType = DEFAULT_PROPERTY_TYPE,
  authHeaders,
  ...snapshotArgs
}) {
  const resolved =
    marketContext !== undefined
      ? marketContext
      : await resolveMarketContextForLocation({
          configPolygons: snapshotArgs.configPolygons,
          selectedAddress: snapshotArgs.selectedAddress,
          selectedAddressDetails: snapshotArgs.selectedAddressDetails,
          selectedLocation: snapshotArgs.selectedLocation,
          propertyType,
          authHeaders,
        });

  /* Kupčev put šalje svoj popis (`analysis.enabledSections`); interni ga nije
     slao nikad — v. `resolveRenderedSections`. `?? undefined` jer se `null`
     ovdje mora moći razlikovati od „nije poslano". */
  const visibleSections =
    snapshotArgs.visibleSections !== undefined && snapshotArgs.visibleSections !== null
      ? snapshotArgs.visibleSections
      : await resolveRenderedSections();

  /* Prosjek mreže uz percentil — bez njega „top 4 %" nije provjerljiv iz
     dokumenta. Dohvat je ovdje jer rendereri ne smiju na mrežu; kad padne,
     vrijednost je `null` i sekcija izostaje. Nepoznato nije prosjek 0. */
  /* ZONA SE NE POGAĐA I NE ZAKUCAVA. `primaryZoneKey` dolazi s backenda iz
     `ST_Intersects` nad `Admin_areas`, redoslijedom iz
     `ClientScoring:ZoneRanking.PrimaryDetectionOrder`: adresa unutar poligona
     grada daje `city_zagreb`, inače poligon županije daje
     `county_zagrebacka_wo_city`. Drugi grad upiše svoje poligone i ključeve i
     ovaj kod ostaje isti.

     Prosjek MORA biti iz iste zone iz koje je i percentil. Bez toga se gradska
     adresa uspoređivala s cijelom mrežom — pola milijuna ćelija županije,
     većinom polja, prosjek 2,9/10 — pa je „top 1 %" mjerilo prazninu, a ne
     konkurenciju. */
  const primaryZoneKey = snapshotArgs.scoresData?.primaryZoneKey ?? null;

  /* Natpisi zona dolaze iz iste konfiguracije koju čita i ekran s ocjenama
     (`ClientScoring:ZoneRanking.zoneLabels`), pa izvještaj i ekran zovu zonu
     istim imenom. Dohvat je keširan; kad padne, `zoneLabelFor` ima ugrađenu
     rezervu. */
  const zoneRanking = await getEffectiveScoringConfig()
    .then((cfg) => cfg?.zoneRanking ?? null)
    .catch(() => null);

  const scoreBenchmark = await fetchScoreBenchmark({
    headers: typeof authHeaders === 'function' ? authHeaders() : authHeaders,
    zone: primaryZoneKey,
  });

  /* OSUNČANOST BEZ KARTE.
     Sekcija je dosad dolazila isključivo iz `SolarLayer` — lanac od pet karika
     u kojem je dovoljno da jedna nedostaje pa tiho izostane, što se i dogodilo.
     Kupca ne zanima je li operater otvorio sloj, nego na koju stranu gleda
     stan, pa se isti izračun radi iz koordinata adrese.

     Snimka s karte IMA PREDNOST: ona nosi konkretan kat i stranu koju je
     operater odabrao, a ova je zadana (prvi kat, cijela zgrada + usporedba
     pročelja). Kad zgrada nije pronađena ili dohvat padne, vrijednost je
     `null` i sekcija izostaje — prazna tablica je gora od nikakve. */
  const solar = snapshotArgs.solar
    ?? (await buildSolarForReport({ location: snapshotArgs.selectedLocation }));

  /* Brojke za tablicu „Dostupnost automobilom" — točke na karti sežu samo do
     15 min hoda, pa ih mora prebrojati server (v. carReach.js). */
  const carReachCounts = snapshotArgs.carReachCounts !== undefined
    ? snapshotArgs.carReachCounts
    : await fetchCarReachCounts({
        location: snapshotArgs.selectedLocation,
        headers: typeof authHeaders === 'function' ? authHeaders() : authHeaders,
      });

  /* Prometna povezanost s ključnim točkama grada (sekcija 2 i „Udaljenost do
     centra"). Do sada ju je Word dohvaćao SAM pri svakom izvozu, a PDF svoj
     dio zasebno — dva izvora, a uz to pomaknuta za dva sata (v.
     `cityConnections.js`). `null` od pozivatelja = ne dohvaćaj (kupčev put:
     interne rute traže Keycloak). */
  const cityConnections = snapshotArgs.cityConnections !== undefined
    ? snapshotArgs.cityConnections
    : await (async () => {
        try {
          const ConfigService = (await import('../services/ConfigurationManagerService')).default;
          return await fetchCityConnections({
            service: new ConfigService(),
            home: snapshotArgs.selectedLocation,
          });
        } catch {
          return null;
        }
      })();

  /* Planirani gradski zahvati u blizini (faza D, ključ `planned_projects`) —
     samo PRIHVAĆENI kandidati, informativno, bez utjecaja na ocjenu. Isti
     endpoint služi i kupcu: s njegovim zaglavljima backend sam provjeri je li
     sekcija plaćena (403 → `null` → blok izostaje). `null` od pozivatelja =
     ne dohvaćaj (kupac sekciju nije platio — poziv bi bio uzaludan). */
  const plannedProjects = snapshotArgs.plannedProjects !== undefined
    ? snapshotArgs.plannedProjects
    : await fetchPlannedProjectsNear({
        location: snapshotArgs.selectedLocation,
        headers: typeof authHeaders === 'function' ? authHeaders() : authHeaders,
      });

  return buildShareReportSnapshot({
    ...snapshotArgs,
    carReachCounts,
    cityConnections,
    plannedProjects,
    visibleSections,
    scoreBenchmark,
    zoneRanking,
    solar,
    marketContext: resolved,
    propertyType,
  });
}
