/**
 * Isti zaključak / percentili kao u ScoreResults, za statički PDF (bez React-a).
 */

export function formatPct(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(100, n)).toFixed(0);
}

export function zoneLabelForPdf(key, zoneRanking, t) {
  const fromServer = zoneRanking?.zoneLabels?.[key];
  if (fromServer && String(fromServer).trim()) return String(fromServer).trim();
  if (key === 'city_zagreb') return t('scoreResults.zoneCity', 'Grad Zagreb');
  if (key === 'county_zagrebacka') return t('scoreResults.zoneCounty', 'Zagrebačka županija');
  if (key === 'county_zagrebacka_wo_city') return t('scoreResults.zoneCountyWoCity', 'Županija (bez grada)');
  return key || '—';
}

export function primaryZonePercentile(primaryZoneKey, zonePercentiles) {
  if (!primaryZoneKey || !zonePercentiles) return null;
  const v = zonePercentiles[primaryZoneKey];
  if (v === null || v === undefined || v === '') return null; // Number(null) je 0
  return Number.isFinite(Number(v)) ? Number(v) : null;
}

/**
 * Ključ i18n pod scoreResults.* — isti pragovi kao ScoreResults.
 */
export function computeVerdictKey(totalScore, overallPercentile, primaryZonePct) {
  const score = Number(totalScore);
  /* Zona adrese je mjerodavna, kao u `buildScoreVerdict` i `preferredPercentile`.
     Maksimum s ukupnim postotkom uzimao je gotovo uvijek UKUPNI — mrežu koja je
     većinom polja izvan grada (ocjena 6,0: 95 % ukupno, 74 % u gradu) — pa je
     karta lokaciju zvala „izvrsnom" uz gradski rang koji to ne opravdava.
     `Number(null)` je 0, zato izričita provjera nepostojanja. */
  const num = (v) => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const zonePct = num(primaryZonePct);
  const bestPct = zonePct != null ? zonePct : num(overallPercentile);
  if (!Number.isFinite(score)) return null;
  if (score >= 8.5 && bestPct != null && bestPct >= 90) return 'interpretationExcellent';
  if (score >= 7.0 && bestPct != null && bestPct >= 70) return 'interpretationVeryGood';
  if (score >= 6.0) return 'interpretationGood';
  if (score >= 4.0) return 'interpretationAverage';
  return 'interpretationBelow';
}

export function computeGapNotePlain({ zonePercentiles, overallPercentile, zoneRanking, t }) {
  if (!zonePercentiles) return null;
  const cityPct = zonePercentiles.city_zagreb;
  const countyPct = zonePercentiles.county_zagrebacka;
  const widePct = Number.isFinite(Number(countyPct)) ? Number(countyPct) : Number(overallPercentile);
  const cityNum = Number(cityPct);
  if (!Number.isFinite(cityNum) || !Number.isFinite(widePct)) return null;
  if (Math.abs(widePct - cityNum) < 3) return null;
  const wideZone = Number.isFinite(Number(countyPct))
    ? zoneLabelForPdf('county_zagrebacka', zoneRanking, t)
    : t('scoreResults.zagrebPercentileSuffix', 'Zagrebačka županija').replace(/\s*\(.*\)\s*$/, '');
  const raw = t('scoreResults.interpretationGapNote', {
    cityPct: formatPct(cityNum),
    widePct: formatPct(widePct),
    cityZone: zoneLabelForPdf('city_zagreb', zoneRanking, t),
    wideZone,
  });
  return String(raw).replace(/\*\*/g, '');
}
