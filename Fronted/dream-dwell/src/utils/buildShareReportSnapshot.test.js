import { buildShareReportSnapshot ,
  zoneChecksHaveFindings,
  zoneCardHasFindings,
} from './buildShareReportSnapshot';

describe('buildShareReportSnapshot', () => {
  it('stores closest services in snapshot version 1.7', () => {
    const closestServices = [
      {
        serviceType: 'hospital',
        name: 'KBC Zagreb',
        distanceMeters: 850,
        walkingMinutes: 11,
      },
    ];

    const snapshot = buildShareReportSnapshot({
      selectedLocation: { lat: 45.81, lon: 15.98 },
      selectedAddress: 'Testna 1',
      selectedAddressDetails: {},
      configPolygons: [],
      scoresData: { scores: [], totalLocationScore: null },
      coverageByConfiguration: [],
      locationNotesByEntity: [],
      commuteJobs: [],
      groupItemsByCategory: () => ({}),
      totalItems: 0,
      closestServices,
    });

    expect(snapshot.version).toBe('1.7');
    expect(snapshot.closestServices).toEqual(closestServices);
  });

  /**
   * Najbliža stajališta računa SNIMKA, ne ekran.
   *
   * Dok ih je računala komponenta, tablicu je imala samo kupčeva `/analiza` —
   * prodani izvještaj, PDF i DOCX nisu, jer snimka stajališta nije nosila.
   * Ovaj test drži da izračun ostane ovdje: makni `transitStops` iz snimke i
   * pada, a s njim i tablica u dokumentu koji je netko platio.
   */
  it('računa najbliža stajališta javnog prijevoza', () => {
    const snapshot = buildShareReportSnapshot({
      selectedLocation: { lat: 45.81, lon: 15.97 },
      selectedAddress: 'Testna 1',
      selectedAddressDetails: {},
      configPolygons: [],
      scoresData: { scores: [], totalLocationScore: null },
      coverageByConfiguration: [],
      locationNotesByEntity: [],
      commuteJobs: [],
      // Kante kategorija — oblik koji stiže i s internog i s kupčevog puta:
      // koordinate su VEĆ WGS84, imena stupaca putuju sa stavkom.
      groupItemsByCategory: () => ({
        'Tramvajska stajališta': [{
          categoryId: 1,
          categoryName: 'Tramvajska stajališta',
          userFriendlyName: 'Tramvajska stajališta',
          type: 'point',
          reprojectedX: 15.97,
          reprojectedY: 45.8122,
          columnNames: ['Šifra', 'Naziv stajališta'],
          columnValues: ['1042', 'Trg bana Jelačića'],
        }],
      }),
      totalItems: 1,
    });

    expect(snapshot.transitStops).toHaveLength(1);
    expect(snapshot.transitStops[0].name).toBe('Trg bana Jelačića');
    // Minute hoda su ista pretpostavka koju rabi i server (80 m/min).
    expect(snapshot.transitStops[0].walkingMinutes)
      .toBe(Math.round(snapshot.transitStops[0].distanceMeters / 80));
  });
});

/* ── Kartica pripadnosti bez ijednog nalaza ───────────────────────────────── */

/**
 * NAĐENO NA PRODUKCIJI (Ilica 100): kartica „Teritorijalna pripadnost i rizici"
 * imala je šest redaka i svih šest je pisalo „Nema podataka / —".
 *
 * „Nema podataka" ne znači da lokacija nije u zoni — znači da sloj nije ni
 * dohvaćen. Kartica bez ijednog nalaza čita se kao „provjerili smo i ništa
 * nismo našli", što je tvrdnja koju nitko nije napravio.
 *
 * PROVJERENO DA PADA: vraćanjem uvjeta na `zoneChecks.length > 0` pada prvi
 * test.
 */
describe('zoneChecksHaveFindings', () => {
  const nema = [
    { label: 'Područje ugroženo bukom', status: 'Nema podataka', distanceM: null },
    { label: 'Nestabilna područja', status: 'Nema podataka', distanceM: null },
    { label: 'Park-šuma', status: 'Nema podataka', distanceM: null },
  ];

  it('šest „Nema podataka" NIJE sadržaj', () => {
    expect(zoneChecksHaveFindings(nema)).toBe(false);
  });

  it('jedan stvarni nalaz otvara karticu', () => {
    expect(zoneChecksHaveFindings([...nema, { label: 'Park-šuma', status: 'Unutar zone', distanceM: 0 }]))
      .toBe(true);
  });

  it('„U blizini" je nalaz, ne izostanak', () => {
    // Zona na 200 m je činjenica o adresi jednako kao i zona koja je sadrži.
    expect(zoneChecksHaveFindings([{ label: 'X', status: 'U blizini', distanceM: 200 }])).toBe(true);
  });

  it('prazan popis i izostanak popisa se ponašaju isto', () => {
    expect(zoneChecksHaveFindings([])).toBe(false);
    expect(zoneChecksHaveFindings(null)).toBe(false);
    expect(zoneChecksHaveFindings(undefined)).toBe(false);
  });
});


/* ── Cijela kartica pripadnosti ───────────────────────────────────────────── */

/**
 * DRUGI POKUŠAJ. Prvi je gledao samo `zoneChecks` i kartica se svejedno
 * prikazivala prazna, jer je otvara i `environmentalRisks` — a ondje je stajao
 * redak „Odron · Nema utjecaja · —".
 *
 * „Nema utjecaja" znači da opasnost postoji negdje u krugu pretrage ali je
 * predaleko da bi se odnosila na ovu adresu. To nije nalaz o lokaciji, jednako
 * kao ni „Nema podataka" — samo drugim riječima.
 *
 * PROVJERENO DA PADA: vraćanjem uvjeta na `environmentalRisks.length > 0` pada
 * prvi test.
 */
describe('zoneCardHasFindings', () => {
  const prazno = {
    zoneChecks: [{ label: 'Park-šuma', status: 'Nema podataka', distanceM: null }],
    environmentalRisks: [{ categoryName: 'Odron', level: 'Nema utjecaja', score: 10, nearestDistanceM: null }],
    locationNotes: [],
    plannedZones: [],
  };

  it('rizik „Nema utjecaja" ne otvara karticu', () => {
    expect(zoneCardHasFindings(prazno)).toBe(false);
  });

  it('stvarni rizik je otvara', () => {
    expect(zoneCardHasFindings({
      ...prazno,
      environmentalRisks: [{ categoryName: 'Klizišta', level: 'Visok', score: 2.1, nearestDistanceM: 80 }],
    })).toBe(true);
  });

  it('otvara je i sama zona, i sama napomena, i sam potres', () => {
    expect(zoneCardHasFindings({ ...prazno, zoneChecks: [{ label: 'X', status: 'Unutar zone' }] })).toBe(true);
    expect(zoneCardHasFindings({ ...prazno, locationNotes: [{ note: 'Nešto' }] })).toBe(true);
    expect(zoneCardHasFindings({ ...prazno, earthquake: { intenzitet: 'VIII' } })).toBe(true);
    expect(zoneCardHasFindings({ ...prazno, plannedZones: [{ name: 'Z1' }] })).toBe(true);
  });

  it('bez modela ne ruši ništa', () => {
    expect(zoneCardHasFindings(null)).toBe(false);
    expect(zoneCardHasFindings({})).toBe(false);
  });
});
