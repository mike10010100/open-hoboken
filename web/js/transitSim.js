import * as THREE from 'three';

/**
 * Open Hoboken Phase 3: Living Transit & Waterfront Simulation (`TransitSimulator`)
 *
 * Animates real Hoboken multi-modal corridors in BOTH 3D City & X-Ray AND Street Walk:
 * - Hudson-Bergen Light Rail (HBLR): 2-car articulated cyan/silver consists along NJT tracks
 * - PATH Underground Trains: 3-car glowing blue-and-steel trains at -26 ft NAVD88 beneath Observer Hwy & Hudson River
 * - NJT Commuter Rail: silver push-pull rail consists entering Hoboken Terminal yard
 * - NJT Bus 126: white/navy commuter buses running up Washington St & down Clinton/Willow
 * - Hoboken Hop Shuttles: Green, Red & Blue neighborhood circulators
 * - NY Waterway Ferries: twin-deck Hudson River ferries with animated foam V-wakes departing Hoboken Terminal & 14th St
 *
 * Strictly labeled as schedule-inspired animation over measured GIS alignments (not live GPS telemetry).
 */

function buildArcPath(rawPts) {
  if (!rawPts || rawPts.length < 2) return null;
  const pts = [];
  const cum = [0];
  let total = 0;
  for (let i = 0; i < rawPts.length; i++) {
    const p = rawPts[i];
    const v = new THREE.Vector3(p[0], p[2], -p[1]);
    if (i > 0) {
      const d = v.distanceTo(pts[pts.length - 1]);
      if (d < 0.5) continue;
      total += d;
      cum.push(total);
    }
    pts.push(v);
  }
  if (pts.length < 2 || total < 40) return null;
  return { pts, cum, total };
}

function sampleArcPath(path, distFt, reverse = false) {
  const d = reverse ? Math.max(0, Math.min(path.total, path.total - distFt)) : Math.max(0, Math.min(path.total, distFt));
  const { pts, cum } = path;
  let lo = 0;
  let hi = cum.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= d) lo = mid;
    else hi = mid;
  }
  const segLen = Math.max(0.001, cum[lo + 1] - cum[lo]);
  const t = (d - cum[lo]) / segLen;
  const pos = new THREE.Vector3().lerpVectors(pts[lo], pts[lo + 1], t);
  const dir = new THREE.Vector3().subVectors(pts[lo + 1], pts[lo]).normalize();
  if (reverse) dir.negate();
  return { pos, dir };
}

function makeLightRailCar(s, dusk) {
  const grp = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(8.8 * s, 10.2 * s, 44 * s),
    new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.35, metalness: 0.35 })
  );
  body.position.y = 5.8 * s;
  grp.add(body);

  const stripe = new THREE.Mesh(
    new THREE.BoxGeometry(9.1 * s, 2.5 * s, 44.3 * s),
    new THREE.MeshStandardMaterial({ color: '#06b6d4', emissive: '#0891b2', emissiveIntensity: dusk ? 0.85 : 0.4 })
  );
  stripe.position.y = 5.4 * s;
  grp.add(stripe);

  const win = new THREE.Mesh(
    new THREE.BoxGeometry(9.0 * s, 3.2 * s, 36 * s),
    new THREE.MeshStandardMaterial({
      color: dusk ? '#fef08a' : '#1e293b',
      emissive: dusk ? '#f59e0b' : '#0284c7',
      emissiveIntensity: dusk ? 0.7 : 0.15,
    })
  );
  win.position.y = 8.0 * s;
  grp.add(win);

  const head = new THREE.Mesh(
    new THREE.BoxGeometry(6.2 * s, 1.8 * s, 1.2 * s),
    new THREE.MeshBasicMaterial({ color: '#fef9c3' })
  );
  head.position.set(0, 4.4 * s, 22.1 * s);
  grp.add(head);
  return grp;
}

