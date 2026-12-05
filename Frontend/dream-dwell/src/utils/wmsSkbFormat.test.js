/**
 * Zapis razine buke — JEDAN format za sva četiri renderera
 * (zadaća „ponavljanje podataka", A7.2).
 *
 * Prije ovoga su ekran, DOCX i PDF pisali `toFixed(1)`: uvijek engleski
 * („75.0 dB" uz „8,8/10" u istom dokumentu) i s prisilnom decimalom koju
 * razred iz izvora („≥ 75") nema. PDF je praznu ćeliju CRTAO običnim minusom
 * dok su ostali koristili em-crticu — dva zapisa za „nema podatka".
 *
 * PROVJERENO DA PADAJU: `formatSkbDbCell` vraćen na `toFixed(1)` —
 * „75,5 dB" (hr-HR) i „—"-grana padnu odmah.
 */

import { formatSkbDbCell } from './wmsSkbFormat';

describe('formatSkbDbCell — jedini zapis razine buke', () => {
  it('cijeli broj ide BEZ prisilne decimale (razred, ne mjerenje)', () => {
    expect(formatSkbDbCell(75)).toBe('75 dB');
  });

  it('decimala ide s hrvatskim zarezom', () => {
    expect(formatSkbDbCell(75.5)).toBe('75,5 dB');
    expect(formatSkbDbCell(73.25)).toBe('73,3 dB');
  });

  it('nema podatka je em-crtica, ne minus i ne nula', () => {
    expect(formatSkbDbCell(null)).toBe('—');
    expect(formatSkbDbCell(undefined)).toBe('—');
    expect(formatSkbDbCell(NaN)).toBe('—');
  });

  it('eksplicitna lokalizacija (PDF nema kontekst jezika)', () => {
    expect(formatSkbDbCell(75.5, 'hr-HR')).toBe('75,5 dB');
  });
});
