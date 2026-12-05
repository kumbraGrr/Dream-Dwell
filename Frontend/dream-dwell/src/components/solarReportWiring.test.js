/**
 * Osunčanost mora imati SPOJEN put od karte do modela.
 *
 * ŠTO SE DOGODILO
 * ───────────────
 * Sekcija osunčanosti nije izlazila u Wordu, a nigdje nije bilo greške.
 * `App.js` je držao `solarReport` u stanju, prosljeđivao ga u `Details`, a
 * `Details` dalje u `buildReportModel` — ali `setSolarReport` nitko nije zvao,
 * jer `AssetMap` nikad nije dobio `onSolarReportChange`. Vrijednost je zauvijek
 * ostajala `null`, pa je renderer sekciju uredno izostavljao.
 *
 * Gore od toga: `SolarLayer` uz nedostajući poziv gasi i samu kvačicu
 * („u izvještaj"), jer je `onInReportToggle={onSolarReportChange ? … : null}`.
 * Korisnik je kvačicu mogao kliknuti bez ikakvog učinka.
 *
 * ZAŠTO TEST NAD IZVOROM
 * ──────────────────────
 * Izostavljen prop nije sintaktička greška i nijedan postojeći test ga ne vidi:
 * `App` se u testovima ne montira s kartom, a generatori se ne pokreću.
 * Scan izvora je ovdje jedino što doista hvata kvar koji se dogodio.
 */

const fs = require('fs');
const path = require('path');

const read = (...p) => fs.readFileSync(path.resolve(__dirname, ...p), 'utf8');

describe('osunčanost: karta → App → Details → model', () => {
  it('App daje karti `onSolarReportChange`', () => {
    /* Dokaz da pada: makni `onSolarReportChange={setSolarReport}` iz `<AssetMap …>`
       — sekcija osunčanosti tiho nestane iz sva tri formata. */
    expect(read('..', 'App.js')).toMatch(/onSolarReportChange=\{setSolarReport\}/);
  });

  it('AssetMap prosljeđuje poziv sloju', () => {
    expect(read('AssetMapRefactored.js')).toMatch(/onSolarReportChange=\{onSolarReportChange\}/);
  });

  it('App daje `solarReport` u Details', () => {
    expect(read('..', 'App.js')).toMatch(/solarReport=\{solarReport\}/);
  });

  it('Details predaje `solar` modelu', () => {
    expect(read('Details.js')).toMatch(/solar:\s*solarReport\s*\?\?\s*null/);
  });

  it('SolarLayer šalje snimku čim je zgrada odabrana — bez kvačice', () => {
    /* Kvačica „Prikaži ovu osunčanost u izvještaju" je uklonjena: sekcija ulazi
       automatski. Uvjet je sada samo da je sloj uključen i da postoji odabir s
       izračunatom izloženošću. */
    const src = read('map', 'SolarLayer.js');
    expect(src).toMatch(/if\s*\(!active\s*\|\|\s*!selection\s*\|\|\s*!exposure\)/);
  });

  it('odabir bez izloženosti šalje null, da sekcija ne ostane zamrznuta', () => {
    /* Zatvaranje kartice briše `selection`, pa sljedeća snimka mora biti null —
       inače bi izvještaj zadržao prošlu zgradu i nakon što ju je korisnik
       maknuo s karte. */
    expect(read('map', 'SolarLayer.js')).toMatch(/onSolarReportChange\(null\)/);
  });

  it('usporedba pročelja se računa za svaku odabranu zgradu', () => {
    const src = read('map', 'SolarLayer.js');
    expect(src).toMatch(/setFacadeExposures/);
    expect(src).toMatch(/!active\s*\|\|\s*!selection\s*\|\|\s*selection\.kind\s*!==\s*'building'/);
  });

  it('nema ostataka ugašene kvačice', () => {
    /* Dokaz da pada: vrati `inReport` u bilo koji uvjet — sekcija opet ovisi o
       stanju koje korisnik više ne vidi, pa izostaje bez objašnjenja. */
    const src = read('map', 'SolarLayer.js');
    expect(src).not.toMatch(/\binReport\b/);
    expect(src).not.toMatch(/onInReportToggle/);
  });
});