function makePathCar(s) {
  const grp = new THREE.Group();
  const matBody = new THREE.MeshStandardMaterial({
    color: '#3b82f6',
    emissive: '#2563eb',
    emissiveIntensity: 0.95,
    roughness: 0.3,
    metalness: 0.5,
  });
  const body = new THREE.Mesh(new THREE.BoxGeometry(9.2 * s, 10.5 * s, 48 * s), matBody);
  body.position.y = 5.2 * s;
  grp.add(body);

  const win = new THREE.Mesh(
    new THREE.BoxGeometry(9.5 * s, 3.2 * s, 40 * s),
    new THREE.MeshBasicMaterial({ color: '#bae6fd' })
  );
  win.position.y = 7.4 * s;
  grp.add(win);

  const head = new THREE.Mesh(
    new THREE.BoxGeometry(7.0 * s, 2.2 * s, 1.4 * s),
    new THREE.MeshBasicMaterial({ color: '#ffffff' })
  );
  head.position.set(0, 5.2 * s, 24.3 * s);
  grp.add(head);
  return grp;
}

function makeCommuterRailCar(s, dusk) {
  const grp = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(10.0 * s, 12.2 * s, 64 * s),
    new THREE.MeshStandardMaterial({ color: '#cbd5e1', roughness: 0.35, metalness: 0.55 })
  );
  body.position.y = 6.8 * s;
  grp.add(body);

  // Iconic NJT amber/orange speed band
  const band = new THREE.Mesh(
    new THREE.BoxGeometry(10.3 * s, 2.4 * s, 64.2 * s),
    new THREE.MeshStandardMaterial({ color: '#f59e0b', emissive: '#d97706', emissiveIntensity: dusk ? 0.75 : 0.35 })
  );
  band.position.y = 6.2 * s;
  grp.add(band);

  const win = new THREE.Mesh(
    new THREE.BoxGeometry(10.2 * s, 3.0 * s, 56 * s),
    new THREE.MeshStandardMaterial({
      color: dusk ? '#fde68a' : '#0f172a',
      emissive: dusk ? '#f59e0b' : '#000000',
      emissiveIntensity: dusk ? 0.65 : 0,
    })
  );
  win.position.y = 9.2 * s;
  grp.add(win);
  return grp;
}

function makeBusMesh(s, accentHex, dusk, compact = false) {
  const grp = new THREE.Group();
  const len = (compact ? 26 : 40) * s;
  const w = (compact ? 7.6 : 8.6) * s;
  const h = (compact ? 9.4 : 10.4) * s;

  const body = new THREE.Mesh(
    new THREE.BoxGeometry(w, h, len),
    new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.4, metalness: 0.15 })
  );
  body.position.y = h * 0.5 + 1.2 * s;
  grp.add(body);

  const stripe = new THREE.Mesh(
    new THREE.BoxGeometry(w + 0.3 * s, 2.4 * s, len + 0.2 * s),
    new THREE.MeshStandardMaterial({ color: accentHex, emissive: accentHex, emissiveIntensity: dusk ? 0.75 : 0.32 })
  );
  stripe.position.y = 4.6 * s;
  grp.add(stripe);

  const win = new THREE.Mesh(
    new THREE.BoxGeometry(w + 0.2 * s, 3.2 * s, len * 0.82),
    new THREE.MeshStandardMaterial({
      color: dusk ? '#fef08a' : '#1e293b',
      emissive: dusk ? '#f59e0b' : '#0284c7',
      emissiveIntensity: dusk ? 0.65 : 0.12,
    })
  );
  win.position.y = h * 0.72 + 1.0 * s;
  grp.add(win);

  const head = new THREE.Mesh(
    new THREE.BoxGeometry(w * 0.75, 1.4 * s, 0.9 * s),
    new THREE.MeshBasicMaterial({ color: '#fef9c3' })
  );
  head.position.set(0, 3.4 * s, len * 0.5 + 0.3 * s);
  grp.add(head);
  return grp;
}

