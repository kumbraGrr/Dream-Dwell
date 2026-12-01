/**
 * Behavioural spec for educationBuckets — with the emphasis on what the
 * section does when a level has NOTHING inside the reporting radius.
 *
 * The bug these tests pin down: the table printed "0 | —" and a sentence
 * saying the nearest institution was "outside the analysed zone", while that
 * institution was already in memory. `get-points` queries the 15-minute
 * pedestrian isochrone, not a 500 m circle, so items past the radius arrive
 * with every response — they were simply thrown away before bucketing.
 */

import {
  buildEducationBuckets,
  dropDuplicateEducationItems,
  formatEducationNearest,
  formatEducationMissingNote,
  EDU_RADIUS_KM,
} from './educationBuckets';

/** Point item in the shape `groupItemsByCategory` produces. */
const poi = (name, tableName, distanceKm, extra = {}) => ({
  name,
  tableName,
  distance: distanceKm,
  type: 'point',
  columnValues: [name],
  // Distinct coordinates so de-duplication does not merge the fixtures.
  reprojectedY: 45.8 + distanceKm / 100,
  reprojectedX: 15.9 + distanceKm / 100,
  ...extra,
});

const entry = (category, items) => ({ category, count: items.length, items });

// ═══════════════════════════════════════════════════════════════════════
// nearestOutside — the point of the whole change
// ═══════════════════════════════════════════════════════════════════════
describe('nearestOutside', () => {
  const buckets = () =>
    buildEducationBuckets({
      eduCategories: [
        entry('Obrazovne institucije', [
          poi('OŠ STENJEVEC', 'ElementarySchool', 0.28),
          // Fakultet i srednja škola su IZVAN 500 m, ali unutar izokrone.
          poi('FAKULTET STROJARSTVA', 'University', 0.83),
          poi('GIMNAZIJA LUCIJANA VRANJANINA', 'High_school', 1.05),
        ]),
      ],
    });

  test('razina bez ustanove u radijusu dobiva najbližu izvan njega', () => {
    const tertiary = buckets().summary.find((r) => r.key === 'tertiary');
    expect(tertiary.count).toBe(0);
    expect(tertiary.nearestM).toBeNull();
    expect(tertiary.nearestOutside).toEqual({
      // `toTitleCaseHr` spušta samo riječi sa svog MINOR popisa; „strojarstva"
      // na njemu nije, pa ostaje velikim slovom.
      name: 'Fakultet Strojarstva',
      distanceM: 830,
    });
  });

  test('stavke izvan radijusa NE ulaze u broj', () => {
    const s = buckets().summary;
    expect(s.find((r) => r.key === 'primary').count).toBe(1);
    expect(s.find((r) => r.key === 'secondary').count).toBe(0);
    expect(s.find((r) => r.key === 'tertiary').count).toBe(0);
  });

  test('razina koja ustanovu IMA u radijusu ne treba onu izvan', () => {
    const primary = buckets().summary.find((r) => r.key === 'primary');
    expect(primary.nearestM).toBe(280);
  });

  test('razina bez ijedne ustanove — ni u radijusu ni izvan — ostaje null', () => {
    const kg = buckets().summary.find((r) => r.key === 'kindergarten');
    expect(kg.count).toBe(0);
    expect(kg.nearestOutside).toBeNull();
  });

  test('najbliža izvan zone je doista najbliža, ne prva viđena', () => {
    const b = buildEducationBuckets({
      eduCategories: [
        entry('Fakulteti', [
          poi('DALEKI FAKULTET', 'University', 1.4),
          poi('BLIŽI FAKULTET', 'University', 0.7),
        ]),
      ],
    });
    expect(b.summary.find((r) => r.key === 'tertiary').nearestOutside).toEqual({
      name: 'Bliži fakultet',
      distanceM: 700,
    });
  });
});

