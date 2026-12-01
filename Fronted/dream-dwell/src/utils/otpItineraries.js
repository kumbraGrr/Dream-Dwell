/**
 * Čitanje OTP odgovora — koja je ruta „ona prava" i kako se zove.
 *
 * ZAŠTO JE OVO IZAŠLO IZ `detailsPdfGenerator`
 * ───────────────────────────────────────────
 * Funkcije nemaju veze s PDF-om; ondje su bile samo zato što je PDF bio prvi
 * koji ih je trebao. Posljedica je bila da svatko tko želi pročitati OTP
 * odgovor — uključujući kupčevu stranicu — povuče `jspdf` u svoj snop. Isti
 * potez je već napravljen s `buildCommuteCompareRows` (vidi `reportCompare.js`).
 *
 * `detailsPdfGenerator` ih i dalje re-eksportira, pa nijedan postojeći
 * pozivatelj nije dirnut.
 */

export function getBestOtpItinerary(otpResponse) {
  const itineraries = otpResponse?.data?.plan?.itineraries || [];
  if (!Array.isArray(itineraries) || itineraries.length === 0) return null;
  const sorted = itineraries
    .filter((it) => typeof it?.duration === 'number')
    .sort((a, b) => a.duration - b.duration);
  return sorted[0] || null;
}

/** True if OTP itinerary uses RAIL (train) on any leg. */
export function itineraryUsesRail(itinerary) {
  const legs = itinerary?.legs || [];
  if (!Array.isArray(legs)) return false;
  return legs.some((leg) => String(leg?.mode || '').toLowerCase() === 'rail');
}

/**
 * Shortest itinerary + next alternatives (same ordering as getBestOtpItinerary).
 */
export function getOtpPrimaryAndAlternatives(otpResponse, maxAlternatives = 2) {
  const sorted = (otpResponse?.data?.plan?.itineraries || [])
    .filter((it) => typeof it?.duration === 'number')
    .sort((a, b) => a.duration - b.duration);
  return {
    primary: sorted[0] || null,
    alternatives: sorted.slice(1, 1 + maxAlternatives),
  };
}

/**
 * Preferirana ruta bez vlaka (najkraća bez RAIL) + najkraća ruta koja uključuje vlak.
 * Glavni prikaz = bez vlaka ako postoji, inače ukupno najkraća.
 * Drugi red (vlak) samo ako glavna nema vlaka, a postoji barem jedna rail opcija.
 */
export function getOtpPreferredAndRailOption(otpResponse, maxAlternatives = 2) {
  const sorted = (otpResponse?.data?.plan?.itineraries || [])
    .filter((it) => typeof it?.duration === 'number')
    .sort((a, b) => a.duration - b.duration);
  if (sorted.length === 0) {
    return {
      display: null,
      railOption: null,
      alternatives: [],
    };
  }

  const bestNoRail = sorted.find((it) => !itineraryUsesRail(it)) || null;
  const bestWithRail = sorted.find((it) => itineraryUsesRail(it)) || null;
  const display = bestNoRail ?? sorted[0];
  const railOption =
    bestWithRail && !itineraryUsesRail(display) ? bestWithRail : null;

  const used = new Set([display, railOption].filter(Boolean));
  const alternatives = sorted.filter((it) => !used.has(it)).slice(0, maxAlternatives);

  return { display, railOption, alternatives };
}

const OTP_MODE_HR = {
  walk:       'Pješice',
  bus:        'Autobus',
  tram:       'Tramvaj',
  rail:       'Vlak',
  subway:     'Metro',
  ferry:      'Trajekt',
  gondola:    'Žičara',
  cable_car:  'Uspinjača',
  funicular:  'Uspinjača',
  bicycle:    'Bicikl',
  car:        'Automobil',
  scooter:    'Romobil',
};

export function getOtpModeSummary(itinerary) {
  const legs = itinerary?.legs || [];
  if (!Array.isArray(legs) || legs.length === 0) return null;
  const unique = [];
  legs.forEach((leg) => {
    if (!leg?.mode) return;
    const mode = String(leg.mode).toLowerCase();
    const modeName = OTP_MODE_HR[mode] ?? mode;
    const shortName = leg?.route?.shortName;
    const label = shortName ? `${modeName} ${shortName}` : modeName;
    if (!unique.includes(label)) unique.push(label);
  });
  return unique.length ? unique.join(' → ') : null;
}

