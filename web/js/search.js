/** Fast client-side search index across Hoboken landmarks, buildings, parcels, addresses, shops & evidence. */

const ORDINAL_MAP = {
  first: '1st', '1': '1st',
  second: '2nd', '2': '2nd',
  third: '3rd', '3': '3rd',
  fourth: '4th', '4': '4th',
  fifth: '5th', '5': '5th',
  sixth: '6th', '6': '6th',
  seventh: '7th', '7': '7th',
  eighth: '8th', '8': '8th',
  ninth: '9th', '9': '9th',
  tenth: '10th', '10': '10th',
  eleventh: '11th', '11': '11th',
  twelfth: '12th', '12': '12th',
  thirteenth: '13th', '13': '13th',
  fourteenth: '14th', '14': '14th',
  fifteenth: '15th', '15': '15th',
  sixteenth: '16th', '16': '16th',
};

const SUFFIX_MAP = {
  street: 'st', str: 'st',
  avenue: 'ave', av: 'ave',
  boulevard: 'blvd',
  drive: 'dr',
  place: 'pl',
  highway: 'hwy',
  terrace: 'ter', terr: 'ter',
  road: 'rd',
  lane: 'ln',
  court: 'ct',
  square: 'sq',
  parkway: 'pkwy',
  north: 'n', south: 's', east: 'e', west: 'w',
};

