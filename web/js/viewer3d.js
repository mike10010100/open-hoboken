import * as THREE from 'three';
import { MapControls } from '../vendor/MapControls.js';
import { TransitSimulator } from './transitSim.js';
import { computeHobokenSky, createSkyRig } from './skyClock.js';
import { buildHeroLandmarks, isHeroLandmark } from './heroLandmarks.js';

/**
 * Open Hoboken 3D City, Subterranean Sewer X-Ray & Storm-Surge Viewer (Three.js WebGL2).
 * Coordinate convention:
 *   Data (x, y, z) = EPSG:3424 local feet relative to ORIGIN (East, North, NAVD88 elevation ft)
 *   Three.js (X, Y, Z) = (x, z * verticalScale, -y)
 */

const USE_COLORS = {
  '2': [0.85, 0.62, 0.48],     // Warm brownstone / residential
  '4A': [0.95, 0.45, 0.35],    // Commercial retail
  '4A/2': [0.96, 0.68, 0.28],  // Mixed-use storefront + res
  '4C': [0.35, 0.72, 0.92],    // Multifamily apartment / tower
  '4B': [0.58, 0.56, 0.68],    // Industrial / warehouse
  '15A': [0.34, 0.78, 0.55],   // Public school
  '15B': [0.22, 0.80, 0.72],   // Stevens / university
  '15C': [0.30, 0.72, 0.46],   // Civic / public
  '15D': [0.76, 0.54, 0.88],   // Religious / charitable
  default: [0.68, 0.72, 0.78],
};

function eraColor(yr) {
  if (!yr) return [0.46, 0.50, 0.58];
  if (yr < 1900) return [0.78, 0.34, 0.25];      // Pre-1900 Victorian brick/brownstone
  if (yr < 1925) return [0.90, 0.55, 0.26];      // Early 20th c.
  if (yr < 1960) return [0.92, 0.78, 0.32];      // Mid-century
  if (yr < 1995) return [0.38, 0.78, 0.62];      // Late 20th c.
  if (yr < 2014) return [0.28, 0.72, 0.94];      // 1995–2013 waterfront boom
  return [0.72, 0.48, 0.98];                     // 2014+ modern development
}

function auditColor(b) {
  if (b.dc) return [0.96, 0.62, 0.12];           // Post-2014 date conflict (needs height review)
  if (b.fp_src === 'lidar_2026_detected' || b.fp_src === 'overture_2026') return [0.88, 0.35, 0.92];
  if (b.h_src === 'overture_2026') return [0.16, 0.80, 0.88]; // 2026 Overture upgraded height
  if (b.h_src === 'lidar_2026' || b.h_src === 'lidar_2014_ql2') return [0.22, 0.78, 0.48];
  if (b.h_src === 'osm_height') return [0.24, 0.72, 0.95];
  if (b.h_src === 'units_inferred') return [0.65, 0.55, 0.96];
  return [0.92, 0.32, 0.32];                     // Estimated default fallback
}

function escHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function signedArea2D(ring) {
  let a = 0;
  const n = ring.length >> 1;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    a += ring[i * 2] * ring[j * 2 + 1] - ring[j * 2] * ring[i * 2 + 1];
  }
  return a * 0.5;
}

function createTextSprite(text, color = '#e2e8f0') {
  const canvas = document.createElement('canvas');
  canvas.width = 440;
  canvas.height = 56;
  const ctx = canvas.getContext('2d');
  ctx.font = '700 20px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const w = Math.min(424, ctx.measureText(text).width + 26);
  ctx.fillStyle = 'rgba(9, 14, 28, 0.80)';
  ctx.beginPath();
  ctx.roundRect((440 - w) / 2, 10, w, 36, 10);
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.38)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.fillText(text, 220, 29);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, sizeAttenuation: false });
  const sp = new THREE.Sprite(mat);
  sp.scale.set(0.175, 0.023, 1);
  sp.renderOrder = 10;
  return sp;
}

export class HobokenViewer3D {
  constructor(container, data, callbacks) {
    this.container = container;
    this.data = data;
    this.callbacks = callbacks;
    this.styleMode = 'aerial';
    this.xrayEnabled = false;
    this.groundOpacity = 1.0;
    this.surgeFt = 0.0;
    this.duskMode = false;
    this.skyDate = '2026-06-21';
    this.skyHour = 14.5;
    this.shadowsEnabled = true;
    this.shadowStudy = null;
    this.rideVehicleId = null;
    this.verticalScale = 1.0;
    this.selectedBuildingIdx = -1;
    this.animTarget = null;
    this.pointerDownPos = null;
    this.active = true;
    this.rafId = null;
    this.lastFrameMs = performance.now();
    this.settleFrames = 4;
    this.touchOrbitMode = false;
    this.touchVel = { panX: 0, panZ: 0, theta: 0, phi: 0 };
    this.compassSvg = document.querySelector('#btn-compass svg');

    this._initRenderer();
    this._initLights();
    this._buildTerrain();
    this._buildWaterPlane();
    this._buildBuildings();
    this._buildStreetsAndLabels();
    this._buildTrees();
    this._buildStreetlights();
    this._buildSubsurface();
    this._buildTransit();
    this._buildCivicOverlays();
    this._setupInteraction();

    this.setStyle('aerial');
    this.setSkyTime(this.skyDate, this.skyHour);
    this.flyToLandmark(this.data.landmarks[0], true);
    this.requestRender(6);
  }

  _initRenderer() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#c8dff5');
    this.scene.fog = new THREE.FogExp2('#c8dff5', 0.000048);

    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;

