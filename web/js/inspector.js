/** Right-hand feature inspector with explicit measured vs. inferred provenance badges. */
import { getHeroLandmarkMeta } from './heroLandmarks.js';

const PROP_CLASS_LABELS = {
  '1': 'Vacant Land',
  '2': 'Residential (1–4 Family / Condo)',
  '4A': 'Commercial',
  '4A/2': 'Mixed-Use (Retail + Residential)',
  '4B': 'Industrial',
  '4C': 'Apartment Building (5+ Units)',
  '15A': 'Public School',
  '15B': 'Other School / University',
  '15C': 'Public Property / Park',
  '15D': 'Religious / Charitable',
  '15F': 'Other Exempt',
};

const H_SRC_LABELS = {
  lidar_2026: ['Measured · USGS 2026 LiDAR', 'measured'],
  overture_2026: ['Measured · Overture 2026', 'measured'],
  lidar_2014_ql2: ['Measured · NJOGIS QL2 LiDAR', 'measured'],
  osm_height: ['Supplemented · OpenStreetMap', 'inferred'],
  units_inferred: ['Inferred · Unit Count × Area', 'inferred'],
  estimated_default: ['Estimated · Typical Rowhouse', 'warn'],
};

const MAT_LABELS = {
  BR: 'Brick (Historic Masonry)',
  CIP: 'Cast Iron Pipe',
  RCP: 'Reinforced Concrete',
  VCP: 'Vitrified Clay Pipe',
  PVC: 'PVC',
  DIP: 'Ductile Iron Pipe',
  CMP: 'Corrugated Metal',
};

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatAbfe(val) {
  if (val == null) return '';
  const s = String(val).trim();
  if (!s || /^n\/?a$/i.test(s)) return '';
  const cleaned = s.replace(/\s*(feet|ft\.?)$/i, '').trim();
  return cleaned ? `${cleaned} ft` : '';
}

export class Inspector {
  constructor({ onJump2D, onFly3D, onWalkBuilding, onWalkTree, onShadowStudy, onRideVehicle, onVerifyBuilding, onVerifyParcel, getEvidenceForBuilding, getEvidenceForParcel }) {
    this.el = document.getElementById('inspector');
    this.kickerEl = document.getElementById('insp-kicker');
    this.titleEl = document.getElementById('insp-title');
    this.bodyEl = document.getElementById('insp-body');
    this.onJump2D = onJump2D;
    this.onFly3D = onFly3D;
    this.onWalkBuilding = onWalkBuilding;
    this.onWalkTree = onWalkTree;
    this.onShadowStudy = onShadowStudy;
    this.onRideVehicle = onRideVehicle;
    this.onVerifyBuilding = onVerifyBuilding;
    this.onVerifyParcel = onVerifyParcel;
    this.getEvidenceForBuilding = getEvidenceForBuilding;
    this.getEvidenceForParcel = getEvidenceForParcel;
    this.lastBuilding = null;
    this.lastSurgeFt = 0;

    document.getElementById('btn-close-inspector').addEventListener('click', () => this.hide());
  }

  hide() {
    this.el.hidden = true;
    this.lastBuilding = null;
  }

  refreshIfBuildingOpen() {
    if (!this.el.hidden && this.lastBuilding) {
      this.showBuilding(this.lastBuilding, this.lastSurgeFt);
    }
  }

  _renderInlineEvidence(records) {
    if (!records || !records.length) return '';
    return `
      <div class="insp-section-title">Community Evidence (${records.length})</div>
      ${records.map((r) => `
        <div class="ev-inline-card">
          <div class="ev-inline-head">
            <strong>${esc(r.place?.name || r.id)}</strong>
            <span class="badge ${r.origin === 'local' ? 'inferred' : 'measured'}">${r.origin === 'local' ? 'Local Draft' : 'Verified'} · ${esc(r.observation_date)}</span>
          </div>
          <p class="ev-inline-detail">${esc(r.detail)}</p>
          <div class="hint-text"><strong>Source:</strong> ${esc(r.source)}</div>
          <div class="hint-text"><strong>Limits:</strong> ${esc(r.limits)}</div>
        </div>
      `).join('')}
    `;
  }

