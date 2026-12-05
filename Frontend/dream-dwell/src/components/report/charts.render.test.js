/**
 * Web crtači grafikona — iz istog opisa kao Word i PDF (`utils/reportCharts`).
 *
 * Čuva se ono što se lako tiho izgubi: vrijednost je ISPISANA uz traku (boja
 * nikad ne nosi podatak sama), legenda postoji tek uz više serija, a bez opisa
 * se ne crta ni prazan okvir s naslovom.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';

import ReportBarChart from './ReportBarChart';
import PriceRangeChart from './PriceRangeChart';
import { walkReachChart, cityConnectionsChart, marketRangeChart } from '../../utils/reportCharts';

describe('ReportBarChart', () => {
  it('bez opisa ne crta ništa', () => {
    const { container } = render(<ReportBarChart chart={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('ugniježđene trake: legenda i broj najšireg dosega uz svaki redak', () => {
    const chart = walkReachChart({
      basis: 'isochrone',
      columns: [{ key: 'min15', label: '15 min' }, { key: 'min10', label: '10 min' }, { key: 'min5', label: '5 min' }],
      rows: [{ category: 'Dućani', counts: { min15: 12, min10: 7, min5: 2 } }],
    });
    render(<ReportBarChart chart={chart} />);
    expect(screen.getByText('Sadržaji u pješačkom dosegu po kategorijama')).toBeInTheDocument();
    expect(screen.getByText('Dućani')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText('5 min')).toBeInTheDocument(); // legenda
    expect(screen.getByTitle('10 min: 7')).toBeInTheDocument(); // uži doseg na hover
  });

  it('grupirane trake: svaka serija ima svoju ispisanu vrijednost', () => {
    const chart = cityConnectionsChart({
      samples: [{ key: 'weekday-08', label: 'Radni dan · 08:00' }],
      destinations: [{
        key: 'centar',
        label: 'Centar grada',
        carByTime: [{ key: 'weekday-08', minutes: 22 }],
        transitByTime: [{ key: 'weekday-08', minutes: 98 }],
      }],
    });
    render(<ReportBarChart chart={chart} />);
    expect(screen.getByText('22 min')).toBeInTheDocument();
    expect(screen.getByText('1 h 38 min')).toBeInTheDocument();
    expect(screen.getByText('Javni prijevoz')).toBeInTheDocument();
  });
});

describe('PriceRangeChart', () => {
  it('ispisuje sredinu i oba kraja raspona', () => {
    const chart = marketRangeChart({
      hasMedian: true,
      statLabel: 'medijan',
      medianPricePerM2: 3300,
      rangePricePerM2: { p25: 2900, p75: 3800 },
      listingCount: 42,
    });
    render(<PriceRangeChart chart={chart} />);
    expect(screen.getByText('Medijan')).toBeInTheDocument();
    expect(screen.getByText('P25')).toBeInTheDocument();
    expect(screen.getByText('P75')).toBeInTheDocument();
    expect(screen.getByText(/42 oglasa/)).toBeInTheDocument();
  });

  it('bez opisa ne crta ništa', () => {
    const { container } = render(<PriceRangeChart chart={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});
