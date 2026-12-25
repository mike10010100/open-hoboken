import { HobokenViewer3D } from './viewer3d.js';
import { HobokenExplorer2D } from './explorer2d.js';
import { HobokenWalk3D, WALK_STARTS } from './walk3d.js';
import { Inspector } from './inspector.js';
import { EvidenceManager } from './evidence.js';
import { buildSearchIndex, querySearch } from './search.js';

const STYLE_LEGENDS = {
  aerial: '<span><i class="dot" style="--c:#b87d64"></i>Historic Brick</span><span><i class="dot" style="--c:#94b2c7"></i>Modern Tower</span><span><i class="dot" style="--c:#4ade80"></i>Green Roof (NDVI)</span>',
  cad: '<span><i class="dot" style="--c:#3b6e8c"></i>Low Flood Bowl</span><span><i class="dot" style="--c:#a5b4c4"></i>Castle Point Bluff</span>',
  use: '<span><i class="dot" style="--c:#d99e7a"></i>Residential</span><span><i class="dot" style="--c:#f5ad47"></i>Mixed-Use</span><span><i class="dot" style="--c:#59b8eb"></i>Apartments</span><span><i class="dot" style="--c:#f27359"></i>Commercial</span><span><i class="dot" style="--c:#38ccb8"></i>Stevens / Civic</span>',
  year: '<span><i class="dot" style="--c:#c75740"></i>Pre-1900</span><span><i class="dot" style="--c:#e68c42"></i>1900–24</span><span><i class="dot" style="--c:#ebd652"></i>1925–59</span><span><i class="dot" style="--c:#47b8f0"></i>1995–13</span><span><i class="dot" style="--c:#b87afa"></i>2014+</span>',
  audit: '<span><i class="dot" style="--c:#38c77a"></i>LiDAR</span><span><i class="dot" style="--c:#29ccd9"></i>Overture 2026</span><span><i class="dot" style="--c:#f59e1f"></i>Needs Review</span><span><i class="dot" style="--c:#eb5252"></i>Estimated</span>',
};

