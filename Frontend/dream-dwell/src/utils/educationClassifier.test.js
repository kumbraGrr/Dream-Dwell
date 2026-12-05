/**
 * Behavioural spec for educationClassifier.
 *
 * These tests describe what we WANT, not what the legacy code does.
 *
 * Key business rule: the DB table name is the authoritative source. An item
 * called "BUKOVAC" with no education keyword in its name is still a vrtić
 * when it comes from the Kindergarden table.
 */

import {
  classifyEduItem,
  tableNameToEduSubtype,
  fclassToEduSubtype,
} from './educationClassifier';

// ═══════════════════════════════════════════════════════════════════════
// tableNameToEduSubtype — pure name → subtype map
// ═══════════════════════════════════════════════════════════════════════
describe('tableNameToEduSubtype', () => {
  test('"Kindergarden" (DB typo) → kindergarten', () => {
    expect(tableNameToEduSubtype('Kindergarden')).toBe('kindergarten');
  });

  test('"Kindergarten" (correct spelling) → kindergarten', () => {
    expect(tableNameToEduSubtype('Kindergarten')).toBe('kindergarten');
  });

  test('"ElementarySchool" → primary', () => {
    expect(tableNameToEduSubtype('ElementarySchool')).toBe('primary');
  });

  test('"Elementary_School" (underscore variant) → primary', () => {
    expect(tableNameToEduSubtype('Elementary_School')).toBe('primary');
  });

  test('"High_school" (DB underscore form) → secondary', () => {
    expect(tableNameToEduSubtype('High_school')).toBe('secondary');
  });

  test('"HighSchool" (camelCase) → secondary', () => {
    expect(tableNameToEduSubtype('HighSchool')).toBe('secondary');
  });

  test('"SecondarySchool" → secondary', () => {
    expect(tableNameToEduSubtype('SecondarySchool')).toBe('secondary');
  });

  test('"University" → tertiary', () => {
    expect(tableNameToEduSubtype('University')).toBe('tertiary');
  });

  test('"Faculty" → tertiary', () => {
    expect(tableNameToEduSubtype('Faculty')).toBe('tertiary');
  });

  test('"College" → tertiary', () => {
    expect(tableNameToEduSubtype('College')).toBe('tertiary');
  });

  test('Case-insensitive: "kindergarden" lowercased → kindergarten', () => {
    expect(tableNameToEduSubtype('kindergarden')).toBe('kindergarten');
  });

  test('Unknown table name → null', () => {
    expect(tableNameToEduSubtype('POI_fresh')).toBeNull();
    expect(tableNameToEduSubtype('Pharmacy')).toBeNull();
    expect(tableNameToEduSubtype('Settlements')).toBeNull();
  });

  test('null / undefined / empty → null', () => {
    expect(tableNameToEduSubtype(null)).toBeNull();
    expect(tableNameToEduSubtype(undefined)).toBeNull();
    expect(tableNameToEduSubtype('')).toBeNull();
    expect(tableNameToEduSubtype('   ')).toBeNull();
  });
});

// ═══════════════════════════════════════════════════════════════════════
// fclassToEduSubtype — OSM fclass → subtype
// ═══════════════════════════════════════════════════════════════════════
describe('fclassToEduSubtype', () => {
  test('"kindergarten" → kindergarten', () => {
    expect(fclassToEduSubtype('kindergarten')).toBe('kindergarten');
  });

  test('"school" (generic) → primary (most common case)', () => {
    expect(fclassToEduSubtype('school')).toBe('primary');
  });

  /* `college` je MJEREN kao nepouzdan: pod njim stoje i „Edukacijsko-
     rehabilitacijski fakultet" i „Callegari". Odluku nosi naziv, ne vrsta. */
  test('"college" → null (vrsta ne nosi odluku, naziv je nosi)', () => {
    expect(fclassToEduSubtype('college')).toBeNull();
  });

  test('"university" → tertiary', () => {
    expect(fclassToEduSubtype('university')).toBe('tertiary');
  });

  test('"driving_school" → null (not a real school)', () => {
    expect(fclassToEduSubtype('driving_school')).toBeNull();
  });

  test('Case-insensitive: "KINDERGARTEN" → kindergarten', () => {
    expect(fclassToEduSubtype('KINDERGARTEN')).toBe('kindergarten');
  });

  test('null / unknown → null', () => {
    expect(fclassToEduSubtype(null)).toBeNull();
    expect(fclassToEduSubtype('library')).toBeNull();
    expect(fclassToEduSubtype('')).toBeNull();
  });

  /* Sve tri `college_university` točke u krugu od 1,25 km oko jedne adrese:
     „Galbanum", „Kampusijada" (studentski festival) i „Odsjek za povijest
     Fakulteta hrvatskih studija". Jedna od tri. Mapiranje je u izvještaj
     stavilo „Kampusijada | 299 m" pod „Fakulteti i visoka učilišta". */
  test('"college_university" → null: jedna od tri točke bila je ustanova', () => {
    expect(fclassToEduSubtype('college_university')).toBeNull();
  });

  test('naziv preuzima odluku ondje gdje vrsta ne može', () => {
    // Korak s ključnim riječima (EDUCATION_SUBTYPES.tertiary) hvata „fakult".
    expect(classifyEduItem({ fclass: 'college_university', name: 'Kampusijada' })).toBeNull();
    expect(classifyEduItem({ fclass: 'college_university', name: 'Galbanum' })).toBeNull();
  });

  test('"medical_school" i "law_schools" → tertiary (fakulteti, ne škole)', () => {
    expect(fclassToEduSubtype('medical_school')).toBe('tertiary');
    expect(fclassToEduSubtype('law_schools')).toBe('tertiary');
  });

  test('"campus_building" → null: menza na kampusu nije visoko učilište', () => {
    // Namjerno izvan mape — o ovoj vrsti odlučuje IME, u koraku s ključnim
    // riječima, ne sama vrsta.
    expect(fclassToEduSubtype('campus_building')).toBeNull();
  });

  test('"educational_institution" → null: preširoko za razinu', () => {
    expect(fclassToEduSubtype('educational_institution')).toBeNull();
  });

  test('glazbena, plesna i jezična škola nisu visoko obrazovanje', () => {
    expect(fclassToEduSubtype('music_school')).toBeNull();
    expect(fclassToEduSubtype('dance_school')).toBeNull();
    expect(fclassToEduSubtype('language_school')).toBeNull();
  });
});

