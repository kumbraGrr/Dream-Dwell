import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  listCustomerTokens,
  fetchTokenDefaults,
  createCustomerToken,
  updateCustomerToken,
  revokeCustomerToken,
  resetCustomerTokenUsage,
  fetchCustomerTokenUsage,
  fetchCustomerTokenLink,
  deleteCustomerToken,
  TOKEN_STATUS_LABEL,
} from '../config/customerTokens';
import { REPORT_SECTION_GROUPS } from '../config/reportSections';
import './CustomerTokensManager.css';

/**
 * Manager tab — pristupni linkovi za kupce.
 *
 * ŠTO OVDJE TREBA ZNATI
 * ─────────────────────
 * Token je vjerodajnica bez računa i bez lozinke: tko ima link, ima pristup.
 * Zato:
 *
 * • **Plaintext se vidi pri izdavanju.** Ponovno čitanje moguće je samo za
 *   linkove kojima je backend spremio šifrat (ključ konfiguriran); za starije
 *   „Prikaži link" kaže da treba izdati novi.
 * • **Povlačenje nije brisanje.** Povučeni token ostaje kao dokaz da je
 *   pristup postojao; obrisani nestaje s cijelom evidencijom analiza.
 * • **Sekcije se mogu samo SUZITI.** Kvačica ovdje gasi sekciju tom kupcu;
 *   nikad ne otvara ono što je globalno ugašeno u tabu „Izvještaj".
 */

const emptyForm = {
  label: '',
  maxAnalyses: '',
  expiresAt: '',
  allowPdfExport: false,
  // Obavijest „beta verzija" na kupčevoj stranici. Zadano isključeno, kao PDF:
  // ograda se pojavljuje samo kad ju je netko svjesno uključio.
  showBetaNotice: false,
  notes: '',
  disabledSections: {},
};

/**
 * Ishod pokušaja iz `CustomerAnalysisLog.Outcome`. Nepoznata vrijednost se
 * ispisuje sirova — bolje „invalid" nego prazna ćelija koja sakrije novi ishod.
 */
const OUTCOME_LABEL = {
  ok: 'pronađeno',
  not_found: 'nije pronađeno',
  invalid: 'neispravan upit',
  // Adresa postoji, ali izvan područja koje pokrivamo (Customer:ServiceArea).
  outside_area: 'izvan područja',
};

const fmtDate = (iso) => {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString('hr-HR', {
      day: '2-digit', month: '2-digit', year: 'numeric',
    });
  } catch {
    return '—';
  }
};

