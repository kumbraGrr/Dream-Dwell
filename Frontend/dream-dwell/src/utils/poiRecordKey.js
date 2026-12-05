/**
 * Ključ POI retka — `id` ILI `id_0`.
 *
 * ZAŠTO POSTOJI KAO ZASEBAN MODUL
 * ───────────────────────────────
 * Tablice uvezene kroz ogr2ogr, među njima i `POI_fresh`, nemaju stupac `id`
 * nego `id_0`. Preglednik je posvuda čitao `record.id` i za te tablice dobivao
 * `undefined`: brisanje i uređivanje slali su prazan ključ, oblačić na karti
 * pisao je „POI undefined", a sortiranje je uspoređivalo dvije nepostojeće
 * vrijednosti.
 *
 * Tablica i upravljački zaslon su to rješavali SVAKI ZA SEBE, i različito —
 * jedan lancem `||`, drugi `??`. Redak s ključem `0` prošao bi kroz `||` i
 * pao na indeks retka, pa bi se brisanje odnosilo na drugi redak nego onaj na
 * koji je korisnik kliknuo. Zato jedan izvod, a ne dva slična.
 *
 * `??`, ne `||`: nula je legitiman ključ.
 */
export function poiRecordKey(record, fallback = null) {
  const value =
    record?.id ?? record?.Id ?? record?.ID ??
    record?.id_0 ?? record?.id_1 ?? record?.gid;
  return value === undefined || value === null ? fallback : value;
}