    this.camera = new THREE.PerspectiveCamera(46, w / h, 15, 38000);
    this.camera.position.set(2400, 2600, 3400);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    const isCoarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isCoarse ? 1.75 : 2));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.container.appendChild(this.renderer.domElement);

    const dom = this.renderer.domElement;

    // Intercept touch pointer events in capture phase BEFORE MapControls sees them!
    // Three.js MapControls uses broken midpoint-drag for TOUCH.DOLLY_ROTATE instead of
    // true two-finger twist + parallel tilt. Desktop mouse/wheel stays on MapControls;
    // mobile touch uses our dedicated Apple Maps / MapLibre-grade touch controller.
    const blockTouchPointer = (e) => {
      if (e.pointerType === 'touch') e.stopImmediatePropagation();
    };
    dom.addEventListener('pointerdown', blockTouchPointer, true);
    dom.addEventListener('pointermove', blockTouchPointer, true);
    dom.addEventListener('pointerup', blockTouchPointer, true);
    dom.addEventListener('pointercancel', blockTouchPointer, true);

    this.controls = new MapControls(this.camera, dom);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.14;
    this.controls.minPolarAngle = 0.08;
    this.controls.maxPolarAngle = 1.44;
    this.controls.minDistance = 120;
    this.controls.maxDistance = 14000;
    this.controls.touches = { ONE: null, TWO: null };
    this.inRenderLoop = false;
    this.controls.addEventListener('change', () => {
      if (!this.inRenderLoop) this.requestRender(1);
    });
    this.controls.addEventListener('start', () => this.requestRender(20));
    this.controls.addEventListener('end', () => this.requestRender(15));
    dom.addEventListener('wheel', () => this.requestRender(18), { passive: true });
    dom.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'touch' && e.buttons > 0) this.requestRender(12);
    });

    this._setupMobileTouch(dom);

    // Master world group scaled vertically by verticalScale
    this.worldGroup = new THREE.Group();
    this.scene.add(this.worldGroup);

    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    if (!this.container.clientWidth || !this.container.clientHeight) return;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.requestRender(2);
  }

  _initLights() {
    this.hemiLight = new THREE.HemisphereLight('#e6f2ff', '#475569', 0.95);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#fff8eb', 1.45);
    this.sunLight.position.set(3200, 4800, 2400);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 200;
    this.sunLight.shadow.camera.far = 12000;
    const sExt = 1750;
    this.sunLight.shadow.camera.left = -sExt;
    this.sunLight.shadow.camera.right = sExt;
    this.sunLight.shadow.camera.top = sExt;
    this.sunLight.shadow.camera.bottom = -sExt;
    this.sunLight.shadow.bias = -0.0008;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.fillLight = new THREE.DirectionalLight('#93c5fd', 0.45);
    this.fillLight.position.set(-2800, 1800, -2400);
    this.scene.add(this.fillLight);

    // Astronomical Sun, phased Moon & star field dome
    this.skyRig = createSkyRig(9600);
    this.scene.add(this.skyRig.group);
  }

  _buildTerrain() {
    const t = this.data.terrain;
    const width = t.max_x - t.min_x;
    const height = t.max_y - t.min_y;
    const geo = new THREE.PlaneGeometry(width, height, t.cols - 1, t.rows - 1);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const zArr = t.z_tenths_ft;

    for (let i = 0; i < pos.count; i++) {
      const zft = (zArr[i] || 0) * 0.1;
      pos.setY(i, zft);

      // Elevation-coded civic terrain colors (used in CAD / X-Ray modes)
      let r, g, b;
      if (zft <= 0.8) {
        // Hudson River / tidal edge
        r = 0.09; g = 0.22; b = 0.34;
      } else if (zft < 7.5) {
        // Low-lying western flood bowl (vulnerable!)
        const k = (zft - 0.8) / 6.7;
        r = 0.24 + k * 0.14; g = 0.34 + k * 0.12; b = 0.40 + k * 0.08;
      } else if (zft < 25) {
        const k = (zft - 7.5) / 17.5;
        r = 0.38 + k * 0.14; g = 0.46 + k * 0.10; b = 0.48 + k * 0.06;
      } else {
        // Castle Point & Palisades bluff!
        const k = Math.min(1, (zft - 25) / 75);
        r = 0.52 + k * 0.20; g = 0.56 + k * 0.16; b = 0.54 + k * 0.06;
      }
      colors[i * 3] = r;
      colors[i * 3 + 1] = g;
      colors[i * 3 + 2] = b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    // Load 2025 NJOGIS aerial mosaic texture (exact pixel-to-terrain alignment!)
    const loader = new THREE.TextureLoader();
    this.aerialTex = loader.load('../data/aerial-2025.jpg', () => {
      if (this.terrainMat) this.terrainMat.needsUpdate = true;
      this.requestRender(2);
    });
    this.aerialTex.colorSpace = THREE.SRGBColorSpace;
    this.aerialTex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());

    this.terrainMat = new THREE.MeshStandardMaterial({
      map: this.aerialTex,
      roughness: 0.94,
      metalness: 0.02,
      transparent: true,
      opacity: 1.0,
      side: THREE.DoubleSide,
    });

    this.terrainMesh = new THREE.Mesh(geo, this.terrainMat);
    this.terrainMesh.receiveShadow = true;
    const centerX = (t.min_x + t.max_x) * 0.5;
    const centerZ = -(t.min_y + t.max_y) * 0.5;
    this.terrainMesh.position.set(centerX, 0, centerZ);
    this.worldGroup.add(this.terrainMesh);
  }

  _buildWaterPlane() {
    const t = this.data.terrain;
    const w = (t.max_x - t.min_x) * 1.15;
    const h = (t.max_y - t.min_y) * 1.15;
    const geo = new THREE.PlaneGeometry(w, h, 1, 1);
    geo.rotateX(-Math.PI / 2);

    this.waterMat = new THREE.MeshStandardMaterial({
      color: '#0284c7',
      emissive: '#075985',
      emissiveIntensity: 0.30,
      roughness: 0.62,
      metalness: 0.05,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.waterMesh = new THREE.Mesh(geo, this.waterMat);
    this.waterMesh.position.set((t.min_x + t.max_x) * 0.5, 0.3, -(t.min_y + t.max_y) * 0.5);
    this.waterMesh.renderOrder = 4;
    this.worldGroup.add(this.waterMesh);
  }

  _buildBuildings() {
    const buildings = this.data.buildings.buildings;
    const wallPos = [];
    const wallNorm = [];
    const wallTriToBldg = [];
    const wallRanges = [];

    const roofPos = [];
    const roofNorm = [];
    const roofTriToBldg = [];
    const roofRanges = [];

    const addQuad = (arrPos, arrNorm, triMap, bIdx, x0, y0, z0, x1, y1, z1, nx, ny, nz) => {
      // Quad from base y0 to top y1 along edge (x0,z0)->(x1,z1)
      arrPos.push(
        x0, y0, z0, x1, y0, z1, x1, y1, z1,
        x0, y0, z0, x1, y1, z1, x0, y1, z0
      );
      for (let k = 0; k < 6; k++) arrNorm.push(nx, ny, nz);
      triMap.push(bIdx, bIdx);
    };

    for (let bIdx = 0; bIdx < buildings.length; bIdx++) {
      const b = buildings[bIdx];
      let ring = b.r;
      if (!ring || ring.length < 6 || isHeroLandmark(b)) {
        wallRanges.push([wallPos.length / 3, wallPos.length / 3]);
        roofRanges.push([roofPos.length / 3, roofPos.length / 3]);
        continue;
      }

      // Ensure CCW in data (x, y) so outward normals are consistent
      const nPts = ring.length >> 1;
      const pts2d = [];
      if (signedArea2D(ring) < 0) {
        for (let i = nPts - 1; i >= 0; i--) pts2d.push(new THREE.Vector2(ring[i * 2], ring[i * 2 + 1]));
      } else {
        for (let i = 0; i < nPts; i++) pts2d.push(new THREE.Vector2(ring[i * 2], ring[i * 2 + 1]));
      }

      const wStart = wallPos.length / 3;
      const rStart = roofPos.length / 3;

      const baseY = b.gz - 4.0; // Anchor slightly below sloped terrain
      const roofY = b.gz + b.h;
      const peakY = b.gz + Math.max(b.h, b.ph || b.h);

      // Extrude walls
      for (let i = 0; i < pts2d.length; i++) {
        const p0 = pts2d[i];
        const p1 = pts2d[(i + 1) % pts2d.length];
        const dx = p1.x - p0.x;
        const dy = p1.y - p0.y;
        const len = Math.hypot(dx, dy);
        if (len < 0.05) continue;
        // Outward normal for CCW polygon in (x, y): (dy, -dx) -> in Three.js (X, Z=-y): (dy, 0, dx)
        const nx = dy / len;
        const nz = dx / len;
        addQuad(wallPos, wallNorm, wallTriToBldg, bIdx, p0.x, baseY, -p0.y, p1.x, roofY, -p1.y, nx, 0, nz);
      }

      // Roof geometry: pitched hip/apex vs flat vs stepped penthouse
      if (b.rf === 'pitched' && b.h <= 65 && pts2d.length <= 16) {
        const apexY = Math.min(peakY, roofY + 7.5);
        const cx = b.cx;
        const cz = -b.cy;
        for (let i = 0; i < pts2d.length; i++) {
          const p0 = pts2d[i];
          const p1 = pts2d[(i + 1) % pts2d.length];
          const ax = p0.x, ay = roofY, az = -p0.y;
          const bx = p1.x, by = roofY, bz = -p1.y;
          // Ensure CCW front-facing winding from above (+Y normal) so DoubleSide never negates normals!
          const ux = bx - ax, uy = by - ay, uz = bz - az;
          const vx = cx - ax, vy = apexY - ay, vz = cz - az;
          let nx = uy * vz - uz * vy;
          let ny = uz * vx - ux * vz;
          let nz = ux * vy - uy * vx;
          if (ny < 0) {
            nx = -nx; ny = -ny; nz = -nz;
            const nl = Math.hypot(nx, ny, nz) || 1;
            roofPos.push(ax, ay, az, cx, apexY, cz, bx, by, bz);
            for (let k = 0; k < 3; k++) roofNorm.push(nx / nl, ny / nl, nz / nl);
          } else {
            const nl = Math.hypot(nx, ny, nz) || 1;
            roofPos.push(ax, ay, az, bx, by, bz, cx, apexY, cz);
            for (let k = 0; k < 3; k++) roofNorm.push(nx / nl, ny / nl, nz / nl);
          }
          roofTriToBldg.push(bIdx);
        }
      } else {
        // Helper to push a horizontal roof triangle with guaranteed +Y (front-facing from above) winding
        const pushFlatTri = (a, b2, c, yLevel) => {
          const ax = a.x, az = -a.y;
          const bx = b2.x, bz = -b2.y;
          const cx = c.x, cz = -c.y;
          // Cross product Y component of (B-A) x (C-A) = (bz-az)*(cx-ax) - (bx-ax)*(cz-az)
          const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
          if (ny >= 0) {
            roofPos.push(ax, yLevel, az, bx, yLevel, bz, cx, yLevel, cz);
          } else {
            roofPos.push(ax, yLevel, az, cx, yLevel, cz, bx, yLevel, bz);
          }
          roofNorm.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
          roofTriToBldg.push(bIdx);
        };

        // Flat triangulated roof cap
        const tris = THREE.ShapeUtils.triangulateShape(pts2d, []);
        for (let t = 0; t < tris.length; t++) {
          const [i0, i1, i2] = tris[t];
          pushFlatTri(pts2d[i0], pts2d[i1], pts2d[i2], roofY);
        }

        // Stepped mechanical penthouse / upper setback if LiDAR peak exceeds main roof by >= 8 ft
        if (b.rf === 'stepped' && peakY - roofY >= 8.0 && pts2d.length <= 24) {
          const s = 0.58;
          const subPts = pts2d.map((p) => new THREE.Vector2(b.cx + (p.x - b.cx) * s, b.cy + (p.y - b.cy) * s));
          for (let i = 0; i < subPts.length; i++) {
            const p0 = subPts[i];
            const p1 = subPts[(i + 1) % subPts.length];
            const dx = p1.x - p0.x;
            const dy = p1.y - p0.y;
            const len = Math.hypot(dx, dy);
            if (len < 0.05) continue;
            addQuad(wallPos, wallNorm, wallTriToBldg, bIdx, p0.x, roofY, -p0.y, p1.x, peakY, -p1.y, dy / len, 0, dx / len);
          }
          const pTris = THREE.ShapeUtils.triangulateShape(subPts, []);
          for (let t = 0; t < pTris.length; t++) {
            const [i0, i1, i2] = pTris[t];
            pushFlatTri(subPts[i0], subPts[i1], subPts[i2], peakY);
          }
        }
      }

      wallRanges.push([wStart, wallPos.length / 3]);
      roofRanges.push([rStart, roofPos.length / 3]);
    }

    // Create merged Walls mesh
    const wallGeo = new THREE.BufferGeometry();
    wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
    wallGeo.setAttribute('normal', new THREE.Float32BufferAttribute(wallNorm, 3));
    wallGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(wallPos.length), 3));
    this.wallMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.82,
      metalness: 0.06,
      transparent: false,
      opacity: 1.0,
      side: THREE.DoubleSide,
    });
    this.wallsMesh = new THREE.Mesh(wallGeo, this.wallMat);
    this.wallsMesh.castShadow = true;
    this.wallsMesh.receiveShadow = true;
    this.wallsMesh.userData = { kind: 'building', triMap: new Int32Array(wallTriToBldg) };
    this.wallRanges = wallRanges;
    this.worldGroup.add(this.wallsMesh);

    // Create merged Roofs mesh
    const roofGeo = new THREE.BufferGeometry();
    roofGeo.setAttribute('position', new THREE.Float32BufferAttribute(roofPos, 3));
    roofGeo.setAttribute('normal', new THREE.Float32BufferAttribute(roofNorm, 3));
    roofGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(roofPos.length), 3));
    this.roofMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.04,
      transparent: false,
      opacity: 1.0,
      side: THREE.DoubleSide,
    });
    this.roofsMesh = new THREE.Mesh(roofGeo, this.roofMat);
    this.roofsMesh.castShadow = true;
    this.roofsMesh.receiveShadow = true;
    this.roofsMesh.userData = { kind: 'building', triMap: new Int32Array(roofTriToBldg) };
    this.roofRanges = roofRanges;
    this.worldGroup.add(this.roofsMesh);

    // Bespoke Illustrated 3D Hero Landmarks (anchored to measured GIS/LiDAR footprints)
    this.heroLandmarks = buildHeroLandmarks(buildings, { dusk: this.duskMode });
    this.worldGroup.add(this.heroLandmarks.group);

    // Selection highlight, Hypothetical Shadow Study & Tree Beacon groups
    this.selectionGroup = new THREE.Group();
    this.shadowStudyGroup = new THREE.Group();
    this.beaconGroup = new THREE.Group();
    this.worldGroup.add(this.selectionGroup, this.shadowStudyGroup, this.beaconGroup);
  }

  _buildStreetsAndLabels() {
    const st = this.data.streets;
    // Crisp city boundary ribbon
    const bPts = [];
    for (const poly of st.boundary || []) {
      for (let i = 0; i < poly.length - 1; i++) {
        bPts.push(poly[i][0], 3.0, -poly[i][1], poly[i + 1][0], 3.0, -poly[i + 1][1]);
      }
    }
    if (bPts.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(bPts, 3));
      this.boundaryLine = new THREE.LineSegments(
        g,
        new THREE.LineBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.5 })
      );
      this.worldGroup.add(this.boundaryLine);
    }

    // Subtle CAD street centerline grid (visible especially in CAD/X-Ray modes)
    const sPts = [];
    for (const s of st.streets || []) {
      for (let i = 0; i < s.pts.length - 1; i++) {
        const a = s.pts[i], b = s.pts[i + 1];
        sPts.push(a[0], a[2] + 0.6, -a[1], b[0], b[2] + 0.6, -b[1]);
      }
    }
    if (sPts.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(sPts, 3));
      this.streetLines = new THREE.LineSegments(
        g,
        new THREE.LineBasicMaterial({ color: '#94a3b8', transparent: true, opacity: 0.28 })
      );
      this.worldGroup.add(this.streetLines);
    }

    // Major street & waterfront labels
    this.labelsGroup = new THREE.Group();
    const majorNames = new Set([
      'Washington St', 'Sinatra Dr', 'Observer Hwy', 'Willow Ave', 'Clinton St',
      'Park Ave', 'Bloomfield St', 'Hudson St', 'Monroe St', 'Madison St',
      'Jackson St', '1st St', '4th St', '8th St', '11th St', '14th St', 'Newark St',
    ]);
    for (const lb of st.labels || []) {
      if (!majorNames.has(lb.name)) continue;
      const sp = createTextSprite(lb.name);
      sp.position.set(lb.x, lb.z + 95, -lb.y);
      this.labelsGroup.add(sp);
    }
    // Also add 3 key geographic markers (Castle Point, Hoboken Terminal, NW Resiliency Park)
    for (const [txt, lmId, col] of [
      ['Castle Point (100′)', 'castlepoint', '#fcd34d'],
      ['Hoboken Terminal', 'terminal', '#38bdf8'],
      ['NW Resiliency Park', 'nw_park', '#4ade80'],
    ]) {
      const lm = this.data.landmarks.find((l) => l.id === lmId);
      if (lm) {
        const sp = createTextSprite(txt, col);
        sp.scale.set(0.21, 0.028, 1);
        sp.position.set(lm.x, lm.gz + 140, -lm.y);
        this.labelsGroup.add(sp);
      }
    }
    this.worldGroup.add(this.labelsGroup);
  }

  _buildTrees() {
    const trees = this.data.trees.trees || [];
    if (!trees.length) return;
    this.treesGroup = new THREE.Group();

    const trunkGeo = new THREE.CylinderGeometry(0.65, 1.0, 1.0, 5);
    trunkGeo.translate(0, 0.5, 0);
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#5c4033', roughness: 0.95 });
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, trees.length);

    const crownGeo = new THREE.IcosahedronGeometry(0.5, 0);
    const crownMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.85 });
    const crowns = new THREE.InstancedMesh(crownGeo, crownMat, trees.length);

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    for (let i = 0; i < trees.length; i++) {
      const [x, y, gz, h, cw, sp] = trees[i];
      const trunkH = Math.max(5, h * 0.38);
      dummy.position.set(x, gz - 0.5, -y);
      dummy.scale.set(1, trunkH, 1);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);

      const crownH = Math.max(8, h * 0.68);
      const crownR = Math.max(7, cw);
      dummy.position.set(x, gz + trunkH + crownH * 0.35, -y);
      dummy.scale.set(crownR, crownH, crownR);
      dummy.updateMatrix();
      crowns.setMatrixAt(i, dummy.matrix);

      // Subtle natural foliage shade variation
      const hash = ((i * 2654435761) >>> 0) % 100 / 100;
      const isEvergreen = /pine|spruce|cedar|holly/i.test(sp || '');
      color.setHSL(isEvergreen ? 0.38 : 0.28 + hash * 0.08, 0.42 + hash * 0.14, 0.28 + hash * 0.14);
      crowns.setColorAt(i, color);
    }
    trunks.instanceMatrix.needsUpdate = true;
    crowns.instanceMatrix.needsUpdate = true;
    crowns.instanceColor.needsUpdate = true;
    this.treesGroup.add(trunks, crowns);
    this.worldGroup.add(this.treesGroup);
  }

  _buildStreetlights() {
    const lights = this.data.lights.lights || [];
    if (!lights.length) return;
    this.lightsGroup = new THREE.Group();

    const poleGeo = new THREE.CylinderGeometry(0.35, 0.55, 18, 5);
    poleGeo.translate(0, 9, 0);
    const poleMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.6, metalness: 0.5 });
    const poles = new THREE.InstancedMesh(poleGeo, poleMat, lights.length);

    const bulbGeo = new THREE.SphereGeometry(2.2, 6, 6);
    this.bulbMat = new THREE.MeshBasicMaterial({ color: '#fde68a' });
    const bulbs = new THREE.InstancedMesh(bulbGeo, this.bulbMat, lights.length);

    const dummy = new THREE.Object3D();
    for (let i = 0; i < lights.length; i++) {
      const [x, y, gz] = lights[i];
      dummy.position.set(x, gz, -y);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poles.setMatrixAt(i, dummy.matrix);

      dummy.position.set(x, gz + 18.5, -y);
      dummy.updateMatrix();
      bulbs.setMatrixAt(i, dummy.matrix);
    }
    poles.instanceMatrix.needsUpdate = true;
    bulbs.instanceMatrix.needsUpdate = true;
    this.lightsGroup.add(poles, bulbs);
    this.lightsGroup.visible = false; // Enabled automatically in Dusk Glow or via toggle
    this.worldGroup.add(this.lightsGroup);
  }

  _buildSubsurface() {
    const sub = this.data.subsurface;

    // 1. NHSA Sewer pipes + Outfalls (colored by trunk diameter & historic era, pickable!)
    this.sewersGroup = new THREE.Group();
    const segPos = [];
    const segCol = [];
    const segToSewer = [];

    for (let sIdx = 0; sIdx < (sub.sewers || []).length; sIdx++) {
      const s = sub.sewers[sIdx];
      const diam = s.diam_in || 18;
      let col;
      if (diam >= 36) col = [0.98, 0.45, 0.09];          // Major trunk / brick interceptor (orange)
      else if (/1916|18\d\d|190\d/i.test(s.era || '') || s.mat === 'BR') col = [0.98, 0.75, 0.14]; // Pre-1916 historic masonry (gold)
      else col = [0.08, 0.78, 0.68];                      // Standard combined/sanitary (teal)

      for (let i = 0; i < s.pts.length - 1; i++) {
        const a = s.pts[i], b = s.pts[i + 1];
        segPos.push(a[0], a[2], -a[1], b[0], b[2], -b[1]);
        segCol.push(col[0], col[1], col[2], col[0], col[1], col[2]);
        segToSewer.push(sIdx);
      }
    }

    if (segPos.length) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(segPos, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(segCol, 3));
      this.sewerLinesMesh = new THREE.LineSegments(
        geo,
        new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.95 })
      );
      this.sewerLinesMesh.userData = { kind: 'sewer', segMap: new Int32Array(segToSewer) };
      this.sewersGroup.add(this.sewerLinesMesh);
    }

    // Outfall pipes (electric sky blue)
    const outPos = [];
    for (const o of sub.outfalls || []) {
      for (let i = 0; i < o.pts.length - 1; i++) {
        const a = o.pts[i], b = o.pts[i + 1];
        outPos.push(a[0], a[2], -a[1], b[0], b[2], -b[1]);
      }
    }
    if (outPos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(outPos, 3));
      this.sewersGroup.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#38bdf8' })));
    }
    this.worldGroup.add(this.sewersGroup);

    // 2. Catch Basins (742 inlets) & Pump Stations (8+ pumps)
    this.inletsGroup = new THREE.Group();
    const inlets = sub.inlets || [];
    if (inlets.length) {
      const iGeo = new THREE.CylinderGeometry(2.2, 2.2, 10, 6);
      const iMat = new THREE.MeshBasicMaterial({ color: '#22d3ee' });
      const iMesh = new THREE.InstancedMesh(iGeo, iMat, inlets.length);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < inlets.length; i++) {
        const pt = inlets[i];
        dummy.position.set(pt.x, pt.gz - 4, -pt.y);
        dummy.updateMatrix();
        iMesh.setMatrixAt(i, dummy.matrix);
      }
      iMesh.instanceMatrix.needsUpdate = true;
      this.inletsGroup.add(iMesh);
    }

    for (const ps of sub.pumps || []) {
      const pGeo = new THREE.CylinderGeometry(14, 18, 48, 12);
      const pMat = new THREE.MeshStandardMaterial({ color: '#ef4444', emissive: '#dc2626', emissiveIntensity: 0.7 });
      const mesh = new THREE.Mesh(pGeo, pMat);
      mesh.position.set(ps.x, ps.gz + 16, -ps.y);
      this.inletsGroup.add(mesh);

      const sp = createTextSprite(ps.name, '#fca5a5');
      sp.scale.set(0.19, 0.025, 1);
      sp.position.set(ps.x, ps.gz + 62, -ps.y);
      this.inletsGroup.add(sp);
    }
    this.inletsGroup.visible = false;
    this.worldGroup.add(this.inletsGroup);

    // 3. Rainfall Flooding Hotspots (33 flood-prone street corridors)
    this.hotspotsGroup = new THREE.Group();
    const hsPos = [];
    for (const h of sub.flood_hotspots || []) {
      for (let i = 0; i < h.pts.length - 1; i++) {
        const a = h.pts[i], b = h.pts[i + 1];
        hsPos.push(a[0], a[2] + 3.0, -a[1], b[0], b[2] + 3.0, -b[1]);
      }
    }
    if (hsPos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(hsPos, 3));
      this.hotspotsGroup.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#f43f5e' })));
    }
    this.hotspotsGroup.visible = false;
    this.worldGroup.add(this.hotspotsGroup);

    // 4. Stormwater ROW Green/Gray Tanks (64)
    this.tanksGroup = new THREE.Group();
    const tanks = sub.tanks || [];
    if (tanks.length) {
      const tGeo = new THREE.BoxGeometry(10, 8, 10);
      const tMat = new THREE.MeshStandardMaterial({ color: '#10b981', emissive: '#059669', emissiveIntensity: 0.55 });
      const tMesh = new THREE.InstancedMesh(tGeo, tMat, tanks.length);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < tanks.length; i++) {
        const tk = tanks[i];
        dummy.position.set(tk.x, tk.gz - 2, -tk.y);
        dummy.updateMatrix();
        tMesh.setMatrixAt(i, dummy.matrix);
      }
      tMesh.instanceMatrix.needsUpdate = true;
      this.tanksGroup.add(tMesh);
    }
    this.tanksGroup.visible = false;
    this.worldGroup.add(this.tanksGroup);

    // 5. Phase 4 Water Main Renewal Corridors (24 bright cobalt tubes at -5.5 ft below grade!)
    this.waterMainsGroup = new THREE.Group();
    const wmMat = new THREE.MeshStandardMaterial({ color: '#0ea5e9', emissive: '#0284c7', emissiveIntensity: 0.85, roughness: 0.3 });
    for (const wm of sub.water_mains || []) {
      const pts3 = (wm.pts || []).map((p) => new THREE.Vector3(p[0], p[2], -p[1]));
      if (pts3.length < 2) continue;
      const tGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts3), Math.max(8, pts3.length * 3), 2.8, 6, false);
      const mesh = new THREE.Mesh(tGeo, wmMat);
      mesh.renderOrder = 7;
      this.waterMainsGroup.add(mesh);
    }
    this.waterMainsGroup.visible = false;
    this.worldGroup.add(this.waterMainsGroup);
  }

  _buildTransit() {
    const tr = this.data.transit;
    const makeLineGroup = (lines, color, widthY = 0) => {
      const grp = new THREE.Group();
      const pos = [];
      for (const l of lines || []) {
        for (let i = 0; i < l.pts.length - 1; i++) {
          const a = l.pts[i], b = l.pts[i + 1];
          pos.push(a[0], a[2] + widthY, -a[1], b[0], b[2] + widthY, -b[1]);
        }
      }
      if (pos.length) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        grp.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color })));
      }
      return grp;
    };

    const addStationBeacons = (grp, stations, color, labelColor, kind) => {
      for (const st of stations || []) {
        const geo = new THREE.CylinderGeometry(8, 12, 42, 8);
        const mat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.55 });
        const m = new THREE.Mesh(geo, mat);
        m.position.set(st.x, st.z + 21, -st.y);
        m.userData = { kind: 'station', station: st, stationKind: kind };
        grp.add(m);
        this.pickableStations.push(m);

        const sp = createTextSprite(st.name, labelColor);
        sp.scale.set(0.185, 0.024, 1);
        sp.position.set(st.x, st.z + 64, -st.y);
        grp.add(sp);
      }
    };

    this.pickableStations = [];

    // HBLR Light Rail (cyan)
    this.hblrGroup = makeLineGroup(tr.hblr_lines, '#06b6d4', 3.5);
    addStationBeacons(this.hblrGroup, tr.hblr_stations, '#06b6d4', '#67e8f9', 'HBLR LIGHT RAIL');
    this.worldGroup.add(this.hblrGroup);

    // NJT Commuter Rail + Ferries (amber)
    this.railGroup = makeLineGroup(tr.rail_lines, '#f59e0b', 3.0);
    addStationBeacons(this.railGroup, tr.rail_stations, '#f59e0b', '#fde68a', 'NJT COMMUTER RAIL');
    addStationBeacons(this.railGroup, tr.ferries, '#38bdf8', '#bae6fd', 'NY WATERWAY FERRY');
    this.worldGroup.add(this.railGroup);

    // PATH Underground Tunnels (-26 ft NAVD88! Deep glowing blue tubes)
    this.pathGroup = new THREE.Group();
    for (const l of tr.path_lines || []) {
      if (l.pts.length < 2) continue;
      const curvePts = l.pts.map((p) => new THREE.Vector3(p[0], p[2], -p[1]));
      const curve = new THREE.CatmullRomCurve3(curvePts);
      const tubeGeo = new THREE.TubeGeometry(curve, Math.max(12, curvePts.length * 4), 8.5, 8, false);
      const tubeMat = new THREE.MeshStandardMaterial({
        color: '#2563eb',
        emissive: '#3b82f6',
        emissiveIntensity: 0.75,
        roughness: 0.35,
      });
      this.pathGroup.add(new THREE.Mesh(tubeGeo, tubeMat));
    }
    addStationBeacons(this.pathGroup, tr.path_stations, '#3b82f6', '#93c5fd', 'PATH UNDERGROUND');
    this.worldGroup.add(this.pathGroup);

    // NJT Buses (purple)
    this.busGroup = makeLineGroup(tr.bus_lines, '#a855f7', 2.5);
    if ((tr.bus_stops || []).length) {
      const bGeo = new THREE.SphereGeometry(4, 6, 6);
      const bMat = new THREE.MeshBasicMaterial({ color: '#c084fc' });
      const bm = new THREE.InstancedMesh(bGeo, bMat, tr.bus_stops.length);
      const dummy = new THREE.Object3D();
      tr.bus_stops.forEach((s, i) => {
        dummy.position.set(s.x, s.z + 6, -s.y);
        dummy.updateMatrix();
        bm.setMatrixAt(i, dummy.matrix);
      });
      bm.instanceMatrix.needsUpdate = true;
      this.busGroup.add(bm);
    }
    this.busGroup.visible = false;
    this.worldGroup.add(this.busGroup);

    // Hoboken Hop (magenta)
    this.hopGroup = makeLineGroup(tr.hop_routes, '#ec4899', 4.0);
    this.hopGroup.visible = false;
    this.worldGroup.add(this.hopGroup);

    // Citi Bike & Bike Lanes (emerald)
    this.bikesGroup = makeLineGroup(
      [...(this.data.streets.bike_lanes || []), ...(this.data.streets.protected_bike || [])],
      '#22c55e',
      2.5
    );
    this.citiBikeMeshes = new Map();
    for (const cb of tr.citibike || []) {
      const geo = new THREE.ConeGeometry(7, 22, 6);
      const mat = new THREE.MeshStandardMaterial({ color: '#22c55e', emissive: '#16a34a', emissiveIntensity: 0.5 });
      const m = new THREE.Mesh(geo, mat);
      m.position.set(cb.x, cb.z + 14, -cb.y);
      m.rotation.x = Math.PI;
      m.userData = { kind: 'station', station: cb, stationKind: 'CITI BIKE DOCK' };
      this.bikesGroup.add(m);
      this.pickableStations.push(m);
      this.citiBikeMeshes.set(cb.name, m);
    }
    this.bikesGroup.visible = false;
    this.worldGroup.add(this.bikesGroup);

    // Phase 3: Living Transit & Waterfront Simulation (HBLR, underground PATH, NJT Rail, Bus 126, Hop & Ferries!)
    this.transitSim = new TransitSimulator(tr, { scale: 1.35, dusk: false, isStreetWalk: false });
    this.worldGroup.add(this.transitSim.root);
  }

  _buildCivicOverlays() {
    const civic = this.data.civic;
    this.parkingGroup = new THREE.Group();
    if (civic) {
      // 1. ParkMobile 468 Metered Curb Segments (warm amber curb ribbons)
      const pmPos = [];
      for (const z of civic.parking_zones || []) {
        const pts = z.pts || [];
        for (let i = 0; i < pts.length - 1; i++) {
          pmPos.push(pts[i][0], pts[i][2] + 1.5, -pts[i][1], pts[i + 1][0], pts[i + 1][2] + 1.5, -pts[i + 1][1]);
        }
      }
      if (pmPos.length) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pmPos, 3));
        this.parkingGroup.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#f59e0b' })));
      }
      // 2. Vision Zero 176 Daylighted Corners (emerald bollards)
      const dl = civic.daylighting || [];
      if (dl.length) {
        const dGeo = new THREE.CylinderGeometry(3.2, 4.2, 16, 6);
        const dMat = new THREE.MeshStandardMaterial({ color: '#10b981', emissive: '#059669', emissiveIntensity: 0.65 });
        const dMesh = new THREE.InstancedMesh(dGeo, dMat, dl.length);
        const dummy = new THREE.Object3D();
        dl.forEach((p, i) => {
          dummy.position.set(p.x, p.gz + 8, -p.y);
          dummy.updateMatrix();
          dMesh.setMatrixAt(i, dummy.matrix);
        });
        dMesh.instanceMatrix.needsUpdate = true;
        this.parkingGroup.add(dMesh);
      }
      // 3. City EV Chargers (electric sky beacons)
      for (const ev of civic.ev_chargers || []) {
        const m = new THREE.Mesh(
          new THREE.OctahedronGeometry(11, 0),
          new THREE.MeshStandardMaterial({ color: '#38bdf8', emissive: '#0284c7', emissiveIntensity: 0.75 })
        );
        m.position.set(ev.x, ev.gz + 24, -ev.y);
        this.parkingGroup.add(m);
      }
    }
    this.parkingGroup.visible = false;
    this.worldGroup.add(this.parkingGroup);
  }

  updateCitiBikeLive(liveMap) {
    if (!this.citiBikeMeshes || !liveMap) return;
    for (const [name, live] of liveMap.entries()) {
      const m = this.citiBikeMeshes.get(name);
      if (!m) continue;
      const hex = live.bikes === 0 ? '#ef4444' : (live.bikes <= 3 ? '#f59e0b' : '#22c55e');
      m.material.color.set(hex);
      m.material.emissive.set(hex);
    }
    this.requestRender(2);
  }

  setSkyTime(dateStr, hourLocal) {
    this.skyDate = dateStr;
    this.skyHour = hourLocal;
    this.currentSky = computeHobokenSky(dateStr, hourLocal);
    this._updateAtmosphere();
    this.requestRender(3);
    return this.currentSky;
  }

  setShadows(enabled) {
    this.shadowsEnabled = enabled;
    this.sunLight.castShadow = enabled;
    this.heroLandmarks?.setShadows(enabled);
    this.requestRender(2);
  }

  startShadowStudy(b, hypHeightFt) {
    this.shadowStudy = { b, hypHeightFt: Math.max(10, hypHeightFt) };
    if (!this.shadowsEnabled) this.setShadows(true);
    this._rebuildShadowStudyMesh();
  }

  updateShadowStudyHeight(hypHeightFt) {
    if (!this.shadowStudy) return;
    this.shadowStudy.hypHeightFt = Math.max(10, hypHeightFt);
    this._rebuildShadowStudyMesh();
  }

  clearShadowStudy() {
    this.shadowStudy = null;
    this.shadowStudyGroup.clear();
    this.requestRender(2);
  }

  _rebuildShadowStudyMesh() {
    this.shadowStudyGroup.clear();
    if (!this.shadowStudy) return;
    const { b, hypHeightFt } = this.shadowStudy;
    const ring = b.r;
    if (!ring || ring.length < 6) return;
    const shape = new THREE.Shape();
    shape.moveTo(ring[0], ring[1]);
    for (let i = 2; i < ring.length; i += 2) shape.lineTo(ring[i], ring[i + 1]);
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, { depth: hypHeightFt, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({
      color: '#f59e0b',
      emissive: '#d97706',
      emissiveIntensity: 0.25,
      transparent: true,
      opacity: 0.62,
      roughness: 0.5,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(0, b.gz, 0);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(geo),
      new THREE.LineBasicMaterial({ color: '#fde047' })
    );
    edges.position.copy(mesh.position);
    this.shadowStudyGroup.add(mesh, edges);
    this.requestRender(3);
  }

  highlightTree(t) {
    this.beaconGroup.clear();
    if (!t) return;
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(14, 2.2, 8, 24),
      new THREE.MeshBasicMaterial({ color: '#4ade80' })
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.set(t.x, t.gz + 2.5, -t.y);
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(1.5, 1.5, 95, 8),
      new THREE.MeshBasicMaterial({ color: '#4ade80', transparent: true, opacity: 0.65 })
    );
    beam.position.set(t.x, t.gz + 48, -t.y);
    this.beaconGroup.add(ring, beam);
    this.flyTo(t.x, t.y, t.gz + 15, 340, 220);
  }

  _applyRidePose(pose, alpha = 0.16) {
    const isFerry = pose.layer === 'ferries';
    const back = isFerry ? 210 : 145;
    const up = isFerry ? 75 : (pose.layer === 'path' ? 42 : 52);
    const worldY = pose.pos.y * this.verticalScale;
    const desiredCam = new THREE.Vector3(
      pose.pos.x - pose.dir.x * back,
      worldY + up,
      pose.pos.z - pose.dir.z * back
    );
    const desiredTarget = new THREE.Vector3(
      pose.pos.x + pose.dir.x * 160,
      worldY + 12,
      pose.pos.z + pose.dir.z * 160
    );
    if (alpha >= 1) {
      this.camera.position.copy(desiredCam);
      this.controls.target.copy(desiredTarget);
    } else {
      this.camera.position.lerp(desiredCam, alpha);
      this.controls.target.lerp(desiredTarget, Math.min(1, alpha * 1.25));
    }
  }

  startRide(vehicleId) {
    if (!this.transitSim) return null;
    const pose = this.transitSim.getVehiclePose(vehicleId);
    if (!pose) return null;
    this.rideVehicleId = vehicleId;
    this.transitSim.setEnabled(true);
    this.transitSim.setPaused(false);
    this.animTarget = null;
    this._applyRidePose(pose, 1.0);
    this.controls.update();
    this.requestRender(20);
    return pose.info;
  }

  stopRide() {
    this.rideVehicleId = null;
    this.requestRender(4);
  }

  captureFrameDataURL() {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }

  setLiveTransit(enabled) {
    if (!this.transitSim) return;
    this.transitSim.setEnabled(enabled);
    this.requestRender(4);
  }

  setTransitPaused(paused) {
    if (!this.transitSim) return;
    this.transitSim.setPaused(paused);
    this.requestRender(2);
  }

  setTransitSpeed(mult) {
    if (!this.transitSim) return;
    this.transitSim.setSpeed(mult);
    this.requestRender(2);
  }

  setStyle(mode) {
    this.styleMode = mode;
    const buildings = this.data.buildings.buildings;
    const wCol = this.wallsMesh.geometry.attributes.color.array;
    const rCol = this.roofsMesh.geometry.attributes.color.array;

    // Terrain map vs elevation CAD vertex colors
    if (mode === 'aerial') {
      this.terrainMat.map = this.aerialTex;
      this.terrainMat.vertexColors = false;
      this.terrainMat.color.set('#ffffff');
    } else {
      this.terrainMat.map = null;
      this.terrainMat.vertexColors = true;
      this.terrainMat.color.set('#ffffff');
    }
    this.terrainMat.needsUpdate = true;

    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      let wr, wg, wb, rr, rg, rb;

      if (mode === 'aerial') {
        // Real 2025 NJOGIS aerial roof RGB (with gentle shadow-lift floor) + authentic Hoboken facade tones
        if (b.rgb) {
          rr = Math.min(0.95, Math.max(0.30, (b.rgb[0] / 255) * 1.12 + 0.08));
          rg = Math.min(0.95, Math.max(0.30, (b.rgb[1] / 255) * 1.12 + 0.08));
          rb = Math.min(0.95, Math.max(0.30, (b.rgb[2] / 255) * 1.12 + 0.08));
        } else {
          rr = 0.58; rg = 0.59; rb = 0.61;
        }
        if (b.gr) {
          rr = 0.28; rg = 0.58; rb = 0.32;
        }
        // Wall palette guided by Hoboken typology (historic brick/brownstone vs modern waterfront tower)
        if (b.h >= 90 || (b.yr && b.yr >= 1995)) {
          wr = 0.72; wg = 0.78; wb = 0.84; // Modern glass/concrete mid & high-rise
        } else if (b.hd || (b.yr && b.yr < 1925)) {
          const jitter = (((i * 73) % 10) - 5) * 0.012;
          wr = 0.74 + jitter; wg = 0.56 + jitter * 0.6; wb = 0.46 + jitter * 0.4; // Brick / brownstone
        } else {
          wr = 0.79; wg = 0.76; wb = 0.72; // Limestone / stucco
        }
      } else if (mode === 'cad') {
        // Clean architectural height-shaded clay/blue-grey
        const hNorm = Math.min(1, b.h / 180);
        wr = 0.76 - hNorm * 0.14;
        wg = 0.80 - hNorm * 0.06;
        wb = 0.86 + hNorm * 0.10;
        rr = Math.min(1, wr + 0.09);
        rg = Math.min(1, wg + 0.09);
        rb = Math.min(1, wb + 0.09);
      } else if (mode === 'use') {
        const c = USE_COLORS[b.cls] || USE_COLORS.default;
        wr = c[0] * 0.90; wg = c[1] * 0.90; wb = c[2] * 0.90;
        rr = Math.min(1, c[0] * 1.08); rg = Math.min(1, c[1] * 1.08); rb = Math.min(1, c[2] * 1.08);
      } else if (mode === 'year') {
        const c = eraColor(b.yr);
        wr = c[0] * 0.90; wg = c[1] * 0.90; wb = c[2] * 0.90;
        rr = Math.min(1, c[0] * 1.08); rg = Math.min(1, c[1] * 1.08); rb = Math.min(1, c[2] * 1.08);
      } else {
        const c = auditColor(b);
        wr = c[0] * 0.90; wg = c[1] * 0.90; wb = c[2] * 0.90;
        rr = Math.min(1, c[0] * 1.08); rg = Math.min(1, c[1] * 1.08); rb = Math.min(1, c[2] * 1.08);
      }

      // Highlight inundated buildings with cool flood-blue tint when storm surge > 0
      if (this.surgeFt > 0 && b.gz < this.surgeFt) {
        wr = wr * 0.45 + 0.10;
        wg = wg * 0.50 + 0.36;
        wb = Math.min(1, wb * 0.55 + 0.52);
      }

      const [ws, we] = this.wallRanges[i];
      for (let v = ws; v < we; v++) {
        wCol[v * 3] = wr; wCol[v * 3 + 1] = wg; wCol[v * 3 + 2] = wb;
      }
      const [rs, re] = this.roofRanges[i];
      for (let v = rs; v < re; v++) {
        rCol[v * 3] = rr; rCol[v * 3 + 1] = rg; rCol[v * 3 + 2] = rb;
      }
    }

    this.wallsMesh.geometry.attributes.color.needsUpdate = true;
    this.roofsMesh.geometry.attributes.color.needsUpdate = true;
    this.heroLandmarks?.setStyle(mode);
    this.requestRender(2);
  }

  setXRay(enabled) {
    this.xrayEnabled = enabled;
    const gOp = enabled ? 0.24 : 1.0;
    this.setGroundOpacity(gOp);

    // Ghost buildings softly so underground NHSA sewers & PATH tunnels shine clearly!
    this.wallMat.transparent = enabled;
    this.wallMat.opacity = enabled ? 0.28 : 1.0;
    this.wallMat.depthWrite = !enabled;
    this.wallMat.needsUpdate = true;

    this.roofMat.transparent = enabled;
    this.roofMat.opacity = enabled ? 0.30 : 1.0;
    this.roofMat.depthWrite = !enabled;
    this.roofMat.needsUpdate = true;

    if (this.sewerLinesMesh) {
      this.sewerLinesMesh.material.depthTest = !enabled;
      this.sewerLinesMesh.renderOrder = enabled ? 7 : 0;
      this.sewerLinesMesh.material.needsUpdate = true;
    }
    if (enabled) {
      this.sewersGroup.visible = true;
      this.inletsGroup.visible = true;
      this.pathGroup.visible = true;
      if (this.waterMainsGroup) this.waterMainsGroup.visible = true;
    }
    if (this.transitSim) this.transitSim.setXRay(enabled);
    this.heroLandmarks?.setXRay(enabled);
    this._updateAtmosphere();
    this.requestRender(2);
    return gOp;
  }

  setGroundOpacity(op) {
    this.groundOpacity = op;
    this.terrainMat.opacity = op;
    this.terrainMat.depthWrite = op >= 0.95;
    this.terrainMat.needsUpdate = true;
    this.requestRender(2);
  }

  setStormSurge(ft) {
    this.surgeFt = ft;
    this.waterMesh.position.y = Math.max(0.3, ft);
    this.waterMat.opacity = ft > 0 ? 0.64 : 0.45;
    this.setStyle(this.styleMode);

    // Compute real-time impacted buildings & housing units below surge level!
    const buildings = this.data.buildings.buildings;
    let count = 0;
    let units = 0;
    if (ft > 0) {
      for (const b of buildings) {
        if (b.gz < ft) {
          count++;
          units += b.u || 0;
        }
      }
    }
    this.requestRender(2);
    return { count, pct: ((count / Math.max(1, buildings.length)) * 100).toFixed(1), units };
  }

  setDusk(enabled) {
    this.duskMode = enabled;
    if (this.lightsGroup && enabled) this.lightsGroup.visible = true;
    this._updateAtmosphere();
    this.requestRender(2);
  }

  _updateAtmosphere() {
    const sky = this.currentSky || computeHobokenSky(this.skyDate, this.skyHour);
    const dark = this.duskMode || this.xrayEnabled || sky.isNight;
    const bgHex = this.xrayEnabled ? '#070d1c' : (this.duskMode ? '#0f172a' : sky.skyHex);
    this.scene.background.set(bgHex);
    this.scene.fog.color.set(bgHex);
    this.scene.fog.density = dark ? 0.000032 : 0.000046;

    this.hemiLight.color.set(this.xrayEnabled ? '#60a5fa' : sky.hemiSky);
    this.hemiLight.groundColor.set(sky.hemiGround);
    this.hemiLight.intensity = this.xrayEnabled ? 0.55 : (this.duskMode ? 0.5 : sky.hemiIntensity);

    this.sunLight.intensity = this.xrayEnabled ? 0.65 : (this.duskMode ? 0.6 : sky.sunIntensity);
    this.sunLight.color.set(this.duskMode ? '#fb923c' : sky.sunColor);

    const tgt = this.controls?.target || new THREE.Vector3();
    const lightDir = sky.sunAltDeg > 2 ? sky.sunDir : sky.moonDir;
    this.sunLight.position.set(
      tgt.x + lightDir.x * 4600,
      Math.max(420, lightDir.y * 4600),
      tgt.z + lightDir.z * 4600
    );
    this.sunLight.target.position.set(tgt.x, 0, tgt.z);
    this.sunLight.target.updateMatrixWorld();

    if (this.lightsGroup && (sky.isNight || sky.isGolden) && !this.xrayEnabled) {
      this.lightsGroup.visible = true;
    }
    this.heroLandmarks?.setDusk(this.duskMode || sky.isNight || sky.isGolden);
    if (this.skyRig) this.skyRig.update(sky, tgt.x, tgt.z);
  }

  setVerticalScale(scale) {
    this.verticalScale = scale;
    this.worldGroup.scale.set(1, scale, 1);
    this.requestRender(2);
  }

  setLayerVisibility(key, visible) {
    const map = {
      sewers: this.sewersGroup,
      inlets: this.inletsGroup,
      hotspots: this.hotspotsGroup,
      tanks: this.tanksGroup,
      waterMains: this.waterMainsGroup,
      parking: this.parkingGroup,
      hblr: this.hblrGroup,
      rail: this.railGroup,
      path: this.pathGroup,
      bus: this.busGroup,
      hop: this.hopGroup,
      bikes: this.bikesGroup,
      trees: this.treesGroup,
      lights: this.lightsGroup,
      labels: this.labelsGroup,
    };
    if (map[key]) map[key].visible = visible;
    if (this.transitSim && ['hblr', 'rail', 'path', 'bus', 'hop'].includes(key)) {
      this.transitSim.setLayerVisible(key, visible);
    }
    this.requestRender(2);
  }

  selectBuilding(bIdx) {
    this.selectedBuildingIdx = bIdx;
    this.selectionGroup.clear();
    if (bIdx < 0 || bIdx >= this.data.buildings.buildings.length) {
      this.requestRender(2);
      return;
    }

    const b = this.data.buildings.buildings[bIdx];
    const shape = new THREE.Shape();
    const ring = b.r;
    shape.moveTo(ring[0], ring[1]);
    for (let i = 2; i < ring.length; i += 2) shape.lineTo(ring[i], ring[i + 1]);
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, { depth: b.h + 2.5, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: '#38bdf8',
      transparent: true,
      opacity: 0.36,
      depthTest: true,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    const shell = new THREE.Mesh(geo, mat);
    shell.position.set(0, b.gz - 0.5, 0);
    shell.renderOrder = 5;

    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(geo),
      new THREE.LineBasicMaterial({ color: '#7dd3fc' })
    );
    edges.position.copy(shell.position);
    this.selectionGroup.add(shell, edges);
    this.requestRender(2);
  }

  flyTo(x, y, z = 15, dist = 850, elev = 520, instant = false) {
    const target = new THREE.Vector3(x, z * this.verticalScale, -y);
    const camPos = new THREE.Vector3(x + dist * 0.52, z * this.verticalScale + elev, -y + dist * 0.85);
    if (instant) {
      this.controls.target.copy(target);
      this.camera.position.copy(camPos);
      this.controls.update();
      this.animTarget = null;
      this.requestRender(2);
      return;
    }
    this.animTarget = {
      startTime: performance.now(),
      duration: 850,
      fromTarget: this.controls.target.clone(),
      toTarget: target,
      fromPos: this.camera.position.clone(),
      toPos: camPos,
    };
    this.requestRender(60);
  }

  flyToLandmark(lm, instant = false) {
    if (!lm) return;
    this.flyTo(lm.x, lm.y, lm.gz || 15, lm.cam_dist || 1100, lm.cam_elev || 620, instant);
  }

  _setupInteraction() {
    this.raycaster = new THREE.Raycaster();
    this.raycaster.params.Line.threshold = 18;
    const dom = this.renderer.domElement;
    const tooltip = document.getElementById('tooltip-3d');

    dom.addEventListener('pointerdown', (e) => {
      this.pointerDownPos = { x: e.clientX, y: e.clientY };
      this.animTarget = null; // Cancel camera glide if user takes over
      if (this.rideVehicleId) {
        this.rideVehicleId = null;
        this.callbacks.onRideEnded?.();
      }
    });

    dom.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch' || e.buttons > 0) {
        tooltip.hidden = true;
        return;
      }
      const rect = dom.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
      this.raycaster.setFromCamera(ndc, this.camera);
      const targets = [this.roofsMesh, this.wallsMesh, ...(this.heroLandmarks?.pickables || [])];
      const hits = this.raycaster.intersectObjects(targets, false);
      if (hits.length) {
        const hit = hits[0];
        const ud = hit.object.userData || {};
        const bIdx = ud.triMap ? ud.triMap[hit.faceIndex] : ud.bIdx;
        const b = ud.building || (bIdx != null ? this.data.buildings.buildings[bIdx] : null);
        if (b) {
          tooltip.hidden = false;
          tooltip.style.left = `${Math.min(rect.width - 250, e.clientX - rect.left + 14)}px`;
          tooltip.style.top = `${Math.max(12, e.clientY - rect.top - 12)}px`;
          tooltip.innerHTML = `<strong>${escHtml(b.name || b.addr || 'Lot ' + (b.bl || b.id))}</strong><br/>${escHtml(b.h)} ft · Elev ${escHtml(b.gz)} ft${b.yr ? ' · ' + escHtml(b.yr) : ''}`;
          dom.style.cursor = 'pointer';
          return;
        }
        if (ud.kind === 'landmark' && ud.title) {
          tooltip.hidden = false;
          tooltip.style.left = `${Math.min(rect.width - 250, e.clientX - rect.left + 14)}px`;
          tooltip.style.top = `${Math.max(12, e.clientY - rect.top - 12)}px`;
          tooltip.innerHTML = `<strong>${escHtml(ud.title)}</strong><br/>Illustrated 3D Hero Landmark`;
          dom.style.cursor = 'pointer';
          return;
        }
      }
      tooltip.hidden = true;
      dom.style.cursor = 'grab';
    });

    dom.addEventListener('pointerup', (e) => {
      if (!this.pointerDownPos) return;
      const moved = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
      this.pointerDownPos = null;
      if (moved > 5) return; // Was a drag/orbit

    this._pickAtClientPos(e.clientX, e.clientY);
    });
  }

  setTouchOrbitMode(enabled) {
    this.touchOrbitMode = enabled;
  }

  resetNorthUp() {
    const offset = this.camera.position.clone().sub(this.controls.target);
    const sph = new THREE.Spherical().setFromVector3(offset);
    let fromTheta = sph.theta;
    while (fromTheta > Math.PI) fromTheta -= Math.PI * 2;
    while (fromTheta < -Math.PI) fromTheta += Math.PI * 2;
    this.animTarget = {
      kind: 'spherical',
      startTime: performance.now(),
      duration: 500,
      target: this.controls.target.clone(),
      radius: sph.radius,
      fromTheta,
      toTheta: 0,
      fromPhi: sph.phi,
      toPhi: Math.max(0.25, Math.min(1.15, sph.phi)),
    };
    this.touchVel = { panX: 0, panZ: 0, theta: 0, phi: 0 };
    this.requestRender(45);
  }

  _applySphericalDelta(dTheta, dPhi, scaleFactor = 1.0) {
    const offset = this.camera.position.clone().sub(this.controls.target);
    const sph = new THREE.Spherical().setFromVector3(offset);
    sph.theta += dTheta;
    sph.phi = Math.max(0.08, Math.min(1.44, sph.phi + dPhi));
    sph.radius = Math.max(this.controls.minDistance, Math.min(this.controls.maxDistance, sph.radius * scaleFactor));
    offset.setFromSpherical(sph);
    this.camera.position.copy(this.controls.target).add(offset);
    this.camera.lookAt(this.controls.target);
  }

  _panGround(dx, dy) {
    const offset = this.camera.position.clone().sub(this.controls.target);
    const sph = new THREE.Spherical().setFromVector3(offset);
    const viewH = Math.max(1, this.renderer.domElement.clientHeight);
    const vFov = THREE.MathUtils.degToRad(this.camera.fov);
    const feetPerPx = (2 * sph.radius * Math.tan(vFov * 0.5)) / viewH;

    // Ground-plane basis from camera look direction
    const fwd = this.controls.target.clone().sub(this.camera.position);
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1);
    else fwd.normalize();
    const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();

    const depthScale = Math.min(2.1, 1 / Math.max(0.36, Math.cos(sph.phi)));
    const move = new THREE.Vector3()
      .addScaledVector(right, -dx * feetPerPx)
      .addScaledVector(fwd, dy * feetPerPx * depthScale);

    // Clamp cleanly inside Greater Hoboken bounds so users never pan off-world
    const nextX = Math.max(-4200, Math.min(4200, this.controls.target.x + move.x));
    const nextZ = Math.max(-5800, Math.min(5800, this.controls.target.z + move.z));
    const appliedX = nextX - this.controls.target.x;
    const appliedZ = nextZ - this.controls.target.z;

    this.controls.target.x += appliedX;
    this.controls.target.z += appliedZ;
    this.camera.position.x += appliedX;
    this.camera.position.z += appliedZ;
    return { appliedX, appliedZ };
  }

  _setupMobileTouch(dom) {
    let gesture = null;

    const getTwoInfo = (t0, t1) => {
      const dx = t1.clientX - t0.clientX;
      const dy = t1.clientY - t0.clientY;
      return {
        dist: Math.max(10, Math.hypot(dx, dy)),
        angle: Math.atan2(dy, dx),
        midX: (t0.clientX + t1.clientX) * 0.5,
        midY: (t0.clientY + t1.clientY) * 0.5,
        p0x: t0.clientX,
        p0y: t0.clientY,
        p1x: t1.clientX,
        p1y: t1.clientY,
      };
    };

    dom.addEventListener('touchstart', (e) => {
      if (!this.active) return;
      e.preventDefault();
      this.animTarget = null;
      this.touchVel = { panX: 0, panZ: 0, theta: 0, phi: 0 };

      const n = e.touches.length;
      if (n === 1) {
        const t = e.touches[0];
        gesture = {
          mode: 'one',
          maxFingers: Math.max(gesture?.maxFingers || 1, 1),
          startX: t.clientX,
          startY: t.clientY,
          lastX: t.clientX,
          lastY: t.clientY,
          startTime: performance.now(),
          moved: 0,
          ignoreUntil: 0,
        };
      } else if (n >= 2) {
        const info = getTwoInfo(e.touches[0], e.touches[1]);
        gesture = {
          mode: 'two',
          maxFingers: 2,
          last: info,
          twistAccum: 0,
          twistEngaged: false,
          tiltAccum: 0,
          tiltEngaged: false,
        };
      }
      this.requestRender(4);
    }, { passive: false });

    dom.addEventListener('touchmove', (e) => {
      if (!this.active || !gesture) return;
      e.preventDefault();
      const now = performance.now();
      const w = Math.max(1, dom.clientWidth);
      const h = Math.max(1, dom.clientHeight);

      if (e.touches.length === 1 && gesture.mode === 'one') {
        const t = e.touches[0];
        const dx = t.clientX - gesture.lastX;
        const dy = t.clientY - gesture.lastY;
        gesture.lastX = t.clientX;
        gesture.lastY = t.clientY;
        gesture.moved += Math.hypot(dx, dy);

        // Brief cooldown when transitioning 2 -> 1 finger so lifting a pinch never jumps
        if (now < gesture.ignoreUntil) return;

        if (this.touchOrbitMode) {
          const dTheta = -dx * (Math.PI * 1.45 / w);
          const dPhi = -dy * (Math.PI * 1.05 / h);
          this._applySphericalDelta(dTheta, dPhi, 1.0);
          this.touchVel = { panX: 0, panZ: 0, theta: dTheta * 0.75, phi: dPhi * 0.75 };
        } else {
          const { appliedX, appliedZ } = this._panGround(dx, dy);
          this.touchVel = { panX: appliedX * 0.7, panZ: appliedZ * 0.7, theta: 0, phi: 0 };
        }
        this.requestRender(16);
      } else if (e.touches.length >= 2) {
        const cur = getTwoInfo(e.touches[0], e.touches[1]);
        if (gesture.mode !== 'two') {
          gesture = {
            mode: 'two',
            maxFingers: 2,
            last: cur,
            twistAccum: 0,
            twistEngaged: false,
            tiltAccum: 0,
            tiltEngaged: false,
          };
          return;
        }
        const prev = gesture.last;
        gesture.last = cur;

        // 1. Pinch zoom (distance ratio)
        const scaleFactor = Math.max(0.75, Math.min(1.33, prev.dist / cur.dist));

        // 2. Two-finger twist rotation (unwrap cleanly across +/- pi)
        let dAngle = cur.angle - prev.angle;
        while (dAngle > Math.PI) dAngle -= Math.PI * 2;
        while (dAngle < -Math.PI) dAngle += Math.PI * 2;
        gesture.twistAccum += Math.abs(dAngle);
        if (gesture.twistAccum > 0.045) gesture.twistEngaged = true; // ~2.5 deg deadzone prevents pinch wobble
        const dTheta = gesture.twistEngaged ? dAngle : 0;

        // 3. Two-finger parallel vertical drag -> smooth 3D pitch tilt!
        const dy0 = cur.p0y - prev.p0y;
        const dy1 = cur.p1y - prev.p1y;
        const dMidX = cur.midX - prev.midX;
        const dMidY = cur.midY - prev.midY;
        const parallelVertical = (dy0 * dy1 > 0) && Math.abs(dMidY) > Math.abs(dMidX) * 0.65;
        let dPhi = 0;
        if (parallelVertical && Math.abs(1 - scaleFactor) < 0.035) {
          gesture.tiltAccum += Math.abs(dMidY);
          if (gesture.tiltAccum > 10) gesture.tiltEngaged = true;
        }
        if (gesture.tiltEngaged && parallelVertical) {
          // Drag both fingers UP -> tilt toward skyline horizon; DOWN -> top-down map
          dPhi = -dMidY * (2.3 / h);
        }

        // Apply spherical zoom + twist + tilt
        this._applySphericalDelta(dTheta, dPhi, scaleFactor);

        // Gentle 2-finger midpoint pan when not tilting so zoom stays anchored under your fingers
        if (!gesture.tiltEngaged) {
          this._panGround(dMidX * 0.85, dMidY * 0.85);
        }

        this.touchVel = { panX: 0, panZ: 0, theta: dTheta * 0.6, phi: dPhi * 0.6 };
        this.requestRender(16);
      }
    }, { passive: false });

    const onTouchFinish = (e) => {
      if (!gesture) return;
      if (e.touches.length === 1) {
        // Dropped cleanly from 2 fingers -> 1 finger without jumping!
        const t = e.touches[0];
        gesture = {
          mode: 'one',
          maxFingers: 2,
          startX: t.clientX,
          startY: t.clientY,
          lastX: t.clientX,
          lastY: t.clientY,
          startTime: performance.now(),
          moved: 999, // Never treat lift-after-pinch as a tap
          ignoreUntil: performance.now() + 90,
        };
        this.touchVel = { panX: 0, panZ: 0, theta: 0, phi: 0 };
        return;
      }

      if (e.touches.length === 0) {
        // Pure single-finger tap -> pick building/sewer/station
        if (
          gesture.maxFingers === 1 &&
          gesture.moved < 10 &&
          performance.now() - gesture.startTime < 350
        ) {
          this.touchVel = { panX: 0, panZ: 0, theta: 0, phi: 0 };
          this._pickAtClientPos(gesture.lastX, gesture.lastY);
        } else {
          this.requestRender(18);
        }
        gesture = null;
      }
    };

    dom.addEventListener('touchend', onTouchFinish, { passive: true });
    dom.addEventListener('touchcancel', () => {
      gesture = null;
      this.touchVel = { panX: 0, panZ: 0, theta: 0, phi: 0 };
    }, { passive: true });
  }

  _pickAtClientPos(clientX, clientY) {
    const dom = this.renderer.domElement;
    const rect = dom.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(ndc, this.camera);

    // Priority 0: Moving transit vehicles (trains, buses, Hop shuttles, ferries)
    if (this.transitSim) {
      const vHits = this.raycaster.intersectObjects(this.transitSim.getPickables(), false);
      if (vHits.length) {
        this.callbacks.onSelectVehicle?.(vHits[0].object.userData.vehicle);
        return;
      }
    }

    // Priority 1: Visible transit stations
    const visStations = this.pickableStations.filter((m) => m.parent?.visible);
    const stHits = this.raycaster.intersectObjects(visStations, false);
    if (stHits.length) {
      const { station, stationKind } = stHits[0].object.userData;
      this.callbacks.onSelectStation?.(station, stationKind);
      return;
    }

    // Priority 2: In X-Ray mode, check NHSA Sewers first!
    if (this.xrayEnabled && this.sewerLinesMesh && this.sewersGroup.visible) {
      const sHits = this.raycaster.intersectObject(this.sewerLinesMesh, false);
      if (sHits.length) {
        const segIdx = Math.floor(sHits[0].index / 2);
        const sewerIdx = this.sewerLinesMesh.userData.segMap[segIdx];
        const sewer = this.data.subsurface.sewers[sewerIdx];
        if (sewer) {
          this.callbacks.onSelectSewer?.(sewer);
          return;
        }
      }
    }

    // Priority 3: Buildings (merged generic buildings + bespoke hero landmarks)
    const bTargets = [this.roofsMesh, this.wallsMesh, ...(this.heroLandmarks?.pickables || [])];
    const bHits = this.raycaster.intersectObjects(bTargets, false);
    if (bHits.length) {
      const hit = bHits[0];
      const ud = hit.object.userData || {};
      const bIdx = ud.triMap ? ud.triMap[hit.faceIndex] : ud.bIdx;
      const b = ud.building || (bIdx != null ? this.data.buildings.buildings[bIdx] : null);
      if (b) {
        if (bIdx != null) this.selectBuilding(bIdx);
        this.callbacks.onSelectBuilding?.(b, bIdx ?? -1);
      }
    }
  }

  requestRender(frames = 2) {
    this.settleFrames = Math.max(this.settleFrames, frames);
    if (this.rafId === null) {
      this.rafId = requestAnimationFrame(() => this._renderLoop());
    }
  }

  _renderLoop() {
    this.rafId = null;
    if (!this.active) return;

    this.inRenderLoop = true;
    const nowMs = performance.now();
    const dt = Math.min(0.08, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;

    let keepGoing = false;
    if (this.transitSim && this.transitSim.isAnimating()) {
      this.transitSim.update(dt, this.surgeFt);
      if (this.waterMat) {
        this.waterMat.emissiveIntensity = 0.26 + Math.sin(nowMs * 0.0016) * 0.07;
      }
      if (this.rideVehicleId) {
        const pose = this.transitSim.getVehiclePose(this.rideVehicleId);
        if (pose) this._applyRidePose(pose, 0.16);
      }
      keepGoing = true;
    }

    // Keep shadow frustum anchored smoothly around camera focus target
    if (this.shadowsEnabled && this.currentSky) {
      const tgt = this.controls.target;
      const ld = this.currentSky.sunAltDeg > 2 ? this.currentSky.sunDir : this.currentSky.moonDir;
      this.sunLight.position.set(tgt.x + ld.x * 4600, Math.max(420, ld.y * 4600), tgt.z + ld.z * 4600);
      this.sunLight.target.position.set(tgt.x, 0, tgt.z);
      this.sunLight.target.updateMatrixWorld();
      if (this.skyRig) this.skyRig.group.position.set(tgt.x, 0, tgt.z);
    }
    if (this.animTarget) {
      const t = Math.min(1, (performance.now() - this.animTarget.startTime) / this.animTarget.duration);
      const ease = 1 - Math.pow(1 - t, 3);
      if (this.animTarget.kind === 'spherical') {
        const th = this.animTarget.fromTheta + (this.animTarget.toTheta - this.animTarget.fromTheta) * ease;
        const ph = this.animTarget.fromPhi + (this.animTarget.toPhi - this.animTarget.fromPhi) * ease;
        const off = new THREE.Vector3().setFromSpherical(new THREE.Spherical(this.animTarget.radius, ph, th));
        this.controls.target.copy(this.animTarget.target);
        this.camera.position.copy(this.animTarget.target).add(off);
      } else {
        this.controls.target.lerpVectors(this.animTarget.fromTarget, this.animTarget.toTarget, ease);
        this.camera.position.lerpVectors(this.animTarget.fromPos, this.animTarget.toPos, ease);
      }
      if (t >= 1) this.animTarget = null;
      else keepGoing = true;
    }

    // Smooth touch inertia decay after finger lift
    const tv = this.touchVel;
    const hasTouchVel = Math.abs(tv.panX) > 0.25 || Math.abs(tv.panZ) > 0.25 || Math.abs(tv.theta) > 0.0008 || Math.abs(tv.phi) > 0.0008;
    if (hasTouchVel) {
      if (Math.abs(tv.panX) > 0.25 || Math.abs(tv.panZ) > 0.25) {
        const nx = Math.max(-4200, Math.min(4200, this.controls.target.x + tv.panX));
        const nz = Math.max(-5800, Math.min(5800, this.controls.target.z + tv.panZ));
        const ax = nx - this.controls.target.x;
        const az = nz - this.controls.target.z;
        this.controls.target.x += ax;
        this.controls.target.z += az;
        this.camera.position.x += ax;
        this.camera.position.z += az;
      }
      if (Math.abs(tv.theta) > 0.0008 || Math.abs(tv.phi) > 0.0008) {
        this._applySphericalDelta(tv.theta, tv.phi, 1.0);
      }
      tv.panX *= 0.84;
      tv.panZ *= 0.84;
      tv.theta *= 0.84;
      tv.phi *= 0.84;
      keepGoing = true;
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.inRenderLoop = false;

    // Update live Compass needle rotation (North = -Z)
    if (this.compassSvg) {
      const off = this.camera.position.clone().sub(this.controls.target);
      const deg = (Math.atan2(off.x, off.z) * 180) / Math.PI;
      this.compassSvg.style.transform = `rotate(${deg.toFixed(1)}deg)`;
    }

    if (this.settleFrames > 0) this.settleFrames--;
    if (keepGoing || this.settleFrames > 0) {
      this.rafId = requestAnimationFrame(() => this._renderLoop());
    }
  }
}
