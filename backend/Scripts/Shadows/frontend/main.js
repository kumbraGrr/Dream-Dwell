import {Deck} from 'https://cdn.skypack.dev/@deck.gl/core';
import {GeoJsonLayer} from 'https://cdn.skypack.dev/@deck.gl/layers';

const DATE = "2020-06-21";

fetch('../data/precomputed/buildings.json')
  .then(res => res.json())
  .then(data => {

    const layer = new GeoJsonLayer({
      data,
      extruded: true,
      getElevation: 20,
      getFillColor: f => {
        const v = f.properties[DATE] || 0;
        return [255 - v * 10, v * 10, 100];
      }
    });

    new Deck({
      initialViewState: {
        longitude: 15.98,
        latitude: 45.81,
        zoom: 14,
        pitch: 45
      },
      controller: true,
      layers: [layer]
    });
  });