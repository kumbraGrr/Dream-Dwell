/**
 * Adresa kakvu čovjek napiše na omotnicu.
 *
 * ZAŠTO POSTOJI
 * ─────────────
 * Geokoder vraća puni `display_name`, a on izgleda ovako:
 *
 *   „100, Ilica, Mjesni odbor Petar Zrinski, Gradska četvrt Donji grad,
 *    Zagreb, Grad Zagreb, 10000, Hrvatska"
 *
 * To je prvo što kupac pročita na `/analiza` — u zaglavlju i u kartici
 * „Lokacija". Počinje kućnim brojem, nabraja mjesni odbor i završava državom.
 * Nitko tako ne piše svoju adresu, pa cijeli izvještaj počinje dojmom da ga je
 * sastavio stroj koji ne zna gdje je.
 *
 * ZAŠTO OVDJE, A NE U SVAKOM RENDERERU
 * ────────────────────────────────────
 * Isti izvod je već stajao TRI PUTA — u `buildShareReportSnapshot`, u
 * `detailsPdfGenerator` i u `detailsDocxGenerator` — kao
 * `[addr.road, addr.house_number].filter(Boolean).join(' ')`. Zato prodani
 * dokumenti pišu „Ilica 100", a ekran s kojeg su naručeni piše sirovi ispis.
 * Tri kopije su i razlog zbog kojeg razlika nikad nije zapela za oko: svaka je
 * za sebe bila ispravna.
 *
 * ULICA, NE PUNA ADRESA
 * ─────────────────────
 * `formatStreetLabel` vraća samo ulicu i broj, jer tako ga tri postojeća
 * pozivatelja koriste (grad ispisuju u zasebnom retku). `formatAddressLabel`
 * dodaje grad i namijenjen je jednoretčanom prikazu.
 */

/**
 * „Ilica 100" iz strukturiranih sastavnica geokodera.
 *
 * @param {object|null} details `addressDetails` (Nominatim `address`)
 * @param {string|null} fallback puni ispis, kad sastavnica nema
 * @returns {string}
 */
export function formatStreetLabel(details, fallback = null) {
  const addr = details || {};
  const street = [addr.road, addr.house_number].filter(Boolean).join(' ');
  if (street) return street;
  /* Bez ulice se vraća ono što imamo — sirovi ispis je ružan, ali je i dalje
     istina o lokaciji. Izmišljati kraću adresu iz njega značilo bi pogađati. */
  return fallback || 'Nije dostupno';
}

/**
 * Ime grada onako kako ga ljudi pišu.
 *
 * „GRAD ZAGREB" JE IME ŽUPANIJE, NE GRADA (B3).
 * Zagreb je istovremeno grad i županija, pa Nominatim ovisno o zapisu vrati
 * `city: "Grad Zagreb"` — i na kupčevoj je stranici stajalo „Ilica 100, Grad
 * Zagreb". Nitko tako ne piše adresu: to je administrativna jedinica na mjestu
 * gdje čitatelj očekuje grad.
 *
 * Prefiks se skida SAMO ako iza njega ostane ime. Bez te provjere bi mjesto
 * koje se doista zove samo „Grad" nestalo — tiho izgubljen grad je gori od
 * predugog imena.
 */
export function cityLabel(raw) {
  const name = String(raw ?? '').trim();
  if (!name) return null;
  const stripped = name.replace(/^(Grad|Općina|Opcina)\s+/i, '').trim();
  return stripped || name;
}

/**
 * „Ilica 100, Zagreb" — jedan redak za zaglavlje i karticu „Lokacija".
 *
 * Grad se dodaje samo ako je poznat I ako ga ulica već ne sadrži; bez toga bi
 * adresa bez ulice ispala „Zagreb, Zagreb". Usporedba ide nad OČIŠĆENIM imenom
 * — inače bi „Zagreb" i „Grad Zagreb" prošli kao dvije različite stvari i
 * vratili upravo to ponavljanje.
 */
export function formatAddressLabel(details, fallback = null) {
  const addr = details || {};
  const street = formatStreetLabel(details, null);
  const city = cityLabel(addr.city || addr.town || addr.village || null);

  if (!street) return fallback || 'Nije dostupno';
  if (!city || street === city) return street;
  return `${street}, ${city}`;
}
