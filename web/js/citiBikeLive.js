/**
 * Open Hoboken Phase 4: Live Real-Time Citi Bike GBFS Client (`citiBikeLive.js`)
 *
 * Connects directly to Citi Bike's public, CORS-enabled GBFS JSON feeds
 * (gbfs.citibikenyc.com) and matches live classic bike, e-bike, and open dock
 * counts onto Hoboken's municipal Citi Bike stations by coordinates.
 */

const GBFS_INFO_URL = 'https://gbfs.citibikenyc.com/gbfs/en/station_information.json';
const GBFS_STATUS_URL = 'https://gbfs.citibikenyc.com/gbfs/en/station_status.json';

export async function fetchHobokenLiveCitiBike(hobokenStations) {
  const [infoRes, statusRes] = await Promise.all([
    fetch(GBFS_INFO_URL, { cache: 'no-store' }),
    fetch(GBFS_STATUS_URL, { cache: 'no-store' }),
  ]);
  if (!infoRes.ok || !statusRes.ok) {
    throw new Error(`GBFS HTTP ${infoRes.status}/${statusRes.status}`);
  }
  const [infoJson, statusJson] = await Promise.all([infoRes.json(), statusRes.json()]);
  const updatedAt = statusJson.last_updated ? new Date(statusJson.last_updated * 1000) : new Date();

  // Filter GBFS stations quickly to Greater Hoboken bounding box
  const infoMap = new Map();
  for (const s of infoJson.data?.stations || []) {
    if (s.lon >= -74.05 && s.lon <= -74.018 && s.lat >= 40.728 && s.lat <= 40.764) {
      infoMap.set(s.station_id, s);
    }
  }

  const statusMap = new Map();
  for (const st of statusJson.data?.stations || []) {
    if (infoMap.has(st.station_id)) {
      statusMap.set(st.station_id, st);
    }
  }

  // Match each Hoboken municipal dock to closest live GBFS station (within ~110 m)
  const matched = new Map();
  let totalBikes = 0;
  let totalEbikes = 0;
  let totalDocks = 0;
  let matchedCount = 0;

  for (const hs of hobokenStations || []) {
    let bestId = null;
    let bestD = 0.0012; // ~110 m
    for (const [sid, gs] of infoMap.entries()) {
      const d = Math.hypot(gs.lon - hs.lon, gs.lat - hs.lat);
      if (d < bestD) {
        bestD = d;
        bestId = sid;
      }
    }
    if (bestId && statusMap.has(bestId)) {
      const gs = infoMap.get(bestId);
      const st = statusMap.get(bestId);
      const bikes = Number(st.num_bikes_available || 0);
      const ebikes = Number(st.num_ebikes_available || 0);
      const classic = Math.max(0, bikes - ebikes);
      const docks = Number(st.num_docks_available || 0);
      const live = {
        station_id: bestId,
        gbfs_name: gs.name,
        capacity: gs.capacity || hs.docks || (bikes + docks),
        bikes,
        classic,
        ebikes,
        docks,
        renting: Boolean(st.is_renting),
        updatedAt,
      };
      hs.live = live;
      matched.set(hs.name, live);
      totalBikes += bikes;
      totalEbikes += ebikes;
      totalDocks += docks;
      matchedCount++;
    }
  }

  return {
    matchedCount,
    totalStations: (hobokenStations || []).length,
    totalBikes,
    totalEbikes,
    totalDocks,
    updatedAt,
    matched,
  };
}
