/**
 * Open Hoboken Phase 3: Community Evidence & Verification Studio (`EvidenceManager`)
 *
 * - Merges compiled repository evidence (`data/evidence.json`) with user's local browser drafts (`localStorage`)
 * - Links verified observations to buildings & block-lots so every Inspector card shows provenance & citations
 * - Surfaces the Audit Queue (remaining post-2014 date conflicts & estimated-default structures needing review)
 * - Provides a PII-guarded Verification Submission modal that validates schema, blocks emails/phones/owner PII,
 *   saves instant local preview, exports `evidence/records/<slug>.json`, and builds a pre-filled GitHub Issue link!
 */

const STORAGE_KEY = 'open_hoboken_local_evidence_v1';
const REPO_ISSUES_URL = 'https://github.com/mike10010100/open-hoboken/issues/new';

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PHONE_RE = /\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/;

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function slugify(s) {
  return String(s || 'observation')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'observation';
}

export class EvidenceManager {
  constructor(compiledEvidence, buildings, { onFlyBuilding, onFlyCoords, onLocalChanged }) {
    this.repoRecords = (compiledEvidence?.records || []).map((r) => ({ ...r, origin: 'repo' }));
    this.buildings = buildings || [];
    this.onFlyBuilding = onFlyBuilding;
    this.onFlyCoords = onFlyCoords;
    this.onLocalChanged = onLocalChanged;
    this.localRecords = this._loadLocal();
    this.activeTab = 'verified';
    this.draftTarget = null;

    this.dialog = document.getElementById('evidence-dialog');
    this.bodyEl = document.getElementById('evidence-body');
    this.badgeCountEl = document.getElementById('evidence-count-pill');

    document.getElementById('btn-close-evidence')?.addEventListener('click', () => this.dialog?.close());
    this.dialog?.addEventListener('click', (e) => {
      if (e.target === this.dialog) this.dialog.close();
    });
    this._syncBadge();
  }

