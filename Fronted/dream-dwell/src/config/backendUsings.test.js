/**
 * Simboli u C#-u koji traže `using`, a nemaju ga.
 *
 * ZAŠTO OVAJ TEST POSTOJI
 * ───────────────────────
 * Prevodilac ovo hvata — ali tek u Dockeru, nakon `dotnet publish`, tri minute
 * kasnije i na tuđem računalu. Ista greška je dosad dvaput srušila build:
 *
 *     ScoreController.cs(646,40): error CS0103:
 *     The name 'JwtBearerDefaults' does not exist in the current context
 *
 * Nastaje uvijek na isti način: netko doda atribut copy-pasteom iz drugog
 * kontrolera, atribut se prevede u glavi jer izgleda poznato, a `using` ostane
 * u datoteci iz koje je kopiran. Nijedan ESLint ni pregled to ne vidi.
 *
 * ZAŠTO JE U JS-u
 * ───────────────
 * Zato što ovo okruženje nema dotnet, a JS testovi se vrte pri svakoj izmjeni.
 * Isti razlog kao `reportSections.gate.test.js` — bolje ružna provjera koja se
 * izvršava nego lijepa koja se ne pokreće. Kad `dotnet test` uđe u CI, ovo
 * postaje suvišno i slobodno ga obriši.
 *
 * ŠTO NIJE
 * ────────
 * Nije prevodilac. Provjerava samo popis simbola koje stvarno koristimo i za
 * koje znamo prostor imena. Nepoznat simbol se preskače — bolje propustiti nego
 * lagati o grešci koje nema.
 */

const fs = require('fs');
const path = require('path');

const WEB_ROOT = path.resolve(__dirname, '../../../../backend/WebApplication1');

/**
 * Prostori imena koje SDK dodaje sam (`<ImplicitUsings>enable</ImplicitUsings>`
 * na `Microsoft.NET.Sdk.Web`). Prepisano iz generirane datoteke
 * `DreamDwell.GlobalUsings.g.cs` u `obj`, ne po sjećanju — `Microsoft.AspNetCore.Mvc`
 * NIJE među njima, iako bi se očekivalo, i upravo takva pretpostavka rađa lažne
 * prolaze.
 */
const IMPLICIT = new Set([
  'Microsoft.AspNetCore.Builder',
  'Microsoft.AspNetCore.Hosting',
  'Microsoft.AspNetCore.Http',
  'Microsoft.AspNetCore.Routing',
  'Microsoft.Extensions.Configuration',
  'Microsoft.Extensions.DependencyInjection',
  'Microsoft.Extensions.Hosting',
  'Microsoft.Extensions.Logging',
  'System',
  'System.Collections.Generic',
  'System.IO',
  'System.Linq',
  'System.Net.Http',
  'System.Net.Http.Json',
  'System.Threading',
  'System.Threading.Tasks',
]);

/** Simbol → prostor imena bez kojeg se ne prevodi. */
const REQUIRES = {
  JwtBearerDefaults: 'Microsoft.AspNetCore.Authentication.JwtBearer',
  Authorize: 'Microsoft.AspNetCore.Authorization',
  AllowAnonymous: 'Microsoft.AspNetCore.Authorization',
  EnableRateLimiting: 'Microsoft.AspNetCore.RateLimiting',
  DisableRateLimiting: 'Microsoft.AspNetCore.RateLimiting',
  IMemoryCache: 'Microsoft.Extensions.Caching.Memory',
  IOptions: 'Microsoft.Extensions.Options',
  JsonDocument: 'System.Text.Json',
  JsonElement: 'System.Text.Json',
  JsonValueKind: 'System.Text.Json',
  JsonSerializer: 'System.Text.Json',
  CoordinateModel: 'Core.Geo',
  DreamDwellContext: 'Infrastructure.Data.Database',
  // Naši, iz weba
  CustomerAuth: 'DreamDwell.Auth',
  RequiresSection: 'DreamDwell.Auth',
  RequiresAnalysis: 'DreamDwell.Auth',
  RequiresAnalysisAttribute: 'DreamDwell.Auth',
  CustomerRateLimit: 'DreamDwell.Services.Customer',
  CustomerAnalysisOptions: 'DreamDwell.Services.Customer',
  CustomerAnalysisGuard: 'DreamDwell.Services.Customer',
  ICustomerSectionGate: 'DreamDwell.Services.Customer',
  ICustomerCategoryFilter: 'DreamDwell.Services.Customer',
};

/** Metode proširenja iz EF Corea — bez usinga ih prevodilac ne vidi. */
const EF_EXTENSIONS = ['FirstOrDefaultAsync', 'ToListAsync', 'AsNoTracking', 'SingleOrDefaultAsync', 'AnyAsync'];
EF_EXTENSIONS.forEach((m) => { REQUIRES[m] = 'Microsoft.EntityFrameworkCore'; });