async function fetchJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} loading ${url}`);
  return res.json();
}

async function main() {
  const loader = document.getElementById('loader');
  const loaderStatus = document.getElementById('loader-status');

  try {
    loaderStatus.textContent = 'Loading terrain, buildings, parcels, sewers & transit…';
    const [manifest, terrain, aerialBounds, buildings, parcels, streets, trees, lights, subsurface, transit, landmarks, evidence] = await Promise.all([
      fetchJSON('../data/manifest.json'),
      fetchJSON('../data/terrain.json'),
      fetchJSON('../data/aerial-2025-bounds.json'),
      fetchJSON('../data/buildings.json'),
      fetchJSON('../data/parcels.geojson'),
      fetchJSON('../data/streets.json'),
      fetchJSON('../data/trees.json'),
      fetchJSON('../data/lights.json'),
      fetchJSON('../data/subsurface.json'),
      fetchJSON('../data/transit.json'),
      fetchJSON('../data/landmarks.json'),
      fetchJSON('../data/evidence.json').catch(() => ({ count: 0, records: [] })),
    ]);

    const data = { manifest, terrain, aerialBounds, buildings, parcels, streets, trees, lights, subsurface, transit, landmarks, evidence };
    loaderStatus.textContent = `Building 3D scene (${buildings.count.toLocaleString()} buildings, ${subsurface.sewers.length.toLocaleString()} sewer pipes)…`;

    let currentMode = '3d';
    let currentSurge = 0;

    let evidenceMgr = null;
    const inspector = new Inspector({
      onJump2D: (lon, lat) => {
        switchMode('2d');
        explorer2d.flyTo(lon, lat, 17.5);
      },
      onWalkBuilding: (b) => {
        switchMode('walk');
        walk3d.walkToBuilding(b);
        document.getElementById('walk-hud-place').textContent = b.name || b.addr || `Block-Lot ${b.bl || b.id}`;
        if (isMobile()) inspector.hide();
      },
      onFly3D: (lon, lat) => {
        let best = null;
        let bestD = Infinity;
        for (let i = 0; i < buildings.buildings.length; i++) {
          const b = buildings.buildings[i];
          const d = Math.hypot(b.lon - lon, b.lat - lat);
          if (d < bestD) { bestD = d; best = { b, idx: i }; }
        }
        switchMode('3d');
        if (best) {
          viewer3d.selectBuilding(best.idx);
          viewer3d.flyTo(best.b.cx, best.b.cy, best.b.gz + best.b.h * 0.4, 520, 320);
          inspector.showBuilding(best.b, currentSurge);
        }
      },
      onVerifyBuilding: (b) => evidenceMgr?.openVerifyForBuilding(b),
      onVerifyParcel: (p, lon, lat) => evidenceMgr?.openVerifyForParcel(p, lon, lat),
      getEvidenceForBuilding: (b) => evidenceMgr?.getRecordsForBuilding(b) || [],
      getEvidenceForParcel: (p) => evidenceMgr?.getRecordsForParcel(p) || [],
    });

    evidenceMgr = new EvidenceManager(evidence, buildings.buildings, {
      onFlyBuilding: (b, idx) => {
        switchMode('3d');
        viewer3d.selectBuilding(idx);
        viewer3d.flyTo(b.cx, b.cy, b.gz + b.h * 0.4, 520, 320);
        inspector.showBuilding(b, currentSurge);
      },
      onFlyCoords: (lon, lat) => {
        let best = null;
        let bestD = Infinity;
        for (let i = 0; i < buildings.buildings.length; i++) {
          const b = buildings.buildings[i];
          const d = Math.hypot(b.lon - lon, b.lat - lat);
          if (d < bestD) { bestD = d; best = { b, idx: i }; }
        }
        switchMode('3d');
        if (best) {
          viewer3d.selectBuilding(best.idx);
          viewer3d.flyTo(best.b.cx, best.b.cy, best.b.gz + best.b.h * 0.4, 640, 380);
          inspector.showBuilding(best.b, currentSurge);
        }
      },
      onLocalChanged: () => inspector.refreshIfBuildingOpen(),
    });
    document.getElementById('btn-evidence').addEventListener('click', () => evidenceMgr.openStudio('verified'));

    const isMobile = () => window.innerWidth <= 820;
    const controlPanel = document.getElementById('control-panel');
    const btnToggle = document.getElementById('btn-toggle-controls');
    const btnMobileControls = document.getElementById('btn-mobile-controls');
    const btnMobileXray = document.getElementById('btn-mobile-xray');
    const btnMobileOrbit = document.getElementById('btn-mobile-orbit');
    const btnCompass = document.getElementById('btn-compass');
    const mobileFabRow = document.getElementById('mobile-fab-row');

    function syncMobileFab() {
      if (!isMobile()) {
        mobileFabRow.hidden = false;
        return;
      }
      const controlsOpen = !controlPanel.classList.contains('collapsed');
      const inspOpen = !document.getElementById('inspector').hidden;
      mobileFabRow.hidden = controlsOpen || inspOpen;
    }

    function setControlsOpen(open) {
      controlPanel.classList.toggle('collapsed', !open);
      btnToggle.textContent = open ? '−' : '+';
      btnMobileControls.setAttribute('aria-expanded', String(open));
      btnMobileControls.classList.toggle('active', open);
      if (open && isMobile()) inspector.hide();
      syncMobileFab();
    }

    document.getElementById('btn-close-inspector').addEventListener('click', () => syncMobileFab());
    window.addEventListener('resize', () => syncMobileFab());

    // Start collapsed on mobile so phone users see full-bleed 3D Hoboken right away
    if (isMobile()) setControlsOpen(false);

    const viewer3d = new HobokenViewer3D(document.getElementById('canvas-3d'), data, {
      onSelectBuilding: (b) => {
        if (isMobile()) setControlsOpen(false);
        inspector.showBuilding(b, currentSurge);
        syncMobileFab();
      },
      onSelectSewer: (s) => {
        if (isMobile()) setControlsOpen(false);
        inspector.showSewer(s);
        syncMobileFab();
      },
      onSelectStation: (st, kind) => {
        if (isMobile()) setControlsOpen(false);
        inspector.showStation(st, kind);
        syncMobileFab();
      },
      onSelectVehicle: (v) => {
        if (isMobile()) setControlsOpen(false);
        inspector.showVehicle(v);
        syncMobileFab();
      },
    });

    const explorer2d = new HobokenExplorer2D({
      data,
      callbacks: {
        onSelectParcel: (props, lon, lat) => {
          if (isMobile()) setControlsOpen(false);
          inspector.showParcel(props, lon, lat);
          syncMobileFab();
        },
      },
    });

    const walkHudMeta = document.getElementById('walk-hud-meta');
    const walk3d = new HobokenWalk3D(document.getElementById('canvas-walk'), data, {
      onSelectBuilding: (b) => {
        if (isMobile()) setControlsOpen(false);
        inspector.showBuilding(b, walk3d.surgeFt);
        syncMobileFab();
      },
      onSelectSewer: (s) => {
        if (isMobile()) setControlsOpen(false);
        inspector.showSewer(s);
        syncMobileFab();
      },
      onSelectStation: (st, kind) => {
        if (isMobile()) setControlsOpen(false);
        inspector.showStation(st, kind);
        syncMobileFab();
      },
      onSelectVehicle: (v) => {
        if (isMobile()) setControlsOpen(false);
        inspector.showVehicle(v);
        syncMobileFab();
      },
      onWalkTelemetry: ({ gz, yawDeg }) => {
        const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
        const card = dirs[Math.round(yawDeg / 45) % 8];
        walkHudMeta.textContent = `Ground ${gz} ft NAVD88 · ${yawDeg}° ${card}`;
      },
    });
    window.__openHoboken = { viewer3d, explorer2d, walk3d, evidenceMgr };

    // Mode Switching (3D City & X-Ray <-> Street Walk <-> 2D Time Machine)
    const view3d = document.getElementById('view-3d');
    const viewWalk = document.getElementById('view-walk');
    const view2d = document.getElementById('view-2d');
    const ctrl3d = document.getElementById('controls-3d');
    const ctrlWalk = document.getElementById('controls-walk');
    const ctrl2d = document.getElementById('controls-2d');
    const tab3d = document.getElementById('tab-3d');
    const tabWalk = document.getElementById('tab-walk');
    const tab2d = document.getElementById('tab-2d');

    function rebuildBottomBar() {
      const lmBar = document.getElementById('landmarks-bar');
      lmBar.innerHTML = '';
      if (currentMode === 'walk') {
        WALK_STARTS.forEach((ws, idx) => {
          const btn = document.createElement('button');
          btn.className = 'landmark-pill' + (idx === 0 ? ' active' : '');
          btn.textContent = ws.title;
          btn.title = ws.desc;
          btn.addEventListener('click', () => {
            lmBar.querySelectorAll('.landmark-pill').forEach((p) => p.classList.remove('active'));
            btn.classList.add('active');
            document.getElementById('walk-hud-place').textContent = ws.title;
            walk3d.teleportTo(ws.x, ws.y, ws.yaw);
          });
          lmBar.appendChild(btn);
        });
      } else {
        landmarks.forEach((lm, idx) => {
          const btn = document.createElement('button');
          btn.className = 'landmark-pill' + (idx === 0 ? ' active' : '');
          btn.textContent = lm.title;
          btn.title = lm.desc;
          btn.addEventListener('click', () => {
            lmBar.querySelectorAll('.landmark-pill').forEach((p) => p.classList.remove('active'));
            btn.classList.add('active');
            if (currentMode === '3d') viewer3d.flyToLandmark(lm);
            else explorer2d.flyTo(lm.lon, lm.lat, lm.id === 'city' ? 14.3 : 16.5);
          });
          lmBar.appendChild(btn);
        });
      }
    }

    function switchMode(mode) {
      currentMode = mode;
      const is3d = mode === '3d';
      const isWalk = mode === 'walk';
      const is2d = mode === '2d';
      view3d.hidden = !is3d;
      viewWalk.hidden = !isWalk;
      view2d.hidden = !is2d;
      ctrl3d.hidden = !is3d;
      ctrlWalk.hidden = !isWalk;
      ctrl2d.hidden = !is2d;
      tab3d.classList.toggle('active', is3d);
      tabWalk.classList.toggle('active', isWalk);
      tab2d.classList.toggle('active', is2d);
      tab3d.setAttribute('aria-selected', String(is3d));
      tabWalk.setAttribute('aria-selected', String(isWalk));
      tab2d.setAttribute('aria-selected', String(is2d));
      document.getElementById('panel-title').textContent = is3d ? '3D City & X-Ray' : (isWalk ? 'Street Walk' : '2D Time Machine');
      btnMobileXray.hidden = !is3d;
      btnMobileOrbit.hidden = !is3d;
      if (isMobile()) setControlsOpen(false);
      viewer3d.active = is3d;
      walk3d.setActive(isWalk);
      if (is3d) {
        viewer3d.resize();
      } else if (is2d) {
        explorer2d.init();
        explorer2d.resize();
      }
      rebuildBottomBar();
      updateHash();
    }

    tab3d.addEventListener('click', () => switchMode('3d'));
    tabWalk.addEventListener('click', () => switchMode('walk'));
    tab2d.addEventListener('click', () => switchMode('2d'));

    // Collapse / expand controls panel (desktop + mobile bottom sheet)
    btnToggle.addEventListener('click', () => {
      setControlsOpen(controlPanel.classList.contains('collapsed'));
    });
    btnMobileControls.addEventListener('click', () => {
      setControlsOpen(controlPanel.classList.contains('collapsed'));
    });
    btnMobileXray.addEventListener('click', () => {
      chkXray.checked = !chkXray.checked;
      chkXray.dispatchEvent(new Event('change'));
    });
    let mobileOrbitActive = false;
    btnMobileOrbit.addEventListener('click', () => {
      mobileOrbitActive = !mobileOrbitActive;
      viewer3d.setTouchOrbitMode(mobileOrbitActive);
      btnMobileOrbit.classList.toggle('active', mobileOrbitActive);
      btnMobileOrbit.textContent = mobileOrbitActive ? '✋ Pan' : '↻ Orbit';
    });
    btnCompass.addEventListener('click', () => viewer3d.resetNorthUp());

    // Mobile floating search toggle
    const searchWrap = document.getElementById('search-wrap');
    document.getElementById('btn-mobile-search').addEventListener('click', () => {
      searchWrap.classList.add('open');
      searchInput.focus();
    });
    document.getElementById('btn-close-search').addEventListener('click', () => {
      searchWrap.classList.remove('open');
      searchResults.hidden = true;
    });

    // 3D Style Switcher
    const legendEl = document.getElementById('style-legend');
    legendEl.innerHTML = STYLE_LEGENDS.aerial;
    document.querySelectorAll('#style-3d-group .seg').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#style-3d-group .seg').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const st = btn.dataset.style;
        viewer3d.setStyle(st);
        legendEl.innerHTML = STYLE_LEGENDS[st] || '';
      });
    });

    // Subterranean X-Ray & Ground Opacity
    const chkXray = document.getElementById('chk-xray');
    const rngGround = document.getElementById('rng-ground');
    const outGround = document.getElementById('out-ground');

    chkXray.addEventListener('change', () => {
      const gOp = viewer3d.setXRay(chkXray.checked);
      rngGround.value = String(gOp);
      outGround.textContent = `${Math.round(gOp * 100)}%`;
      btnMobileXray.classList.toggle('active', chkXray.checked);
      if (chkXray.checked) {
        document.getElementById('chk-sewers').checked = true;
        document.getElementById('chk-inlets').checked = true;
        document.getElementById('chk-path').checked = true;
      }
      updateHash();
    });

    rngGround.addEventListener('input', () => {
      const v = parseFloat(rngGround.value);
      outGround.textContent = `${Math.round(v * 100)}%`;
      viewer3d.setGroundOpacity(v);
    });

    // Storm Surge Slider & Preset Chips
    const rngSurge = document.getElementById('rng-surge');
    const outSurge = document.getElementById('out-surge');
    const surgeBanner = document.getElementById('surge-banner');
    const surgeBannerLevel = document.getElementById('surge-banner-level');
    const surgeBannerStats = document.getElementById('surge-banner-stats');

    function applySurge(ft) {
      currentSurge = ft;
      rngSurge.value = String(ft);
      outSurge.textContent = `${ft.toFixed(1)} ft`;
      document.querySelectorAll('.chip[data-surge]').forEach((c) => {
        c.classList.toggle('active', parseFloat(c.dataset.surge) === ft);
      });
      const stats = viewer3d.setStormSurge(ft);
      if (ft > 0) {
        surgeBanner.hidden = false;
        surgeBannerLevel.textContent = `+${ft.toFixed(1)} ft NAVD88`;
        surgeBannerStats.textContent = `${stats.count.toLocaleString()} buildings (${stats.pct}%) · ~${stats.units.toLocaleString()} units below water level`;
      } else {
        surgeBanner.hidden = true;
      }
      updateHash();
    }

    rngSurge.addEventListener('input', () => applySurge(parseFloat(rngSurge.value)));
    document.querySelectorAll('.chip[data-surge]').forEach((c) => {
      c.addEventListener('click', () => applySurge(parseFloat(c.dataset.surge)));
    });

    // 3D Layer Checkboxes
    const layerBindings = [
      ['chk-sewers', 'sewers'],
      ['chk-inlets', 'inlets'],
      ['chk-hotspots', 'hotspots'],
      ['chk-tanks', 'tanks'],
      ['chk-hblr', 'hblr'],
      ['chk-rail', 'rail'],
      ['chk-path', 'path'],
      ['chk-bus', 'bus'],
      ['chk-hop', 'hop'],
      ['chk-bikes', 'bikes'],
      ['chk-trees', 'trees'],
      ['chk-lights', 'lights'],
      ['chk-labels', 'labels'],
    ];
    for (const [id, key] of layerBindings) {
      const el = document.getElementById(id);
      el.addEventListener('change', () => viewer3d.setLayerVisibility(key, el.checked));
    }

    // Living Transit & Waterfront Simulation Controls
    const chkLiveTransit = document.getElementById('chk-live-transit');
    const btnTransitPause = document.getElementById('btn-transit-pause');
    const btnTransitSpeed = document.getElementById('btn-transit-speed');
    let transitPaused = false;
    let transitSpeed = 1.0;

    chkLiveTransit.addEventListener('change', () => viewer3d.setLiveTransit(chkLiveTransit.checked));
    btnTransitPause.addEventListener('click', () => {
      transitPaused = !transitPaused;
      viewer3d.setTransitPaused(transitPaused);
      btnTransitPause.textContent = transitPaused ? '▶ Play' : '⏸ Pause';
      btnTransitPause.classList.toggle('active', transitPaused);
    });
    btnTransitSpeed.addEventListener('click', () => {
      transitSpeed = transitSpeed === 1.0 ? 2.5 : (transitSpeed === 2.5 ? 0.5 : 1.0);
      viewer3d.setTransitSpeed(transitSpeed);
      btnTransitSpeed.textContent = `${transitSpeed}× Speed`;
      btnTransitSpeed.classList.toggle('active', transitSpeed !== 1.0);
    });

    document.getElementById('chk-dusk').addEventListener('change', (e) => {
      viewer3d.setDusk(e.target.checked);
      if (e.target.checked) document.getElementById('chk-lights').checked = true;
    });

    const rngExag = document.getElementById('rng-exag');
    const outExag = document.getElementById('out-exag');
    rngExag.addEventListener('input', () => {
      const v = parseFloat(rngExag.value);
      outExag.textContent = `${v.toFixed(1)}×`;
      viewer3d.setVerticalScale(v);
    });

    // 2D Controls
    document.getElementById('epoch-left').addEventListener('change', (e) => explorer2d.setEpoch('left', e.target.value));
    document.getElementById('epoch-right').addEventListener('change', (e) => explorer2d.setEpoch('right', e.target.value));
    for (const [id, key] of [
      ['chk-2d-parcels', 'parcels'],
      ['chk-2d-flood', 'flood'],
      ['chk-2d-sewers', 'sewers'],
      ['chk-2d-inlets', 'inlets'],
      ['chk-2d-transit', 'transit'],
      ['chk-2d-citibike', 'citibike'],
    ]) {
      const el = document.getElementById(id);
      el.addEventListener('change', () => explorer2d.setOverlay(key, el.checked));
    }
    document.querySelectorAll('#parcel-2d-theme .seg').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#parcel-2d-theme .seg').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        explorer2d.setParcelTheme(btn.dataset.theme);
      });
    });

    // Street Walk Controls & Quick Pills
    const chkWalkCutaway = document.getElementById('chk-walk-cutaway');
    const btnWalkCutaway = document.getElementById('btn-walk-cutaway');
    const chkWalkElev = document.getElementById('chk-walk-elev');
    const btnWalkHeight = document.getElementById('btn-walk-height');
    const chkWalkDusk = document.getElementById('chk-walk-dusk');
    const btnWalkDusk = document.getElementById('btn-walk-dusk');
    const rngWalkSurge = document.getElementById('rng-walk-surge');
    const outWalkSurge = document.getElementById('out-walk-surge');

    function syncWalkCutaway(on) {
      chkWalkCutaway.checked = on;
      btnWalkCutaway.classList.toggle('active', on);
      walk3d.setSewerCutaway(on);
    }
    function syncWalkElev(on) {
      chkWalkElev.checked = on;
      btnWalkHeight.classList.toggle('active', on);
      btnWalkHeight.textContent = on ? '↓ Eye' : '↑ 28′';
      walk3d.setElevatedView(on);
    }
    function syncWalkDusk(on) {
      chkWalkDusk.checked = on;
      btnWalkDusk.classList.toggle('active', on);
      walk3d.setDusk(on);
    }
    function applyWalkSurge(ft) {
      rngWalkSurge.value = String(ft);
      outWalkSurge.textContent = `${ft.toFixed(1)} ft`;
      document.querySelectorAll('.chip[data-walk-surge]').forEach((c) => {
        c.classList.toggle('active', parseFloat(c.dataset.walkSurge) === ft);
      });
      walk3d.setStormSurge(ft);
    }

    chkWalkCutaway.addEventListener('change', () => syncWalkCutaway(chkWalkCutaway.checked));
    btnWalkCutaway.addEventListener('click', () => syncWalkCutaway(!chkWalkCutaway.checked));
    chkWalkElev.addEventListener('change', () => syncWalkElev(chkWalkElev.checked));
    btnWalkHeight.addEventListener('click', () => syncWalkElev(!chkWalkElev.checked));
    chkWalkDusk.addEventListener('change', () => syncWalkDusk(chkWalkDusk.checked));
    btnWalkDusk.addEventListener('click', () => syncWalkDusk(!chkWalkDusk.checked));
    document.getElementById('chk-walk-transit').addEventListener('change', (e) => {
      walk3d.setLiveTransit(e.target.checked);
    });
    rngWalkSurge.addEventListener('input', () => applyWalkSurge(parseFloat(rngWalkSurge.value)));
    document.querySelectorAll('.chip[data-walk-surge]').forEach((c) => {
      c.addEventListener('click', () => applyWalkSurge(parseFloat(c.dataset.walkSurge)));
    });

    // Bottom Landmarks / Walk Corners Bar
    rebuildBottomBar();

    // Search Bar (now covers Landmarks, Transit, Verified Evidence, ALL Buildings + Multi-Lot Addresses & Parcels!)
    const searchIndex = buildSearchIndex({ landmarks, buildings: buildings.buildings, transit, parcels, evidence });
    const searchInput = document.getElementById('search-input');
    const searchResults = document.getElementById('search-results');

    function handleSearchSelect(entry) {
      searchResults.hidden = true;
      searchWrap.classList.remove('open');
      searchInput.value = entry.title;
      if (isMobile()) setControlsOpen(false);
      if (currentMode === '3d') {
        if (entry.type === 'landmark') {
          viewer3d.flyToLandmark(entry.data);
        } else if (entry.type === 'building') {
          viewer3d.selectBuilding(entry.buildingIndex);
          viewer3d.flyTo(entry.x, entry.y, entry.data.gz + entry.data.h * 0.4, 520, 320);
          inspector.showBuilding(entry.data, currentSurge);
        } else if (entry.type === 'parcel') {
          inspector.showParcel(entry.data, entry.lon, entry.lat);
          // Fly to closest building near parcel centroid
          let best = null;
          let bestD = Infinity;
          for (let i = 0; i < buildings.buildings.length; i++) {
            const b = buildings.buildings[i];
            const d = Math.hypot(b.lon - entry.lon, b.lat - entry.lat);
            if (d < bestD) { bestD = d; best = b; }
          }
          if (best) viewer3d.flyTo(best.cx, best.cy, best.gz + 20, 520, 320);
        } else if (entry.type === 'evidence') {
          const p = entry.data.place;
          if (p.building_id) {
            const bIdx = buildings.buildings.findIndex((b) => b.id === p.building_id);
            if (bIdx >= 0) {
              const b = buildings.buildings[bIdx];
              viewer3d.selectBuilding(bIdx);
              viewer3d.flyTo(b.cx, b.cy, b.gz + b.h * 0.4, 540, 340);
              inspector.showBuilding(b, currentSurge);
              return;
            }
          }
          viewer3d.flyTo(p.x, p.y, (p.gz || 10) + 20, 620, 380);
          evidenceMgr.openStudio('verified');
        } else {
          viewer3d.flyTo(entry.x, entry.y, entry.data.z || 10, 620, 380);
          inspector.showStation(entry.data, 'TRANSIT STATION');
        }
      } else if (currentMode === 'walk') {
        document.getElementById('walk-hud-place').textContent = entry.title;
        if (entry.type === 'building') {
          walk3d.walkToBuilding(entry.data);
          inspector.showBuilding(entry.data, walk3d.surgeFt);
        } else if (entry.x != null && entry.y != null) {
          walk3d.teleportTo(entry.x, entry.y, 0.2);
        } else if (entry.type === 'parcel') {
          let best = null;
          let bestD = Infinity;
          for (const b of buildings.buildings) {
            const d = Math.hypot(b.lon - entry.lon, b.lat - entry.lat);
            if (d < bestD) { bestD = d; best = b; }
          }
          if (best) walk3d.walkToBuilding(best);
          inspector.showParcel(entry.data, entry.lon, entry.lat);
        }
      } else {
        explorer2d.flyTo(entry.lon, entry.lat, 17.2);
        if (entry.type === 'building') inspector.showBuilding(entry.data, currentSurge);
        else if (entry.type === 'parcel') inspector.showParcel(entry.data, entry.lon, entry.lat);
      }
    }

    searchInput.addEventListener('input', () => {
      const matches = querySearch(searchIndex, searchInput.value, 9);
      if (!matches.length) {
        searchResults.hidden = true;
        return;
      }
      searchResults.hidden = false;
      searchResults.innerHTML = matches
        .map(
          (m, idx) => `
        <div class="search-item" data-idx="${idx}">
          <div>
            <div class="search-item-main">${m.title}</div>
            <div class="search-item-sub">${m.sub || ''}</div>
          </div>
          <span class="search-badge">${m.badge}</span>
        </div>`
        )
        .join('');
      searchResults.querySelectorAll('.search-item').forEach((el) => {
        el.addEventListener('click', () => handleSearchSelect(matches[Number(el.dataset.idx)]));
      });
    });

    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const matches = querySearch(searchIndex, searchInput.value, 1);
        if (matches.length) handleSearchSelect(matches[0]);
      } else if (e.key === 'Escape') {
        searchResults.hidden = true;
      }
    });

    document.addEventListener('click', (e) => {
      if (!e.target.closest('.search-wrap')) searchResults.hidden = true;
    });

    // Sources & Provenance Dialog
    const dialog = document.getElementById('sources-dialog');
    const sourcesBody = document.getElementById('sources-body');
    sourcesBody.innerHTML = `
      <div class="kv-grid">
        <div class="kv-card"><div class="kv-k">Buildings Modeled</div><div class="kv-v mono">${manifest.counts.buildings.toLocaleString()}</div></div>
        <div class="kv-card"><div class="kv-k">NHSA Sewer Pipes</div><div class="kv-v mono">${manifest.counts.sewer_segments.toLocaleString()}</div></div>
        <div class="kv-card"><div class="kv-k">Catch Basins / Pumps</div><div class="kv-v mono">${manifest.counts.catch_basins} / ${manifest.counts.pump_stations}</div></div>
        <div class="kv-card"><div class="kv-k">CRS / Vertical Datum</div><div class="kv-v mono">${manifest.crs} · NAVD88 ft</div></div>
      </div>
      ${manifest.sources.map((s) => `<div class="source-card"><strong>${s.name}</strong><p>${s.role}</p></div>`).join('')}
      <p class="hint-text">Built ${new Date(manifest.built_at).toLocaleString()}. Personal owner, landlord, and manager fields from NJ MOD-IV and municipal files are strictly stripped during build. Measured municipal/LiDAR attributes are tagged separately from aerial/statistical estimates.</p>
    `;
    document.getElementById('btn-provenance').addEventListener('click', () => dialog.showModal());
    document.getElementById('btn-close-sources').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) dialog.close();
    });

    // URL Hash State (deep links: #mode=2d, #xray=1, #surge=9.5, #place=terminal)
    function updateHash() {
      const p = new URLSearchParams();
      if (currentMode !== '3d') p.set('mode', currentMode);
      if (chkXray.checked) p.set('xray', '1');
      if (currentSurge > 0) p.set('surge', String(currentSurge));
      const str = p.toString();
      history.replaceState(null, '', str ? `#${str}` : location.pathname);
    }

    const initParams = new URLSearchParams(location.hash.replace(/^#/, ''));
    if (initParams.get('place')) {
      const lm = landmarks.find((l) => l.id === initParams.get('place'));
      if (lm) viewer3d.flyToLandmark(lm, true);
    }
    if (initParams.get('xray') === '1') {
      chkXray.checked = true;
      chkXray.dispatchEvent(new Event('change'));
    }
    if (initParams.get('surge')) {
      applySurge(parseFloat(initParams.get('surge')) || 0);
    }
    if (initParams.get('mode') === '2d') {
      switchMode('2d');
    } else if (initParams.get('mode') === 'walk') {
      switchMode('walk');
      const ws = WALK_STARTS.find((w) => w.id === initParams.get('place'));
      if (ws) {
        document.getElementById('walk-hud-place').textContent = ws.title;
        walk3d.teleportTo(ws.x, ws.y, ws.yaw);
      }
      if (initParams.get('cutaway') === '1') syncWalkCutaway(true);
      if (initParams.get('dusk') === '1') syncWalkDusk(true);
    }
    if (initParams.get('evidence') === '1') evidenceMgr.openStudio('verified');
    if (initParams.get('audit') === '1') evidenceMgr.openStudio('audit');

    loader.hidden = true;
  } catch (err) {
    console.error(err);
    loaderStatus.textContent = `Error: ${err.message}`;
  }
}

main();