const CustomerTokensManager = () => {
  const [tokens, setTokens] = useState([]);
  const [defaults, setDefaults] = useState({ defaultMaxAnalyses: 25 });
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  // { url, headline } — za novoizdani token i za ponovno otkriveni („Prikaži
  // link"). Isti okvir, druga naslovna rečenica.
  const [issued, setIssued] = useState(null);
  const [usageFor, setUsageFor] = useState(null);
  const [usageRows, setUsageRows] = useState([]);

  const allSections = useMemo(
    () => REPORT_SECTION_GROUPS.flatMap((g) => g.sections.map((s) => ({ ...s, group: g.label }))),
    []
  );

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = await listCustomerTokens();
      setTokens(Array.isArray(rows) ? rows : []);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    reload();
    fetchTokenDefaults().then(setDefaults).catch(() => {});
  }, [reload]);

  useEffect(() => {
    if (!notice && !error) return undefined;
    const t = setTimeout(() => { setNotice(null); setError(null); }, 5000);
    return () => clearTimeout(t);
  }, [notice, error]);

  const handleCreate = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      const payload = {
        label: form.label.trim(),
        allowPdfExport: form.allowPdfExport,
        showBetaNotice: form.showBetaNotice,
        notes: form.notes.trim() || null,
        // Prazno polje = uzmi zadano iz konfiguracije; 0 = neograničeno.
        maxAnalyses: form.maxAnalyses === '' ? null : Number(form.maxAnalyses),
        expiresAt: form.expiresAt ? new Date(`${form.expiresAt}T23:59:59`).toISOString() : null,
        // Šalju se samo zabrane. `true` ovdje ništa ne otvara — backend radi
        // presjek s globalnom konfiguracijom.
        sectionOverride: Object.keys(form.disabledSections).length
          ? Object.fromEntries(Object.keys(form.disabledSections).map((k) => [k, false]))
          : null,
      };
      const result = await createCustomerToken(payload);
      setIssued({
        url: result.url,
        headline: (
          <>
            <strong>Link je izdan.</strong> Kopiraj ga sada — ako zaboraviš,
            „Prikaži link" ga vraća (dok je ključ za spremanje URL-a aktivan).
          </>
        ),
      });
      setShowForm(false);
      setForm(emptyForm);
      await reload();
    } catch (e2) {
      setError(e2.message);
    }
  };

  const withBusy = async (id, fn, okMessage) => {
    setBusyId(id);
    setError(null);
    try {
      await fn();
      setNotice(okMessage);
      await reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusyId(null);
    }
  };

  const openUsage = async (t) => {
    setUsageFor(t);
    setUsageRows([]);
    try {
      // Odgovor je { rows, total }: popis je ograden na 100, a `total` nosi
      // pravi broj (treba potvrdi brisanja).
      const res = await fetchCustomerTokenUsage(t.id);
      setUsageRows(Array.isArray(res?.rows) ? res.rows : []);
    } catch (e) {
      setError(e.message);
    }
  };

  /** „Prikaži link" — otključa šifrat na backendu i pokaže isti okvir kao pri izdavanju. */
  const revealLink = async (t) => {
    setError(null);
    try {
      const res = await fetchCustomerTokenLink(t.id);
      setIssued({
        url: res?.url || '',
        headline: (
          <>
            <strong>Link za „{t.label || 'bez naziva'}".</strong> I dalje je
            vjerodajnica — dijeli ga samo s kupcem za kojeg je izdan.
          </>
        ),
      });
    } catch (e) {
      /* Tri različita uzroka traže tri različite radnje. Ranije je jedna
         poruka tvrdila „link je star" za sva tri — pa je za NOVI link bila
         neistinita i slala čovjeka da izdaje nove koji opet ne rade. */
      if (e.message === 'cipher_not_configured') {
        setError(
          'Server nema ključ za šifriranje linkova, pa se URL ne može prikazati '
          + 'ni za jedan link — ni za novoizdani. Izdavanje novog tokena tu ne '
          + 'pomaže. Postavi Customer__TokenCipherKey i Customer__TokenCipherKeyId '
          + 'pa presloži backend.'
          + (e.detail ? ` (${e.detail})` : '')
        );
      } else if (e.message === 'link_unavailable') {
        setError('Ovaj link je izdan prije nego što je uključeno spremanje URL-a. Izdaj novi link za tog kupca.');
      } else if (e.message === 'key_rotated') {
        setError(
          'Ključ za šifriranje je promijenjen otkad je ovaj link izdan, pa se '
          + 'više ne da otključati. Izdaj novi link za tog kupca.'
        );
      } else {
        setError(e.message);
      }
    }
  };

  /** Trajno brisanje — broj analiza se dohvaća PRIJE potvrde da potvrda kaže pravi gubitak. */
  const removeToken = async (t) => {
    setError(null);
    let total = null;
    try {
      const usage = await fetchCustomerTokenUsage(t.id);
      total = typeof usage?.total === 'number' ? usage.total : null;
    } catch {
      /* Broj nije kritičan — ako ga nema, potvrda ide bez njega. */
    }

    const countPart = total == null ? '' : ` Nestaje i ${total} ${total === 1 ? 'zabilježene analize' : 'zabilježenih analiza'}.`;
    if (
      !window.confirm(
        `Trajno obrisati link za „${t.label || 'bez naziva'}"?${countPart} Nepovratno.`
      )
    ) {
      return;
    }

    setBusyId(t.id);
    try {
      const res = await deleteCustomerToken(t.id);
      setNotice(
        typeof res?.deletedAnalyses === 'number'
          ? `Link obrisan; nestalo je i ${res.deletedAnalyses} analiza.`
          : 'Link obrisan.'
      );
      await reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusyId(null);
    }
  };

  const copy = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice('Link kopiran.');
    } catch {
      setError('Kopiranje nije uspjelo — označi i kopiraj ručno.');
    }
  };

  return (
    <div className="ctm">
      <div className="ctm-head">
        <div>
          <h2 className="ctm-title">Pristupni linkovi za kupce</h2>
          <p className="ctm-sub">
            Kupac otvara <code>/analiza</code>, sam traži adresu i vidi rezultat bez mogućnosti
            uređivanja. Link je vjerodajnica — tko ga ima, ima pristup.
          </p>
        </div>
        <button className="ctm-btn ctm-primary" onClick={() => setShowForm((v) => !v)}>
          {showForm ? 'Odustani' : '+ Izdaj link'}
        </button>
      </div>

      {/* Stanje šifre stoji na vrhu, PRIJE nego itko izda link.

          Bez ovoga se saznaje tek klikom na „Prikaži link", i to kroz poruku
          koja je pogađala uzrok — pa je izgledalo kao da su linkovi „stari",
          iako su bili izdani prije minutu. Ovo je jedini uzrok koji se NE
          rješava izdavanjem novog tokena, pa mora biti vidljiv unaprijed. */}
      {defaults && defaults.linkDisplayEnabled === false && (
        <div className="ctm-msg ctm-err">
          <strong>Prikaz URL-a je isključen na serveru.</strong>{' '}
          Linkovi se izdaju i rade normalno, ali im se URL poslije ne može
          ponovno prikazati — ni novima. Postavi <code>Customer__TokenCipherKey</code>{' '}
          i <code>Customer__TokenCipherKeyId</code> pa presloži backend.
          {defaults.linkDisplayReason ? <> Razlog: {defaults.linkDisplayReason}</> : null}
        </div>
      )}

      {error && <div className="ctm-msg ctm-err">{error}</div>}
      {notice && <div className="ctm-msg ctm-ok">{notice}</div>}

      {/* URL linka — pri izdavanju i pri ponovnom otkrivanju. */}
      {issued && (
        <div className="ctm-issued">
          <div className="ctm-issued-head">{issued.headline}</div>
          <div className="ctm-issued-url">
            <input readOnly value={issued.url} onFocus={(e) => e.target.select()} />
            <button className="ctm-btn ctm-primary" onClick={() => copy(issued.url)}>Kopiraj</button>
            <button className="ctm-btn" onClick={() => setIssued(null)}>Zatvori</button>
          </div>
        </div>
      )}

      {showForm && (
        <form className="ctm-form" onSubmit={handleCreate}>
          <div className="ctm-grid">
            <label className="ctm-field">
              <span>Za koga</span>
              <input
                value={form.label}
                onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))}
                placeholder="Agencija X, ponuda ožujak"
                maxLength={200}
                required
              />
            </label>

            <label className="ctm-field">
              <span>Broj analiza</span>
              <input
                type="number"
                min={0}
                value={form.maxAnalyses}
                onChange={(e) => setForm((f) => ({ ...f, maxAnalyses: e.target.value }))}
                placeholder={`zadano ${defaults.defaultMaxAnalyses ?? 'neograničeno'}`}
              />
              <small>Prazno = zadano iz konfiguracije. 0 = neograničeno.</small>
            </label>

            <label className="ctm-field">
              <span>Vrijedi do</span>
              <input
                type="date"
                value={form.expiresAt}
                onChange={(e) => setForm((f) => ({ ...f, expiresAt: e.target.value }))}
              />
              <small>Prazno = bez isteka.</small>
            </label>

            <label className="ctm-field ctm-check">
              <input
                type="checkbox"
                checked={form.allowPdfExport}
                onChange={(e) => setForm((f) => ({ ...f, allowPdfExport: e.target.checked }))}
              />
              <span>Smije preuzeti PDF</span>
            </label>

            <label className="ctm-field ctm-check">
              <input
                type="checkbox"
                checked={form.showBetaNotice}
                onChange={(e) => setForm((f) => ({ ...f, showBetaNotice: e.target.checked }))}
              />
              <span>Prikaži obavijest „beta verzija"</span>
            </label>
          </div>

          <label className="ctm-field">
            <span>Bilješka (interno)</span>
            <textarea
              rows={2}
              value={form.notes}
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              maxLength={2000}
            />
          </label>

          <details className="ctm-sections">
            <summary>
              Ograniči sekcije ({Object.keys(form.disabledSections).length} isključeno)
            </summary>
            <p className="ctm-sections-note">
              Kvačica <b>gasi</b> sekciju ovom kupcu. Ne može uključiti ono što je već ugašeno u
              tabu „Izvještaj" — vrijedi presjek, ne zbroj.
            </p>
            <div className="ctm-sections-grid">
              {allSections.map((s) => (
                <label key={s.key} className="ctm-sec">
                  <input
                    type="checkbox"
                    checked={Boolean(form.disabledSections[s.key])}
                    onChange={(e) =>
                      setForm((f) => {
                        const next = { ...f.disabledSections };
                        if (e.target.checked) next[s.key] = false;
                        else delete next[s.key];
                        return { ...f, disabledSections: next };
                      })
                    }
                  />
                  <span>{s.label}</span>
                </label>
              ))}
            </div>
          </details>

          <button type="submit" className="ctm-btn ctm-primary">Izdaj</button>
        </form>
      )}

      <div className="ctm-table-wrap">
        {loading && <div className="ctm-msg">Učitavam…</div>}
        {!loading && tokens.length === 0 && (
          <div className="ctm-empty">Još nema izdanih linkova.</div>
        )}
        {tokens.length > 0 && (
          <table className="ctm-table">
            <thead>
              <tr>
                <th>Za koga</th>
                <th>Stanje</th>
                <th>Iskorišteno</th>
                <th>Vrijedi do</th>
                <th>PDF</th>
                <th>Beta</th>
                <th>Ograničenja</th>
                <th>Zadnji put</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {tokens.map((t) => (
                <tr key={t.id} className={t.status !== 'active' ? 'ctm-dim' : ''}>
                  <td>
                    <div className="ctm-label">{t.label || '—'}</div>
                    {t.notes && <div className="ctm-notes">{t.notes}</div>}
                  </td>
                  <td>
                    <span className={`ctm-badge ctm-${t.status}`}>
                      {TOKEN_STATUS_LABEL[t.status] || t.status}
                    </span>
                  </td>
                  <td>
                    {t.usedAnalyses}
                    {t.maxAnalyses == null ? ' / ∞' : ` / ${t.maxAnalyses}`}
                  </td>
                  <td>{fmtDate(t.expiresAt)}</td>
                  <td>{t.allowPdfExport ? 'da' : 'ne'}</td>
                  <td>{t.showBetaNotice ? 'da' : 'ne'}</td>
                  <td>
                    {t.sectionOverride && Object.keys(t.sectionOverride).length
                      ? `${Object.keys(t.sectionOverride).length} sekcija ugašeno`
                      : '—'}
                  </td>
                  <td>{fmtDate(t.lastUsedAt)}</td>
                  <td className="ctm-actions">
                    <button className="ctm-btn ctm-sm" onClick={() => openUsage(t)}>Povijest</button>
                    <button
                      className="ctm-btn ctm-sm"
                      disabled={busyId === t.id}
                      onClick={() => revealLink(t)}
                    >
                      Prikaži link
                    </button>
                    <button
                      className="ctm-btn ctm-sm"
                      disabled={busyId === t.id}
                      onClick={() =>
                        withBusy(t.id, () => resetCustomerTokenUsage(t.id), 'Kvota vraćena na nulu.')
                      }
                    >
                      Resetiraj kvotu
                    </button>
                    <button
                      className="ctm-btn ctm-sm"
                      disabled={busyId === t.id}
                      onClick={() =>
                        withBusy(
                          t.id,
                          () => updateCustomerToken(t.id, { allowPdfExport: !t.allowPdfExport }),
                          t.allowPdfExport ? 'PDF isključen.' : 'PDF uključen.'
                        )
                      }
                    >
                      {t.allowPdfExport ? 'Isključi PDF' : 'Uključi PDF'}
                    </button>
                    <button
                      className="ctm-btn ctm-sm"
                      disabled={busyId === t.id}
                      onClick={() =>
                        withBusy(
                          t.id,
                          () => updateCustomerToken(t.id, { showBetaNotice: !t.showBetaNotice }),
                          t.showBetaNotice ? 'Beta obavijest isključena.' : 'Beta obavijest uključena.'
                        )
                      }
                    >
                      {t.showBetaNotice ? 'Isključi beta obavijest' : 'Uključi beta obavijest'}
                    </button>
                    {!t.isRevoked && (
                      <button
                        className="ctm-btn ctm-sm ctm-danger"
                        disabled={busyId === t.id}
                        onClick={() => {
                          // Povlačenje je trenutačno i nepovratno za taj link.
                          if (!window.confirm(`Povući link za „${t.label}"? Prestaje raditi odmah.`)) return;
                          withBusy(t.id, () => revokeCustomerToken(t.id), 'Link povučen.');
                        }}
                      >
                        Povuci
                      </button>
                    )}
                    <button
                      className="ctm-btn ctm-sm ctm-danger"
                      disabled={busyId === t.id}
                      onClick={() => removeToken(t)}
                    >
                      Obriši
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {usageFor && (
        <div className="ctm-modal" role="dialog" aria-modal="true">
          <div className="ctm-modal-box">
            <div className="ctm-modal-head">
              <strong>Povijest — {usageFor.label || 'bez naziva'}</strong>
              <button className="ctm-btn ctm-sm" onClick={() => setUsageFor(null)}>Zatvori</button>
            </div>
            {usageRows.length === 0 ? (
              <div className="ctm-empty">Nema zabilježenih analiza.</div>
            ) : (
              <table className="ctm-table">
                <thead>
                  <tr><th>Kada</th><th>Upisano</th><th>Pronađena adresa</th><th>Ishod</th><th>IP</th></tr>
                </thead>
                <tbody>
                  {usageRows.map((r) => (
                    // Ključ je `id` retka evidencije, NE `analysisId`: neuspjeli
                    // pokušaji dijele prazni GUID, pa su dvije krivo upisane
                    // adrese bile jedan redak.
                    <tr key={r.id} className={r.outcome && r.outcome !== 'ok' ? 'ctm-dim' : ''}>
                      <td>{new Date(r.requestedAt).toLocaleString('hr-HR')}</td>
                      <td>{r.rawQuery || '—'}</td>
                      <td>{r.address || '—'}</td>
                      <td>{OUTCOME_LABEL[r.outcome] || r.outcome || '—'}</td>
                      <td>{r.clientIp || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default CustomerTokensManager;