/**
 * Makni komentare i tekst nizova — inače „JwtBearerDefaults" iz komentara laže.
 *
 * ALI: interpolirani niz NIJE samo tekst. U `$"{JwtBearerDefaults.Scheme}"` je
 * ono u vitičastim zagradama pravi kod koji se prevodi i traži using. Prva
 * verzija ovog stripera bacala je cijeli interpolirani niz i time propustila
 * `ConfigController.cs` — datoteku koja bi srušila build sljedeća, odmah nakon
 * one koju smo upravo popravili. Test koji ne vidi baš najčešći oblik zapisa
 * gori je od nepostojećeg, jer daje zeleno svjetlo.
 *
 * Zato se iz interpoliranog niza zadržava sadržaj rupa `{...}`, a literalni
 * tekst se odbacuje. `{{` i `}}` su escapeane vitičaste, ne rupe.
 */
function strip(src) {
  let out = '';
  let i = 0;
  const n = src.length;

  // Pojede niz počevši od navodnika na `i`; vraća novi indeks.
  // `interpolated` → sadržaj rupa se ZADRŽAVA, `verbatim` → `""` je escape.
  const eatString = (start, interpolated, verbatim) => {
    let j = start + 1;
    while (j < n) {
      const ch = src[j];
      if (ch === '\\' && !verbatim) { j += 2; continue; }
      if (ch === '"') {
        if (verbatim && src[j + 1] === '"') { j += 2; continue; }
        return j + 1;
      }
      if (interpolated && ch === '{') {
        if (src[j + 1] === '{') { j += 2; continue; }
        let depth = 1;
        j += 1;
        while (j < n && depth > 0) {
          if (src[j] === '{') depth += 1;
          else if (src[j] === '}') depth -= 1;
          if (depth > 0) out += src[j];
          j += 1;
        }
        out += ' ';
        continue;
      }
      j += 1;
    }
    return j;
  };

  while (i < n) {
    const c = src[i];
    const c1 = src[i + 1];
    const c2 = src[i + 2];

    if (c === '/' && c1 === '/') { while (i < n && src[i] !== '\n') i += 1; }
    else if (c === '/' && c1 === '*') { i += 2; while (i + 1 < n && !(src[i] === '*' && src[i + 1] === '/')) i += 1; i += 2; }
    else if (c === '$' && c1 === '@' && c2 === '"') { i = eatString(i + 2, true, true); }
    else if (c === '@' && c1 === '$' && c2 === '"') { i = eatString(i + 2, true, true); }
    else if (c === '$' && c1 === '"') { i = eatString(i + 1, true, false); }
    else if (c === '@' && c1 === '"') { i = eatString(i + 1, false, true); }
    else if (c === '"') { i = eatString(i, false, false); }
    else if (c === "'") { i += 1; while (i < n && src[i] !== "'") { if (src[i] === '\\') i += 1; i += 1; } i += 1; }
    else { out += c; i += 1; }
  }
  return out;
}

/** Datoteke koje pripadaju WEB projektu (ostali .csproj-evi imaju svoja pravila). */
function webFiles() {
  if (!fs.existsSync(WEB_ROOT)) return null;
  const out = [];
  for (const dir of ['Controllers', 'Services', 'Auth', 'Configuration']) {
    const abs = path.join(WEB_ROOT, dir);
    if (!fs.existsSync(abs)) continue;
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.endsWith('.cs')) out.push(p);
      }
    };
    walk(abs);
  }
  const program = path.join(WEB_ROOT, 'Program.cs');
  if (fs.existsSync(program)) out.push(program);
  return out;
}

const files = webFiles();
const maybe = files === null ? describe.skip : describe;

maybe('C# u web projektu ima usinge za simbole koje koristi', () => {
  it('backend je pronađen', () => {
    expect(files.length).toBeGreaterThan(5);
  });

  it('nijedan simbol ne visi bez usinga', () => {
    const missing = [];

    for (const file of files) {
      const raw = fs.readFileSync(file, 'utf8');
      const code = strip(raw);

      const usings = new Set(
        [...raw.matchAll(/^\s*(?:global\s+)?using\s+(?:static\s+)?([A-Za-z0-9_.]+)\s*;/gm)].map((m) => m[1])
      );
      const ownNs = (raw.match(/^\s*namespace\s+([A-Za-z0-9_.]+)/m) || [])[1] || '';

      for (const [symbol, ns] of Object.entries(REQUIRES)) {
        // Negativni pogled unatrag na točku: `System.Text.Json.JsonSerializer`
        // je potpuno kvalificiran i using mu NE treba. Bez ovoga je test
        // prijavio `Program.cs` iako se uredno prevodi — a lažna uzbuna brzo
        // nauči ljude da provjeru preskaču.
        if (!new RegExp(`(?<![\\w.])${symbol}\\b`).test(code)) continue;
        if (usings.has(ns) || IMPLICIT.has(ns)) continue;
        // Simbol iz vlastitog prostora imena ne treba using.
        if (ownNs === ns) continue;
        missing.push(`${path.basename(file)}: '${symbol}' traži 'using ${ns};'`);
      }
    }

    // Poruka nabraja SVE, ne prvu — inače se build popravlja u serijama.
    expect(missing).toEqual([]);
  });
});