function makeFerryMesh(s, dusk) {
  const grp = new THREE.Group();
  // Hull (deep NY Waterway navy)
  const hull = new THREE.Mesh(
    new THREE.BoxGeometry(26 * s, 7.5 * s, 76 * s),
    new THREE.MeshStandardMaterial({ color: '#0f294a', roughness: 0.5, metalness: 0.2 })
  );
  hull.position.y = 3.2 * s;
  grp.add(hull);

  // Bow taper
  const bow = new THREE.Mesh(
    new THREE.ConeGeometry(14.5 * s, 18 * s, 4),
    new THREE.MeshStandardMaterial({ color: '#0f294a', roughness: 0.5 })
  );
  bow.rotation.x = Math.PI / 2;
  bow.rotation.y = Math.PI / 4;
  bow.position.set(0, 3.2 * s, 45 * s);
  grp.add(bow);

  // Main white cabin deck
  const cabin1 = new THREE.Mesh(
    new THREE.BoxGeometry(22 * s, 8.5 * s, 54 * s),
    new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.35 })
  );
  cabin1.position.set(0, 10.8 * s, -2 * s);
  grp.add(cabin1);

  // Illuminated cabin windows
  const win = new THREE.Mesh(
    new THREE.BoxGeometry(22.5 * s, 3.4 * s, 46 * s),
    new THREE.MeshStandardMaterial({
      color: dusk ? '#fef08a' : '#38bdf8',
      emissive: dusk ? '#f59e0b' : '#0284c7',
      emissiveIntensity: dusk ? 0.85 : 0.25,
    })
  );
  win.position.set(0, 11.4 * s, -2 * s);
  grp.add(win);

  // Upper pilothouse bridge
  const bridge = new THREE.Mesh(
    new THREE.BoxGeometry(16 * s, 6.2 * s, 26 * s),
    new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.35 })
  );
  bridge.position.set(0, 18.0 * s, 6 * s);
  grp.add(bridge);

  // Translucent V-shaped foam wake trailing aft
  const wakeGeo = new THREE.PlaneGeometry(34 * s, 115 * s);
  wakeGeo.rotateX(-Math.PI / 2);
  const wakeMat = new THREE.MeshBasicMaterial({
    color: '#bae6fd',
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const wake = new THREE.Mesh(wakeGeo, wakeMat);
  wake.position.set(0, 0.8 * s, -94 * s);
  grp.add(wake);

  return grp;
}

export class TransitSimulator {
  constructor(transitData, { scale = 1.0, dusk = false, isStreetWalk = false } = {}) {
    this.transitData = transitData;
    this.scale = scale;
    this.dusk = dusk;
    this.isStreetWalk = isStreetWalk;
    this.enabled = true;
    this.paused = false;
    this.speedMult = 1.0;
    this.xrayMode = false;

    this.root = new THREE.Group();
    this.layerGroups = {
      hblr: new THREE.Group(),
      path: new THREE.Group(),
      rail: new THREE.Group(),
      bus: new THREE.Group(),
      hop: new THREE.Group(),
      ferries: new THREE.Group(),
    };
    for (const grp of Object.values(this.layerGroups)) this.root.add(grp);

    this.vehicles = [];
    this.vehicleById = new Map();
    this.pickables = [];
    this._spawnFleet();
  }

  _addVehicle(v) {
    const id = `${v.layer}-${this.vehicles.length}`;
    v.id = id;
    v.info.id = id;
    v.info.layer = v.layer;
    v.lastPos = new THREE.Vector3();
    v.lastDir = new THREE.Vector3(0, 0, -1);
    this.vehicles.push(v);
    this.vehicleById.set(id, v);
  }

  getVehiclePose(id) {
    const v = this.vehicleById.get(id);
    if (!v) return null;
    return { pos: v.lastPos.clone(), dir: v.lastDir.clone(), info: v.info, layer: v.layer };
  }

  getRepresentativeVehicles() {
    const picked = [];
    const want = ['hblr', 'path', 'bus', 'ferries', 'rail', 'hop'];
    for (const layer of want) {
      const v = this.vehicles.find((x) => x.layer === layer);
      if (v) picked.push({ id: v.id, layer, mode: v.info.mode, name: v.info.name });
    }
    return picked;
  }

  _registerPickable(mesh, info) {
    mesh.traverse((child) => {
      if (child.isMesh) {
        child.userData = { kind: 'vehicle', vehicle: info };
        this.pickables.push(child);
      }
    });
  }

  _spawnFleet() {
    const sim = this.transitData?.sim_routes || {};
    const s = this.scale;

    // 1. Hudson-Bergen Light Rail (HBLR) — 2-car articulated trains
    const hblrPaths = (sim.hblr || []).map(buildArcPath).filter(Boolean);
    hblrPaths.forEach((path, pIdx) => {
      const count = pIdx === 0 ? 3 : 2;
      for (let i = 0; i < count; i++) {
        const lead = makeLightRailCar(s, this.dusk);
        const trail = makeLightRailCar(s, this.dusk);
        this.layerGroups.hblr.add(lead, trail);
        const info = {
          mode: 'HBLR LIGHT RAIL',
          name: pIdx === 0 ? 'HBLR · Hoboken Terminal ↔ Tonnelle / Lincoln Harbor' : 'HBLR · West Side / 8th St Corridor',
          speedMph: 26,
          corridor: 'Hudson-Bergen Light Rail',
        };
        this._registerPickable(lead, info);
        this._registerPickable(trail, info);
        this._addVehicle({
          layer: 'hblr',
          cars: [lead, trail],
          carGap: 47 * s,
          path,
          dist: (i / count) * path.total,
          dir: i % 2 === 0 ? 1 : -1,
          speedFt: 42, // ~28 mph visual speed
          yLift: 0.4,
          pingPong: true,
          info,
        });
      }
    });

    // 2. PATH Underground Trains (-26 ft NAVD88 -> -54 ft under Hudson!)
    const pathRoutes = (sim.path || []).map(buildArcPath).filter(Boolean);
    pathRoutes.forEach((path, pIdx) => {
      const count = 2;
      for (let i = 0; i < count; i++) {
        const cars = [makePathCar(s), makePathCar(s), makePathCar(s)];
        cars.forEach((c) => this.layerGroups.path.add(c));
        const info = {
          mode: 'PATH UNDERGROUND',
          name: pIdx === 0 ? 'PATH · Hoboken ↔ 33rd St (Hudson Tubes)' : 'PATH · Hoboken ↔ World Trade Center',
          speedMph: 35,
          corridor: 'PANYNJ Underground Tubes (-26 ft NAVD88)',
        };
        cars.forEach((c) => this._registerPickable(c, info));
        this._addVehicle({
          layer: 'path',
          cars,
          carGap: 52 * s,
          path,
          dist: (i / count) * path.total + pIdx * 450,
          dir: i % 2 === 0 ? 1 : -1,
          speedFt: 54,
          yLift: 0,
          pingPong: true,
          info,
        });
      }
    });

    // 3. NJT Commuter Rail entering Hoboken Terminal
    const railPaths = (sim.rail || []).map(buildArcPath).filter(Boolean);
    railPaths.forEach((path, pIdx) => {
      const cars = [makeCommuterRailCar(s, this.dusk), makeCommuterRailCar(s, this.dusk)];
      cars.forEach((c) => this.layerGroups.rail.add(c));
      const info = {
        mode: 'NJT COMMUTER RAIL',
        name: pIdx === 0 ? 'NJT Morris & Essex / Main Line · Hoboken Terminal' : 'NJT Pascack Valley / Bergen Line',
        speedMph: 22,
        corridor: 'Hoboken Terminal Yard Approach',
      };
      cars.forEach((c) => this._registerPickable(c, info));
      this._addVehicle({
        layer: 'rail',
        cars,
        carGap: 68 * s,
        path,
        dist: pIdx * 360,
        dir: pIdx % 2 === 0 ? 1 : -1,
        speedFt: 32,
        yLift: 0.5,
        pingPong: true,
        info,
      });
    });

    // 4. NJT Bus 126 (Washington St Northbound & Clinton/Willow Southbound)
    const busPaths = (sim.bus || []).map(buildArcPath).filter(Boolean);
    const busLabels = ['NJT Bus 126 · Washington St Northbound', 'NJT Bus 126 · Clinton St Southbound', 'NJT Bus 126 · Willow Ave Southbound'];
    busPaths.forEach((path, pIdx) => {
      const count = pIdx === 0 ? 3 : 2;
      for (let i = 0; i < count; i++) {
        const bus = makeBusMesh(s, '#a855f7', this.dusk, false);
        this.layerGroups.bus.add(bus);
        const info = {
          mode: 'NJT BUS 126',
          name: busLabels[pIdx] || 'NJT Bus 126',
          speedMph: 18,
          corridor: 'Hoboken ↔ Port Authority Midtown',
        };
        this._registerPickable(bus, info);
        this._addVehicle({
          layer: 'bus',
          cars: [bus],
          carGap: 0,
          path,
          dist: (i / count) * path.total,
          dir: 1,
          speedFt: 28,
          yLift: 0.4,
          pingPong: false, // One-way continuous street loop!
          info,
        });
      }
    });

    // 5. Hoboken Hop Shuttles (Green, Red, Blue)
    const hopColors = { 'Green Hop': '#22c55e', 'Red Hop': '#ef4444', 'Blue Hop': '#38bdf8' };
    for (const h of sim.hop || []) {
      const path = buildArcPath(h.pts);
      if (!path) continue;
      const col = hopColors[h.name] || '#ec4899';
      const shuttle = makeBusMesh(s, col, this.dusk, true);
      this.layerGroups.hop.add(shuttle);
      const info = {
        mode: 'HOBOKEN HOP',
        name: `${h.name} Neighborhood Shuttle`,
        speedMph: 15,
        corridor: 'City of Hoboken Municipal Shuttle',
      };
      this._registerPickable(shuttle, info);
      this._addVehicle({
        layer: 'hop',
        cars: [shuttle],
        carGap: 0,
        path,
        dist: Math.random() * path.total,
        dir: 1,
        speedFt: 24,
        yLift: 0.4,
        pingPong: true,
        info,
      });
    }

    // 6. NY Waterway Hudson River Ferries
    for (const f of sim.ferries || []) {
      const path = buildArcPath(f.pts);
      if (!path) continue;
      const ferry = makeFerryMesh(s * 0.92, this.dusk);
      this.layerGroups.ferries.add(ferry);
      const info = {
        mode: 'NY WATERWAY FERRY',
        name: f.name,
        speedMph: 24,
        corridor: 'Hudson River Ferry Crossing',
      };
      this._registerPickable(ferry, info);
      this._addVehicle({
        layer: 'ferries',
        cars: [ferry],
        carGap: 0,
        path,
        dist: Math.random() * path.total,
        dir: 1,
        speedFt: 36,
        yLift: 0,
        pingPong: true,
        info,
      });
    }

    this.update(0.016);
  }

  setEnabled(on) {
    this.enabled = on;
    this.root.visible = on;
  }

  setPaused(paused) {
    this.paused = paused;
  }

  setSpeed(mult) {
    this.speedMult = mult;
  }

  setLayerVisible(key, visible) {
    if (this.layerGroups[key]) this.layerGroups[key].visible = visible;
  }

  setXRay(enabled) {
    this.xrayMode = enabled;
    // In X-Ray / Sewer Cutaway, make underground PATH trains shine cleanly through translucent pavement!
    this.layerGroups.path.traverse((child) => {
      if (child.isMesh && child.material) {
        child.material.depthTest = !enabled;
        child.renderOrder = enabled ? 9 : 2;
        child.material.needsUpdate = true;
      }
    });
    if (this.isStreetWalk) {
      // In Street Walk, PATH underground trains show only when Sewer Cutaway is active
      this.layerGroups.path.visible = enabled;
    }
  }

  isAnimating() {
    return this.enabled && !this.paused && this.vehicles.length > 0;
  }

  getPickables() {
    if (!this.enabled) return [];
    return this.pickables.filter((m) => {
      let p = m;
      while (p) {
        if (p.visible === false) return false;
        p = p.parent;
      }
      return true;
    });
  }

  update(dt, surgeFt = 0) {
    if (!this.enabled) return;
    const step = this.paused ? 0 : Math.min(0.1, dt) * this.speedMult;
    const waterY = Math.max(0.4, surgeFt);

    for (const v of this.vehicles) {
      if (step > 0) {
        v.dist += v.speedFt * step * v.dir;
        if (v.pingPong) {
          if (v.dist >= v.path.total) { v.dist = v.path.total; v.dir = -1; }
          else if (v.dist <= 0) { v.dist = 0; v.dir = 1; }
        } else {
          if (v.dist >= v.path.total) v.dist -= v.path.total;
          else if (v.dist < 0) v.dist += v.path.total;
        }
      }

      const reverse = v.dir < 0;
      for (let cIdx = 0; cIdx < v.cars.length; cIdx++) {
        const car = v.cars[cIdx];
        const carDist = reverse ? v.dist + cIdx * v.carGap : v.dist - cIdx * v.carGap;
        const clamped = Math.max(0, Math.min(v.path.total, carDist));
        const { pos, dir } = sampleArcPath(v.path, clamped, false);
        const heading = reverse ? dir.clone().negate() : dir;

        // Ferries float on current storm-surge water surface!
        const y = v.layer === 'ferries' ? waterY : pos.y + v.yLift;
        car.position.set(pos.x, y, pos.z);
        car.rotation.set(0, Math.atan2(heading.x, heading.z), 0);

        if (cIdx === 0) {
          v.info.x = pos.x;
          v.info.y = -pos.z;
          v.info.z = +y.toFixed(1);
          v.lastPos.set(pos.x, y, pos.z);
          v.lastDir.copy(heading).normalize();
        }
      }
    }
  }
}