// ═══════════════════════════════════════════════════════════════════════
// classifyEduItem — composed logic. THIS IS THE MAIN ONE.
// ═══════════════════════════════════════════════════════════════════════
describe('classifyEduItem', () => {
  test('"BUKOVAC" from Kindergarden table → kindergarten (table is truth, name irrelevant)', () => {
    const item = {
      name: 'BUKOVAC',
      tableName: 'Kindergarden',
      columnValues: ['BUKOVAC', 'Bukovačka cesta 221'],
    };
    expect(classifyEduItem(item)).toBe('kindergarten');
  });

  test('"JORDANOVAC" from Kindergarden table → kindergarten', () => {
    const item = { name: 'JORDANOVAC', tableName: 'Kindergarden' };
    expect(classifyEduItem(item)).toBe('kindergarten');
  });

  test('"MALI PRINC" from Kindergarden table → kindergarten', () => {
    expect(classifyEduItem({ name: 'MALI PRINC', tableName: 'Kindergarden' }))
      .toBe('kindergarten');
  });

  test('"OSNOVNA ŠKOLA JORDANOVAC" from ElementarySchool table → primary', () => {
    expect(classifyEduItem({ name: 'OSNOVNA ŠKOLA JORDANOVAC', tableName: 'ElementarySchool' }))
      .toBe('primary');
  });

  test('"Anything" from High_school table → secondary (regardless of name)', () => {
    expect(classifyEduItem({ name: 'Anything', tableName: 'High_school' }))
      .toBe('secondary');
  });

  test('"Filozofski fakultet" from Faculty table → tertiary', () => {
    expect(classifyEduItem({ name: 'Filozofski fakultet', tableName: 'Faculty' }))
      .toBe('tertiary');
  });

  test('Item with empty/missing tableName, fclass=kindergarten → kindergarten', () => {
    const item = { name: 'OSM Vrtić X', tableName: '', fclass: 'kindergarten' };
    expect(classifyEduItem(item)).toBe('kindergarten');
  });

  test('Item with empty tableName, fclass=university → tertiary', () => {
    expect(classifyEduItem({ tableName: null, fclass: 'university' })).toBe('tertiary');
  });

  test('Item with NO tableName AND NO fclass → null', () => {
    expect(classifyEduItem({ name: 'Mystery edu place' })).toBeNull();
  });

  test('Item with unknown tableName AND unknown fclass → null', () => {
    expect(classifyEduItem({ name: 'X', tableName: 'POI_fresh', fclass: 'library' }))
      .toBeNull();
  });

  test('tableName wins over fclass (even if they disagree)', () => {
    // Item is in Kindergarden table but fclass got mislabelled as "school".
    // The table is the truth.
    const item = { name: 'BAJKA', tableName: 'Kindergarden', fclass: 'school' };
    expect(classifyEduItem(item)).toBe('kindergarten');
  });

  test('null/undefined input → null (defensive)', () => {
    expect(classifyEduItem(null)).toBeNull();
    expect(classifyEduItem(undefined)).toBeNull();
    expect(classifyEduItem({})).toBeNull();
  });

  test('Item.Type column (capital T, used by some configs) is recognised', () => {
    // Some configurations expose the type via `Type` field, not `fclass`.
    // Both should be accepted as fallback when tableName is missing.
    expect(classifyEduItem({ tableName: '', Type: 'kindergarten' })).toBe('kindergarten');
  });
});
