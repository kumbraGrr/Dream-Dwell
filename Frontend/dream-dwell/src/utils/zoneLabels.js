/**
 * Hrvatski natpis zone — jedan izvod za model i za sva tri renderera.
 *
 * ZAŠTO POSTOJI
 * ─────────────
 * Natpis je bio privatna kopija u DOCX generatoru (`labelFor`). Čim je model
 * trebao imenovati istu zonu uz prosjek mreže, kopija bi postala druga — a
 * izvještaj bi u dva retka jedan ispod drugoga mogao zvati istu zonu različito.
 *
 * PRAVILO: konfiguracija pobjeđuje. `ClientScoring:ZoneRanking.zoneLabels`
 * dolazi iz baze i drugi grad ondje upisuje svoje nazive. Ugrađeni popis je
 * samo rezerva za zagrebačku instalaciju dok konfiguracija ne stigne; bez
 * njega bi izvještaj ispisivao goli ključ (`county_zagrebacka_wo_city`).
 */

const FALLBACK_HR = {
  city_zagreb: 'Grad Zagreb',
  county_zagrebacka: 'Zagrebačka županija',
  county_zagrebacka_wo_city: 'Zagrebačka županija (bez grada)',
};

/**
 * @param {string|null|undefined} key
 * @param {{zoneLabels?: Record<string,string>}|null} [zoneRanking]
 * @returns {string|null} null kad zona nije poznata — tada se ne imenuje ništa.
 */
export function zoneLabelFor(key, zoneRanking = null) {
  if (!key) return null;
  const fromCfg = zoneRanking?.zoneLabels?.[key];
  if (fromCfg && String(fromCfg).trim()) return String(fromCfg).trim();
  return FALLBACK_HR[key] ?? String(key);
}

/**
 * Postotak koji stoji uz prosjek — MORA biti iz istog skupa kao i on.
 *
 * ZAŠTO
 * ─────
 * Izvještaj je pisao „top 1 % lokacija (Zagreb i okolica)", a odmah ispod
 * „usporedba je napravljena nad 41.322 točaka unutar područja Grad Zagreb,
 * prosjek 4,1/10". Dvije brojke, dva različita skupa, jedna pokraj druge.
 *
 * Mjerodavna je ZONA: mreža pokriva cijelu županiju i većinom je neizgrađena,
 * pa je „top 1 %" nad njom usporedba s praznim poljima. Zonski percentil
 * (`hex_zone_ranks`) mjeri konkurenciju koju kupac doista razmatra.
 *
 * Kad zonskog percentila nema, vraća se ukupni — bez izmišljanja zone.
 *
 * @returns {{percentile: number, zoneKey: string|null, zoneLabel: string|null}|null}
 */
export function preferredPercentile(scoresData, zoneRanking = null) {
  /* `Number(null)` je 0, a 0 je konačan broj — bez ove provjere postotak koji
     ne postoji („nema ranga") izlazi kao „bolja od 0 %". Nula koja JEST
     izmjerena ostaje: i najslabija lokacija u zoni smije to čuti. */
  const num = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v));
  const overall = num(scoresData?.percentileRank);
  const key = scoresData?.primaryZoneKey ?? null;
  const zonal = key != null ? num(scoresData?.zonePercentiles?.[key]) : NaN;

  if (Number.isFinite(zonal)) {
    return { percentile: zonal, zoneKey: key, zoneLabel: zoneLabelFor(key, zoneRanking) };
  }
  if (Number.isFinite(overall)) {
    return { percentile: overall, zoneKey: null, zoneLabel: null };
  }
  return null;
}
