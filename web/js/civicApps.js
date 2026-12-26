/**
 * Open Hoboken Phase 4: Civic Studios Suite (`CivicApps`)
 *
 * Hosts four dedicated civic explorers inside a clean responsive studio modal:
 * 1. Find a Tree (`trees`) — Search all 5,219 Hoboken street & park trees by species, street, park, DBH & health
 * 2. Curb Parking & Vision Zero (`parking`) — 3-scenario curb estimator, 176 daylighted corners, 468 ParkMobile zones, garages & EV chargers
 * 3. Every Lot, Zoning & Housing (`lots`) — Hoboken Ch. 196 zoning envelopes, housing units by decade (Pre-1890–2025) & 5,244 Lead Water Service Lines
 * 4. Printable Postcard Studio (`postcards`) — 1800×1200 Retina 6×4" Hoboken postcard rendered live from WebGL + site evidence
 */

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class CivicApps {
  constructor(data, callbacks) {
    this.data = data;
    this.cb = callbacks;
    this.activeTab = 'trees';

    // Tree filter state
    this.treeQuery = '';
    this.treeSpecies = '';
    this.treeCond = '';
    this.treeMinDbh = 0;

    // Parking scenario state
    this.parkingScenario = 'vz_current';
    this.parkingQuery = '';

    // Postcard state
    this.postcardTheme = 'linen';
    this.postcardTitle = 'Hoboken, New Jersey';
    this.postcardCaption = 'Mile Square City — Measured Terrain, Historic Brick & Hudson Waterfront';
    this.postcardShowBack = false;
    this.postcardImage = null;

    this.dialog = document.getElementById('civic-dialog');
    this.titleEl = document.getElementById('civic-dialog-title');
    this.bodyEl = document.getElementById('civic-body');

    document.getElementById('btn-close-civic')?.addEventListener('click', () => this.dialog?.close());
    this.dialog?.addEventListener('click', (e) => {
      if (e.target === this.dialog) this.dialog.close();
    });

    this._precomputeTrees();
  }

  _precomputeTrees() {
    const raw = this.data.trees?.trees || [];
    const spCounts = new Map();
    let maxDbh = 0;
    let champion = null;
    this.treeList = raw.map((t, idx) => {
      const obj = {
        idx,
        x: t[0], y: t[1], gz: t[2], h: t[3], cw: t[4],
        sp: t[5] || 'Street Tree',
        dbh: Number(t[6] || 0),
        tag: t[7] || '',
        addr: t[8] || '',
        street: t[9] || '',
        park: t[10] || '',
        cond: t[11] || '',
        yr: t[12] || '',
        lon: t[13], lat: t[14],
      };
      const k = obj.sp.toLowerCase();
      spCounts.set(k, (spCounts.get(k) || 0) + 1);
      if (obj.dbh > maxDbh) { maxDbh = obj.dbh; champion = obj; }
      return obj;
    });
    this.topSpecies = Array.from(spCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([name, count]) => ({ name, count }));
    this.championTree = champion;
    this.uniqueSpeciesCount = spCounts.size;
  }

  open(tab = 'trees') {
    this.activeTab = tab;
    if (tab === 'postcards') {
      this._captureSnapshotForPostcard();
    }
    this._render();
    this.dialog?.showModal();
  }

  _captureSnapshotForPostcard() {
    const snap = this.cb.onCapturePostcardContext?.();
    if (snap) {
      this.postcardImage = snap.dataUrl;
      if (snap.placeTitle) this.postcardTitle = snap.placeTitle;
      this.postcardMeta = snap;
    }
  }

  _render() {
    if (!this.bodyEl) return;
    const titles = {
      trees: 'Find a Tree in Hoboken (5,219 Street & Park Trees)',
      parking: 'Hoboken Curb Parking & Vision Zero Daylighting',
      lots: 'Every Lot: Zoning, Housing Eras & Water Service Lines',
      postcards: 'Printable Hoboken Postcard Studio',
    };
    if (this.titleEl) this.titleEl.textContent = titles[this.activeTab] || 'Open Hoboken Civic Studios';

    const navHtml = `
      <div class="segmented ev-tabs">
        <button class="seg ${this.activeTab === 'trees' ? 'active' : ''}" data-ctab="trees">🌳 Find a Tree</button>
        <button class="seg ${this.activeTab === 'parking' ? 'active' : ''}" data-ctab="parking">🅿 Parking &amp; VZ</button>
        <button class="seg ${this.activeTab === 'lots' ? 'active' : ''}" data-ctab="lots">🏛 Every Lot</button>
        <button class="seg ${this.activeTab === 'postcards' ? 'active' : ''}" data-ctab="postcards">📮 Postcards</button>
      </div>
    `;

    let inner = '';
    if (this.activeTab === 'trees') inner = this._renderTrees();
    else if (this.activeTab === 'parking') inner = this._renderParking();
    else if (this.activeTab === 'lots') inner = this._renderEveryLot();
    else if (this.activeTab === 'postcards') inner = this._renderPostcards();

    this.bodyEl.innerHTML = navHtml + inner;

    this.bodyEl.querySelectorAll('[data-ctab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeTab = btn.dataset.ctab;
        if (this.activeTab === 'postcards') this._captureSnapshotForPostcard();
        this._render();
      });
    });

    if (this.activeTab === 'trees') this._bindTrees();
    else if (this.activeTab === 'parking') this._bindParking();
    else if (this.activeTab === 'lots') this._bindEveryLot();
    else if (this.activeTab === 'postcards') this._bindPostcards();
  }

  /* ==================== 1. FIND A TREE ==================== */
  _filterTrees() {
    const q = this.treeQuery.trim().toLowerCase();
    const sp = this.treeSpecies.toLowerCase();
    const cond = this.treeCond.toLowerCase();
    const minD = this.treeMinDbh;
    return this.treeList.filter((t) => {
      if (sp && t.sp.toLowerCase() !== sp) return false;
      if (cond && t.cond.toLowerCase() !== cond) return false;
      if (minD > 0 && t.dbh < minD) return false;
      if (q) {
        const hay = `${t.sp} ${t.addr} ${t.street} ${t.park} ${t.tag}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  _renderTrees() {
    const filtered = this._filterTrees();
    const topMax = this.topSpecies[0]?.count || 1;
    const champ = this.championTree;
    return `
      <div class="ev-stats-bar">
        <div class="kv-card"><div class="kv-k">Live Trees</div><div class="kv-v mono">${this.treeList.length.toLocaleString()}</div></div>
        <div class="kv-card"><div class="kv-k">Species</div><div class="kv-v mono">${this.uniqueSpeciesCount}</div></div>
        <div class="kv-card"><div class="kv-k">Filtered Match</div><div class="kv-v mono">${filtered.length.toLocaleString()}</div></div>
        <div class="kv-card"><div class="kv-k">Largest Trunk</div><div class="kv-v mono">${champ ? `${champ.dbh}" DBH` : '—'}</div></div>
      </div>

      <div class="civic-filter-row">
        <input id="tree-search" type="search" value="${esc(this.treeQuery)}" placeholder="Search street, park (Church Square, Pier A), species, tag #…" />
        <select id="tree-species">
          <option value="">All Species (${this.uniqueSpeciesCount})</option>
          ${this.topSpecies.map((s) => `<option value="${esc(s.name)}" ${this.treeSpecies === s.name ? 'selected' : ''}>${esc(s.name)} (${s.count})</option>`).join('')}
        </select>
        <select id="tree-cond">
          <option value="">Any Health</option>
          <option value="good" ${this.treeCond === 'good' ? 'selected' : ''}>Good</option>
          <option value="fair" ${this.treeCond === 'fair' ? 'selected' : ''}>Fair</option>
          <option value="poor" ${this.treeCond === 'poor' ? 'selected' : ''}>Poor</option>
        </select>
        <select id="tree-dbh">
          <option value="0" ${this.treeMinDbh === 0 ? 'selected' : ''}>Any Size</option>
          <option value="12" ${this.treeMinDbh === 12 ? 'selected' : ''}>12"+ Mature</option>
          <option value="20" ${this.treeMinDbh === 20 ? 'selected' : ''}>20"+ Canopy</option>
          <option value="30" ${this.treeMinDbh === 30 ? 'selected' : ''}>30"+ Heritage</option>
        </select>
      </div>

      <div class="civic-bar-box">
        <div class="ctrl-label" style="margin-bottom:6px">Top Hoboken Canopy Species (2023 Municipal Inventory)</div>
        <div class="mini-bars">
          ${this.topSpecies.slice(0, 6).map((s) => `
            <button type="button" class="mini-bar-row" data-pick-sp="${esc(s.name)}">
              <span class="mini-bar-lbl">${esc(s.name)}</span>
              <span class="mini-bar-track"><i style="width:${Math.round((s.count / topMax) * 100)}%"></i></span>
              <span class="mini-bar-val mono">${s.count}</span>
            </button>
          `).join('')}
        </div>
      </div>

      <div class="ev-list">
        ${filtered.slice(0, 45).map((t) => `
          <div class="ev-card">
            <div class="ev-card-head">
              <div>
                <strong style="text-transform:capitalize">${esc(t.sp)}</strong>
                <div class="hint-text">${esc(t.park || t.addr || t.street || 'Hoboken ROW')}${t.tag ? ` · Tag #${esc(t.tag)}` : ''}${t.yr ? ` · ${esc(t.yr)}` : ''}</div>
              </div>
              <span class="badge ${t.cond === 'Good' ? 'measured' : (t.cond === 'Poor' ? 'warn' : 'inferred')}">${esc(t.cond || 'Recorded')} · ${t.dbh}" DBH</span>
            </div>
            <div class="ev-card-actions">
              <button class="chip" data-tree-fly="${t.idx}">Fly in 3D →</button>
              <button class="chip" data-tree-walk="${t.idx}">Walk to Tree →</button>
            </div>
          </div>
        `).join('') || '<p class="hint-text">No trees match your current filters.</p>'}
      </div>
    `;
  }

  _bindTrees() {
    this.bodyEl.querySelector('#tree-search')?.addEventListener('input', (e) => {
      this.treeQuery = e.target.value;
      this._render();
      const el = this.bodyEl.querySelector('#tree-search');
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    });
    this.bodyEl.querySelector('#tree-species')?.addEventListener('change', (e) => { this.treeSpecies = e.target.value; this._render(); });
    this.bodyEl.querySelector('#tree-cond')?.addEventListener('change', (e) => { this.treeCond = e.target.value; this._render(); });
    this.bodyEl.querySelector('#tree-dbh')?.addEventListener('change', (e) => { this.treeMinDbh = Number(e.target.value); this._render(); });
    this.bodyEl.querySelectorAll('[data-pick-sp]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.treeSpecies = this.treeSpecies === btn.dataset.pickSp ? '' : btn.dataset.pickSp;
        this._render();
      });
    });
    this.bodyEl.querySelectorAll('[data-tree-fly]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const t = this.treeList[Number(btn.dataset.treeFly)];
        if (!t) return;
        this.dialog?.close();
        this.cb.onFlyTree?.(t);
      });
    });
    this.bodyEl.querySelectorAll('[data-tree-walk]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const t = this.treeList[Number(btn.dataset.treeWalk)];
        if (!t) return;
        this.dialog?.close();
        this.cb.onWalkTree?.(t);
      });
    });
  }

  /* ==================== 2. PARKING & VISION ZERO DAYLIGHTING ==================== */
  _renderParking() {
    const c = this.data.civic;
    if (!c) return '<p class="hint-text">Civic parking dataset not loaded.</p>';
    const ps = c.parking_summary;
    const scKey = this.parkingScenario;
    const scField = scKey === 'vz_current' ? 'vz' : (scKey === 'nj_statute' ? 'nj' : 'pre');
    const q = this.parkingQuery.trim().toLowerCase();
    const streets = (c.parking_streets || []).filter((s) => !q || s.street.toLowerCase().includes(q));
    const vzDiff = ps.scenarios.pre_daylighting.spaces - ps.scenarios.vz_current.spaces;

    return `
      <div class="ev-stats-bar">
        <div class="kv-card"><div class="kv-k">Est. Curb Spaces</div><div class="kv-v mono">${ps.scenarios[scKey].spaces.toLocaleString()}</div></div>
        <div class="kv-card"><div class="kv-k">ParkMobile Zones</div><div class="kv-v mono">${ps.parkmobile_segments}</div></div>
        <div class="kv-card"><div class="kv-k">Vision Zero Corners</div><div class="kv-v mono">${ps.daylighted_corners}</div></div>
        <div class="kv-card"><div class="kv-k">City EV Chargers</div><div class="kv-v mono">${(c.ev_chargers || []).reduce((a, e) => a + (e.ports || 0), 0)} ports</div></div>
      </div>

      <div class="segmented">
        <button class="seg ${scKey === 'vz_current' ? 'active' : ''}" data-psc="vz_current">Current Vision Zero (25′)</button>
        <button class="seg ${scKey === 'nj_statute' ? 'active' : ''}" data-psc="nj_statute">Strict NJ Statute (50′)</button>
        <button class="seg ${scKey === 'pre_daylighting' ? 'active' : ''}" data-psc="pre_daylighting">Pre-Daylighting Baseline</button>
      </div>

      <div class="insp-actions">
        <button class="primary-btn" id="btn-toggle-parking-3d">Show ParkMobile Zones &amp; Vision Zero Pins in 3D →</button>
      </div>

      <p class="hint-text">
        <strong>Scenario trade-off:</strong> Hoboken’s Vision Zero 25 ft corner daylighting reserves roughly <strong>~${vzDiff.toLocaleString()}</strong> corner curb spaces citywide to protect pedestrian sightlines (contributing to 7+ consecutive years without a traffic fatality). ${esc(ps.method_note)}
      </p>

      <div class="civic-filter-row">
        <input id="parking-search" type="search" value="${esc(this.parkingQuery)}" placeholder="Filter streets (e.g. Washington St, Park Ave, Willow Ave, 1st St)…" />
      </div>

      <div class="civic-table-wrap">
        <table class="civic-table">
          <thead>
            <tr><th>Street</th><th>Blocks</th><th>Est. Spaces</th><th>Metered Blks</th><th>VZ Corners</th><th></th></tr>
          </thead>
          <tbody>
            ${streets.slice(0, 30).map((s) => `
              <tr>
                <td><strong>${esc(s.street)}</strong></td>
                <td class="mono">${s.blocks}</td>
                <td class="mono">${s[scField].toLocaleString()}</td>
                <td class="mono">${s.metered}</td>
                <td class="mono">${s.dl_corners}</td>
                <td><button class="chip" data-fly-xy="${s.x},${s.y},${s.gz}">Fly →</button></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>

      <div class="insp-section-title">Municipal Garages &amp; Public EV Charging</div>
      <div class="ev-list">
        ${(c.garages || []).map((g) => `
          <div class="ev-card">
            <div class="ev-card-head">
              <strong>${esc(g.name)}</strong>
              <button class="chip" data-fly-xy="${g.x},${g.y},15">Fly →</button>
            </div>
            <div class="hint-text">${esc(g.info)}</div>
          </div>
        `).join('')}
        ${(c.ev_chargers || []).map((e) => `
          <div class="ev-card">
            <div class="ev-card-head">
              <div><strong>⚡ ${esc(e.loc)}</strong> <span class="hint-text">· ${esc(e.type)} (${e.ports} ports)</span></div>
              <button class="chip" data-fly-xy="${e.x},${e.y},${e.gz}">Fly →</button>
            </div>
          </div>
        `).join('')}
      </div>
    `;
  }

  _bindParking() {
    this.bodyEl.querySelectorAll('[data-psc]').forEach((btn) => {
      btn.addEventListener('click', () => { this.parkingScenario = btn.dataset.psc; this._render(); });
    });
    this.bodyEl.querySelector('#parking-search')?.addEventListener('input', (e) => {
      this.parkingQuery = e.target.value;
      this._render();
      const el = this.bodyEl.querySelector('#parking-search');
      if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    });
    this.bodyEl.querySelector('#btn-toggle-parking-3d')?.addEventListener('click', () => {
      this.dialog?.close();
      this.cb.onEnableParkingLayer3D?.();
    });
    this.bodyEl.querySelectorAll('[data-fly-xy]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [x, y, gz] = btn.dataset.flyXy.split(',').map(Number);
        this.dialog?.close();
        this.cb.onFlyLocal?.(x, y, gz || 15);
      });
    });
  }

  /* ==================== 3. EVERY LOT, ZONING & HOUSING ==================== */
  _renderEveryLot() {
    const c = this.data.civic;
    if (!c) return '<p class="hint-text">Civic zoning dataset not loaded.</p>';
    const eras = c.housing_eras || [];
    const maxUnits = Math.max(1, ...eras.map((e) => e.units));
    const totalUnits = eras.reduce((a, e) => a + e.units, 0);
    const lsl = c.lsl_summary || {};
    const mainLead = lsl.by_category?.Lead || 0;
    const propLead = lsl.by_property_category?.Lead || 0;
    const propCopper = lsl.by_property_category?.Copper || 0;

    return `
      <div class="ev-stats-bar">
        <div class="kv-card"><div class="kv-k">Base Tax Lots</div><div class="kv-v mono">${(this.data.parcels?.features?.length || 0).toLocaleString()}</div></div>
        <div class="kv-card"><div class="kv-k">Dated Housing Units</div><div class="kv-v mono">${totalUnits.toLocaleString()}</div></div>
        <div class="kv-card"><div class="kv-k">LSL Copper (Prop)</div><div class="kv-v mono">${propCopper.toLocaleString()}</div></div>
        <div class="kv-card"><div class="kv-k">LSL Lead Flagged</div><div class="kv-v mono">${mainLead}M / ${propLead}P</div></div>
      </div>

      <div class="civic-bar-box">
        <div class="ctrl-label" style="margin-bottom:6px">Hoboken Housing Units by Era Built (MOD-IV Year × July 2025 Unit Counts)</div>
        <div class="era-chart">
          ${eras.map((e) => `
            <div class="era-col" title="${esc(e.era)}: ${e.units.toLocaleString()} units across ${e.lots} lots">
              <div class="era-val mono">${e.units >= 1000 ? (e.units / 1000).toFixed(1) + 'k' : e.units}</div>
              <div class="era-bar-wrap"><div class="era-bar" style="height:${Math.max(4, Math.round((e.units / maxUnits) * 100))}%"></div></div>
              <div class="era-lbl">${esc(e.era.replace('20', '’').replace('19', '’').replace('18', '’'))}</div>
            </div>
          `).join('')}
        </div>
      </div>

      <div class="insp-section-title">Every Lot by Hoboken Zoning District (Ch. 196 Reference)</div>
      <div class="civic-table-wrap">
        <table class="civic-table">
          <thead>
            <tr><th>Zone</th><th>Lots</th><th>Units</th><th>Med / Max Ht</th><th>Ch. 196 Ref</th><th>Flood Lots</th><th></th></tr>
          </thead>
          <tbody>
            ${(c.zoning_summary || []).map((z) => `
              <tr>
                <td><strong>${esc(z.zone)}</strong><div class="hint-text" style="font-size:10px">${esc(z.desc)}</div></td>
                <td class="mono">${z.lots}</td>
                <td class="mono">${z.units.toLocaleString()}</td>
                <td class="mono">${z.median_h_ft ?? '—'}′ / ${z.max_h_ft ?? '—'}′</td>
                <td class="mono">${z.ref_max_ft ? `${z.ref_max_ft}′` : 'Plan'}</td>
                <td class="mono">${z.flood_lots}</td>
                <td><button class="chip" data-fly-xy="${z.x},${z.y},30">Fly →</button></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>

      <p class="hint-text">
        <strong>Methods &amp; limits:</strong> Zoning envelopes summarize typical Chapter 196 height limits for civic context only—redevelopment plans (RPA), historic overlays, variances, and DFE flood-elevation bonuses alter legal bulk rules. Always confirm with official Hoboken Zoning &amp; Construction records. Click any building on the map to inspect its 2023 Lead Water Service Line status.
      </p>
    `;
  }

  _bindEveryLot() {
    this.bodyEl.querySelectorAll('[data-fly-xy]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [x, y, gz] = btn.dataset.flyXy.split(',').map(Number);
        this.dialog?.close();
        this.cb.onFlyLocal?.(x, y, gz || 30);
      });
    });
  }

  /* ==================== 4. PRINTABLE POSTCARD STUDIO ==================== */
  _renderPostcards() {
    return `
      <div class="civic-filter-row">
        <input id="pc-title" type="text" value="${esc(this.postcardTitle)}" placeholder="Postcard Headline" />
        <select id="pc-theme">
          <option value="linen" ${this.postcardTheme === 'linen' ? 'selected' : ''}>Classic Vintage Linen</option>
          <option value="blueprint" ${this.postcardTheme === 'blueprint' ? 'selected' : ''}>Subterranean Blueprint</option>
          <option value="sunset" ${this.postcardTheme === 'sunset' ? 'selected' : ''}>Hudson Waterfront Sunset</option>
        </select>
      </div>
      <div class="civic-filter-row">
        <input id="pc-caption" type="text" value="${esc(this.postcardCaption)}" placeholder="Subtitle / block memory" />
        <button class="chip" id="btn-pc-recapture">📷 Recapture Live View</button>
        <button class="chip ${this.postcardShowBack ? 'active' : ''}" id="btn-pc-flip">${this.postcardShowBack ? 'Show Front' : 'Flip Back'}</button>
      </div>

      <div class="postcard-preview-wrap">
        <canvas id="postcard-canvas" width="1200" height="800" class="postcard-canvas"></canvas>
      </div>

      <div class="insp-actions">
        <button class="primary-btn" id="btn-pc-download">⬇ Download Printable 6×4" PNG</button>
        <button class="secondary-btn" id="btn-pc-print">🖨 Print Postcard</button>
      </div>
    `;
  }

  _bindPostcards() {
    const draw = () => this._drawPostcardCanvas();
    this.bodyEl.querySelector('#pc-title')?.addEventListener('input', (e) => { this.postcardTitle = e.target.value; draw(); });
    this.bodyEl.querySelector('#pc-caption')?.addEventListener('input', (e) => { this.postcardCaption = e.target.value; draw(); });
    this.bodyEl.querySelector('#pc-theme')?.addEventListener('change', (e) => { this.postcardTheme = e.target.value; draw(); });
    this.bodyEl.querySelector('#btn-pc-recapture')?.addEventListener('click', () => {
      this._captureSnapshotForPostcard();
      draw();
    });
    this.bodyEl.querySelector('#btn-pc-flip')?.addEventListener('click', () => {
      this.postcardShowBack = !this.postcardShowBack;
      this._render();
    });
    this.bodyEl.querySelector('#btn-pc-download')?.addEventListener('click', () => {
      const cvs = this.bodyEl.querySelector('#postcard-canvas');
      if (!cvs) return;
      const a = document.createElement('a');
      a.href = cvs.toDataURL('image/png');
      a.download = `open-hoboken-postcard-${Date.now()}.png`;
      a.click();
    });
    this.bodyEl.querySelector('#btn-pc-print')?.addEventListener('click', () => {
      const cvs = this.bodyEl.querySelector('#postcard-canvas');
      if (!cvs) return;
      const url = cvs.toDataURL('image/png');
      const w = window.open('', '_blank', 'width=960,height=660');
      if (w) {
        w.document.write(`<html><body style="margin:0;display:flex;align-items:center;justify-content:center;background:#fff"><img src="${url}" style="max-width:100%;height:auto" onload="window.print()"/></body></html>`);
        w.document.close();
      }
    });
    draw();
  }

  _drawPostcardCanvas() {
    const cvs = this.bodyEl.querySelector('#postcard-canvas');
    if (!cvs) return;
    const ctx = cvs.getContext('2d');
    const W = cvs.width;
    const H = cvs.height;

    const themes = {
      linen: { frame: '#f6efe2', ink: '#1e293b', accent: '#b45309', sub: '#64748b' },
      blueprint: { frame: '#0a1628', ink: '#e0f2fe', accent: '#38bdf8', sub: '#94a3b8' },
      sunset: { frame: '#1f1629', ink: '#fef3c7', accent: '#f97316', sub: '#cbd5e1' },
    };
    const th = themes[this.postcardTheme] || themes.linen;

    ctx.fillStyle = th.frame;
    ctx.fillRect(0, 0, W, H);

    // Inner vintage border
    ctx.strokeStyle = th.accent;
    ctx.lineWidth = 4;
    ctx.strokeRect(20, 20, W - 40, H - 40);

    const meta = this.postcardMeta || {};
    if (this.postcardShowBack) {
      // Vintage postcard back!
      ctx.fillStyle = th.ink;
      ctx.font = '700 26px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillText('POST CARD  ·  OPEN HOBOKEN', W / 2, 74);

      // Vertical center divider
      ctx.strokeStyle = th.sub;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(W / 2, 110);
      ctx.lineTo(W / 2, H - 60);
      ctx.stroke();

      // Left side: site note + provenance colophon
      ctx.textAlign = 'left';
      ctx.fillStyle = th.accent;
      ctx.font = '700 20px system-ui, sans-serif';
      ctx.fillText(this.postcardTitle || 'Hoboken, NJ', 56, 154);

      ctx.fillStyle = th.ink;
      ctx.font = '18px Georgia, serif';
      const note = meta.nearestEvidence?.detail || this.postcardCaption;
      this._wrapText(ctx, note, 56, 196, W / 2 - 96, 28, 10);

      ctx.fillStyle = th.sub;
      ctx.font = '14px ui-monospace, monospace';
      ctx.fillText(`VIEW: ${(meta.mode || '3D').toUpperCase()}  |  SUN: ${meta.sunLabel || '2:30 PM'}`, 56, H - 120);
      ctx.fillText(`ELEV: ${meta.elevLabel || 'NAVD88'}  |  CRS: EPSG:3424`, 56, H - 94);
      ctx.fillText('DATA: Hoboken GIS · NJOGIS 2025 · USGS 3DEP · Overture 2026', 56, H - 68);

      // Right side: Stamp box + address lines
      ctx.strokeStyle = th.accent;
      ctx.strokeRect(W - 190, 118, 128, 148);
      ctx.textAlign = 'center';
      ctx.fillStyle = th.accent;
      ctx.font = '700 15px ui-monospace, monospace';
      ctx.fillText('MILE SQUARE', W - 126, 178);
      ctx.fillText('07030', W - 126, 204);
      ctx.font = '12px ui-monospace, monospace';
      ctx.fillText('OPEN DATA', W - 126, 230);

      ctx.strokeStyle = th.sub;
      for (let i = 0; i < 4; i++) {
        const y = 390 + i * 74;
        ctx.beginPath();
        ctx.moveTo(W / 2 + 44, y);
        ctx.lineTo(W - 60, y);
        ctx.stroke();
      }
      return;
    }

    // Front of Postcard: live WebGL render framed cleanly!
    const padX = 42;
    const padTop = 42;
    const imgW = W - padX * 2;
    const imgH = H - 178;

    const finishOverlay = () => {
      // Crisp title band below photo
      ctx.fillStyle = th.frame;
      ctx.fillRect(24, padTop + imgH, W - 48, H - (padTop + imgH) - 24);

      ctx.textAlign = 'left';
      ctx.fillStyle = th.accent;
      ctx.font = '700 15px ui-monospace, monospace';
      ctx.fillText('GREETINGS FROM HOBOKEN, NJ  ·  MILE SQUARE DIGITAL TWIN', padX, padTop + imgH + 38);

      ctx.fillStyle = th.ink;
      ctx.font = '700 34px Georgia, serif';
      ctx.fillText((this.postcardTitle || 'Hoboken, NJ').slice(0, 42), padX, padTop + imgH + 78);

      ctx.fillStyle = th.sub;
      ctx.font = '16px system-ui, sans-serif';
      ctx.fillText((this.postcardCaption || '').slice(0, 86), padX, padTop + imgH + 108);

      ctx.textAlign = 'right';
      ctx.font = '600 14px ui-monospace, monospace';
      ctx.fillStyle = th.accent;
      ctx.fillText(meta.sunLabel || '40.7448° N, 74.0324° W', W - padX, padTop + imgH + 78);
      ctx.fillStyle = th.sub;
      ctx.fillText(meta.elevLabel || 'EPSG:3424 · NAVD88', W - padX, padTop + imgH + 106);
    };

    if (this.postcardImage) {
      const img = new Image();
      img.onload = () => {
        ctx.save();
        ctx.beginPath();
        ctx.rect(padX, padTop, imgW, imgH);
        ctx.clip();
        // Cover-fit image cleanly
        const scale = Math.max(imgW / img.width, imgH / img.height);
        const dw = img.width * scale;
        const dh = img.height * scale;
        ctx.drawImage(img, padX + (imgW - dw) * 0.5, padTop + (imgH - dh) * 0.5, dw, dh);
        ctx.restore();
        ctx.strokeStyle = 'rgba(148,163,184,0.35)';
        ctx.lineWidth = 2;
        ctx.strokeRect(padX, padTop, imgW, imgH);
        finishOverlay();
      };
      img.src = this.postcardImage;
    } else {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(padX, padTop, imgW, imgH);
      finishOverlay();
    }
  }

  _wrapText(ctx, text, x, y, maxW, lineH, maxLines = 8) {
    const words = String(text || '').split(/\s+/);
    let line = '';
    let row = 0;
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width > maxW && line) {
        ctx.fillText(line, x, y + row * lineH);
        line = w;
        row++;
        if (row >= maxLines) return;
      } else {
        line = test;
      }
    }
    if (line && row < maxLines) ctx.fillText(line, x, y + row * lineH);
  }
}