// ═══════════════════════════════════════════════════════════════════════
// Doseg je izokrona od 15 minuta, ne krug od 500 m
// ═══════════════════════════════════════════════════════════════════════
describe('doseg', () => {
  /* Izokrona uz prometnicu seže dalje nego preko bloka bez prolaza. Ova
     lažna izokrona prima SVE osim jedne točke, da se vidi da odlučuje
     geometrija, a ne polumjer. */
  const svePrima = (lon) => lon < 15.95;

  test('stavka na 800 m ULAZI u broj kad je unutar izokrone', () => {
    const b = buildEducationBuckets({
      eduCategories: [
        entry('Obrazovne institucije', [poi('OŠ DALEKA', 'ElementarySchool', 0.8)]),
      ],
      insideReach: (lon) => svePrima(lon),
    });
    const primary = b.summary.find((r) => r.key === 'primary');
    // S krugom od 0,5 km ovo bi bilo 0 — i tako je i bilo.
    expect(primary.count).toBe(1);
    expect(primary.nearestM).toBe(800);
    expect(b.usingReach).toBe(true);
    expect(b.reachLabel).toBe('u dometu od 15 minuta hoda');
    expect(b.reachShort).toBe('15 min hoda');
  });

  test('stavka na 200 m IZLAZI iz broja kad je izvan izokrone', () => {
    const b = buildEducationBuckets({
      eduCategories: [
        entry('Obrazovne institucije', [
          poi('OŠ PREKO PRUGE', 'ElementarySchool', 0.2, { reprojectedX: 15.99, reprojectedY: 45.8 }),
        ]),
      ],
      insideReach: (lon) => svePrima(lon),
    });
    const primary = b.summary.find((r) => r.key === 'primary');
    expect(primary.count).toBe(0);
    expect(primary.nearestOutside).toEqual({ name: 'Oš Preko Pruge', distanceM: 200 });
  });

  test('bez izokrone se pada na krug, i natpis to kaže', () => {
    const b = buildEducationBuckets({
      eduCategories: [entry('Obrazovne institucije', [poi('OŠ DALEKA', 'ElementarySchool', 0.8)])],
    });
    expect(b.usingReach).toBe(false);
    expect(b.reachLabel).toBe('u krugu od 500 m');
    expect(b.summary.find((r) => r.key === 'primary').count).toBe(0);
  });
});

// ═══════════════════════════════════════════════════════════════════════
// De-duplikacija: ista škola iz dvije tablice
// ═══════════════════════════════════════════════════════════════════════
describe('de-duplikacija po koordinatama', () => {
  test('zadržava se BLIŽA kopija, ne prva u nizu', () => {
    const coords = { reprojectedY: 45.81, reprojectedX: 15.91 };
    const b = buildEducationBuckets({
      eduCategories: [
        // Generički OSM sloj dolazi prvi i nosi lošiju udaljenost.
        entry('POI', [poi('OŠ STENJEVEC', 'POI_fresh', 0.31, { ...coords, fclass: 'school' })]),
        entry('Osnovne škole', [poi('OŠ STENJEVEC', 'ElementarySchool', 0.28, coords)]),
      ],
    });
    const primary = b.summary.find((r) => r.key === 'primary');
    expect(primary.count).toBe(1);
    expect(primary.nearestM).toBe(280);
  });
});

// ═══════════════════════════════════════════════════════════════════════
// formatEducationNearest — jedan formatter za DOCX, PDF i web
// ═══════════════════════════════════════════════════════════════════════
describe('formatEducationNearest', () => {
  test('ustanova u radijusu → gola udaljenost', () => {
    expect(formatEducationNearest({ nearestM: 280 })).toBe('280 m');
  });

  test('samo izvan radijusa → udaljenost s napomenom', () => {
    expect(
      formatEducationNearest({ nearestM: null, nearestOutside: { name: 'X', distanceM: 830 } })
    ).toBe('830 m (izvan dometa)');
  });

  test('ništa ni izvan → crtica', () => {
    expect(formatEducationNearest({ nearestM: null, nearestOutside: null })).toBe('—');
  });

  test('starija zamrznuta snimka (bez `nearestOutside`) → crtica, kao i prije', () => {
    expect(formatEducationNearest({ category: 'Fakulteti', count: 0, nearestM: null })).toBe('—');
  });
});

