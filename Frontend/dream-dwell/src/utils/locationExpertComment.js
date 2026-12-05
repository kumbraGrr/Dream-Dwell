import { decHr, pctHr } from './hrFormat';

/**
 * IZOSTANAK PERCENTILA NIJE PERCENTIL 0.
 *
 * `Number(null)` je 0, a `Number.isFinite(0)` je `true` — pa je prazan podatak
 * prolazio kao izmjeren i svaka lokacija bez percentila dobivala „top 100%
 * lokacija u Zagrebu i okolici". To nije blaga tvrdnja nego besmislena: „među
 * najboljih 100%" ne znači ništa, a čita se kao da je nešto izmjereno.
 *
 * Isti previd je već popravljen u `buildScoreVerdict` (`finiteOrNull`) i u
 * `marketPrices` (`numField`); ovdje je preživio jer ovaj modul nema testova
 * do sada. Nula se NE odbacuje — lokacija koja je doista lošija od svih
 * legitimno ima percentil 0 i to se mora smjeti reći.
 */
export function topPercentFromPercentile(percentile) {
  if (percentile === null || percentile === undefined || percentile === '') return null;
  const value = Number(percentile);
  if (!Number.isFinite(value)) return null;
  const clamped = Math.max(0, Math.min(100, value));
  return Math.max(1, Math.ceil(100 - clamped));
}

/**
 * „top 9 % lokacija (Grad Zagreb)".
 *
 * ZONA IDE U ZAGRADU, NE U PADEŽ. Nazivi zona dolaze iz konfiguracije
 * (`zoneRanking.zoneLabels`) u nominativu — „Grad Zagreb", „Zagrebačka
 * županija". Prijašnji predložak ih je lijepio iza „u", pa je izvještaj pisao
 * „top 9 % lokacija u Grad Zagreb". Sklanjanje naziva iz baze značilo bi
 * tablicu oblika za svaki grad i svaki jezik u koji izvještaj ide; zagrada je
 * ispravna bez ijedne iznimke.
 *
 * Razmak prije „%" je hrvatski pravopis i isti je u verdiktu („bolja od 95 %").
 */
export function formatTopPercentile(percentile, context = 'Zagreb i okolica') {
  const topPercent = topPercentFromPercentile(percentile);
  if (topPercent == null) return null;
  const zone = String(context || '').trim();
  // „top 9 % lokacija” zvuči kao rang lokacija; uspoređuju se ocjene
  // mrežnih točaka istim algoritmom, pa to i piše.
  return `gornjih ${topPercent} % analiziranih mrežnih točaka${zone ? ` (${zone})` : ''}`;
}

/**
 * Uvodne rečenice komentara — DVIJE VERZIJE SVAKOG RAZREDA.
 *
 * A3 (zadaća „ponavljanje podataka"): ocjena 8,8 stajala je na živoj stranici
 * tri puta u nekoliko redaka — kao brojka u kartici ocjene, pa u verdiktu
 * („Prema dostupnosti sadržaja ovo je vrlo dobra lokacija (8,8/10)"), pa opet
 * ovdje („S ukupnom ocjenom 8,8/10…"). Brojku smije izgovoriti JEDNO mjesto, i
 * to je verdikt, jer uz nju odmah stoji i tumačenje.
 *
 * Zato svaki razred ima `withScore` i `withoutScore`. Nije riječ o brisanju
 * brojke nego o tome tko je izgovara: `scoreAlreadyStated` bira verziju bez
 * nje, pa komentar počinje od onoga što verdikt NIJE rekao — konkretnih brojki
 * iz `concreteParts`. Renderer koji verdikt ne prikazuje (a takvih ima —
 * `impression` je zasebna plaćena sekcija) i dalje dobiva ocjenu, jer bi mu
 * inače komentar visio bez ijednog broja.
 */
/* ANALITIČKI TON. Predlošci su govorili „vrlo povoljan lokacijski profil",
   „kvalitetna i funkcionalna lokacija", „iznadprosječna kvaliteta urbanog
   okruženja" — ocjena mjeri samo blizinu i broj sadržaja, pa te tvrdnje nisu
   pokrivene podatkom. Razred sada mijenja samo ZADNJU rečenicu (što čitatelj
   treba provjeriti), a opis ostaje brojka + usporedba. */
const neutral = (tail) => ({
  withScore: [
    ({ score, rank }) =>
      `Ocjena dostupnosti sadržaja iznosi ${score}/10${rank ? `, unutar ${rank}` : ''}.${tail}`,
    ({ score, rank }) =>
      `Izmjerena dostupnost sadržaja: ${score}/10${rank ? ` (${rank})` : ''}.${tail}`,
  ],
  withoutScore: [
    ({ rank }) =>
      (rank ? `Po ocjeni dostupnosti sadržaja lokacija je unutar ${rank}.` : 'Ocjena dostupnosti sadržaja navedena je u zaključku.') + tail,
    ({ rank }) =>
      (rank ? `Usporedba ocjene: ${rank}.` : 'Ocjena dostupnosti sadržaja navedena je u zaključku.') + tail,
  ],
});