  showBuilding(b, surgeFt = 0) {
    this.lastBuilding = b;
    this.lastSurgeFt = surgeFt;
    this.el.hidden = false;
    this.kickerEl.textContent = b.hd ? `BUILDING · ${b.hd}` : 'BUILDING FOOTPRINT';
    this.titleEl.textContent = b.name || b.addr || `Block-Lot ${b.bl || b.id}`;

    const [hLabel, hKind] = H_SRC_LABELS[b.h_src] || ['Height Unknown', 'warn'];
    const fpLabel = b.fp_src === 'hoboken_gis'
      ? 'Hoboken Municipal Footprint'
      : (b.fp_src === 'overture_2026'
        ? 'Overture 2026 Footprint'
        : (b.fp_src === 'osm_supplement' ? 'OpenStreetMap Supplement Footprint' : 'LiDAR-Detected New Structure'));
    const flooded = surgeFt > 0 && b.gz < surgeFt;
    const roofSwatch = b.rgb
      ? `<span class="swatch" style="background:rgb(${b.rgb[0]},${b.rgb[1]},${b.rgb[2]})"></span>rgb(${b.rgb.join(', ')})`
      : 'Not sampled';

    const evRecords = this.getEvidenceForBuilding?.(b) || [];
    const heroMeta = getHeroLandmarkMeta(b);
    const badges = [
      `<span class="badge ${b.fp_src === 'hoboken_gis' ? 'measured' : 'inferred'}">${esc(fpLabel)}</span>`,
      `<span class="badge ${hKind}">${esc(hLabel)}</span>`,
    ];
    if (heroMeta) badges.push('<span class="badge inferred">Illustrated · Bespoke 3D Hero Model</span>');
    if (evRecords.length) badges.push(`<span class="badge measured">✓ ${evRecords.length} Verified Note${evRecords.length > 1 ? 's' : ''}</span>`);
    if (b.rgb) badges.push('<span class="badge inferred">2025 Aerial Roof RGB</span>');
    if (b.gr) badges.push('<span class="badge measured">Green Roof / High NDVI</span>');
    if (b.dc) badges.push('<span class="badge warn">Post-2014 Build · Needs Review</span>');
    if (flooded) badges.push(`<span class="badge danger">Inundated (+${(surgeFt - b.gz).toFixed(1)} ft)</span>`);

    const clsText = PROP_CLASS_LABELS[b.cls] || b.cls || '—';

    this.bodyEl.innerHTML = `
      <div class="badge-row">${badges.join('')}</div>
      <div class="kv-grid">
        <div class="kv-card"><div class="kv-k">Roof Height (AGL)</div><div class="kv-v mono">${b.h} ft${b.fl ? ` · ${b.fl} fl` : ''}</div></div>
        <div class="kv-card"><div class="kv-k">Ground Elevation</div><div class="kv-v mono">${b.gz} ft NAVD88</div></div>
        <div class="kv-card"><div class="kv-k">Peak / Roof Form</div><div class="kv-v mono">${b.ph} ft · ${esc(b.rf)}</div></div>
        <div class="kv-card"><div class="kv-k">Footprint Area</div><div class="kv-v mono">${Number(b.area || 0).toLocaleString()} sq ft</div></div>
        <div class="kv-card"><div class="kv-k">Block – Lot</div><div class="kv-v mono">${esc(b.bl || '—')}</div></div>
        <div class="kv-card"><div class="kv-k">Year Built</div><div class="kv-v mono">${esc(b.yr || '—')}</div></div>
        <div class="kv-card"><div class="kv-k">Zoning District</div><div class="kv-v mono">${esc(b.zone || '—')}</div></div>
        <div class="kv-card"><div class="kv-k">Units (2025)</div><div class="kv-v mono">${esc(b.u ?? '—')}</div></div>
        <div class="kv-card"><div class="kv-k">Flood Zone / ABFE</div><div class="kv-v mono">${esc(b.fld || 'X')}${formatAbfe(b.abfe) ? ` · ${esc(formatAbfe(b.abfe))}` : ''}</div></div>
        <div class="kv-card"><div class="kv-k">Rent Control</div><div class="kv-v">${esc(b.rc || '—')}</div></div>
      </div>

      <div class="kv-card">
        <div class="kv-k">Property Class &amp; Address</div>
        <div class="kv-v">${esc(clsText)}</div>
        <div class="hint-text" style="margin-top:3px">${esc(b.addr || 'No street address linked')}</div>
        ${b.alts?.length ? `<div class="hint-text" style="margin-top:2px">Also covers: ${esc(b.alts.join(', '))}</div>` : ''}
      </div>

      <div class="kv-card">
        <div class="kv-k">2025 Aerial Roof Sample (NJOGIS 6-in COG)</div>
        <div class="kv-v mono" style="font-size:12px">${roofSwatch}${b.ndvi != null ? ` · NDVI ${b.ndvi}` : ''}</div>
      </div>

      ${b.lsl ? `
        <div class="kv-card">
          <div class="kv-k">Water Service Line (2023 Main / Property)</div>
          <div class="kv-v" style="font-size:12.5px;color:${/lead/i.test(b.lsl) && !/nonlead|not lead/i.test(b.lsl) ? '#fca5a5' : '#86efac'}">${esc(b.lsl)}</div>
        </div>
      ` : ''}

      ${heroMeta ? `
        <div class="kv-card" style="border-color:rgba(56,189,248,0.38)">
          <div class="kv-k">Illustrated 3D Hero Landmark</div>
          <div class="kv-v" style="font-size:12.5px">${esc(heroMeta.title)}</div>
          <div class="hint-text" style="margin-top:3px">${esc(heroMeta.summary)} Architectural ornaments (cupolas, trusses, gables, balconies) are procedural 3D illustrations anchored to the measured GIS/LiDAR metrics above.</div>
        </div>
      ` : ''}

      ${this._renderInlineEvidence(evRecords)}

      ${b.shops && b.shops.length ? `
        <div class="insp-section-title">OpenStreetMap Ground-Floor POIs</div>
        <ul class="insp-list">${b.shops.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>
      ` : ''}

      <div class="insp-actions">
        <button class="primary-btn" id="btn-insp-walk">Walk This Block →</button>
        <button class="primary-btn" id="btn-insp-shadow" style="background:linear-gradient(180deg,#d97706,#b45309)">☀ Shadow Study</button>
      </div>
      <div class="insp-actions">
        <button class="primary-btn" id="btn-insp-2d" style="background:rgba(30,41,59,0.92);border:1px solid rgba(148,163,184,0.35)">1930–2025 Swipe →</button>
        <button class="secondary-btn" id="btn-insp-verify">✓ Verify / Evidence</button>
      </div>
    `;

    this.bodyEl.querySelector('#btn-insp-walk').addEventListener('click', () => {
      this.onWalkBuilding?.(b);
    });
    this.bodyEl.querySelector('#btn-insp-shadow').addEventListener('click', () => {
      this.onShadowStudy?.(b);
    });
    this.bodyEl.querySelector('#btn-insp-2d').addEventListener('click', () => {
      this.onJump2D?.(b.lon, b.lat);
    });
    this.bodyEl.querySelector('#btn-insp-verify').addEventListener('click', () => {
      this.onVerifyBuilding?.(b);
    });
  }

  showParcel(p, lon, lat) {
    this.lastBuilding = null;
    this.el.hidden = false;
    this.kickerEl.textContent = p.hd ? `TAX PARCEL · ${p.hd}` : 'TAX PARCEL (MOD-IV)';
    this.titleEl.textContent = p.name || p.addr || `Block ${p.bl}`;

    const clsText = PROP_CLASS_LABELS[p.cls] || p.cls || '—';
    const evRecords = this.getEvidenceForParcel?.(p) || [];
    this.bodyEl.innerHTML = `
      <div class="badge-row">
        <span class="badge measured">NJGIN MOD-IV Composite</span>
        ${evRecords.length ? `<span class="badge measured">✓ ${evRecords.length} Verified Note${evRecords.length > 1 ? 's' : ''}</span>` : ''}
        ${p.zone ? `<span class="badge inferred">Zone ${esc(p.zone)}</span>` : ''}
        ${p.redev ? `<span class="badge warn">Redev: ${esc(p.redev)}</span>` : ''}
        ${p.rc ? `<span class="badge">${esc('RC: ' + p.rc)}</span>` : ''}
      </div>
      <div class="kv-grid">
        <div class="kv-card"><div class="kv-k">Block – Lot</div><div class="kv-v mono">${esc(p.bl)}</div></div>
        <div class="kv-card"><div class="kv-k">Lot Area (GIS)</div><div class="kv-v mono">${Number(p.area_sqft || 0).toLocaleString()} sq ft</div></div>
        <div class="kv-card"><div class="kv-k">Year Built</div><div class="kv-v mono">${esc(p.yr || '—')}</div></div>
        <div class="kv-card"><div class="kv-k">Units / Condos</div><div class="kv-v mono">${esc(p.units ?? '—')}${p.condos ? ` (${p.condos} condos)` : ''}</div></div>
        <div class="kv-card"><div class="kv-k">Flood Zone</div><div class="kv-v mono">${esc(p.fld_zone || 'X')}${formatAbfe(p.abfe_ft) ? ` · ABFE ${esc(formatAbfe(p.abfe_ft))}` : ''}</div></div>
        <div class="kv-card"><div class="kv-k">Assessed Net Value</div><div class="kv-v mono">${p.net_val ? '$' + Number(p.net_val).toLocaleString() : '—'}</div></div>
      </div>
      <div class="kv-card">
        <div class="kv-k">Property Class</div>
        <div class="kv-v">${esc(clsText)}</div>
        ${p.bldg_desc ? `<div class="hint-text" style="margin-top:3px">MOD-IV Desc: ${esc(p.bldg_desc)}</div>` : ''}
      </div>
      ${p.lsl ? `
        <div class="kv-card">
          <div class="kv-k">Water Service Line (2023 Main / Property)</div>
          <div class="kv-v" style="font-size:12.5px">${esc(p.lsl)}</div>
        </div>
      ` : ''}

      ${this._renderInlineEvidence(evRecords)}
      <div class="insp-actions">
        <button class="primary-btn" id="btn-insp-3d">Fly to Parcel in 3D City →</button>
      </div>
      <div class="insp-actions">
        <button class="secondary-btn" id="btn-insp-verify-parcel">✓ Verify / Submit Evidence</button>
      </div>
    `;
    this.bodyEl.querySelector('#btn-insp-3d').addEventListener('click', () => {
      this.onFly3D?.(lon, lat);
    });
    this.bodyEl.querySelector('#btn-insp-verify-parcel').addEventListener('click', () => {
      this.onVerifyParcel?.(p, lon, lat);
    });
  }

  showSewer(s) {
    this.el.hidden = false;
    this.kickerEl.textContent = 'NHSA SUBSURFACE SEWER';
    this.titleEl.textContent = s.id || 'Combined Sewer Segment';

    const matFull = MAT_LABELS[s.mat] || s.mat || 'Unknown';
    const inv0 = s.pts[0]?.[2];
    const inv1 = s.pts[s.pts.length - 1]?.[2];
    this.bodyEl.innerHTML = `
      <div class="badge-row">
        <span class="badge measured">NHSA / City of Hoboken Public GIS</span>
        <span class="badge ${s.inv_src === 'nhsa_invert' ? 'measured' : 'inferred'}">
          ${s.inv_src === 'nhsa_invert' ? 'Measured Invert Depth' : 'Estimated Depth'}
        </span>
      </div>
      <div class="kv-grid">
        <div class="kv-card"><div class="kv-k">Diameter / Section</div><div class="kv-v mono">${esc(s.diam || s.diam_in + '"')}</div></div>
        <div class="kv-card"><div class="kv-k">Material</div><div class="kv-v">${esc(matFull)}</div></div>
        <div class="kv-card"><div class="kv-k">System Type</div><div class="kv-v">${esc(s.type || 'Combined')}</div></div>
        <div class="kv-card"><div class="kv-k">Install Era</div><div class="kv-v mono">${esc(s.era || '—')}</div></div>
        <div class="kv-card"><div class="kv-k">Upstream Invert</div><div class="kv-v mono">${inv0} ft NAVD88</div></div>
        <div class="kv-card"><div class="kv-k">Downstream Invert</div><div class="kv-v mono">${inv1} ft NAVD88</div></div>
      </div>
      <p class="hint-text">
        Visualized from Hoboken's public ArcGIS web map. Never use for excavation or engineering without official utility mark-outs (NJ One Call 811).
      </p>
    `;
  }

  showStation(st, kind) {
    this.lastBuilding = null;
    this.el.hidden = false;
    this.kickerEl.textContent = kind;
    this.titleEl.textContent = st.name;
    const live = st.live;
    this.bodyEl.innerHTML = `
      <div class="badge-row">
        <span class="badge measured">NJ Transit / City GIS</span>
        ${live ? `<span class="badge measured">🟢 Live Citi Bike GBFS</span>` : ''}
      </div>
      ${live ? `
        <div class="kv-grid">
          <div class="kv-card"><div class="kv-k">Classic Bikes</div><div class="kv-v mono">${live.classic}</div></div>
          <div class="kv-card"><div class="kv-k">E-Bikes Ready</div><div class="kv-v mono" style="color:#38bdf8">${live.ebikes}</div></div>
          <div class="kv-card"><div class="kv-k">Open Docks</div><div class="kv-v mono">${live.docks}</div></div>
          <div class="kv-card"><div class="kv-k">Updated</div><div class="kv-v mono">${live.updatedAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</div></div>
        </div>
      ` : ''}
      <div class="kv-grid">
        <div class="kv-card"><div class="kv-k">Elevation</div><div class="kv-v mono">${st.z} ft NAVD88</div></div>
        ${st.docks ? `<div class="kv-card"><div class="kv-k">Citi Bike Docks</div><div class="kv-v mono">${st.docks}</div></div>` : ''}
        ${st.stop_num ? `<div class="kv-card"><div class="kv-k">NJT Stop #</div><div class="kv-v mono">${esc(st.stop_num)}</div></div>` : ''}
        <div class="kv-card"><div class="kv-k">Coordinates</div><div class="kv-v mono">${st.lat.toFixed(4)}, ${st.lon.toFixed(4)}</div></div>
      </div>
    `;
  }

  showVehicle(v) {
    this.lastBuilding = null;
    this.el.hidden = false;
    this.kickerEl.textContent = `LIVE SIMULATION · ${v.mode}`;
    this.titleEl.textContent = v.name;
    this.bodyEl.innerHTML = `
      <div class="badge-row">
        <span class="badge inferred">Simulated Vehicle</span>
        <span class="badge measured">Real NJT / Municipal GIS Route</span>
      </div>
      <div class="kv-grid">
        <div class="kv-card"><div class="kv-k">Corridor</div><div class="kv-v">${esc(v.corridor)}</div></div>
        <div class="kv-card"><div class="kv-k">Elevation</div><div class="kv-v mono">${v.z} ft NAVD88</div></div>
        <div class="kv-card"><div class="kv-k">Cruise Speed</div><div class="kv-v mono">~${v.speedMph} mph</div></div>
        <div class="kv-card"><div class="kv-k">Status</div><div class="kv-v">Animated Schedule</div></div>
      </div>
      <div class="insp-actions">
        <button class="primary-btn" id="btn-insp-ride">🚆 Ride This Vehicle in 3D →</button>
      </div>
      <p class="hint-text">
        Vehicle motion illustrates Hoboken's multi-modal transit corridors along measured GIS alignments (not live GPS/GTFS-RT telemetry).
      </p>
    `;
    this.bodyEl.querySelector('#btn-insp-ride')?.addEventListener('click', () => {
      this.onRideVehicle?.(v);
    });
  }

  showTree(t) {
    this.lastBuilding = null;
    this.el.hidden = false;
    this.kickerEl.textContent = t.park ? `PARK TREE · ${t.park}` : 'HOBOKEN STREET TREE';
    this.titleEl.textContent = t.sp ? t.sp.replace(/\b\w/g, (c) => c.toUpperCase()) : 'Street Tree';
    this.bodyEl.innerHTML = `
      <div class="badge-row">
        <span class="badge measured">2023 Hoboken Tree Inventory</span>
        ${t.cond ? `<span class="badge ${t.cond === 'Good' ? 'measured' : 'warn'}">${esc(t.cond)} Health</span>` : ''}
      </div>
      <div class="kv-grid">
        <div class="kv-card"><div class="kv-k">Trunk DBH</div><div class="kv-v mono">${t.dbh}"</div></div>
        <div class="kv-card"><div class="kv-k">Est. Height</div><div class="kv-v mono">${t.h} ft</div></div>
        <div class="kv-card"><div class="kv-k">Crown Width</div><div class="kv-v mono">${t.cw} ft</div></div>
        <div class="kv-card"><div class="kv-k">Ground Elev</div><div class="kv-v mono">${t.gz} ft NAVD88</div></div>
        <div class="kv-card"><div class="kv-k">Tag #</div><div class="kv-v mono">${esc(t.tag || '—')}</div></div>
        <div class="kv-card"><div class="kv-k">Planted</div><div class="kv-v mono">${esc(t.yr || '—')}</div></div>
      </div>
      <div class="kv-card">
        <div class="kv-k">Location</div>
        <div class="kv-v">${esc(t.park || t.addr || t.street || 'Hoboken Right-of-Way')}</div>
      </div>
      <div class="insp-actions">
        <button class="primary-btn" id="btn-insp-walk-tree">Walk to This Tree →</button>
      </div>
    `;
    this.bodyEl.querySelector('#btn-insp-walk-tree')?.addEventListener('click', () => {
      this.onWalkTree?.(t);
    });
  }
}
