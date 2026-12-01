/**
 * NEPOZNATA VISINA (zadaća B, točka 1: „nema osunčanosti na sjeveru" gdje je ima).
 *
 * Većina zgrada u OSM-u nema NI `height` NI `building:levels`. Pri niskom
 * suncu (sjeverna pročelja, elevacija 2–6°) duljina sjene je
 * visina/tan(elevacije) — pri 2,6° to je ~22× visina, pa razlika između kuće
 * od 4 m i zadanih 10 m znači 88 naspram 220 m sjene. Zadanih 10 m ostaje
 * (konzervativna sjena; izbaciti zgradu iz scene bi lažno „osunčalo"
 * lokaciju), ali od sada NOSI OZNAKU koja putuje do panela — kupac mora znati
 * da je dio sjena procijenjen, ne izmjeren.
 *
 * DOKAZ DA PADAJE: vrati `heightUnknown` na uvijek `false` (ili obriši) —
 * oba testa na nepoznatu visinu padnu.
 */

import { elementToBuilding } from './osmBuildings';

const WAY = (tags) => ({
  type: 'way',
  id: 1,
  tags,
  geometry: [
    { lat: 45.8, lon: 15.9 },
    { lat: 45.801, lon: 15.9 },
    { lat: 45.801, lon: 15.901 },
    { lat: 45.8, lon: 15.901 },
    { lat: 45.8, lon: 15.9 },
  ],
});

describe('nepoznata visina se označava, ne tiho pretpostavlja', () => {
  it('bez `height` i bez `building:levels` → heightUnknown true, visina 10 m ostaje', () => {
    /* DOKAZ DA PADA: vrati `heightUnknown: false` u elementToBuilding —
       oba polja padnu. */
    const b = elementToBuilding(WAY({ 'building': 'house' }), 45.8, 15.9);
    expect(b.heightUnknown).toBe(true);
    // Visina ostaje 10 m — konzervativna sjena; izbacivanje zgrade bi lažno
    // „osunčalo" lokaciju. Ali kupac mora znati da je procijenjena.
    expect(b.height).toBe(10);
    expect(b.heightIsEstimated).toBe(true);
  });

  it('izmjeren `height` znači NIJE nepoznat', () => {
    const b = elementToBuilding(WAY({ 'building': 'house', height: '12.5' }), 45.8, 15.9);
    expect(b.heightUnknown).toBe(false);
    expect(b.height).toBe(12.5);
  });

  it('`building:levels` znači NIJE nepoznat (broj katova je podatak)', () => {
    const b = elementToBuilding(WAY({ 'building': 'house', 'building:levels': '2' }), 45.8, 15.9);
    expect(b.heightUnknown).toBe(false);
    expect(b.height).toBe(6);
  });

  it('samo `est_height` je i dalje NEPOZNATA visina (tuđa procjena, ne mjerenje)', () => {
    /* Ovo je granični slučaj iz definicije: est_height je procjena treće strane,
       pa zastava ostaje upaljena — ali visina se uzme iz njega (bolja od
       slijepih 10 m). */
    const b = elementToBuilding(WAY({ 'building': 'house', est_height: '8' }), 45.8, 15.9);
    expect(b.heightUnknown).toBe(true);
    expect(b.height).toBe(8);
  });
});