// ═══════════════════════════════════════════════════════════════════════
// formatEducationMissingNote — rečenica koja imenuje, a ne nagoviješta
// ═══════════════════════════════════════════════════════════════════════
describe('formatEducationMissingNote', () => {
  test('imenuje najbližu ustanovu izvan zone', () => {
    const note = formatEducationMissingNote(
      [
        { category: 'Vrtići', count: 2, nearestM: 140, nearestOutside: null },
        {
          category: 'Srednje škole',
          count: 0,
          nearestM: null,
          nearestOutside: { name: 'Gimnazija Lucijana Vranjanina', distanceM: 1050 },
        },
      ],
      EDU_RADIUS_KM
    );
    expect(note).toContain('srednje škole');
    expect(note).toContain('Gimnazija Lucijana Vranjanina');
    expect(note).toContain('1050 m');
    expect(note).not.toContain('vrtići');
  });

  test('razdvaja „znamo najbližu" od „nema podataka"', () => {
    const note = formatEducationMissingNote(
      [
        {
          category: 'Fakulteti i visoka učilišta',
          count: 0,
          nearestM: null,
          nearestOutside: { name: 'FSB', distanceM: 830 },
        },
        { category: 'Vrtići', count: 0, nearestM: null, nearestOutside: null },
      ],
      EDU_RADIUS_KM
    );
    expect(note).toContain('Najbliže izvan dosega:');
    expect(note).toContain('nema podataka ni u širem pješačkom dometu');
  });

  test('natpis dosega ulazi u rečenicu umjesto polumjera', () => {
    const note = formatEducationMissingNote(
      [{ category: 'Fakulteti i visoka učilišta', count: 0, nearestM: null, nearestOutside: null }],
      'u dometu od 15 minuta hoda'
    );
    expect(note).toMatch(/^U dometu od 15 minuta hoda nije prepoznato:/);
    expect(note).not.toContain('radijusu');
  });

  test('sve razine pokrivene → nema rečenice', () => {
    expect(
      formatEducationMissingNote([
        { category: 'Vrtići', count: 3, nearestM: 140 },
        { category: 'Osnovne škole', count: 1, nearestM: 280 },
      ])
    ).toBe('');
  });

  test('radijus se piše hrvatskim decimalnim zarezom', () => {
    const note = formatEducationMissingNote(
      [{ category: 'Vrtići', count: 0, nearestM: null, nearestOutside: null }],
      0.5
    );
    expect(note).toContain('0,5 km');
  });
});

// ═══════════════════════════════════════════════════════════════════════
// Zatečeno ponašanje koje se NIJE smjelo promijeniti
// ═══════════════════════════════════════════════════════════════════════
describe('nepromijenjeno', () => {
  test('poligoni i dalje ne ulaze u kante', () => {
    const b = buildEducationBuckets({
      eduCategories: [
        entry('Obrazovne institucije', [
          { ...poi('ŠKOLSKO DVORIŠTE', 'ElementarySchool', 0.2), type: 'polygon' },
        ]),
      ],
    });
    expect(b.summary.find((r) => r.key === 'primary').count).toBe(0);
  });

  test('stavka bez brojčane udaljenosti se preskače', () => {
    const b = buildEducationBuckets({
      eduCategories: [entry('Obrazovne institucije', [poi('BEZ UDALJENOSTI', 'ElementarySchool', null)])],
    });
    expect(b.summary.find((r) => r.key === 'primary').count).toBe(0);
    expect(b.summary.find((r) => r.key === 'primary').nearestOutside).toBeNull();
  });

  test('`missingLevels` i dalje nabraja razine bez ustanove u radijusu', () => {
    const b = buildEducationBuckets({
      eduCategories: [entry('Osnovne škole', [poi('OŠ STENJEVEC', 'ElementarySchool', 0.28)])],
    });
    expect(b.missingLevels).toEqual(
      expect.arrayContaining(['Vrtići', 'Srednje škole', 'Fakulteti i visoka učilišta'])
    );
    expect(b.missingLevels).not.toContain('Osnovne škole');
  });
});

