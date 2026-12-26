/**
 * Open Hoboken Phase 4: Guided Mile Square Architecture, Waterfront & Resiliency Tour (`TourController`)
 *
 * A 14-stop curated civic tour stepping smoothly across 3D City, Street Walk,
 * Subterranean X-Ray, Astronomical Sky Clock, and the 1930–2025 Time Machine!
 */

export const HOBOKEN_TOUR_STOPS = [
  {
    id: 'overview',
    title: 'Mile Square Overview',
    kicker: 'STOP 1 · TOPOGRAPHY',
    mode: '3d',
    landmark: 'city',
    hour: 15.0,
    date: '2026-06-21',
    xray: false,
    surge: 0,
    desc: 'Hoboken packs 4,348 buildings, 5,219 street trees, and 60,000+ residents into 1.25 sq mi—sloping from the 100 ft Castle Point bluff down to a 4 ft western flood bowl.',
  },
  {
    id: 'terminal',
    title: 'Hoboken Terminal (1907) & PATH',
    kicker: 'STOP 2 · TRANSIT HUB',
    mode: '3d',
    landmark: 'terminal',
    hour: 16.5,
    date: '2026-06-21',
    xray: true,
    surge: 0,
    desc: 'Kenneth Murchison’s Beaux-Arts copper rail & ferry terminal sits directly above the 1908 PATH Hudson River tubes (-26 ft NAVD88). Watch live PATH, NJT Rail, HBLR & NY Waterway ferries converge.',
  },
  {
    id: 'cityhall',
    title: 'Hoboken City Hall (1883)',
    kicker: 'STOP 3 · CIVIC ARCHITECTURE',
    mode: 'walk',
    walkPlace: 'cityhall',
    hour: 10.5,
    date: '2026-06-21',
    cutaway: false,
    desc: 'Drop to street level at 1st & Washington St: Francis G. Himpler’s Second Empire City Hall (80 ft tall, NRHP-listed) anchors Hoboken’s 19th-century downtown.',
  },
  {
    id: 'washington',
    title: 'Washington St Storefronts & Bus 126',
    kicker: 'STOP 4 · MAIN STREET',
    mode: 'walk',
    walkPlace: 'washington',
    hour: 14.0,
    date: '2026-06-21',
    cutaway: false,
    desc: 'Classic 4- and 5-story brick mixed-use blocks with real OSM shop signs, ParkMobile curb zones, Vision Zero daylighted corners, and NJT Bus 126 rolling past.',
  },
  {
    id: 'pier_a',
    title: 'Pier A & Hudson Waterfront Golden Hour',
    kicker: 'STOP 5 · WATERFRONT',
    mode: '3d',
    landmark: 'pier_a',
    hour: 19.2,
    date: '2026-06-21',
    xray: false,
    surge: 0,
    desc: 'Built atop historic Holland-America shipping piers, Pier A opens Hoboken’s waterfront to the public. Watch summer golden-hour shadows stretch across the riverfront.',
  },
  {
    id: 'stevens_edwin',
    title: 'Edwin A. Stevens Hall (1870)',
    kicker: 'STOP 6 · CAMPUS HERITAGE',
    mode: '3d',
    coords: { x: 1690, y: -1200, z: 45, dist: 720, elev: 420 },
    hour: 11.0,
    date: '2026-06-21',
    xray: false,
    surge: 0,
    desc: 'Founded in 1870 on Richard Upjohn’s Neo-Gothic design at the base of the Castle Point serpentinite ridge—one of America’s earliest mechanical engineering campuses.',
  },
  {
    id: 'castlepoint',
    title: 'Castle Point Bluff & 2022 Towers',
    kicker: 'STOP 7 · 100 FT SUMMIT',
    mode: '3d',
    landmark: 'castlepoint',
    hour: 15.5,
    date: '2026-06-21',
    xray: false,
    surge: 0,
    desc: 'At ~100 ft NAVD88, Castle Point stayed dry even during Superstorm Sandy. Notice the twin Stevens University Center towers (2022), upgraded to 180 ft via Overture 2026 heights.',
  },
  {
    id: 'church_sq',
    title: 'Church Square Park Canopy & Stoops',
    kicker: 'STOP 8 · URBAN FOREST',
    mode: 'walk',
    walkPlace: 'church_sq',
    hour: 16.0,
    date: '2026-06-21',
    cutaway: false,
    desc: 'Surrounded by Victorian brownstone stoops and Hoboken’s 1897 Public Library, Church Square Park hosts some of the city’s oldest pin oaks and London planetrees (try Find a Tree!).',
  },
  {
    id: 'park919',
    title: '919 Park Ave & the Condo Rowhouse Grid',
    kicker: 'STOP 9 · NEIGHBORHOOD BLOCKS',
    mode: '3d',
    coords: { x: 783, y: 622, z: 38, dist: 560, elev: 340 },
    hour: 14.5,
    date: '2026-06-21',
    xray: false,
    surge: 0,
    desc: 'Midtown Hoboken’s signature 1910 brick tenements and brownstones sit in R-1 zoning (7.2 ft NAVD88 grade, Zone A flood area). Every condo lot is unioned into its full parcel.',
  },
  {
    id: 'maxwell',
    title: 'Maxwell Place: 1930 Factory → 2025 Waterfront',
    kicker: 'STOP 10 · TIME MACHINE SWIPE',
    mode: '2d',
    lon: -74.0258,
    lat: 40.751,
    zoom: 16.4,
    desc: 'Drag the center curtain! On the left: 1930 industrial piers and the future Maxwell House coffee plant. On the right: 2025 6-inch aerials of Maxwell Place housing and the 14th St Ferry.',
  },
  {
    id: 'nw_park',
    title: 'Northwest Resiliency Park (2023)',
    kicker: 'STOP 11 · CLOUD-BURST RESILIENCY',
    mode: '3d',
    landmark: 'nw_park',
    hour: 13.5,
    date: '2026-06-21',
    xray: false,
    surge: 4.0,
    desc: 'New Jersey’s largest resiliency park transforms a former BASF chemical site into 5 acres of green park plus 2 million gallons of stormwater detention in the western flood bowl.',
  },
  {
    id: 'flood_bowl',
    title: '1st & Monroe: Street-Level Sewer Cutaway',
    kicker: 'STOP 12 · SUBTERRANEAN CUTAWAY',
    mode: 'walk',
    walkPlace: 'flood_bowl',
    hour: 20.5,
    date: '2026-06-21',
    cutaway: true,
    desc: 'At 4.1 ft NAVD88, western Hoboken sits below high storm tides. Glass pavement exposes real Pre-1916 NHSA brick sewers and catch-basin shafts beneath your feet.',
  },
  {
    id: 'h1_pump',
    title: 'H1 Wet Weather Pump & Water Mains',
    kicker: 'STOP 13 · SUBSURFACE X-RAY',
    mode: '3d',
    coords: { x: 669, y: -4064, z: 10, dist: 1050, elev: 560 },
    hour: 18.0,
    date: '2026-06-21',
    xray: true,
    surge: 9.5,
    desc: 'Superstorm Sandy (+9.5 ft NAVD88) inundated Hoboken’s western basin. X-Ray reveals the 50 MGD H1 pump station, combined sewer trunks, and Phase 1/2 water-main renewals.',
  },
  {
    id: 'southwest',
    title: 'Southwest Resiliency Park & Vision Zero',
    kicker: 'STOP 14 · SAFE STREETS',
    mode: '3d',
    landmark: 'southwest',
    hour: 11.5,
    date: '2026-12-21',
    xray: false,
    surge: 0,
    desc: 'Notice the low December solstice sun casting long winter shadows! Open the Civic Apps menu to explore Hoboken’s 176 Vision Zero daylighted intersections, curb parking, and tree canopy.',
  },
];

