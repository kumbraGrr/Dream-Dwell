/**
 * Isti model → isti prikaz, bez obzira koja ga stranica crta.
 *
 * Ovo je razlog zbog kojeg faza E uopće postoji: `/report/:id` i `/analiza` su
 * prikazivali isti sadržaj iz dva koda i razlika se već bila uvukla — kupčeva
 * je tablica profila imala dva stupca, a izvještajna četiri, pa je kupac vidio
 * ocjenu 8,1 bez ijedne riječi o tome ZAŠTO. Test zaključava ono što se lako
 * tiho izgubi: broj stupaca, oznake, prag na kojem se sekcija uopće crta.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';

import ScoreGrid from './ScoreGrid';
import WalkabilityTable from './WalkabilityTable';
import SwotGrid from './SwotGrid';
import ProfilesTable from './ProfilesTable';
import AudienceFit from './AudienceFit';
import SourcesNote from './SourcesNote';
import TransitStops from './TransitStops';
import ZonesAndRisks from './ZonesAndRisks';
import ClosestServices from './ClosestServices';
import GreenCoverage from './GreenCoverage';
import InfoLayers from './InfoLayers';
import TrafficForecastTable from './TrafficForecastTable';

describe('ScoreGrid', () => {
  it('izostavlja kategorije koje ne ulaze u ukupnu ocjenu', () => {
    render(
      <ScoreGrid
        categories={[
          { categoryId: 1, categoryName: 'Škole', score: 8.2, count: 3 },
          { categoryId: 2, categoryName: 'Informativno', score: 5, count: 1, includeInTotals: false },
        ]}
      />
    );
    expect(screen.getByText('Škole')).toBeInTheDocument();
    // Kategorija koja ne ulazi u zbroj ne smije stajati uz ukupnu ocjenu koja
    // je ne sadrži — inače brojke na ekranu ne zbrajaju u prikazani total.
    expect(screen.queryByText('Informativno')).not.toBeInTheDocument();
  });

  it('podnosi PascalCase iz starijih snimaka', () => {
    // Snimke podijeljenih izvještaja nose ključeve iz C#-a. Kad bi komponenta
    // čitala samo camelCase, stari link bi tiho pokazao 0,0/10 za svaku
    // kategoriju — a izgledao bi ispravno.
    render(<ScoreGrid categories={[{ CategoryId: 9, categoryName: 'Parkovi', Score: 6.4, Count: 2 }]} />);
    expect(screen.getByText('6,4/10')).toBeInTheDocument();
  });

  it('bez ijedne kategorije ne crta prazan okvir', () => {
    const { container } = render(<ScoreGrid categories={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('WalkabilityTable', () => {
  const rows = [
    { key: 'shop', label: 'Trgovina', t5: true, t10: true, t15: true },
    { key: 'school', label: 'Škola', t5: false, t10: false, t15: true },
  ];

  it('crta esencijale i zaključak', () => {
    render(<WalkabilityTable walkability={{ rows, verdictText: 'Esencijali su pješice.' }} />);
    expect(screen.getByText('Trgovina')).toBeInTheDocument();
    expect(screen.getByText('Esencijali su pješice.')).toBeInTheDocument();
  });

  it('kad nijedan esencijal nije dostupan, sekcije nema', () => {
    // Prazna tablica je TVRDNJA o lokaciji („nema ničega"), a izostanak sekcije
    // nije. Ovdje prazno znači da izokrone nisu stigle.
    const { container } = render(
      <WalkabilityTable walkability={{ rows: rows.map((r) => ({ ...r, t5: false, t10: false, t15: false })) }} />
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe('SwotGrid', () => {
  it('prazan kvadrant ostaje, s naslovom', () => {
    render(<SwotGrid swot={{ strengths: ['Blizina škola'], weaknesses: [], opportunities: [], threats: [] }} />);
    // Lokacija bez ijedne prijetnje je nalaz; brisanje kvadranta sakrilo bi da
    // su prijetnje uopće gledane.
    for (const title of ['Snage', 'Slabosti', 'Prilike', 'Prijetnje']) {
      expect(screen.getByText(title)).toBeInTheDocument();
    }
  });
});

describe('ProfilesTable', () => {
  it('nosi sva četiri stupca — ocjena bez mjerila je ocjena bez značenja', () => {
    render(
      <ProfilesTable
        profiles={[{ key: 'family', label: 'Obitelj s djecom', score: 8.1, verdict: 'Vrlo dobro', description: 'Škole i parkovi u blizini' }]}
      />
    );
    for (const cell of ['Obitelj s djecom', '8,1', 'Vrlo dobro', 'Škole i parkovi u blizini']) {
      expect(screen.getByText(cell)).toBeInTheDocument();
    }
    expect(screen.getAllByRole('columnheader')).toHaveLength(4);
  });
});

/* ProsConsColumns je uklonjen (A1, zadaća „ponavljanje podataka"): prepisivao
   je doslovno isti niz koji SWOT „Snage/Slabosti" već nose — sad s dokazom
   (broj sadržaja, najbliži, ocjena). Njegovi su testovi otišli s komponentom. */