// ═══════════════════════════════════════════════════════════════════════
// Ista ustanova na više adresa nije više ustanova
// ═══════════════════════════════════════════════════════════════════════
describe('objekti iste ustanove', () => {
  /* Nalaz iz izdanog izvještaja: „Vrtići — najbliže" imao je tri retka
     „Sunčana" (947, 947, 949 m). To su tri zgrade jednog vrtića — u OSM-u
     „(objekt Sunčana zraka / kućica / priča)". Ulazile su i u popis i u broj. */
  /* U izvještaju su sva tri retka pisala doslovno „Sunčana" — gradska tablica
     vrtića ima jedan redak po OBJEKTU, a svi nose isto ime ustanove. */
  const suncana = (nudge, d) => ({
    ...poi('SUNČANA', 'Kindergarden', d),
    // Tri objekta jednog vrtića stoje desetak metara jedan od drugoga.
    reprojectedY: 45.8095,
    reprojectedX: 15.9095 + nudge,
  });

  /* `insideReach: () => true` jer se ovdje ne ispituje doseg nego sažimanje.
     Bez toga bi sve pale izvan rezervnog kruga od 0,5 km i broj bi bio 0 —
     što je prva verzija ovih testova i pokazala. */
  const b = () =>
    buildEducationBuckets({
      insideReach: () => true,
      eduCategories: [
        entry('Vrtići', [
          poi('KOCKICA', 'Kindergarden', 0.564),
          suncana(0, 0.947),
          suncana(0.00008, 0.947),
          suncana(0.00016, 0.949),
        ]),
      ],
    });

  test('broje se USTANOVE, ne zgrade', () => {
    // Prije: 4. Kockica + jedna Sunčana = 2.
    expect(b().summary.find((r) => r.key === 'kindergarten').count).toBe(2);
  });

  test('zadržava se NAJBLIŽI objekt', () => {
    const rows = b().topByCategory.find((x) => x.key === 'kindergarten').rows;
    const suncanaRow = rows.find((r) => r.name.toLowerCase().includes('sunčana'));
    expect(suncanaRow.distanceM).toBe(947);
  });

  test('broj objekata se navodi, ne prešućuje', () => {
    const rows = b().topByCategory.find((x) => x.key === 'kindergarten').rows;
    const suncanaRow = rows.find((r) => r.name.toLowerCase().includes('sunčana'));
    expect(suncanaRow.objectCount).toBe(3);
    expect(suncanaRow.name).toContain('(3 objekta)');
  });

  test('popis nema tri retka istog imena', () => {
    const rows = b().topByCategory.find((x) => x.key === 'kindergarten').rows;
    expect(rows).toHaveLength(2);
  });

  /* Dvije ustanove istog imena u različitim krajevima su DVIJE ustanove.
     Zato se gleda udaljenost među točkama, ne samo ime. */
  test('isti naziv daleko jedan od drugoga ostaje odvojen', () => {
    const far = buildEducationBuckets({
      insideReach: () => true,
      eduCategories: [
        entry('Vrtići', [
          { ...poi('BAMBI', 'Kindergarden', 0.2), reprojectedY: 45.8, reprojectedX: 15.9 },
          // ~800 m dalje — iznad praga od 300 m.
          { ...poi('BAMBI', 'Kindergarden', 0.9), reprojectedY: 45.807, reprojectedX: 15.9 },
        ]),
      ],
    });
    expect(far.summary.find((r) => r.key === 'kindergarten').count).toBe(2);
  });

  /* Ispod 50 m naziv više ne odlučuje: toliko blizu je isti objekt. Provjereno
     na terenu — tri „Sunčane" iz izvještaja razmaknute su oko dva metra.
     Dvije RAZLIČITE obrazovne ustanove pedeset metara jedna od druge praktički
     ne postoje, dok isti objekt zapisan iz dva izvora postoji stalno. */
  test('ispod 50 m spaja se i kad se nazivi razlikuju', () => {
    const b2 = buildEducationBuckets({
      insideReach: () => true,
      eduCategories: [
        entry('Vrtići', [
          // ~8 m razmaka
          { ...poi('SUNČANA ZRAKA', 'Kindergarden', 0.9), reprojectedY: 45.81, reprojectedX: 15.91 },
          { ...poi('SUNČANA KUĆICA', 'Kindergarden', 0.9), reprojectedY: 45.81, reprojectedX: 15.9101 },
        ]),
      ],
    });
    expect(b2.summary.find((r) => r.key === 'kindergarten').count).toBe(1);
  });

  test('iznad 50 m različiti nazivi ostaju dvije ustanove', () => {
    const b3 = buildEducationBuckets({
      insideReach: () => true,
      eduCategories: [
        entry('Vrtići', [
          // ~220 m razmaka: preko praga blizine, a nazivi se razlikuju.
          { ...poi('SUNCE', 'Kindergarden', 0.9), reprojectedY: 45.81, reprojectedX: 15.91 },
          { ...poi('SUNCE I MORE', 'Kindergarden', 0.9), reprojectedY: 45.812, reprojectedX: 15.91 },
        ]),
      ],
    });
    expect(b3.summary.find((r) => r.key === 'kindergarten').count).toBe(2);
  });

  test('bez imena odlučuje samo blizina', () => {
    /* Prazan naziv ne može potvrditi istovjetnost, ali ni opovrgnuti je —
       pa vrijedi isključivo prag blizine. */
    const near = buildEducationBuckets({
      insideReach: () => true,
      eduCategories: [
        entry('Vrtići', [
          { ...poi('', 'Kindergarden', 0.3), columnValues: [], reprojectedY: 45.8, reprojectedX: 15.9 },
          // ~11 m — ispod praga, spaja se.
          { ...poi('', 'Kindergarden', 0.31), columnValues: [], reprojectedY: 45.8001, reprojectedX: 15.9 },
        ]),
      ],
    });
    expect(near.summary.find((r) => r.key === 'kindergarten').count).toBe(1);

    const apart = buildEducationBuckets({
      insideReach: () => true,
      eduCategories: [
        entry('Vrtići', [
          { ...poi('', 'Kindergarden', 0.3), columnValues: [], reprojectedY: 45.8, reprojectedX: 15.9 },
          // ~220 m — bez imena se ne smije spojiti.
          { ...poi('', 'Kindergarden', 0.32), columnValues: [], reprojectedY: 45.802, reprojectedX: 15.9 },
        ]),
      ],
    });
    expect(apart.summary.find((r) => r.key === 'kindergarten').count).toBe(2);
  });
});

