import React, { useCallback, useEffect, useState } from 'react';
import AddressAutocomplete from './AddressAutocomplete';
import {
  readTokenFromHash,
  fetchCustomerSession,
  startCustomerAnalysis,
} from '../utils/customerSession';
import CustomerResultScreen from './CustomerResultScreen';
import CustomerCompareScreen from './CustomerCompareScreen';
import './CustomerAnalysis.css';

/**
 * Kupčeva stranica (`/analiza`) — treći prikaz proizvoda.
 *
 * Nije ni interni alat (`/map`) ni podijeljena snimka (`/report/:id`). Kupac
 * dolazi s linkom koji nosi token, sam traži adresu i dobiva rezultat na ekranu
 * **bez ijedne kontrole koja mijenja podatke**.
 *
 * DOSEG OVE VERZIJE
 * ─────────────────
 * Vratar (provjera linka) i pokretanje analize rade. Analiza troši kvotu i
 * vraća propusnicu; rezultat se otvara na zasebnom ekranu.
 *
 * USPOREDBA DVIJU LOKACIJA
 * ────────────────────────
 * Kupac može usporediti dvije analize. Snimke se čuvaju OVDJE, u roditelju, a
 * ne u ekranu s rezultatom — jer propusnica traje 15 minuta, pa je dok kupac
 * analizira drugu lokaciju prva već istekla. Usporedba zato radi isključivo s
 * gotovim brojkama i ne dohvaća ništa.
 *
 * Dvije, ne tri: interni alat nosi A/B/C jer agent uspoređuje ponudu, a kupac
 * bira između dva stana. Svaka lokacija k tome troši analizu iz kvote.
 */

/** Koliko lokacija kupac može držati u usporedbi. */
const MAX_COMPARE = 2;

/**
 * Usporedba je stavka ponude kao i svaka druga (`location_comparison` u
 * katalogu), a ne besplatan dodatak.
 *
 * Ništa ne dohvaća — računa se iz snimaka u pregledniku — pa je backend ne može
 * zaustaviti. Bez ove provjere ju je dobivao svaki kupac s dvije analize, i to
 * bez ijedne poruke koja bi otkrila da nešto nedostaje.
 */
const COMPARE_SECTION = 'location_comparison';

const STATE = {
  CHECKING: 'checking',
  READY: 'ready',
  INVALID: 'invalid',
  NETWORK: 'network',
  SERVER: 'server',
};

const Panel = ({ tone = 'neutral', title, children }) => (
  <div className={`ca-panel ca-${tone}`}>
    <h1 className="ca-title">{title}</h1>
    {children}
  </div>
);

