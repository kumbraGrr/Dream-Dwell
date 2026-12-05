/**
 * Single source of truth for "risk category" in UI/reports:
 * direct correlation with category configuration flag IsNegative.
 *
 * Note: this intentionally ignores runtime flags like negativeImpactApplies so
 * behavior is fully configuration-driven and predictable across screens.
 */
export function categoryShowsNegativeImpact(s) {
  return !!(s?.isNegative ?? s?.IsNegative);
}

/**
 * Does the negative category actually affect THIS location?
 *
 * Backend (`ScienceBasedScoring.ScoreCategory`) sets NegativeImpactApplies=true
 * only when the nearest hazard polygon is within the category's configured
 * `NegativeImpactMaxDistanceKm`. When it is false, the hazard exists somewhere
 * in the search radius but is too far to be relevant for this address.
 *
 * Returns `true` when the flag is absent (legacy payloads) so we never silently
 * hide a real risk.
 */
export function negativeImpactApplies(s) {
  const flag = s?.negativeImpactApplies ?? s?.NegativeImpactApplies;
  if (flag === undefined || flag === null) return true;
  return !!flag;
}

/**
 * Convert a negative-category score into a human risk level.
 *
 * CRITICAL — the scale is INVERTED relative to normal categories.
 * `ScienceBasedScoring.NegativeCategoryQuality` returns quality 1.0 when the
 * nearest hazard is at or beyond MaxDistanceKm, and `score = 1 + quality * 9`.
 * So for a risk category:
 *
 *     score 10  →  hazard is far away / absent  →  LOWEST risk
 *     score 1   →  hazard is right here         →  HIGHEST risk
 *
 * Reading `score >= 7` as "Visok" (as the report used to) produced statements
 * like "Klizišta: Visok" on a location the very same report described as
 * "van područja registriranog kao nestabilno".
 *
 * @param {object} s Score row for a category where categoryShowsNegativeImpact() is true.
 * @returns {'Nema utjecaja'|'Nizak'|'Srednji'|'Visok'}
 */
export function riskLevelFromNegativeScore(s) {
  if (!negativeImpactApplies(s)) return 'Nema utjecaja';
  const score = Number(s?.score ?? s?.Score);
  if (!Number.isFinite(score)) return 'Nema utjecaja';
  if (score >= 8.5) return 'Nizak';
  if (score >= 6) return 'Nizak';
  if (score >= 4) return 'Srednji';
  return 'Visok';
}

/**
 * Should this risk category be surfaced as a genuine drawback (con / warning)?
 * Only when the impact actually applies AND the score is low enough to matter.
 */
export function negativeCategoryIsAConcern(s) {
  if (!categoryShowsNegativeImpact(s)) return false;
  if (!negativeImpactApplies(s)) return false;
  const score = Number(s?.score ?? s?.Score);
  return Number.isFinite(score) && score < 6;
}

/**
 * Prikazuje li se kategorija u IZVJEŠTAJU (`Categories.ShowInReport`).
 *
 * Operater u Manageru gasi sporedne kategorije (smještaj, turizam, praonice…)
 * iz popisa ocjena, najjačih/slabijih i prednosti/nedostataka. To je ODLUKA
 * PRIKAZA: ocjena ih i dalje sadrži, ukupna brojka se ne mijenja.
 *
 * Zastavica dolazi na retku ocjene (backend je prepisuje iz `Categories`) ili
 * u meti kategorije; nedostaje li — kategorija se prikazuje. Izostanak podatka
 * nikad ne skriva.
 */
export function categoryShownInReport(s, categoryMetaById = null) {
  const own = s?.showInReport ?? s?.ShowInReport;
  if (own === false) return false;
  const id = s?.categoryId ?? s?.CategoryId;
  if (categoryMetaById == null || id == null) return true;
  const meta = categoryMetaById instanceof Map
    ? categoryMetaById.get(Number(id)) ?? categoryMetaById.get(id)
    : categoryMetaById[id];
  return (meta?.showInReport ?? meta?.ShowInReport) !== false;
}

/**
 * Isto pitanje za RENDERER — čita popis iz modela
 * (`categoryDisplay.hiddenCategoryIds`), ne metu kategorija. Bez popisa
 * (stara snimka, poziv bez modela) ništa nije skriveno.
 */
export function hiddenInReport(s, hiddenCategoryIds) {
  if (!Array.isArray(hiddenCategoryIds) || hiddenCategoryIds.length === 0) return false;
  const id = Number(s?.categoryId ?? s?.CategoryId);
  return Number.isFinite(id) && hiddenCategoryIds.includes(id);
}