export function normalizeQuery(raw) {
  const cleaned = String(raw || '')
    .toLowerCase()
    .replace(/[,./#]+/g, ' ')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  const tokens = cleaned.split(' ');
  const out = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    // Don't rewrite a leading house number (token 0) as an ordinal!
    if (i > 0 && ORDINAL_MAP[t]) {
      out.push(ORDINAL_MAP[t]);
    } else if (SUFFIX_MAP[t]) {
      out.push(SUFFIX_MAP[t]);
    } else {
      out.push(t);
    }
  }
  return out.join(' ');
}

function parcelCentroidWGS(geom) {
  let rings = [];
  if (geom?.type === 'Polygon') rings = [geom.coordinates[0]];
  else if (geom?.type === 'MultiPolygon') rings = geom.coordinates.map((p) => p[0]);
  let sx = 0, sy = 0, n = 0;
  for (const r of rings) {
    for (const pt of r || []) {
      sx += pt[0]; sy += pt[1]; n++;
    }
  }
  return n ? [sx / n, sy / n] : [-74.0324, 40.7448];
}

export function buildSearchIndex({ landmarks, buildings, transit, parcels, evidence }) {
  const entries = [];
  const indexedAddrs = new Set();
  const indexedBls = new Set();

  for (const lm of landmarks || []) {
    entries.push({
      type: 'landmark',
      badge: 'LANDMARK',
      title: lm.title,
      sub: lm.desc,
      search: normalizeQuery(`${lm.title} ${lm.id} ${lm.desc}`),
      rawTitle: normalizeQuery(lm.title),
      x: lm.x,
      y: lm.y,
      lon: lm.lon,
      lat: lm.lat,
      data: lm,
    });
  }

  for (const st of [
    ...(transit?.hblr_stations || []),
    ...(transit?.rail_stations || []),
    ...(transit?.path_stations || []),
    ...(transit?.ferries || []),
  ]) {
    entries.push({
      type: 'transit',
      badge: 'TRANSIT',
      title: st.name,
      sub: 'Rail / Light Rail / Ferry Station',
      search: normalizeQuery(`${st.name} station transit`),
      rawTitle: normalizeQuery(st.name),
      x: st.x,
      y: st.y,
      lon: st.lon,
      lat: st.lat,
      data: st,
    });
  }

  for (const ev of evidence?.records || []) {
    const p = ev.place || {};
    entries.push({
      type: 'evidence',
      badge: 'VERIFIED',
      title: p.name || p.address || ev.id,
      sub: `Verified ${ev.observation_date} · ${p.address || ''}`,
      search: normalizeQuery(`${p.name || ''} ${p.address || ''} ${p.bl || ''} ${ev.detail || ''} evidence verified`),
      rawTitle: normalizeQuery(p.name || p.address || ev.id),
      x: p.x,
      y: p.y,
      lon: p.lon,
      lat: p.lat,
      data: ev,
    });
  }

  for (let i = 0; i < (buildings || []).length; i++) {
    const b = buildings[i];
    const title = b.name || b.addr || (b.bl ? `Block-Lot ${b.bl}` : b.id);
    const subParts = [];
    if (b.name && b.addr) subParts.push(b.addr);
    if (b.alts?.length) subParts.push(`Also: ${b.alts.slice(0, 2).join(', ')}`);
    if (b.bl) subParts.push(`B/L ${b.bl}`);
    if (b.zone) subParts.push(b.zone);
    if (b.yr) subParts.push(`Built ${b.yr}`);
    const shopsStr = (b.shops || []).join(' ');
    const altsStr = (b.alts || []).join(' ');

    if (b.addr) indexedAddrs.add(normalizeQuery(b.addr));
    if (b.bl) indexedBls.add(b.bl);
    for (const a of b.alts || []) indexedAddrs.add(normalizeQuery(a));

    entries.push({
      type: 'building',
      badge: b.name ? 'PLACE' : 'BLDG',
      title,
      sub: subParts.join(' · ') || `${b.h} ft`,
      search: normalizeQuery(`${b.name || ''} ${b.addr || ''} ${altsStr} ${b.bl || ''} ${b.zone || ''} ${shopsStr}`),
      rawTitle: normalizeQuery(b.addr || b.name || title),
      rawAlts: (b.alts || []).map(normalizeQuery),
      x: b.cx,
      y: b.cy,
      lon: b.lon,
      lat: b.lat,
      buildingIndex: i,
      data: b,
    });
  }

  // Also index any tax parcels (parks, vacant lots, unlinked condo/lot addresses) not yet covered by a building!
  for (const ft of parcels?.features || []) {
    const p = ft.properties || {};
    const normAddr = normalizeQuery(p.addr || '');
    if (!normAddr && !p.name) continue;
    if (normAddr && indexedAddrs.has(normAddr)) continue;
    if (!normAddr && p.bl && indexedBls.has(p.bl)) continue;

    const [lon, lat] = parcelCentroidWGS(ft.geometry);
    const title = p.name || p.addr || `Block-Lot ${p.bl}`;
    const subParts = [];
    if (p.name && p.addr) subParts.push(p.addr);
    if (p.bl) subParts.push(`B/L ${p.bl}`);
    if (p.zone) subParts.push(p.zone);
    if (p.yr) subParts.push(`Built ${p.yr}`);

    entries.push({
      type: 'parcel',
      badge: 'PARCEL',
      title,
      sub: subParts.join(' · ') || 'Tax Lot',
      search: normalizeQuery(`${p.name || ''} ${p.addr || ''} ${p.bl || ''} ${p.zone || ''}`),
      rawTitle: normalizeQuery(p.addr || p.name || title),
      lon,
      lat,
      data: p,
    });
  }

  return entries;
}

export function querySearch(entries, rawQuery, limit = 10) {
  const q = normalizeQuery(rawQuery);
  if (!q) return [];
  const tokens = q.split(' ').filter(Boolean);
  const scored = [];

  for (const e of entries) {
    let ok = true;
    for (const tok of tokens) {
      if (!e.search.includes(tok)) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;

    let score = 0;
    if (e.rawTitle === q || (e.rawAlts && e.rawAlts.includes(q))) score += 160;
    else if (e.rawTitle.startsWith(q)) score += 90;
    else if (e.rawTitle.includes(q)) score += 45;
    if (e.type === 'landmark') score += 35;
    else if (e.type === 'evidence') score += 28;
    else if (e.type === 'transit') score += 22;
    else if (e.type === 'building') score += 16;
    if (e.data?.name) score += 8;
    scored.push({ score, entry: e });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.entry);
}