describe('AudienceFit', () => {
  it('crta samo stranu koja ima stavke', () => {
    render(<AudienceFit audience={{ idealFor: ['Obitelji'], notIdealFor: [] }} />);
    expect(screen.getByText('Idealna za')).toBeInTheDocument();
    // Lokacija bez zamjerki legitimno ima samo jednu stranu; prazan naslov bi
    // bio pitanje bez odgovora.
    expect(screen.queryByText(/Možda nije idealna/i)).not.toBeInTheDocument();
  });

  it('bez ičega se ne crta', () => {
    const { container } = render(<AudienceFit audience={{ idealFor: [], notIdealFor: [] }} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('SourcesNote', () => {
  it('imenuje izvore i kad model nema ograde', () => {
    render(<SourcesNote disclaimers={null} />);
    // Popis izvora je ono što prodani izvještaj razlikuje od teksta koji
    // generira bilo koji jezični model — ne smije ovisiti o modelu.
    expect(screen.getByText(/OpenStreetMap/i)).toBeInTheDocument();
    expect(screen.getByText(/Grad Zagreb/i)).toBeInTheDocument();
  });

  it('dodaje ograde iz modela kad postoje', () => {
    render(<SourcesNote disclaimers={{ plan: 'Ograda o planovima.', legal: 'Ograda o obvezatnosti.' }} />);
    expect(screen.getByText('Ograda o planovima.')).toBeInTheDocument();
    expect(screen.getByText('Ograda o obvezatnosti.')).toBeInTheDocument();
  });
});

describe('TransitStops', () => {
  const STOPS = [
    { name: 'Trg bana Jelačića', kind: 'Tramvajska stajališta', distanceMeters: 240, walkingMinutes: 3 },
    { name: null, kind: 'Autobusna stajališta', distanceMeters: 1420, walkingMinutes: 18 },
  ];

  it('daje ime, udaljenost i hod — ocjena „7,4" ne odgovara ni na jedno pitanje', () => {
    render(<TransitStops stops={STOPS} />);
    expect(screen.getByText('Trg bana Jelačića')).toBeInTheDocument();
    expect(screen.getByText('240 m')).toBeInTheDocument();
    expect(screen.getByText(/~3 min/)).toBeInTheDocument();
  });

  it('stajalište bez imena nosi vrstu, ne praznu ćeliju', () => {
    render(<TransitStops stops={STOPS} />);
    // Prazan prvi stupac izgleda kao kvar prikaza; OSM čvor bez `name` je čest.
    expect(screen.getByText('Autobusna stajališta')).toBeInTheDocument();
  });

  it('kad stajališta nema, kaže to rečenicom umjesto da šuti', () => {
    render(<TransitStops stops={[]} />);
    // Prazan prostor je dvosmislen: kupac ne zna je li podatak izostao ili
    // stajališta stvarno nema.
    expect(screen.getByText(/nije pronađeno nijedno stajalište/i)).toBeInTheDocument();
  });
});

describe('ZonesAndRisks', () => {
  it('crta samo dijelove koji imaju podatke', () => {
    render(
      <ZonesAndRisks
        zoneChecks={[{ label: 'Zona sanitarne zaštite', status: 'Unutar zone', distanceM: 0 }]}
        environmentalRisks={[]}
        locationNotes={[]}
        earthquake={null}
        plannedZones={[]}
      />
    );
    expect(screen.getByText('Zona sanitarne zaštite')).toBeInTheDocument();
    expect(screen.getByText('na lokaciji')).toBeInTheDocument();
    // Prazan naslov „Okolišni rizici" bio bi pitanje bez odgovora.
    expect(screen.queryByText('Okolišni rizici')).not.toBeInTheDocument();
  });

  it('bez ijednog dijela se ne crta ništa', () => {
    // Prazna sekcija bi značila „ničemu ne pripada i ništa joj ne prijeti".
    const { container } = render(<ZonesAndRisks zoneChecks={[]} plannedZones={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('izbacuje napomenu o naselju i etiketu bez vrijednosti', () => {
    render(
      <ZonesAndRisks
        zoneChecks={[]}
        locationNotes={[
          { key: 'Settlements-Naselja-x', displayName: 'Naselja', note: 'Lokacija pripada naselju Trešnjevka' },
          { key: 'k-1', displayName: 'Kriminal', note: 'Stopa kriminala na području:' },
          { key: 'p-1', displayName: 'Poplave', note: 'Lokacija nije u zoni poplave.' },
        ]}
      />
    );
    // Naselje već piše na naslovnici; etiketa s dvotočkom nema vrijednost.
    expect(screen.queryByText(/pripada naselju/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Stopa kriminala/i)).not.toBeInTheDocument();
    expect(screen.getByText('Lokacija nije u zoni poplave.')).toBeInTheDocument();
  });

  it('potres se prikazuje s izvorom, ne kao gola brojka', () => {
    render(<ZonesAndRisks zoneChecks={[]} earthquake={{ intenzitet: 'VII', opis: 'Vrlo jak' }} />);
    expect(screen.getByText(/VII/)).toBeInTheDocument();
    expect(screen.getByText(/Izvor: sloj seizmičke ugroženosti/i)).toBeInTheDocument();
  });
});

describe('ClosestServices', () => {
  const SERVICES = [
    { serviceType: 'hospitals', label: '🏥 Bolnica', name: 'KBC Zagreb', distanceMeters: 1420, walkingMinutes: 18 },
    { serviceType: 'pharmacies', label: '💊 Ljekarna', name: null, distanceMeters: 240, walkingMinutes: 0 },
  ];

  it('crta uslugu, udaljenost i hod', () => {
    render(<ClosestServices services={SERVICES} />);
    expect(screen.getByText('KBC Zagreb')).toBeInTheDocument();
    expect(screen.getByText('1,4 km')).toBeInTheDocument();
    expect(screen.getByText('240 m')).toBeInTheDocument();
  });

  it('nula minuta se piše kao „<1", ne kao 0', () => {
    render(<ClosestServices services={SERVICES} />);
    // „0 min" se čita kao „nema podatka", a ljekarna preko puta je najbolja
    // moguća vijest.
    expect(screen.getByText(/~<1 min/)).toBeInTheDocument();
  });

  it('bez usluga se ne crta ništa', () => {
    const { container } = render(<ClosestServices services={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('GreenCoverage', () => {
  it('radijus stoji uz postotak — brojka bez mjerila ne znači ništa', () => {
    render(<GreenCoverage coverage={[{ displayName: 'Šume', radiusM: 1000, percent: 23 }]} />);
    expect(screen.getByText('Šume')).toBeInTheDocument();
    expect(screen.getByText('23,0 %')).toBeInTheDocument();
    // 23% u krugu od 300 m i 23% u krugu od 2 km su različite vijesti.
    expect(screen.getByText('1000 m')).toBeInTheDocument();
  });

  it('bez ijednog sloja se ne crta ništa', () => {
    const { container } = render(<GreenCoverage coverage={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('InfoLayers', () => {
  const LAYER = (over = {}) => ({
    category: 'Namjena prostora',
    rawCategory: 'namjena',
    items: [{
      title: 'Zona M1',
      isPolygon: true,
      containsSearchedLocation: true,
      columns: [{ name: 'Zona', value: 'M1' }],
      locationNote: 'Mješovita namjena.',
      distanceM: null,
    }],
    ...over,
  });

  it('značka „ne utječe na ocjenu" stoji uz svaki sloj', () => {
    render(<InfoLayers layers={[LAYER()]} />);
    // Bez nje kupac vidi zonu klizišta ispod ocjene 7,4 i zaključi da je
    // ocjena pogrešna.
    expect(screen.getByText(/ne utječe na ocjenu/i)).toBeInTheDocument();
    expect(screen.getByText('Zona M1')).toBeInTheDocument();
    expect(screen.getByText('Mješovita namjena.')).toBeInTheDocument();
  });

  it('poligon dobiva „Unutar zone", ne udaljenost', () => {
    render(<InfoLayers layers={[LAYER()]} />);
    expect(screen.getByText('Unutar zone')).toBeInTheDocument();
  });

  it('točka dobiva udaljenost, ne status zone', () => {
    render(
      <InfoLayers layers={[LAYER({
        items: [{ title: 'Mjerna postaja', isPolygon: false, distanceM: 1240, columns: [] }],
      })]} />
    );
    // Udaljenost do težišta velike nepravilne zone ne znači ništa; do točke
    // znači sve.
    expect(screen.getByText('1,24 km')).toBeInTheDocument();
    expect(screen.queryByText('Unutar zone')).not.toBeInTheDocument();
  });

  it('bez slojeva se ne crta ništa', () => {
    const { container } = render(<InfoLayers layers={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('TrafficForecastTable', () => {
  it('crta oba smjera po terminu', () => {
    render(
      <TrafficForecastTable schedules={[
        { dayType: 'Radni dan', time: '08:00', toDuration: '27 min', fromDuration: '31 min' },
      ]} />
    );
    expect(screen.getByText('Radni dan 08:00')).toBeInTheDocument();
    expect(screen.getByText('27 min')).toBeInTheDocument();
    expect(screen.getByText('31 min')).toBeInTheDocument();
  });

  it('termin bez podatka daje „—", ne nulu', () => {
    /* „0 min" bi značilo „stigneš odmah"; crtica znači da nismo izračunali.
       Redak s jednim izračunatim smjerom je i dalje nalaz, pa se crta — a
       prazna ćelija u njemu mora ostati crtica. */
    render(
      <TrafficForecastTable schedules={[
        { dayType: 'Radni dan', time: '08:00', toDuration: '27 min', fromDuration: null },
        { dayType: 'Vikend', time: '00:00', toDuration: null, fromDuration: null },
      ]} />
    );
    expect(screen.getAllByText('—')).toHaveLength(3);
  });

  it('bez ijednog termina se ne crta ništa', () => {
    const { container } = render(<TrafficForecastTable schedules={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('sve ćelije prazne — tablica se NE crta (B3)', () => {
    /* Mreža samih crtica čita se kao kvar prikaza ili, gore, kao tvrdnja da smo
       provjerili i ništa nismo našli. Ni jedno nije istina: „—" znači da se
       ruta nije dala izračunati.

       Dokaz da pada: makni `trafficForecastHasFindings` provjeru iz komponente
       — tablica se vrati s osam praznih ćelija. */
    const { container } = render(
      <TrafficForecastTable schedules={[
        { dayType: 'Radni dan', time: '08:00', toDuration: null, fromDuration: null },
        { dayType: 'Vikend', time: '00:00', toDuration: '', fromDuration: '' },
      ]} />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('jedan izračunat smjer je dovoljan da tablica ostane', () => {
    // Prag je JEDAN ispunjen redak, ne postotak — v. doc-blok komponente.
    render(
      <TrafficForecastTable schedules={[
        { dayType: 'Radni dan', time: '08:00', toDuration: null, fromDuration: '31 min' },
        { dayType: 'Vikend', time: '00:00', toDuration: null, fromDuration: null },
      ]} />
    );
    expect(screen.getByText('31 min')).toBeInTheDocument();
  });
});

describe('InfoLayers — podjela po zonama', () => {
  it('parcela preko dvije namjene dobiva postotke', () => {
    render(
      <InfoLayers layers={[{
        category: 'Namjena prostora',
        rawCategory: 'namjena',
        multiZoneSummary: '60 % M1 - mješovita, 40 % Z1 - zaštitno zelenilo',
        items: [{ title: 'M1', isPolygon: true, containsSearchedLocation: true, columns: [] }],
      }]} />
    );
    // Model je to računao od početka; nijedan renderer nije prikazivao, pa je
    // kupac za parcelu na granici dviju namjena vidio samo jednu.
    expect(screen.getByText(/60 % M1 - mješovita, 40 % Z1/)).toBeInTheDocument();
  });

  it('bez podjele nema ni rečenice', () => {
    render(
      <InfoLayers layers={[{
        category: 'Namjena prostora',
        items: [{ title: 'M1', isPolygon: true, containsSearchedLocation: true, columns: [] }],
      }]} />
    );
    // `null` znači „tlocrt nije poslan, omjer se nema s čime računati".
    // Izmišljen postotak namjene bio bi gori od izostale rečenice.
    expect(screen.queryByText(/Podjela po zonama/i)).not.toBeInTheDocument();
  });
});
