/**
 * Jedan dohvat, dvije vrste zaglavlja.
 *
 * Ovdje se ne testira sadržaj odgovora nego ZAGLAVLJA, jer je to jedino što se
 * razlikuje između internog alata i kupca — i jedino što se može tiho pokvariti.
 * Kad bi kupčev poziv usput nosio i Keycloak bearer, radio bi savršeno na
 * razvojnom stroju (gdje je netko prijavljen) i padao na 401 kod kupca, koji
 * nikad nije prijavljen. Takav kvar se ne vidi dok ga ne prijavi korisnik.
 *
 * PROVJERENO DA PADAJU (pravilo 5): kad se `headers` spoji s Keycloak
 * zaglavljima umjesto da ih zamijeni, pada test „kupčeva zaglavlja ne nose
 * Keycloak bearer".
 */

import { fetchClosestServices } from './fetchClosestServices';

const okResponse = (data = []) => ({
  ok: true,
  json: () => Promise.resolve(data),
});

beforeEach(() => {
  global.fetch = jest.fn(() => Promise.resolve(okResponse()));
});

afterEach(() => {
  delete global.fetch;
});

const headersOf = () => global.fetch.mock.calls[0][1].headers;

describe('zaglavlja', () => {
  it('interni put šalje Keycloak bearer', async () => {
    await fetchClosestServices({ latitude: 45.81, longitude: 15.97, token: 'kc-token' });
    expect(headersOf().Authorization).toBe('Bearer kc-token');
  });

  it('kupčeva zaglavlja ne nose Keycloak bearer', async () => {
    await fetchClosestServices({
      latitude: 45.81,
      longitude: 15.97,
      token: 'kc-token',
      headers: { 'Content-Type': 'application/json', 'X-Customer-Token': 'cust', 'X-Analysis-Id': 'a1' },
    });
    const h = headersOf();
    expect(h['X-Customer-Token']).toBe('cust');
    expect(h['X-Analysis-Id']).toBe('a1');
    // Ovo je cijela poanta: `headers` ZAMJENJUJE, ne nadopunjuje.
    expect(h.Authorization).toBeUndefined();
  });
});

describe('ulaz i izlaz', () => {
  it('bez upotrebljivih koordinata se ne zove mreža', async () => {
    expect(await fetchClosestServices({ latitude: null, longitude: 15.97 })).toBeNull();
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('koordinate idu u tijelo, ne u URL', async () => {
    await fetchClosestServices({ latitude: 45.81, longitude: 15.97 });
    const body = JSON.parse(global.fetch.mock.calls[0][1].body);
    // `RequiresAnalysis` čita `latitude`/`longitude` iz TIJELA; u URL-u ih ne
    // bi vidio i propusnica ne bi vezala lokaciju.
    expect(body.latitude).toBe(45.81);
    expect(body.longitude).toBe(15.97);
  });

  it('odgovor koji nije niz se ne provlači dalje', async () => {
    global.fetch.mockResolvedValueOnce(okResponse({ error: 'nope' }));
    expect(await fetchClosestServices({ latitude: 45.81, longitude: 15.97 })).toBeNull();
  });

  it('neuspjeh se baca, ne guta', async () => {
    // Pozivatelj odlučuje je li to razlog za prekid — ovdje se ne zna.
    global.fetch.mockResolvedValueOnce({ ok: false, status: 403 });
    await expect(fetchClosestServices({ latitude: 45.81, longitude: 15.97 })).rejects.toThrow(/403/);
  });
});