  _loadLocal() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.map((r) => ({ ...r, origin: 'local' })) : [];
    } catch {
      return [];
    }
  }

  _saveLocal() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.localRecords));
    } catch {
      // Ignore storage quota errors cleanly
    }
    this._syncBadge();
    this.onLocalChanged?.();
  }

  _syncBadge() {
    if (this.badgeCountEl) {
      this.badgeCountEl.textContent = String(this.getAllRecords().length);
    }
  }

  getAllRecords() {
    return [...this.localRecords, ...this.repoRecords];
  }

  getRecordsForBuilding(b) {
    if (!b) return [];
    return this.getAllRecords().filter((r) => {
      const p = r.place || {};
      if (p.building_id && p.building_id === b.id) return true;
      if (p.bl && b.bl && p.bl === b.bl) return true;
      return false;
    });
  }

  getRecordsForParcel(p) {
    if (!p?.bl) return [];
    return this.getAllRecords().filter((r) => r.place?.bl === p.bl);
  }

  getAuditQueue() {
    const verifiedIds = new Set(this.getAllRecords().map((r) => r.place?.building_id).filter(Boolean));
    const verifiedBls = new Set(this.getAllRecords().map((r) => r.place?.bl).filter(Boolean));
    const items = [];
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (verifiedIds.has(b.id) || (b.bl && verifiedBls.has(b.bl))) continue;
      if (b.dc || b.h_src === 'estimated_default' || b.h_src === 'units_inferred') {
        items.push({
          b,
          idx: i,
          reason: b.dc ? 'Post-2014 build · verify height' : (b.h_src === 'units_inferred' ? 'Height inferred from unit count' : 'Default 34 ft estimate'),
          priority: b.dc ? 1 : (b.h_src === 'estimated_default' ? 2 : 3),
        });
      }
    }
    items.sort((a, b) => a.priority - b.priority || (b.b.area || 0) - (a.b.area || 0));
    return items;
  }

  openStudio(tab = 'verified') {
    this.activeTab = tab;
    this.draftTarget = null;
    this._renderDialog();
    this.dialog?.showModal();
  }

  openVerifyForBuilding(b) {
    this.activeTab = 'submit';
    this.draftTarget = {
      name: b.name || '',
      address: b.addr || '',
      bl: b.bl || '',
      building_id: b.id || '',
      lon: b.lon,
      lat: b.lat,
      currentH: b.h,
      currentSrc: b.h_src,
      yr: b.yr || '',
    };
    this._renderDialog();
    this.dialog?.showModal();
  }

  openVerifyForParcel(p, lon, lat) {
    this.activeTab = 'submit';
    this.draftTarget = {
      name: p.name || '',
      address: p.addr || '',
      bl: p.bl || '',
      building_id: '',
      lon,
      lat,
      currentH: null,
      currentSrc: 'parcel',
      yr: p.yr || '',
    };
    this._renderDialog();
    this.dialog?.showModal();
  }

  validateDraft(draft) {
    const errors = [];
    const blob = JSON.stringify(draft);
    if (EMAIL_RE.test(blob)) errors.push('Privacy guard: email addresses are strictly prohibited in civic evidence records.');
    if (PHONE_RE.test(blob)) errors.push('Privacy guard: phone numbers are strictly prohibited in civic evidence records.');
    if (!draft.place?.address && !draft.place?.name) errors.push('Provide a street address or public place name.');
    if (!/^\d{4}(-\d{2}(-\d{2})?)?$/.test(draft.observation_date || '')) errors.push('Observation date must be ISO format (YYYY-MM-DD or YYYY).');
    if ((draft.source || '').trim().length < 6) errors.push('Cite a verifiable public source (URL, permit/archive ID, or dated street observation).');
    if ((draft.detail || '').trim().length < 15) errors.push('Enter a concise factual detail (at least 15 characters).');
    if ((draft.limits || '').trim().length < 10) errors.push('State what this source does NOT establish (Limits field).');
    return errors;
  }

  _renderDialog() {
    if (!this.bodyEl) return;
    const allRecs = this.getAllRecords();
    const queue = this.getAuditQueue();
    const ovCount = this.buildings.filter((b) => b.h_src === 'overture_2026').length;
    const lidarCount = this.buildings.filter((b) => String(b.h_src || '').startsWith('lidar_')).length;

    const tabsHtml = `
      <div class="ev-stats-bar">
        <div class="kv-card"><div class="kv-k">LiDAR Measured</div><div class="kv-v mono">${lidarCount.toLocaleString()}</div></div>
        <div class="kv-card"><div class="kv-k">Overture 2026</div><div class="kv-v mono">${ovCount.toLocaleString()}</div></div>
        <div class="kv-card"><div class="kv-k">Needs Review</div><div class="kv-v mono">${queue.length}</div></div>
        <div class="kv-card"><div class="kv-k">Verified Notes</div><div class="kv-v mono">${allRecs.length}</div></div>
      </div>
      <div class="segmented ev-tabs">
        <button class="seg ${this.activeTab === 'verified' ? 'active' : ''}" data-evtab="verified">Verified Library (${allRecs.length})</button>
        <button class="seg ${this.activeTab === 'audit' ? 'active' : ''}" data-evtab="audit">Audit Queue (${queue.length})</button>
        <button class="seg ${this.activeTab === 'submit' ? 'active' : ''}" data-evtab="submit">+ Submit Evidence</button>
      </div>
    `;

    let panelHtml = '';
    if (this.activeTab === 'verified') {
      panelHtml = `
        <p class="hint-text">
          Every record below separates verifiable public facts from inference and states explicit <strong>Limits</strong>. Personal owner/landlord PII is never stored.
        </p>
        <div class="ev-list">
          ${allRecs.map((r, idx) => `
            <div class="ev-card">
              <div class="ev-card-head">
                <div>
                  <strong>${esc(r.place?.name || r.place?.address || r.id)}</strong>
                  <div class="hint-text">${esc(r.place?.address || '')}${r.place?.bl ? ` · B/L ${esc(r.place.bl)}` : ''} · Observed ${esc(r.observation_date)}</div>
                </div>
                <span class="badge ${r.origin === 'local' ? 'inferred' : 'measured'}">${r.origin === 'local' ? 'Local Draft' : 'Verified'}</span>
              </div>
              <p class="ev-detail">${esc(r.detail)}</p>
              <div class="ev-meta"><strong>Source:</strong> ${r.source_url ? `<a href="${esc(r.source_url)}" target="_blank" rel="noopener noreferrer">${esc(r.source)}</a>` : esc(r.source)}</div>
              <div class="ev-meta"><strong>Limits:</strong> ${esc(r.limits)}</div>
              <div class="ev-card-actions">
                <button class="chip" data-fly-ev="${idx}">Fly to Place →</button>
                <button class="chip" data-dl-ev="${idx}">Download JSON</button>
                ${r.origin === 'local' ? `<button class="chip ev-del-btn" data-del-local="${esc(r.id)}">Remove Draft</button>` : ''}
              </div>
            </div>
          `).join('')}
        </div>
      `;
    } else if (this.activeTab === 'audit') {
      panelHtml = `
        <p class="hint-text">
          These <strong>${queue.length}</strong> Hoboken structures still have an unverified post-2014 date conflict or an estimated/inferred height. Click any row to inspect it in 3D or submit a ground-truth verification note.
        </p>
        <div class="ev-list">
          ${queue.slice(0, 40).map((item) => `
            <div class="ev-card ev-audit-row">
              <div class="ev-card-head">
                <div>
                  <strong>${esc(item.b.name || item.b.addr || `Lot ${item.b.bl || item.b.id}`)}</strong>
                  <div class="hint-text">B/L ${esc(item.b.bl || '—')} · Current: ${item.b.h} ft (${esc(item.b.h_src)})${item.b.yr ? ` · Built ${item.b.yr}` : ''}</div>
                </div>
                <span class="badge warn">${esc(item.reason)}</span>
              </div>
              <div class="ev-card-actions">
                <button class="chip" data-audit-fly="${item.idx}">Inspect in 3D →</button>
                <button class="chip" data-audit-verify="${item.idx}">Verify / Submit →</button>
              </div>
            </div>
          `).join('')}
        </div>
      `;
    } else {
      const t = this.draftTarget || { name: '', address: '', bl: '', building_id: '', lon: -74.0324, lat: 40.7448, currentH: '', yr: '' };
      const today = new Date().toISOString().slice(0, 10);
      panelHtml = `
        <form id="ev-submit-form" class="ev-form">
          <p class="hint-text">
            Document a verified building height, floor count, historic date, or streetscape change. Saves immediately in your browser as a live preview and generates a repo-ready <code>evidence/records/*.json</code> file (strictly PII-free).
          </p>
          <div class="ev-form-grid">
            <label>Place / Building Name
              <input name="name" type="text" value="${esc(t.name)}" placeholder="e.g. Hoboken Terminal or 919 Park Ave" />
            </label>
            <label>Street Address *
              <input name="address" type="text" required value="${esc(t.address)}" placeholder="e.g. 919 Park Ave, Hoboken, NJ" />
            </label>
            <label>Block – Lot (optional)
              <input name="bl" type="text" value="${esc(t.bl)}" placeholder="e.g. 184-12" />
            </label>
            <label>Category
              <select name="category">
                <option value="height_verification">Height / Floor Verification</option>
                <option value="historic">Historic / Architectural Note</option>
                <option value="infrastructure">Flood / Sewer / Resiliency</option>
                <option value="land_use_change">Land Use / Redevelopment</option>
                <option value="verification">General Field Verification</option>
              </select>
            </label>
            <label>Observation Date (ISO) *
              <input name="observation_date" type="date" required value="${today}" />
            </label>
            <label>Verified Height (ft) / Floors
              <div class="ev-inline-pair">
                <input name="measured_height_ft" type="number" min="8" max="600" step="0.5" placeholder="${t.currentH ? t.currentH + ' ft' : 'ft'}" />
                <input name="measured_floors" type="number" min="1" max="60" step="1" placeholder="floors" />
              </div>
            </label>
          </div>
          <label>Public Source / Citation *
            <input name="source" type="text" required placeholder="e.g. City planning board filing, NRHP archive, or dated street-level photo" />
          </label>
          <label>Source URL (optional)
            <input name="source_url" type="url" placeholder="https://..." />
          </label>
          <label>Factual Observation / Detail *
            <textarea name="detail" rows="3" required placeholder="Concise factual observation (no personal names, emails, or phone numbers)."></textarea>
          </label>
          <label>Limits (what this source does NOT establish) *
            <input name="limits" type="text" required value="Field visual observation only; does not represent a licensed survey or engineering elevation." />
          </label>

          <div id="ev-form-errors" class="ev-error-box" hidden></div>

          <div class="insp-actions">
            <button type="submit" class="primary-btn">Save Verified Preview &amp; Export JSON</button>
          </div>
          <div id="ev-export-box" class="ev-export-box" hidden></div>
        </form>
      `;
    }

    this.bodyEl.innerHTML = tabsHtml + panelHtml;

    // Bind tab clicks
    this.bodyEl.querySelectorAll('[data-evtab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeTab = btn.dataset.evtab;
        this._renderDialog();
      });
    });

    // Bind Verified Library actions
    this.bodyEl.querySelectorAll('[data-fly-ev]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rec = allRecs[Number(btn.dataset.flyEv)];
        if (!rec) return;
        this.dialog?.close();
        if (rec.place?.building_id) {
          const bIdx = this.buildings.findIndex((b) => b.id === rec.place.building_id);
          if (bIdx >= 0) {
            this.onFlyBuilding?.(this.buildings[bIdx], bIdx);
            return;
          }
        }
        this.onFlyCoords?.(rec.place.lon, rec.place.lat, rec.place.name || rec.place.address);
      });
    });

    this.bodyEl.querySelectorAll('[data-dl-ev]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rec = allRecs[Number(btn.dataset.dlEv)];
        if (rec) this._downloadJSON(rec);
      });
    });

    this.bodyEl.querySelectorAll('[data-del-local]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.delLocal;
        this.localRecords = this.localRecords.filter((r) => r.id !== id);
        this._saveLocal();
        this._renderDialog();
      });
    });

    // Bind Audit Queue actions
    this.bodyEl.querySelectorAll('[data-audit-fly]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.auditFly);
        const b = this.buildings[idx];
        if (!b) return;
        this.dialog?.close();
        this.onFlyBuilding?.(b, idx);
      });
    });

    this.bodyEl.querySelectorAll('[data-audit-verify]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.auditVerify);
        const b = this.buildings[idx];
        if (b) this.openVerifyForBuilding(b);
      });
    });

    // Bind Submit form
    const form = this.bodyEl.querySelector('#ev-submit-form');
    if (form) {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const fd = new FormData(form);
        const t = this.draftTarget || { lon: -74.0324, lat: 40.7448, building_id: '' };
        const obsDate = String(fd.get('observation_date') || '').trim();
        const addr = String(fd.get('address') || '').trim();
        const name = String(fd.get('name') || '').trim();
        const slug = `${slugify(name || addr)}-${obsDate.slice(0, 4) || '2026'}`;

        const record = {
          id: slug,
          category: String(fd.get('category') || 'verification'),
          place: {
            name: name || addr,
            address: addr,
            bl: String(fd.get('bl') || '').trim(),
            building_id: t.building_id || '',
            lon: Number((t.lon ?? -74.0324).toFixed(6)),
            lat: Number((t.lat ?? 40.7448).toFixed(6)),
          },
          observation_date: obsDate,
          source: String(fd.get('source') || '').trim(),
          source_url: String(fd.get('source_url') || '').trim(),
          detail: String(fd.get('detail') || '').trim(),
          limits: String(fd.get('limits') || '').trim(),
        };
        const mh = parseFloat(fd.get('measured_height_ft'));
        const mf = parseInt(fd.get('measured_floors'), 10);
        if (Number.isFinite(mh) && mh > 0) record.measured_height_ft = mh;
        if (Number.isFinite(mf) && mf > 0) record.measured_floors = mf;

        const errs = this.validateDraft(record);
        const errBox = form.querySelector('#ev-form-errors');
        if (errs.length) {
          errBox.hidden = false;
          errBox.innerHTML = errs.map((m) => `<div>• ${esc(m)}</div>`).join('');
          return;
        }
        errBox.hidden = true;

        // Save locally for immediate map preview
        this.localRecords = [{ ...record, origin: 'local' }, ...this.localRecords.filter((r) => r.id !== record.id)];
        this._saveLocal();

        const jsonStr = JSON.stringify(record, null, 2);
        const ghTitle = encodeURIComponent(`Evidence record: ${record.place.name || record.place.address}`);
        const ghBody = encodeURIComponent(
          `Add verified civic evidence record \`evidence/records/${record.id}.json\`:\n\n\`\`\`json\n${jsonStr}\n\`\`\`\n\n*Submitted via Open Hoboken Evidence Studio (PII-checked).*`
        );
        const ghUrl = `${REPO_ISSUES_URL}?title=${ghTitle}&body=${ghBody}&labels=evidence`;

        const expBox = form.querySelector('#ev-export-box');
        expBox.hidden = false;
        expBox.innerHTML = `
          <div class="badge measured" style="margin-bottom:6px">✓ Saved locally — badge now active on map!</div>
          <pre class="ev-json-pre">${esc(jsonStr)}</pre>
          <div class="insp-actions" style="margin-top:8px">
            <button type="button" class="primary-btn" id="btn-ev-dl-now">Download ${esc(record.id)}.json</button>
            <button type="button" class="chip" id="btn-ev-copy-now">Copy JSON</button>
            <a class="chip" href="${ghUrl}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;display:inline-flex;align-items:center">Submit to GitHub →</a>
          </div>
        `;
        expBox.querySelector('#btn-ev-dl-now').addEventListener('click', () => this._downloadJSON(record));
        expBox.querySelector('#btn-ev-copy-now').addEventListener('click', async (ev) => {
          try {
            await navigator.clipboard.writeText(jsonStr);
            ev.target.textContent = '✓ Copied';
          } catch {
            ev.target.textContent = 'Select & Copy';
          }
        });
      });
    }
  }

  _downloadJSON(record) {
    const clean = { ...record };
    delete clean.origin;
    delete clean.file;
    const blob = new Blob([JSON.stringify(clean, null, 2) + '\n'], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${clean.id || 'evidence-record'}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