export class TourController {
  constructor({ onApplyStop }) {
    this.onApplyStop = onApplyStop;
    this.active = false;
    this.idx = 0;
    this.autoTimer = null;

    this.cardEl = document.getElementById('tour-card');
    this.kickerEl = document.getElementById('tour-kicker');
    this.titleEl = document.getElementById('tour-title');
    this.descEl = document.getElementById('tour-desc');
    this.progressEl = document.getElementById('tour-progress');
    this.btnAuto = document.getElementById('btn-tour-auto');

    document.getElementById('btn-tour-prev')?.addEventListener('click', () => this.go(this.idx - 1));
    document.getElementById('btn-tour-next')?.addEventListener('click', () => this.go(this.idx + 1));
    document.getElementById('btn-tour-close')?.addEventListener('click', () => this.stop());
    this.btnAuto?.addEventListener('click', () => this.toggleAuto());
  }

  start(startIdx = 0) {
    this.active = true;
    if (this.cardEl) this.cardEl.hidden = false;
    this.go(startIdx);
  }

  stop() {
    this.active = false;
    this._stopAuto();
    if (this.cardEl) this.cardEl.hidden = true;
  }

  toggleAuto() {
    if (this.autoTimer) {
      this._stopAuto();
    } else {
      this.btnAuto?.classList.add('active');
      if (this.btnAuto) this.btnAuto.textContent = '⏸ Auto';
      this.autoTimer = setInterval(() => this.go(this.idx + 1), 8500);
    }
  }

  _stopAuto() {
    if (this.autoTimer) {
      clearInterval(this.autoTimer);
      this.autoTimer = null;
    }
    this.btnAuto?.classList.remove('active');
    if (this.btnAuto) this.btnAuto.textContent = '▶ Auto';
  }

  go(nextIdx) {
    const n = HOBOKEN_TOUR_STOPS.length;
    this.idx = ((nextIdx % n) + n) % n;
    const stop = HOBOKEN_TOUR_STOPS[this.idx];
    if (this.kickerEl) this.kickerEl.textContent = stop.kicker;
    if (this.titleEl) this.titleEl.textContent = stop.title;
    if (this.descEl) this.descEl.textContent = stop.desc;
    if (this.progressEl) this.progressEl.textContent = `${this.idx + 1} / ${n}`;
    this.onApplyStop?.(stop);
  }
}
