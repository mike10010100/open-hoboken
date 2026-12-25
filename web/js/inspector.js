/** Right-hand feature inspector with explicit measured vs. inferred provenance badges. */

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

export class Inspector {
  constructor({ onJump2D, onFly3D, onWalkBuilding }) {
    this.el = document.getElementById('inspector');
    this.kickerEl = document.getElementById('insp-kicker');
    this.titleEl = document.getElementById('insp-title');
    this.bodyEl = document.getElementById('insp-body');
    this.onJump2D = onJump2D;
    this.onFly3D = onFly3D;
    this.onWalkBuilding = onWalkBuilding;

    document.getElementById('btn-close-inspector').addEventListener('click', () => this.hide());
  }

  hide() {
    this.el.hidden = true;
  }

  showBuilding(b, surgeFt = 0) {
    this.el.hidden = false;
    this.kickerEl.textContent = b.hd ? `BUILDING · ${b.hd}` : 'BUILDING FOOTPRINT';
    this.titleEl.textContent = b.name || b.addr || `Block-Lot ${b.bl || b.id}`;

    const [hLabel, hKind] = H_SRC_LABELS[b.h_src] || ['Height Unknown', 'warn'];
    const fpLabel = b.fp_src === 'hoboken_gis'
      ? 'Hoboken Municipal Footprint'
      : (b.fp_src === 'osm_supplement' ? 'OpenStreetMap Supplement Footprint' : 'LiDAR-Detected New Structure');
    const flooded = surgeFt > 0 && b.gz < surgeFt;
    const roofSwatch = b.rgb
      ? `<span class="swatch" style="background:rgb(${b.rgb[0]},${b.rgb[1]},${b.rgb[2]})"></span>rgb(${b.rgb.join(', ')})`
      : 'Not sampled';

    const badges = [
      `<span class="badge ${b.fp_src === 'hoboken_gis' ? 'measured' : 'inferred'}">${esc(fpLabel)}</span>`,
      `<span class="badge ${hKind}">${esc(hLabel)}</span>`,
    ];
    if (b.rgb) badges.push('<span class="badge inferred">2025 Aerial Roof RGB</span>');
    if (b.gr) badges.push('<span class="badge measured">Green Roof / High NDVI</span>');
    if (b.dc) badges.push('<span class="badge warn">Post-2014 Build · Check Height</span>');
    if (flooded) badges.push(`<span class="badge danger">Inundated (+${(surgeFt - b.gz).toFixed(1)} ft)</span>`);

    const clsText = PROP_CLASS_LABELS[b.cls] || b.cls || '—';

    this.bodyEl.innerHTML = `
      <div class="badge-row">${badges.join('')}</div>
      <div class="kv-grid">
        <div class="kv-card"><div class="kv-k">Roof Height (AGL)</div><div class="kv-v mono">${b.h} ft</div></div>
        <div class="kv-card"><div class="kv-k">Ground Elevation</div><div class="kv-v mono">${b.gz} ft NAVD88</div></div>
        <div class="kv-card"><div class="kv-k">Peak / Roof Form</div><div class="kv-v mono">${b.ph} ft · ${esc(b.rf)}</div></div>
        <div class="kv-card"><div class="kv-k">Footprint Area</div><div class="kv-v mono">${Number(b.area || 0).toLocaleString()} sq ft</div></div>
        <div class="kv-card"><div class="kv-k">Block – Lot</div><div class="kv-v mono">${esc(b.bl || '—')}</div></div>
        <div class="kv-card"><div class="kv-k">Year Built</div><div class="kv-v mono">${esc(b.yr || '—')}</div></div>
        <div class="kv-card"><div class="kv-k">Zoning District</div><div class="kv-v mono">${esc(b.zone || '—')}</div></div>
        <div class="kv-card"><div class="kv-k">Units (2025)</div><div class="kv-v mono">${esc(b.u ?? '—')}</div></div>
        <div class="kv-card"><div class="kv-k">Flood Zone / ABFE</div><div class="kv-v mono">${esc(b.fld || 'X')}${b.abfe && b.abfe !== 'N/A' ? ` · ${esc(b.abfe)} ft` : ''}</div></div>
        <div class="kv-card"><div class="kv-k">Rent Control</div><div class="kv-v">${esc(b.rc || '—')}</div></div>
      </div>

      <div class="kv-card">
        <div class="kv-k">Property Class &amp; Address</div>
        <div class="kv-v">${esc(clsText)}</div>
        <div class="hint-text" style="margin-top:3px">${esc(b.addr || 'No street address linked')}</div>
      </div>

      <div class="kv-card">
        <div class="kv-k">2025 Aerial Roof Sample (NJOGIS 6-in COG)</div>
        <div class="kv-v mono" style="font-size:12px">${roofSwatch}${b.ndvi != null ? ` · NDVI ${b.ndvi}` : ''}</div>
      </div>

      ${b.shops && b.shops.length ? `
        <div class="insp-section-title">OpenStreetMap Ground-Floor POIs</div>
        <ul class="insp-list">${b.shops.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>
      ` : ''}

      <div class="insp-actions">
        <button class="primary-btn" id="btn-insp-walk">Walk This Block →</button>
        <button class="primary-btn" id="btn-insp-2d" style="background:rgba(30,41,59,0.92);border:1px solid rgba(148,163,184,0.35)">1930–2025 →</button>
      </div>
    `;

    this.bodyEl.querySelector('#btn-insp-walk').addEventListener('click', () => {
      this.onWalkBuilding?.(b);
    });
    this.bodyEl.querySelector('#btn-insp-2d').addEventListener('click', () => {
      this.onJump2D?.(b.lon, b.lat);
    });
  }

  showParcel(p, lon, lat) {
    this.el.hidden = false;
    this.kickerEl.textContent = p.hd ? `TAX PARCEL · ${p.hd}` : 'TAX PARCEL (MOD-IV)';
    this.titleEl.textContent = p.name || p.addr || `Block ${p.bl}`;

    const clsText = PROP_CLASS_LABELS[p.cls] || p.cls || '—';
    this.bodyEl.innerHTML = `
      <div class="badge-row">
        <span class="badge measured">NJGIN MOD-IV Composite</span>
        ${p.zone ? `<span class="badge inferred">Zone ${esc(p.zone)}</span>` : ''}
        ${p.redev ? `<span class="badge warn">Redev: ${esc(p.redev)}</span>` : ''}
        ${p.rc ? `<span class="badge">${esc('RC: ' + p.rc)}</span>` : ''}
      </div>
      <div class="kv-grid">
        <div class="kv-card"><div class="kv-k">Block – Lot</div><div class="kv-v mono">${esc(p.bl)}</div></div>
        <div class="kv-card"><div class="kv-k">Lot Area (GIS)</div><div class="kv-v mono">${Number(p.area_sqft || 0).toLocaleString()} sq ft</div></div>
        <div class="kv-card"><div class="kv-k">Year Built</div><div class="kv-v mono">${esc(p.yr || '—')}</div></div>
        <div class="kv-card"><div class="kv-k">Units / Condos</div><div class="kv-v mono">${esc(p.units ?? '—')}${p.condos ? ` (${p.condos} condos)` : ''}</div></div>
        <div class="kv-card"><div class="kv-k">Flood Zone</div><div class="kv-v mono">${esc(p.fld_zone || 'X')}${p.abfe_ft && p.abfe_ft !== 'N/A' ? ` · ABFE ${esc(p.abfe_ft)} ft` : ''}</div></div>
        <div class="kv-card"><div class="kv-k">Assessed Net Value</div><div class="kv-v mono">${p.net_val ? '$' + Number(p.net_val).toLocaleString() : '—'}</div></div>
      </div>
      <div class="kv-card">
        <div class="kv-k">Property Class</div>
        <div class="kv-v">${esc(clsText)}</div>
        ${p.bldg_desc ? `<div class="hint-text" style="margin-top:3px">MOD-IV Desc: ${esc(p.bldg_desc)}</div>` : ''}
      </div>
      <div class="insp-actions">
        <button class="primary-btn" id="btn-insp-3d">Fly to Parcel in 3D City →</button>
      </div>
    `;
    this.bodyEl.querySelector('#btn-insp-3d').addEventListener('click', () => {
      this.onFly3D?.(lon, lat);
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
    this.el.hidden = false;
    this.kickerEl.textContent = kind;
    this.titleEl.textContent = st.name;
    this.bodyEl.innerHTML = `
      <div class="badge-row">
        <span class="badge measured">NJ Transit / City GIS</span>
      </div>
      <div class="kv-grid">
        <div class="kv-card"><div class="kv-k">Elevation</div><div class="kv-v mono">${st.z} ft NAVD88</div></div>
        ${st.docks ? `<div class="kv-card"><div class="kv-k">Citi Bike Docks</div><div class="kv-v mono">${st.docks}</div></div>` : ''}
        ${st.stop_num ? `<div class="kv-card"><div class="kv-k">NJT Stop #</div><div class="kv-v mono">${esc(st.stop_num)}</div></div>` : ''}
        <div class="kv-card"><div class="kv-k">Coordinates</div><div class="kv-v mono">${st.lat.toFixed(4)}, ${st.lon.toFixed(4)}</div></div>
      </div>
    `;
  }
}
