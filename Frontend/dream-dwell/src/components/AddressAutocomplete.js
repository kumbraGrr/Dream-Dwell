import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEBOUNCE_MS,
  fetchAddressSuggestions,
  shouldQuery,
  shortLabel,
  suggestionCacheKey,
} from '../utils/addressSuggestions';

/**
 * Tražilica adrese s prijedlozima — koristi se za OBJE tražilice na
 * `/analiza`: adresu koja se analizira i odredište svakodnevnog putovanja.
 *
 * ZAŠTO JEDNA KOMPONENTA ZA OBOJE
 * ───────────────────────────────
 * Dva polja koja rade istu stvar, a ponašaju se različito, korisnik čita kao
 * kvar. Uz to bi se svaka sitnica (prigušenje, tipkovnica, ARIA) morala
 * popraviti dvaput — a u ovom projektu se drugo mjesto po pravilu zaboravi.
 *
 * ⚠ POLJE OSTAJE UPOTREBLJIVO I BEZ PRIJEDLOGA. Ako geokoder ne odgovori,
 * popis je prazan, ali upisani tekst ide dalje netaknut. Prijedlog je pomoć,
 * nikad uvjet — inače kvar vanjskog servisa zaključa proizvod.
 *
 * ⚠ ODABIR PRIJEDLOGA NE POKREĆE ANALIZU. Popunjava polje i javlja
 * koordinatu; analizu i dalje pokreće izričit klik na gumb. Padajući popis
 * koji troši plaćenu analizu na krivi klik bio bi skup promašaj.
 */
const AddressAutocomplete = ({
  id,
  token,
  value,
  onChange,
  /** Poziva se s `{ label, lat, lon }` kad kupac odabere prijedlog. */
  onSelect = null,
  placeholder = '',
  disabled = false,
  /** Enter u praznom popisu — npr. „pokreni analizu". */
  onEnter = null,
  className = '',
  autoComplete = 'street-address',
  'aria-describedby': ariaDescribedBy = undefined,
}) => {
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [loading, setLoading] = useState(false);

  const boxRef = useRef(null);
  const abortRef = useRef(null);
  const timerRef = useRef(null);
  /** Keš u sesiji: povratak brisanjem znaka ne smije ponovno pitati poslužitelj. */
  const cacheRef = useRef(new Map());
  /** Tekst koji je kupac upravo odabrao — da odabir ne pokrene novi dohvat. */
  const justPickedRef = useRef(null);

  const listId = `${id}-suggestions`;

  /* Zatvaranje POVLAČI i upit koji je još na putu.
     Kupac upiše adresu i odmah klikne „Analiziraj": popis se zatvori prije nego
     prijedlozi stignu, a zakašnjeli odgovor ga je zatim sam ponovno otvarao —
     preko ekrana s učitavanjem, jer `.addr-ac-list` nosi z-index iznad karte. */
  const close = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (abortRef.current) abortRef.current.abort();
    setLoading(false);
    setOpen(false);
    setActive(-1);
  }, []);

  /* Popis se otvara samo dok je kupac U POLJU. Zatvaranje iznad pokriva miš i
     Enter; ovo pokriva ostalo — Tab do gumba pa razmak, ili polje koje se za
     vrijeme analize onemogući. Prijedlozi se ipak zapamte, pa ih povratak u
     polje (`onFocus`) prikaže. */
  const hasFocus = useCallback(
    () => Boolean(boxRef.current?.contains(document.activeElement)),
    []
  );

  /* Dohvat s prigušenjem. Svaki novi znak prekida prethodni zahtjev — bez toga
     odgovori stižu izvan redoslijeda i popis zna pokazati prijedloge za tekst
     koji je kupac već obrisao. */
  useEffect(() => {
    if (timerRef.current) clearTimeout(timerRef.current);

    if (justPickedRef.current !== null && justPickedRef.current === value) {
      justPickedRef.current = null;
      return undefined;
    }

    if (!shouldQuery(value)) {
      if (abortRef.current) abortRef.current.abort();
      setItems([]);
      setLoading(false);
      close();
      return undefined;
    }

    const key = suggestionCacheKey(value);
    if (cacheRef.current.has(key)) {
      setItems(cacheRef.current.get(key));
      setLoading(false);
      setOpen(hasFocus());
      return undefined;
    }

    setLoading(true);
    timerRef.current = setTimeout(async () => {
      if (abortRef.current) abortRef.current.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const found = await fetchAddressSuggestions(token, value, { signal: controller.signal });
      if (controller.signal.aborted) return;

      cacheRef.current.set(key, found);
      setItems(found);
      setActive(-1);
      setOpen(hasFocus());
      setLoading(false);
    }, DEBOUNCE_MS);

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [value, token, close, hasFocus]);

  /* Zatvaranje klikom izvan. `mousedown`, ne `click`: klik na prijedlog inače
     stigne nakon što se popis već zatvorio i odabir se izgubi. */
  useEffect(() => {
    const onDocDown = (e) => {
      if (boxRef.current && !boxRef.current.contains(e.target)) close();
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, [close]);

  useEffect(() => () => {
    if (abortRef.current) abortRef.current.abort();
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  const pick = useCallback((item) => {
    if (!item) return;
    justPickedRef.current = item.label;
    onChange(item.label);
    close();
    if (onSelect) onSelect(item);
  }, [onChange, onSelect, close]);

  const visible = useMemo(() => (open && items.length > 0 ? items : []), [open, items]);

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      close();
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (visible.length === 0) return;
      e.preventDefault();
      setActive((prev) => {
        const step = e.key === 'ArrowDown' ? 1 : -1;
        const next = prev + step;
        if (next < 0) return visible.length - 1;
        if (next >= visible.length) return 0;
        return next;
      });
      return;
    }
    if (e.key === 'Enter') {
      // Enter na označenom prijedlogu ga odabire; Enter bez odabira radi ono
      // što polje inače radi (npr. pokreće analizu). Bez ove razlike kupac koji
      // strelicama bira prijedlog nehotice pokrene analizu na starom tekstu.
      if (active >= 0 && visible[active]) {
        e.preventDefault();
        pick(visible[active]);
        return;
      }
      if (onEnter) {
        e.preventDefault();
        close();
        onEnter();
      }
    }
  };

  return (
    <div className={`addr-ac ${className}`} ref={boxRef}>
      <input
        id={id}
        type="text"
        role="combobox"
        aria-expanded={visible.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        aria-describedby={ariaDescribedBy}
        aria-busy={loading || undefined}
        autoComplete={autoComplete}
        className="ca-input addr-ac-input"
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        onFocus={() => { if (items.length > 0) setOpen(true); }}
      />

      {visible.length > 0 && (
        <ul className="addr-ac-list" id={listId} role="listbox">
          {visible.map((item, i) => (
            /* eslint-disable-next-line jsx-a11y/click-events-have-key-events */
            <li
              key={`${item.label}-${item.lat}-${item.lon}`}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={`addr-ac-item${i === active ? ' is-active' : ''}`}
              title={item.label}
              /* `mousedown`, ne `click`: `blur` na inputu inače zatvori popis
                 prije nego klik stigne do stavke. */
              onMouseDown={(e) => { e.preventDefault(); pick(item); }}
              onMouseEnter={() => setActive(i)}
            >
              {shortLabel(item.label)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export default AddressAutocomplete;
