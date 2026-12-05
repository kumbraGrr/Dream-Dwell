/**
 * Udaljenost između dviju točaka na zemlji, u kilometrima (haversine).
 *
 * ZAŠTO ZASEBNA DATOTEKA ZA DESET REDAKA
 * ─────────────────────────────────────
 * Ista formula je bila lokalna funkcija u `Details.js`, pa je kupčeva stranica
 * nije mogla pozvati. Druga kopija bi značila da isti POI u prodanom izvještaju
 * i na `/analiza` ima dvije udaljenosti — a razlika od par metara ne izgleda
 * kao greška nego kao nepreciznost, pa se nikad ne prijavi.
 *
 * NIJE ISTO ŠTO I `solarMath.distanceMeters`. Ondje je ekvidistantna
 * aproksimacija za sjene u krugu od 250 m; ovdje je haversine za udaljenosti
 * do sadržaja u krugu od nekoliko kilometara. Razlika je na tim udaljenostima
 * ispod promila, ali funkcije imaju različitu namjenu i različitu jedinicu
 * (km naspram m) — ne spajati ih „jer rade isto".
 */
export function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371; // polumjer Zemlje u kilometrima
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}
