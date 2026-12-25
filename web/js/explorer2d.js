/**
 * Open Hoboken 2D Time Machine (1930–2025 NJOGIS Aerial Swipe) + Parcel, Flood, Sewer & Transit Explorer
 * Powered by MapLibre GL JS (dual synchronized maps + CSS clip-path curtain divider).
 */

const EPOCH_CONFIG = {
  1930: { type: 'wms', layer: 'BlackWhite1930', label: '1930 B&W Aerial (NJOGIS)' },
  1977: { type: 'wms', layer: 'Tidelands1977', label: '1977 Tidelands Aerial (NJOGIS)' },
  1995: { type: 'wms', layer: 'Infrared1995', label: '1995 Infrared (NJOGIS)' },
  2002: { type: 'wms', layer: 'Infrared2002', label: '2002 Infrared (NJOGIS)' },
  2007: { type: 'wms', layer: 'Natural2007', label: '2007 Natural Color (NJOGIS)' },
  2012: { type: 'wms', layer: 'Natural2012', label: '2012 Natural Color (Sandy Year)' },
  2015: { type: 'wms', layer: 'Natural2015', label: '2015 Natural Color (NJOGIS)' },
  2020: { type: 'xyz', url: 'https://maps.nj.gov/arcgis/rest/services/Basemap/Orthos_Natural_2020_NJ_WM/MapServer/tile/{z}/{y}/{x}', label: '2020 Natural Color (NJOGIS)' },
  2025: { type: 'image2025', label: '2025 6-inch Leaf-Off COG (NJOGIS)' },
};

function makeEpochSource(epochKey, aerialBounds) {
  const cfg = EPOCH_CONFIG[epochKey] || EPOCH_CONFIG[2020];
  if (cfg.type === 'image2025') {
    return {
      type: 'image',
      url: '../data/aerial-2025.jpg',
      coordinates: aerialBounds.wgs84_quad,
    };
  }
  if (cfg.type === 'xyz') {
    return {
      type: 'raster',
      tiles: [cfg.url],
      tileSize: 256,
      maxzoom: 19,
      attribution: 'NJOGIS / NJGIN',
    };
  }
  return {
    type: 'raster',
    tiles: [
      `https://img.nj.gov/imagerywms/${cfg.layer}?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS=${cfg.layer}&STYLES=&SRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=256&HEIGHT=256&FORMAT=image/jpeg`,
    ],
    tileSize: 256,
    maxzoom: 19,
    attribution: 'NJOGIS Historical Imagery',
  };
}

function linesToGeoJSON(items, propsFn) {
  return {
    type: 'FeatureCollection',
    features: (items || [])
      .filter((it) => it.wgs && it.wgs.length >= 2)
      .map((it) => ({
        type: 'Feature',
        properties: propsFn ? propsFn(it) : { name: it.name || '' },
        geometry: { type: 'LineString', coordinates: it.wgs },
      })),
  };
}

function pointsToGeoJSON(items, propsFn) {
  return {
    type: 'FeatureCollection',
    features: (items || [])
      .filter((it) => it.lon != null && it.lat != null)
      .map((it) => ({
        type: 'Feature',
        properties: propsFn ? propsFn(it) : { name: it.name || '' },
        geometry: { type: 'Point', coordinates: [it.lon, it.lat] },
      })),
  };
}

export class HobokenExplorer2D {
  constructor({ data, callbacks }) {
    this.data = data;
    this.callbacks = callbacks;
    this.initialized = false;
    this.splitPct = 50;
    this.leftEpoch = '1930';
    this.rightEpoch = '2025';
    this.syncing = false;
    this.overlaysLoaded = false;
    this.overlayState = { parcels: true, flood: false, sewers: false, inlets: false, transit: true, citibike: false };
    this.parcelTheme = 'outline';
  }

  init() {
    if (this.initialized) {
      this.resize();
      return;
    }
    this.initialized = true;

    const center = [-74.0324, 40.7448];
    const zoom = 14.3;
    const maxBounds = [[-74.065, 40.720], [-74.000, 40.772]];

    // Left (Past) Map
    this.beforeMap = new maplibregl.Map({
      container: 'map-2d-before',
      interactive: false,
      center,
      zoom,
      maxBounds,
      style: {
        version: 8,
        sources: {
          backdrop: makeEpochSource('2020', this.data.aerialBounds),
          epochLeft: makeEpochSource(this.leftEpoch, this.data.aerialBounds),
        },
        layers: [
          { id: 'bg', type: 'background', paint: { 'background-color': '#0b1120' } },
          { id: 'backdrop', type: 'raster', source: 'backdrop' },
          { id: 'epochLeft', type: 'raster', source: 'epochLeft' },
        ],
      },
    });

    // Right (Modern + Vector Overlays) Interactive Map
    this.afterMap = new maplibregl.Map({
      container: 'map-2d-after',
      center,
      zoom,
      maxBounds,
      style: {
        version: 8,
        sources: {
          backdrop: makeEpochSource('2020', this.data.aerialBounds),
          epochRight: makeEpochSource(this.rightEpoch, this.data.aerialBounds),
        },
        layers: [
          { id: 'bg', type: 'background', paint: { 'background-color': '#0b1120' } },
          { id: 'backdrop', type: 'raster', source: 'backdrop' },
          { id: 'epochRight', type: 'raster', source: 'epochRight' },
        ],
      },
    });

    this.afterMap.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'bottom-right');

