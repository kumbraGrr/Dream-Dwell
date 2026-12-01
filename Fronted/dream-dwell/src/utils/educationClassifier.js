/**
 * Classify an education POI item into one of:
 *   'kindergarten' · 'primary' · 'secondary' · 'tertiary' · null
 *
 * SPEC (business-approved):
 *
 *   1. DB table name is the AUTHORITATIVE source. When `item.tableName`
 *      matches a known dedicated education table, the classification is
 *      determined SOLELY by that table — the item's user-facing name
 *      ("BUKOVAC", "JORDANOVAC", "BAJKA") is ignored.
 *
 *      Known mappings:
 *        Kindergarden     → 'kindergarten'   (note: typo in DB schema)
 *        Kindergarten     → 'kindergarten'
 *        ElementarySchool → 'primary'
 *        Elementary_School → 'primary'
 *        High_school      → 'secondary'
 *        HighSchool       → 'secondary'
 *        SecondarySchool  → 'secondary'
 *        University       → 'tertiary'
 *        Faculty          → 'tertiary'
 *        College          → 'tertiary'
 *
 *   2. Fallback for generic POI items that bypass the dedicated-table override:
 *      classify by fclass column. The values are NOT pure OSM — `POI_fresh`
 *      merges four sources, so `college_university` and `medical_school` sit
 *      next to `university` and `college`. See `_FCLASS_MAP` for the measured
 *      vocabulary and for what is left out on purpose.
 *
 *   3. Items that cannot be classified return `null`. The report should NOT
 *      bucket them as one of the four subtypes — they appear in a separate
 *      "Ostale obrazovne ustanove" tail row.
 *
 *   4. NEVER use the item's display name as a classifier. "BUKOVAC" is a
 *      legitimate kindergarten name with no education keyword in it.
 */
export function classifyEduItem(item) {
  if (item == null) return null;

  // Table name is the authoritative source — check it first.
  const fromTable = tableNameToEduSubtype(item.tableName);
  if (fromTable) return fromTable;

  // Fallback: OSM fclass column (accept both `fclass` and `Type` field names).
  const fc = item.fclass ?? item.Type ?? null;
  return fclassToEduSubtype(fc);
}

// Normalised key → subtype. Keys are lowercased table names (underscores preserved
// where they differ from the camelCase variant).
const _TABLE_MAP = {
  kindergarden:    'kindergarten', // canonical DB typo
  kindergarten:    'kindergarten',
  elementaryschool: 'primary',
  elementary_school: 'primary',
  high_school:     'secondary',
  highschool:      'secondary',
  secondaryschool: 'secondary',
  university:      'tertiary',
  faculty:         'tertiary',
  college:         'tertiary',
};

/**
 * Map a table name to a known education subtype, or null if the table is
 * not a known dedicated education table.
 *
 * Case-insensitive. Tolerates both spellings ("Kindergarden" / "Kindergarten")
 * and underscore vs camelCase variants.
 */
export function tableNameToEduSubtype(tableName) {
  if (tableName == null || String(tableName).trim() === '') return null;
  const key = String(tableName).toLowerCase();
  return _TABLE_MAP[key] ?? null;
}

// fclass values that map to an education subtype.
//
// NOTE: `POI_fresh` is not a pure OSM table — `poi_pipeline.py` merges four
// sources, so the vocabulary is wider than OSM's, and WIDER IS NOT BETTER.
//
// Measured on the live data around one address, every `college_university`
// within 1.25 km was:
//
//     Galbanum                                        ← not an institution
//     Kampusijada                                     ← a student festival
//     Odsjek za povijest Fakulteta hrvatskih studija  ← genuine
//
// One in three. `college` is the same: it carries both "Edukacijsko-
// rehabilitacijski fakultet" and "Callegari". So neither value decides the
// level, and mapping them here put "Kampusijada, 299 m" in a report under
// „Fakulteti i visoka učilišta — najbliže".
//
// Both are therefore absent, and the NAME decides for them, in the keyword
// step: "…Fakulteta hrvatskih studija" matches `fakult`, "Kampusijada"
// matches nothing and lands in „Ostale obrazovne ustanove".
const _FCLASS_MAP = {
  kindergarten: 'kindergarten',
  school:       'primary',
  university:   'tertiary',
  medical_school: 'tertiary',
  law_schools:    'tertiary',
  // Deliberately ABSENT → null, and none of it is an oversight:
  //   • college, college_university — measured as unreliable, see above.
  //   • campus_building — a canteen or a dorm inside a campus is not an
  //     institution. The name decides, not the fclass.
  //   • educational_institution — too generic; covers training centres.
  //   • driving_school, language_school, music_school, dancing_school —
  //     not tertiary education, and not the same kind of amenity.
};

/**
 * Map an OSM fclass value to an education subtype. Used as fallback when
 * the item has no dedicated tableName.
 */
export function fclassToEduSubtype(fclass) {
  if (fclass == null || String(fclass).trim() === '') return null;
  return _FCLASS_MAP[String(fclass).toLowerCase()] ?? null;
}
