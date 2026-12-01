/**
 * Prekidač „Poligoni na karti" na /map gasi SVE konfiguracijske poligone
 * odjednom, neovisno o gašenju po kategoriji iz Details panela.
 *
 * `react-map-gl` je lažan (jsdom nema WebGL), a slojevi su zamijenjeni
 * komponentama koje samo zabilježe da su montirane — test gleda koji se
 * poligoni crtaju, ne kako izgledaju.
 */

import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';

jest.mock('react-map-gl/maplibre', () => ({
  __esModule: true,
  default: ({ children }) => <div data-testid="map">{children}</div>,
  Marker: ({ children }) => <div>{children}</div>,
  Popup: ({ children }) => <div data-testid="popup">{children}</div>,
  Source: ({ children }) => <div>{children}</div>,
  Layer: () => null,
  NavigationControl: () => null,
  ScaleControl: () => null,
  // `MapTerrain3D` (3D teren) traži kartu kroz `useMap`; lažna karta je nema.
  useMap: () => ({ current: null }),
}));

jest.mock('maplibre-gl', () => ({ __esModule: true, default: {} }));
jest.mock('./SolarLayer', () => ({ __esModule: true, default: () => null }));
jest.mock('./ContourLayer', () => ({ __esModule: true, default: () => null }));
jest.mock('./ConfigPolygonLayer', () => ({
  __esModule: true,
  default: ({ polygonData }) => {
    return <div data-testid={`polygon-${polygonData.id}`} />;
  },
}));

// eslint-disable-next-line import/first
import AssetMap from '../AssetMapRefactored';

const polygon = (id, categoryName, extra = {}) => ({
  id,
  sourceId: `src-${id}`,
  coordinates: [[15.97, 45.81], [15.98, 45.81], [15.98, 45.82], [15.97, 45.81]],
  categoryName,
  ...extra,
});

function setup() {
  global.fetch = jest.fn(() => Promise.resolve({ ok: false }));
  const ref = React.createRef();
  render(<AssetMap ref={ref} />);
  act(() => {
    ref.current.addPolygon(polygon('a', 'Parkovi'));
    ref.current.addPolygon(polygon('b', 'Buka'));
  });
  fireEvent.click(document.querySelector('.show-controls-btn'));
  return ref;
}

const checkbox = () => screen.getByText('Poligoni na karti').closest('label').querySelector('input');

describe('prekidač poligona na /map', () => {
  it('gasi i ponovno pali sve poligone', () => {
    setup();
    expect(screen.getByTestId('polygon-a')).toBeInTheDocument();
    expect(screen.getByTestId('polygon-b')).toBeInTheDocument();
    expect(checkbox()).toBeChecked();

    fireEvent.click(checkbox());
    expect(screen.queryByTestId('polygon-a')).toBeNull();
    expect(screen.queryByTestId('polygon-b')).toBeNull();
    expect(checkbox()).not.toBeChecked();

    fireEvent.click(checkbox());
    expect(screen.getByTestId('polygon-a')).toBeInTheDocument();
    expect(screen.getByTestId('polygon-b')).toBeInTheDocument();
  });

  it('ne pregazi gašenje po kategoriji kad se ponovno upali', async () => {
    const ref = setup();
    // Gašenje kategorije je animirano; sloj nestaje tek na kraju animacije.
    await act(async () => {
      ref.current.setCategoryVisibility('Buka', false);
      await new Promise((resolve) => setTimeout(resolve, 500));
    });
    expect(screen.queryByTestId('polygon-b')).toBeNull();

    fireEvent.click(checkbox());
    fireEvent.click(checkbox());
    expect(screen.getByTestId('polygon-a')).toBeInTheDocument();
    expect(screen.queryByTestId('polygon-b')).toBeNull();
  });

  it('bez poligona prekidač je onemogućen', () => {
    global.fetch = jest.fn(() => Promise.resolve({ ok: false }));
    render(<AssetMap />);
    fireEvent.click(document.querySelector('.show-controls-btn'));
    expect(checkbox()).toBeDisabled();
  });
});