    // Synchronize camera from afterMap -> beforeMap cleanly
    const sync = () => {
      if (this.syncing) return;
      this.syncing = true;
      this.beforeMap.jumpTo({
        center: this.afterMap.getCenter(),
        zoom: this.afterMap.getZoom(),
        bearing: this.afterMap.getBearing(),
        pitch: this.afterMap.getPitch(),
      });
      this.syncing = false;
    };
    this.afterMap.on('move', sync);

    this.afterMap.on('load', () => {
      this._addVectorOverlays();
      this._bindInteractions();
      this.overlaysLoaded = true;
      for (const [k, v] of Object.entries(this.overlayState)) this.setOverlay(k, v);
      this.setParcelTheme(this.parcelTheme);
    });

    this._initSwipeDivider();
  }

  _addVectorOverlays() {
    const m = this.afterMap;
    const sub = this.data.subsurface;
    const tr = this.data.transit;

    // 1. Parcels (4,546 deduplicated base lots!)
    m.addSource('parcels', { type: 'geojson', data: this.data.parcels });
    m.addLayer({
      id: 'parcels-fill',
      type: 'fill',
      source: 'parcels',
      paint: { 'fill-color': '#38bdf8', 'fill-opacity': 0.04 },
    });
    m.addLayer({
      id: 'parcels-line',
      type: 'line',
      source: 'parcels',
      paint: { 'line-color': 'rgba(226, 232, 240, 0.55)', 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 0.4, 17, 1.4] },
    });

    // 2. FEMA / Advisory Flood Zones
    m.addSource('flood-zones', { type: 'geojson', data: sub.flood_zones });
    m.addLayer({
      id: 'flood-fill',
      type: 'fill',
      source: 'flood-zones',
      layout: { visibility: 'none' },
      paint: {
        'fill-color': [
          'match', ['get', 'zone'],
          'VE', '#dc2626',
          'AE', '#0284c7',
          'AO', '#0ea5e9',
          '#38bdf8',
        ],
        'fill-opacity': 0.36,
      },
    });
    m.addLayer({
      id: 'flood-outline',
      type: 'line',
      source: 'flood-zones',
      layout: { visibility: 'none' },
      paint: { 'line-color': '#7dd3fc', 'line-width': 1.2 },
    });

    // 3. NHSA Sewers & Outfalls
    m.addSource('sewers', {
      type: 'geojson',
      data: linesToGeoJSON(sub.sewers, (s, idx) => ({
        id: s.id,
        diam: s.diam,
        diam_in: s.diam_in,
        mat: s.mat,
        era: s.era,
        type: s.type,
      })),
    });
    m.addLayer({
      id: 'sewers-line',
      type: 'line',
      source: 'sewers',
      layout: { visibility: 'none' },
      paint: {
        'line-color': [
          'case',
          ['>=', ['get', 'diam_in'], 36], '#f97316',
          ['==', ['get', 'mat'], 'BR'], '#fbbf24',
          '#14b8a6',
        ],
        'line-width': ['interpolate', ['linear'], ['zoom'], 13, 1.2, 17, 3.8],
        'line-opacity': 0.9,
      },
    });

    m.addSource('outfalls', { type: 'geojson', data: linesToGeoJSON(sub.outfalls) });
    m.addLayer({
      id: 'outfalls-line',
      type: 'line',
      source: 'outfalls',
      layout: { visibility: 'none' },
      paint: { 'line-color': '#38bdf8', 'line-width': 3.5 },
    });

    // 4. Catch Basins, Pumps & Stormwater Tanks
    m.addSource('inlets', { type: 'geojson', data: pointsToGeoJSON(sub.inlets, (i) => ({ id: i.id, era: i.era })) });
    m.addLayer({
      id: 'inlets-pts',
      type: 'circle',
      source: 'inlets',
      layout: { visibility: 'none' },
      paint: { 'circle-radius': 3, 'circle-color': '#22d3ee', 'circle-stroke-color': '#0b1120', 'circle-stroke-width': 1 },
    });

    m.addSource('pumps', { type: 'geojson', data: pointsToGeoJSON(sub.pumps, (p) => ({ name: p.name })) });
    m.addLayer({
      id: 'pumps-pts',
      type: 'circle',
      source: 'pumps',
      layout: { visibility: 'none' },
      paint: { 'circle-radius': 7, 'circle-color': '#ef4444', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 },
    });

    m.addSource('tanks', { type: 'geojson', data: pointsToGeoJSON(sub.tanks, (t) => ({ id: t.id, type: t.type })) });
    m.addLayer({
      id: 'tanks-pts',
      type: 'circle',
      source: 'tanks',
      layout: { visibility: 'none' },
      paint: { 'circle-radius': 4.5, 'circle-color': '#10b981', 'circle-stroke-color': '#fff', 'circle-stroke-width': 1 },
    });

    // 5. Transit (HBLR, NJT Rail, PATH, Hoboken Hop)
    m.addSource('hblr', { type: 'geojson', data: linesToGeoJSON(tr.hblr_lines) });
    m.addLayer({ id: 'hblr-line', type: 'line', source: 'hblr', paint: { 'line-color': '#06b6d4', 'line-width': 3.5 } });

    m.addSource('rail', { type: 'geojson', data: linesToGeoJSON(tr.rail_lines) });
    m.addLayer({ id: 'rail-line', type: 'line', source: 'rail', paint: { 'line-color': '#f59e0b', 'line-width': 2.5 } });

    m.addSource('path', { type: 'geojson', data: linesToGeoJSON(tr.path_lines) });
    m.addLayer({
      id: 'path-line',
      type: 'line',
      source: 'path',
      paint: { 'line-color': '#3b82f6', 'line-width': 3.5, 'line-dasharray': [2, 1.5] },
    });

    m.addSource('hop', { type: 'geojson', data: linesToGeoJSON(tr.hop_routes) });
    m.addLayer({ id: 'hop-line', type: 'line', source: 'hop', paint: { 'line-color': '#ec4899', 'line-width': 2.2, 'line-opacity': 0.8 } });

    const allStations = [
      ...(tr.hblr_stations || []).map((s) => ({ ...s, kind: 'HBLR' })),
      ...(tr.rail_stations || []).map((s) => ({ ...s, kind: 'RAIL' })),
      ...(tr.path_stations || []).map((s) => ({ ...s, kind: 'PATH' })),
      ...(tr.ferries || []).map((s) => ({ ...s, kind: 'FERRY' })),
    ];
    m.addSource('stations', { type: 'geojson', data: pointsToGeoJSON(allStations, (s) => ({ name: s.name, kind: s.kind })) });
    m.addLayer({
      id: 'stations-pts',
      type: 'circle',
      source: 'stations',
      paint: {
        'circle-radius': 6,
        'circle-color': ['match', ['get', 'kind'], 'HBLR', '#06b6d4', 'RAIL', '#f59e0b', 'PATH', '#3b82f6', '#38bdf8'],
        'circle-stroke-color': '#0b1120',
        'circle-stroke-width': 2,
      },
    });

    // 6. Citi Bike & Bus Stops
    m.addSource('citibike', { type: 'geojson', data: pointsToGeoJSON(tr.citibike, (c) => ({ name: c.name, docks: c.docks })) });
    m.addLayer({
      id: 'citibike-pts',
      type: 'circle',
      source: 'citibike',
      layout: { visibility: 'none' },
      paint: { 'circle-radius': 5, 'circle-color': '#22c55e', 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5 },
    });

    m.addSource('bus-stops', { type: 'geojson', data: pointsToGeoJSON(tr.bus_stops, (b) => ({ name: b.name })) });
    m.addLayer({
      id: 'bus-stops-pts',
      type: 'circle',
      source: 'bus-stops',
      layout: { visibility: 'none' },
      paint: { 'circle-radius': 3, 'circle-color': '#a855f7', 'circle-stroke-color': '#0b1120', 'circle-stroke-width': 1 },
    });
  }

  _bindInteractions() {
    const m = this.afterMap;
    m.on('click', 'parcels-fill', (e) => {
      const f = e.features?.[0];
      if (!f) return;
      this.callbacks.onSelectParcel?.(f.properties, e.lngLat.lng, e.lngLat.lat);
    });
    m.on('mouseenter', 'parcels-fill', () => { m.getCanvas().style.cursor = 'pointer'; });
    m.on('mouseleave', 'parcels-fill', () => { m.getCanvas().style.cursor = ''; });
  }

  _initSwipeDivider() {
    const wrap = document.getElementById('map-2d-wrap');
    const divider = document.getElementById('swipe-divider');
    const beforeEl = document.getElementById('map-2d-before');

    const applySplit = (pct) => {
      this.splitPct = Math.max(2, Math.min(98, pct));
      divider.style.left = `${this.splitPct}%`;
      divider.setAttribute('aria-valuenow', String(Math.round(this.splitPct)));
      beforeEl.style.clipPath = `inset(0 ${100 - this.splitPct}% 0 0)`;
    };

    let dragging = false;
    const onMove = (clientX) => {
      const rect = wrap.getBoundingClientRect();
      applySplit(((clientX - rect.left) / rect.width) * 100);
    };

    divider.addEventListener('pointerdown', (e) => {
      dragging = true;
      divider.setPointerCapture(e.pointerId);
      onMove(e.clientX);
    });
    divider.addEventListener('pointermove', (e) => {
      if (dragging) onMove(e.clientX);
    });
    divider.addEventListener('pointerup', () => { dragging = false; });
    divider.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') applySplit(this.splitPct - 3);
      if (e.key === 'ArrowRight') applySplit(this.splitPct + 3);
    });
    applySplit(50);
  }

  setEpoch(side, epochKey) {
    const map = side === 'left' ? this.beforeMap : this.afterMap;
    const srcId = side === 'left' ? 'epochLeft' : 'epochRight';
    if (side === 'left') this.leftEpoch = epochKey;
    else this.rightEpoch = epochKey;
    if (!map || !map.isStyleLoaded()) return;

    const beforeLayer = side === 'right' && map.getLayer('parcels-fill') ? 'parcels-fill' : undefined;
    if (map.getLayer(srcId)) map.removeLayer(srcId);
    if (map.getSource(srcId)) map.removeSource(srcId);
    map.addSource(srcId, makeEpochSource(epochKey, this.data.aerialBounds));
    map.addLayer({ id: srcId, type: 'raster', source: srcId }, beforeLayer);
  }

  setOverlay(key, visible) {
    this.overlayState[key] = visible;
    if (!this.afterMap || !this.overlaysLoaded) return;
    const v = visible ? 'visible' : 'none';
    const groups = {
      parcels: ['parcels-fill', 'parcels-line'],
      flood: ['flood-fill', 'flood-outline'],
      sewers: ['sewers-line', 'outfalls-line'],
      inlets: ['inlets-pts', 'pumps-pts', 'tanks-pts'],
      transit: ['hblr-line', 'rail-line', 'path-line', 'hop-line', 'stations-pts'],
      citibike: ['citibike-pts', 'bus-stops-pts'],
    };
    for (const id of groups[key] || []) {
      if (this.afterMap.getLayer(id)) this.afterMap.setLayoutProperty(id, 'visibility', v);
    }
  }

  setParcelTheme(theme) {
    this.parcelTheme = theme;
    if (!this.afterMap || !this.afterMap.getLayer('parcels-fill')) return;
    const m = this.afterMap;
    if (theme === 'outline') {
      m.setPaintProperty('parcels-fill', 'fill-color', '#38bdf8');
      m.setPaintProperty('parcels-fill', 'fill-opacity', 0.04);
    } else if (theme === 'zone') {
      m.setPaintProperty('parcels-fill', 'fill-color', [
        'match', ['slice', ['coalesce', ['get', 'zone'], ''], 0, 1],
        'R', '#f59e0b',
        'C', '#ef4444',
        'I', '#8b5cf6',
        'W', '#06b6d4',
        'P', '#22c55e',
        '#64748b',
      ]);
      m.setPaintProperty('parcels-fill', 'fill-opacity', 0.42);
    } else if (theme === 'year') {
      m.setPaintProperty('parcels-fill', 'fill-color', [
        'step', ['coalesce', ['get', 'yr'], 0],
        '#475569',
        1800, '#dc2626',
        1905, '#f97316',
        1935, '#eab308',
        1985, '#10b981',
        2005, '#38bdf8',
        2015, '#a855f7',
      ]);
      m.setPaintProperty('parcels-fill', 'fill-opacity', 0.48);
    } else if (theme === 'rc') {
      m.setPaintProperty('parcels-fill', 'fill-color', [
        'case',
        ['==', ['coalesce', ['get', 'rc'], ''], ''], '#334155',
        ['in', 'Exempt', ['coalesce', ['get', 'rc'], '']], '#94a3b8',
        '#22c55e',
      ]);
      m.setPaintProperty('parcels-fill', 'fill-opacity', 0.42);
    } else if (theme === 'historic') {
      m.setPaintProperty('parcels-fill', 'fill-color', [
        'case',
        ['!=', ['coalesce', ['get', 'hd'], ''], ''], '#f59e0b',
        '#1e293b',
      ]);
      m.setPaintProperty('parcels-fill', 'fill-opacity', [
        'case',
        ['!=', ['coalesce', ['get', 'hd'], ''], ''], 0.55,
        0.05,
      ]);
    }
  }

  flyTo(lon, lat, zoom = 16.5) {
    if (!this.afterMap) return;
    this.afterMap.flyTo({ center: [lon, lat], zoom, duration: 800 });
  }

  resize() {
    this.beforeMap?.resize();
    this.afterMap?.resize();
  }
}