const CustomerAnalysis = () => {
  const [state, setState] = useState(STATE.CHECKING);
  const [session, setSession] = useState(null);
  const [token, setToken] = useState(null);

  const [query, setQuery] = useState('');
  /* NEOBAVEZNO odredište „gdje gravitirate": kupac ga upiše već na pokretanju,
     pa se put do posla izračuna usporedo s ostalim dohvatima, a ne tek kad
     rezultat stigne i kupac ponovno traži polje. Prazno = kao dosad. */
  const [gravitate, setGravitate] = useState('');
  /* Odabrani prijedlozi (`{ label, lat, lon }`). Analiza i odredište šalju
     KOORDINATU dok polje drži točno taj natpis — ispis prijedloga („10, Ilica,
     …, Hrvatska") nije upit koji geokoder razumije, pa je kupac za adresu koju
     smo mu SAMI predložili dobivao „Adresu nismo pronašli". Čim kupac promijeni
     tekst, natpis se više ne poklapa i ide obična pretraga. */
  const [picked, setPicked] = useState(null);
  const [gravitatePick, setGravitatePick] = useState(null);
  const [running, setRunning] = useState(false);
  const [analysis, setAnalysis] = useState(null);
  const [analysisError, setAnalysisError] = useState(null);

  // Gotove snimke za usporedbu, najviše MAX_COMPARE. Ključ je `analysisId`.
  const [snapshots, setSnapshots] = useState([]);
  const [comparing, setComparing] = useState(false);

  /* Ekran s rezultatom javlja snimku čim su podaci gotovi, i javlja je više
     puta (kad stignu ocjene, pa kad kupac doda odredište). Zato se ista analiza
     ZAMJENJUJE, ne dodaje — inače bi kupac nakon dvije lokacije imao četiri
     stupca, od kojih dva zastarjela.

     `useCallback` bez ovisnosti: funkcija ne smije mijenjati identitet, jer je
     dijete drži u polju ovisnosti efekta i svaka nova referenca pokrenula bi
     novo javljanje — beskonačna petlja. */
  const rememberSnapshot = useCallback((snap) => {
    if (!snap?.analysisId) return;
    setSnapshots((prev) => {
      const at = prev.findIndex((s) => s.analysisId === snap.analysisId);

      // Zamjena NA MJESTU. Prva verzija je filtrirala pa dodavala na kraj —
      // zbog čega bi osvježena snimka lokacije A skočila u stupac B i kupac bi
      // usred gledanja vidio kako mu se stupci zamijene.
      if (at !== -1) {
        const next = [...prev];
        next[at] = snap;
        return next;
      }

      // Najstarija ispada kad stigne treća: kupac koji analizira treću lokaciju
      // uspoređuje nju s prethodnom, ne s onom od prije pola sata.
      return [...prev, snap].slice(-MAX_COMPARE);
    });
  }, []);

  // Stranica se montira izvan glavnog rasporeda aplikacije; App.css drži body
  // na fiksnoj visini bez skrola, što je za kartu, ne za ovo.
  useEffect(() => {
    const prev = {
      overflow: document.body.style.overflow,
      height: document.body.style.height,
      background: document.body.style.background,
    };
    document.body.style.overflow = 'auto';
    document.body.style.height = 'auto';
    document.body.style.background = '#f1f5f9';
    return () => {
      document.body.style.overflow = prev.overflow;
      document.body.style.height = prev.height;
      document.body.style.background = prev.background;
    };
  }, []);

  const check = useCallback(async () => {
    setState(STATE.CHECKING);
    const t = readTokenFromHash();
    setToken(t);

    if (!t) {
      setState(STATE.INVALID);
      return;
    }

    const result = await fetchCustomerSession(t);
    if (result.ok) {
      setSession(result.session);
      setState(STATE.READY);
      return;
    }
    if (result.reason === 'network') setState(STATE.NETWORK);
    else if (result.reason === 'server') setState(STATE.SERVER);
    else setState(STATE.INVALID);
  }, []);

  useEffect(() => {
    check();
  }, [check]);

  const runAnalysis = useCallback(async (e) => {
    e?.preventDefault?.();
    const address = query.trim();
    if (!address || running) return;

    setRunning(true);
    setAnalysisError(null);
    const usePick = picked && picked.label === address;
    const result = await startCustomerAnalysis(
      token,
      usePick ? { address, lat: picked.lat, lon: picked.lon } : { address },
    );
    setRunning(false);

    if (result.ok) {
      setAnalysis(result.analysis);
      // Preostala kvota se mijenja svakom analizom; osvježi je odmah da kupac
      // vidi točan broj bez ponovnog učitavanja stranice.
      setSession((prev) => (prev
        ? { ...prev, remainingAnalyses: result.analysis.remainingAnalyses }
        : prev));
      return;
    }

    // Svaki razlog traži drugu reakciju korisnika, pa dobiva svoju poruku.
    const messages = {
      quota: 'Iskoristili ste sve analize u ovom paketu. Javite se za produženje.',
      not_found: 'Adresu nismo pronašli. Pokušajte s brojem i nazivom ulice.',
      outside_area: result.area
        ? `Ova adresa je izvan područja koje zasad pokrivamo (${result.area}).`
        : 'Ova adresa je izvan područja koje zasad pokrivamo.',
      empty: 'Upišite adresu.',
      too_many: 'Previše pretraga u kratkom vremenu. Pričekajte koju minutu.',
      network: 'Nema veze s poslužiteljem. Provjerite internet pa pokušajte ponovno.',
      invalid: 'Link više ne vrijedi.',
    };
    setAnalysisError(messages[result.reason] || 'Analiza trenutno nije uspjela. Pokušajte ponovno.');
    if (result.reason === 'invalid') setState(STATE.INVALID);
  }, [query, running, token, picked]);

  if (state === STATE.CHECKING) {
    return (
      <div className="ca-root">
        <Panel title="Provjeravam link…">
          <p className="ca-text">Trenutak.</p>
        </Panel>
      </div>
    );
  }

  // Nepostojeći, povučen, istekao i bez tokena daju ISTU poruku. Razlika bi
  // onome tko pogađa tokene rekla je li pogodio postojeći.
  if (state === STATE.INVALID) {
    return (
      <div className="ca-root">
        <Panel tone="bad" title="Link nije važeći">
          <p className="ca-text">
            Ovaj link ne vrijedi ili je prestao vrijediti. Ako ste ga dobili od nas, javite se
            osobi koja vam ga je poslala i tražite novi.
          </p>
        </Panel>
      </div>
    );
  }

  if (state === STATE.NETWORK || state === STATE.SERVER) {
    return (
      <div className="ca-root">
        <Panel tone="warn" title="Trenutno nedostupno">
          <p className="ca-text">
            {state === STATE.NETWORK
              ? 'Nema veze s poslužiteljem. Provjerite internet pa pokušajte ponovno.'
              : 'Poslužitelj trenutno ne odgovara kako treba. Pokušajte za koju minutu.'}
          </p>
          <button className="ca-btn" onClick={check}>Pokušaj ponovno</button>
        </Panel>
      </div>
    );
  }

  const remaining = session?.remainingAnalyses;

  // Popis je već presjek globalne konfiguracije i prava ovog tokena — dolazi
  // gotov s `/customer/session`.
  const canCompare = Array.isArray(session?.enabledSections)
    && session.enabledSections.includes(COMPARE_SECTION);

  return (
    <div className="ca-root">
      {/* Obavijest „beta verzija" — pravo LINKA (Manager → Pristupni linkovi),
          tekst iz konfiguracije. Stiže gotova sa `/customer/session`: null
          znači da se ne prikazuje, pa ovdje nema vlastitog uvjeta koji bi se
          mogao razići s backendom. Iznad panela: čita se prije prve pretrage. */}
      {session?.betaNotice && (
        <div className="ca-beta" role="note">
          <span className="ca-beta-tag">Beta</span>
          <span>{session.betaNotice}</span>
        </div>
      )}
      <Panel tone="good" title="Link je aktivan">
        {session?.label && <p className="ca-lead">{session.label}</p>}

        <dl className="ca-facts">
          <div>
            <dt>Preostalo analiza</dt>
            <dd>{remaining == null ? 'neograničeno' : remaining}</dd>
          </div>
          {session?.expiresAt && (
            <div>
              <dt>Vrijedi do</dt>
              <dd>{new Date(session.expiresAt).toLocaleDateString('hr-HR')}</dd>
            </div>
          )}
        </dl>

        <form className="ca-search" onSubmit={runAnalysis}>
          <label className="ca-label" htmlFor="ca-address">Adresa za analizu</label>
          <div className="ca-search-row">
            {/* Prijedlozi dok se tipka. Odabir prijedloga SAMO popunjava polje
                — analizu i dalje pokreće klik na „Analiziraj", jer bi padajući
                popis koji na krivi klik potroši plaćenu analizu bio skup
                promašaj. */}
            <AddressAutocomplete
              id="ca-address"
              token={token}
              value={query}
              onChange={setQuery}
              placeholder="npr. Ilica 100, Zagreb"
              onSelect={setPicked}
              disabled={running || remaining === 0}
              onEnter={() => runAnalysis()}
            />
            <button type="submit" className="ca-btn" disabled={running || !query.trim() || remaining === 0}>
              {running ? 'Analiziram…' : 'Analiziraj'}
            </button>
          </div>
          {/* Svaka analiza troši kvotu — to mora pisati PRIJE klika, ne poslije. */}
          <small className="ca-hint">
            {remaining === 0
              ? 'Paket je iskorišten.'
              : remaining == null
                ? 'Svaka pretraga pokreće novu analizu.'
                : `Svaka pretraga troši jednu analizu (preostalo ${remaining}).`}
          </small>
          {/* Područje koje pokrivamo — PRIJE nego kupac upiše adresu izvan
              njega, a ne tek porukom o odbijenoj analizi. Naziv iz konfiguracije. */}
          {session?.serviceArea && (
            <small className="ca-hint">Pokrivamo: {session.serviceArea}.</small>
          )}
          {analysisError && <p className="ca-error">{analysisError}</p>}
        </form>

        {/* Odredište „gdje gravitate" — izvan obrasca da NE pokreće analizu
            samim Enterom (analiza se pokreće samo iznad, adresom). Vrijednost
            se predaje ekranu rezultata, koji je šalje istim putem kao ručni
            unos; ako „put do posla" nije u paketu, tiho se ne dogodi ništa. */}
        <div className="ca-gravitate">
          <label className="ca-label" htmlFor="ca-gravitate">
            Kamo svakodnevno putujete? <span className="ca-optional">(neobavezno)</span>
          </label>
          <div className="ca-search-row">
            {/* Iste tražilice, isto ponašanje. Dva polja koja rade istu stvar
                a ponašaju se različito korisnik čita kao kvar.
                `onEnter` zadržava zatečeno: Enter ovdje pokreće analizu adrese
                IZNAD — ali tek kad u popisu nije ništa označeno, inače bi
                biranje prijedloga strelicama nehotice pokrenulo analizu. */}
            <AddressAutocomplete
              id="ca-gravitate"
              token={token}
              value={gravitate}
              onChange={setGravitate}
              placeholder="npr. Radnička cesta 50, Zagreb"
              onSelect={setGravitatePick}
              disabled={remaining === 0}
              onEnter={() => runAnalysis()}
            />
          </div>
          <small className="ca-hint">
            Ako je upišete, izračunat ćemo vrijeme putovanja odmah uz ostale
            podatke.
          </small>
        </div>

        {/* Usporedba se nudi tek kad postoje DVIJE gotove snimke. Gumb koji
            čeka podatke bio bi obećanje koje puca na klik. */}
        {canCompare && snapshots.length >= MAX_COMPARE && (
          <div className="ca-compare">
            <p className="ca-compare-text">
              Spremne su dvije lokacije:{' '}
              {snapshots.map((s) => s.address || 'bez adrese').join('  ·  ')}
            </p>
            <button type="button" className="ca-btn ca-btn-ghost" onClick={() => setComparing(true)}>
              Usporedi lokacije
            </button>
          </div>
        )}

        {session?.isInternal && (
          <p className="ca-note">
            Interni pregled — prijavljeni ste Keycloak računom, pa vrijede sve sekcije i nema
            ograničenja kvote.
          </p>
        )}
      </Panel>
      {/* Token se namjerno ne ispisuje na ekran. */}
      <p className="ca-foot">{token ? 'DreamDwell · analiza lokacije' : ''}</p>

      {analysis && (
        <CustomerResultScreen
          // Ključ po propusnici: nova analiza mora dobiti SVJEŽU komponentu.
          // Bez toga React ponovno koristi istu instancu, a stanje prethodne
          // lokacije (ocjene, odredišta, scena) preživi i kupac nakratko čita
          // tuđe brojke pod novom adresom.
          key={analysis.analysisId}
          analysis={analysis}
          token={token}
          /* Odredište upisano PRIJE pokretanja analize. Bez ove linije polje
             „Kamo svakodnevno putujete" postoji na ekranu, puni svoje stanje i
             ne radi ništa — kupac upiše adresu i ne dogodi se ništa, što je
             gore nego da polja nema. */
          initialDestination={gravitate}
          // Koordinata odredišta kad je kupac odabrao prijedlog i nije ga
          // mijenjao — isti razlog kao za adresu analize.
          initialDestinationPoint={
            gravitatePick && gravitatePick.label === gravitate.trim() ? gravitatePick : null
          }
          // Ekrani rezultata i usporedbe su preko cijelog prozora, pa obavijest
          // iznad ne vide — nose je sami.
          betaNotice={session?.betaNotice ?? null}
          onSnapshot={rememberSnapshot}
          onClose={() => setAnalysis(null)}
        />
      )}

      {/* `canCompare` se ponavlja namjerno: da gašenje sekcije zatvori prikaz i
          kupcu koji ga je otvorio prije nego mu je pravo maknuto. */}
      {comparing && canCompare && (
        <CustomerCompareScreen
          slots={snapshots}
          betaNotice={session?.betaNotice ?? null}
          onClose={() => setComparing(false)}
        />
      )}
    </div>
  );
};

export default CustomerAnalysis;
