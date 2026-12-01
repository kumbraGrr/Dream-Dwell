import { buildCarReachRows } from './carReach';

const meta = {
  2: { id: 2, userFriendlyName: 'Dućani i komercijalne građevine', semanticTags: ['walkability-shops'] },
  9: { id: 9, userFriendlyName: 'Parking, benzinske postaje i EV punionice', semanticTags: [] },
  12: { id: 12, userFriendlyName: 'Parkovi', semanticTags: ['walkability-parks'] },
};

describe('buildCarReachRows', () => {
  it('natpis iz mete, zelenilo van, parking ostaje, poredano po 15 min', () => {
    const rows = buildCarReachRows([
      { categoryId: 9, min5: 1, min10: 4, min15: 9 },
      { categoryId: 2, min5: 111, min10: 900, min15: 2400 },
      { categoryId: 12, min5: 3, min10: 20, min15: 50 },
      { categoryId: 77, min5: 1, min10: 1, min15: 1 }, // bez mete — nema čitljivog natpisa
    ], meta);
    expect(rows.map((r) => r.label)).toEqual([
      'Dućani i komercijalne građevine',
      'Parking, benzinske postaje i EV punionice',
    ]);
    expect(rows[0].min10).toBe(900);
  });

  it('bez brojki (dohvat pao) vraća null — tablica izostaje', () => {
    expect(buildCarReachRows(null, meta)).toBeNull();
  });
});