// ═══════════════════════════════════════════════════════════════════════
// Jedna ustanova ne smije biti dvije ustanove
// ═══════════════════════════════════════════════════════════════════════
describe('dropDuplicateEducationItems — glazbena škola s Korajca 37', () => {
  /* Zapis iz izdanog izvještaja: glazbena škola na 869 m postoji i u
     `ElementarySchool` i u `High_school`, s IDENTIČNIM koordinatama.
     1.4 i 4.1 su ju brojale dvaput („Osnovne 2" + „Srednje 2" za tri zgrade),
     a 1.5, koja je dedup imala, jednom („2 + 1"). */
  const at = (lat, lon) => ({ reprojectedY: lat, reprojectedX: lon });
  const glazbena = (tableName) => ({
    name: 'Glazbena škola "bonar"',
    tableName,
    distance: 0.869,
    type: 'point',
    columnValues: ['Glazbena škola "bonar"'],
    ...at(45.80512, 15.88901),
  });

  const osnovne = entry('Osnovne škole', [
    poi('Osnovna škola Ante Kovačića', 'ElementarySchool', 0.771),
    glazbena('ElementarySchool'),
  ]);
  const srednje = entry('Srednje škole', [
    glazbena('High_school'),
    poi('Gimnazija Lucijana Vranjanina', 'High_school', 1.019),
  ]);
  const ducani = entry('Dućani', [poi('Konzum', 'POI_fresh', 0.009)]);

  const isEdu = (e) => e.category === 'Osnovne škole' || e.category === 'Srednje škole';

  it('ista zgrada ostaje u samo jednoj obrazovnoj kategoriji', () => {
    const out = dropDuplicateEducationItems([osnovne, srednje, ducani], isEdu);
    const counts = Object.fromEntries(out.map((e) => [e.category, e.items.length]));

    // Troje ustanova, ne četvero.
    expect(counts['Osnovne škole'] + counts['Srednje škole']).toBe(3);
    // Najbliži zapis pobjeđuje, pa glazbena ostaje pod osnovnima — kao u 1.5.
    expect(counts['Osnovne škole']).toBe(2);
    expect(counts['Srednje škole']).toBe(1);
  });

  it('1.4 / 4.1 sada broje isto što i 1.5', () => {
    const pruned = dropDuplicateEducationItems([osnovne, srednje, ducani], isEdu);
    const buckets = buildEducationBuckets({
      eduCategories: pruned.filter(isEdu),
      radiusKm: 1.25,
    });
    const bySection15 = Object.fromEntries(
      buckets.summary.map((r) => [r.key, r.count])
    );
    const byTables = Object.fromEntries(
      pruned.filter(isEdu).map((e) => [e.category, e.items.length])
    );

    expect(byTables['Osnovne škole']).toBe(bySection15.primary);
    expect(byTables['Srednje škole']).toBe(bySection15.secondary);
  });

  it('neobrazovne kategorije se ne diraju', () => {
    /* Ljekarna i trgovina u istoj zgradi SU dva sadržaja — pravilo vrijedi
       samo unutar obrazovanja. */
    const ljekarna = entry('Ljekarne', [{ ...poi('Ljekarna', 'Pharmacy', 0.3), ...at(45.8, 15.9) }]);
    const trgovina = entry('Dućani', [{ ...poi('Konzum', 'POI_fresh', 0.3), ...at(45.8, 15.9) }]);
    const out = dropDuplicateEducationItems([ljekarna, trgovina], isEdu);
    expect(out[0].items).toHaveLength(1);
    expect(out[1].items).toHaveLength(1);
  });

  it('zapis bez udaljenosti se ne izbacuje kao ponovljen', () => {
    const bezUdaljenosti = { name: 'Škola bez geometrije', tableName: 'ElementarySchool', type: 'point' };
    const out = dropDuplicateEducationItems(
      [entry('Osnovne škole', [...osnovne.items, bezUdaljenosti]), srednje],
      isEdu
    );
    expect(out[0].items).toContain(bezUdaljenosti);
  });
});