const COMMENT_TEMPLATES = {
  exceptional: neutral(''),
  strong: neutral(''),
  balanced: neutral(' Uz dostupne sadržaje prisutne su i slabije ocijenjene kategorije — v. tablicu 4.1.'),
  constrained: neutral(' Prije odluke preporučuje se provjeriti slabije ocijenjene kategorije u tablici 4.1.'),
  unknown: {
    withScore: [
      ({ rank }) =>
        `Dostupni podatci omogućuju djelomičnu procjenu lokacije${rank ? `, koja se prema usporednom rangu nalazi unutar ${rank}` : ''}.`,
    ],
    withoutScore: [
      ({ rank }) =>
        `Dostupni podatci omogućuju djelomičnu procjenu lokacije${rank ? `, koja se prema usporednom rangu nalazi unutar ${rank}` : ''}.`,
    ],
  },
};

export function buildLocationExpertComment({
  totalScore,
  percentileRank,
  /* Područje na koje se percentil odnosi (npr. „Grad Zagreb"). Bez njega
     ostaje staro „Zagreb i okolica". */
  percentileContext = undefined,
  greenCoveragePercent = null,
  concreteParts = [],
  riskNames = [],
  hasLocationNotes = false,
  centerTravelText = null,
  extraThreats = [],
  /* Doseg na koji se odnose brojke iz `concreteParts`. Zadano je staro
     „U neposrednom okruženju"; model ga postavlja na krug od 15 min hoda kad
     su brojke izbrojane unutar izokrone — bez toga je „137 stajališta" iz
     kruga od ~2,5 km stajalo pod „neposrednim okruženjem". */
  concreteScope = 'U neposrednom okruženju',
  /* A3: je li ukupnu ocjenu već izgovorio verdikt na istoj stranici. `false`
     (zadano) čuva staro ponašanje za pozivatelje koji verdikt ne prikazuju. */
  scoreAlreadyStated = false,
}) {
  /* Ista zamka kao kod percentila iznad, i ovdje s gorim ishodom: `Number(null)`
     je 0, pa je lokacija BEZ ocjene dobivala razred `constrained` i rečenicu
     „Ocjena 0.0/10 ukazuje na lokaciju s izraženijim ograničenjima". To je
     tvrdnja o lokaciji izvedena iz podatka koji ne postoji, a razred `unknown`
     — napisan točno za taj slučaj — bio je nedostižan. */
  const scoreMissing = totalScore === null || totalScore === undefined || totalScore === '';
  const numericScore = Number(totalScore);
  const hasScore = !scoreMissing && Number.isFinite(numericScore);
  const score = hasScore ? decHr(numericScore) : null;
  const rank = formatTopPercentile(percentileRank, percentileContext);
  const tier = !hasScore
    ? 'unknown'
    : numericScore >= 8
      ? 'exceptional'
      : numericScore >= 7
        ? 'strong'
        : numericScore >= 5
          ? 'balanced'
          : 'constrained';
  /* Bez ocjene nema što izostaviti — `unknown` razred je nikad i ne izgovara,
     pa `scoreAlreadyStated` ondje ništa ne mijenja. */
  const variants = COMMENT_TEMPLATES[tier];
  const templates = (scoreAlreadyStated && hasScore)
    ? variants.withoutScore
    : variants.withScore;
  /* Sjeme ostaje isto za obje verzije: isti ulaz mora dati istu rečenicu bez
     obzira na to prikazuje li se verdikt. Inače bi ista adresa u DOCX-u i na
     ekranu imala različit komentar, a razlika bi izgledala kao nalaz. */
  const seed = Math.round((hasScore ? numericScore : 0) * 10) +
    (topPercentFromPercentile(percentileRank) ?? 0);
  let comment = templates[Math.abs(seed) % templates.length]({ score, rank });

  const green = Number(greenCoveragePercent);
  if (Number.isFinite(green) && green > 10) {
    const level = green > 30 ? 'visok' : 'umjeren';
    comment += ` Zeleni prostori imaju ${level} udio u analiziranom obuhvatu (prosječno ${pctHr(green)}).`;
  }
  if (concreteParts.length > 0) {
    /* Broj ide u zagradu, naziv ostaje u nominativu. Hrvatski padež uz broj
       ovisi o samom broju („64 ugostiteljska objekta" naspram „119
       ugostiteljskih objekata"), pa bi svaka sastavljena rečenica s brojem
       ispred naziva griješila na dijelu brojeva — i to tiho. */
    comment += ` ${concreteScope}: ${concreteParts.join(', ')}.`;
  }
  if (riskNames.length > 0) {
    comment += ` Posebnu pažnju zahtijevaju evidentirani rizici: ${riskNames.join(', ')}.`;
  }
  if (extraThreats.length > 0) {
    /* B1: buka i potres nisu bodovane kategorije, pa ne dolaze u `riskNames`.
       To su RAZLIČITE vrste nalaza — rizik ocijenjen u skali i okolišna
       prijetnja iz druge tablice — pa stoje JEDNO uz drugo, a ne jedno umjesto
       drugoga. Rečenica „nije izdvojila rizike" smije se izgovoriti tek kad su
       OBA izvora prazna; inače komentar proturječuje SWOT-u na istoj stranici,
       koji javlja buku iz druge tablice. Prijetnje su već sastavljene rečenice
       s pokazateljem i vrijednošću (A7.5), pa se samo navedu. */
    comment += ` ${extraThreats.join(' ')}`;
  } else if (riskNames.length === 0) {
    comment += ' Analiza nije izdvojila povećane okolišne rizike među obrađenim kategorijama.';
  }
  if (centerTravelText) {
    comment += ` Procijenjeno vrijeme vožnje do centra iznosi ${centerTravelText}.`;
  }
  if (hasLocationNotes) {
    comment += ' Planski i informativni slojevi upućuju na promjene koje treba provjeriti prije konačne odluke.';
  }
  return comment;
}
