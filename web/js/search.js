/** Fast client-side search index across Hoboken landmarks, buildings, addresses, block-lots & OSM shops. */

export function buildSearchIndex({ landmarks, buildings, transit }) {
  const entries = [];

  for (const lm of landmarks) {
    entries.push({
      type: 'landmark',
      badge: 'LANDMARK',
      title: lm.title,
      sub: lm.desc,
      search: `${lm.title} ${lm.id} ${lm.desc}`.toLowerCase(),
      x: lm.x,
      y: lm.y,
      lon: lm.lon,
      lat: lm.lat,
      data: lm,
    });
  }

  for (const st of [...(transit.hblr_stations || []), ...(transit.rail_stations || []), ...(transit.path_stations || []), ...(transit.ferries || [])]) {
    entries.push({
      type: 'transit',
      badge: 'TRANSIT',
      title: st.name,
      sub: 'Rail / Light Rail / Ferry Station',
      search: `${st.name} station transit`.toLowerCase(),
      x: st.x,
      y: st.y,
      lon: st.lon,
      lat: st.lat,
      data: st,
    });
  }

  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    const title = b.name || b.addr || (b.bl ? `Block-Lot ${b.bl}` : b.id);
    const subParts = [];
    if (b.name && b.addr) subParts.push(b.addr);
    if (b.bl) subParts.push(`B/L ${b.bl}`);
    if (b.zone) subParts.push(b.zone);
    if (b.yr) subParts.push(`Built ${b.yr}`);
    const shopsStr = (b.shops || []).join(' ');
    entries.push({
      type: 'building',
      badge: b.name ? 'PLACE' : 'LOT',
      title,
      sub: subParts.join(' · ') || `${b.h} ft`,
      search: `${b.name || ''} ${b.addr || ''} ${b.bl || ''} ${b.zone || ''} ${shopsStr}`.toLowerCase(),
      x: b.cx,
      y: b.cy,
      lon: b.lon,
      lat: b.lat,
      buildingIndex: i,
      data: b,
    });
  }

  return entries;
}

export function querySearch(entries, rawQuery, limit = 10) {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [];
  const tokens = q.split(/\s+/).filter(Boolean);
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
    const tl = e.title.toLowerCase();
    if (tl === q) score += 100;
    else if (tl.startsWith(q)) score += 60;
    else if (tl.includes(q)) score += 30;
    if (e.type === 'landmark') score += 40;
    else if (e.type === 'transit') score += 25;
    else if (e.data?.name) score += 12;
    scored.push({ score, entry: e });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.entry);
}
