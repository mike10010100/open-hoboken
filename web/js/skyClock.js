import * as THREE from 'three';

/**
 * Open Hoboken Phase 4: Astronomical Sun, Moon, Stars & Sky Clock (`skyClock.js`)
 *
 * Computes accurate solar altitude/azimuth and lunar phase for Hoboken, NJ
 * (40.7448° N, 74.0324° W) across any calendar date and local clock time,
 * driving real-time WebGL shadows, atmospheric sky transitions, Moon placement,
 * and a night star field in both 3D City and Street Walk.
 */

const HOBOKEN_LAT_DEG = 40.7448;
const HOBOKEN_LON_DEG = -74.0324;
const DEG = Math.PI / 180;

export function dayOfYear(dateStr) {
  const parts = String(dateStr || '2026-06-21').split('-').map(Number);
  const y = parts[0] || 2026;
  const m = parts[1] || 6;
  const d = parts[2] || 21;
  const start = Date.UTC(y, 0, 0);
  const cur = Date.UTC(y, m - 1, d);
  return Math.max(1, Math.min(366, Math.round((cur - start) / 86400000)));
}

export function isHobokenDST(dateStr) {
  const m = Number(String(dateStr || '2026-06-21').split('-')[1]) || 6;
  return m >= 4 && m <= 10; // Close approximation of EDT (-4) vs EST (-5)
}

export function formatHour(hourFloat) {
  const hNorm = ((hourFloat % 24) + 24) % 24;
  const h = Math.floor(hNorm);
  const m = Math.round((hNorm - h) * 60) % 60;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function computeHobokenSky(dateStr = '2026-06-21', hourLocal = 14.5) {
  const doy = dayOfYear(dateStr);
  const tzOffset = isHobokenDST(dateStr) ? -4 : -5;

  // Fractional year (radians) & NOAA solar declination + equation of time
  const gamma = ((2 * Math.PI) / 365) * (doy - 1 + (hourLocal - 12) / 24);
  const eqTime =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));
  const decl =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);

  const timeOffset = eqTime + 4 * HOBOKEN_LON_DEG - 60 * tzOffset;
  const tstMin = hourLocal * 60 + timeOffset;
  const haDeg = tstMin / 4 - 180;
  const ha = haDeg * DEG;
  const lat = HOBOKEN_LAT_DEG * DEG;

  const sinAlt = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(ha);
  const alt = Math.asin(Math.max(-1, Math.min(1, sinAlt)));
  const cosAz = (Math.sin(decl) - Math.sin(alt) * Math.sin(lat)) / Math.max(1e-6, Math.cos(alt) * Math.cos(lat));
  let az = Math.acos(Math.max(-1, Math.min(1, cosAz)));
  if (haDeg > 0) az = 2 * Math.PI - az; // Afternoon -> West (az > 180°)

  // Convert solar (alt, az clockwise from North) into Three.js (+X East, +Y Up, -Z North)
  const cosA = Math.cos(alt);
  const sunDir = new THREE.Vector3(cosA * Math.sin(az), Math.sin(alt), -cosA * Math.cos(az)).normalize();

  // Lunar synodic phase & approximate opposite/offset bearing
  const parts = String(dateStr || '2026-06-21').split('-').map(Number);
  const utcMs = Date.UTC(parts[0] || 2026, (parts[1] || 6) - 1, parts[2] || 21, Math.floor(hourLocal - tzOffset));
  const refNewMoon = Date.UTC(2000, 0, 6, 18, 14, 0);
  const synodic = 29.53058867;
  const ageDays = ((((utcMs - refNewMoon) / 86400000) % synodic) + synodic) % synodic;
  const phaseFrac = ageDays / synodic; // 0=new, 0.5=full
  const moonIllumPct = Math.round(((1 - Math.cos(phaseFrac * 2 * Math.PI)) * 0.5) * 100);
  const phaseNames = ['New Moon', 'Waxing Crescent', 'First Quarter', 'Waxing Gibbous', 'Full Moon', 'Waning Gibbous', 'Last Quarter', 'Waning Crescent'];
  const moonPhaseName = phaseNames[Math.round(phaseFrac * 8) % 8];

  // Moon local hour offset from sun by lunar elongation (~phaseFrac * 24h)
  const moonHa = ha - phaseFrac * 2 * Math.PI;
  const moonDecl = -decl * 0.75;
  const moonAlt = Math.asin(Math.max(-1, Math.min(1, Math.sin(lat) * Math.sin(moonDecl) + Math.cos(lat) * Math.cos(moonDecl) * Math.cos(moonHa))));
  const moonCosAz = (Math.sin(moonDecl) - Math.sin(moonAlt) * Math.sin(lat)) / Math.max(1e-6, Math.cos(moonAlt) * Math.cos(lat));
  let moonAz = Math.acos(Math.max(-1, Math.min(1, moonCosAz)));
  if (Math.sin(moonHa) > 0) moonAz = 2 * Math.PI - moonAz;
  const moonDir = new THREE.Vector3(Math.cos(moonAlt) * Math.sin(moonAz), Math.sin(moonAlt), -Math.cos(moonAlt) * Math.cos(moonAz)).normalize();

  const altDeg = alt / DEG;
  const isNight = altDeg < -4;
  const isGolden = altDeg >= -4 && altDeg <= 14;

  // Atmospheric color interpolation from midnight -> golden hour -> bright midday
  let skyHex, sunColor, sunIntensity, hemiSky, hemiGround, hemiIntensity, starOpacity;
  if (altDeg < -6) {
    skyHex = '#070e1d';
    sunColor = '#60a5fa';
    sunIntensity = 0.25;
    hemiSky = '#1e3a5f';
    hemiGround = '#0f172a';
    hemiIntensity = 0.42;
    starOpacity = 0.92;
  } else if (altDeg < 3) {
    const t = (altDeg + 6) / 9; // Twilight ramp
    skyHex = new THREE.Color('#0c1934').lerp(new THREE.Color('#d97757'), t * 0.8).getStyle();
    sunColor = '#fb923c';
    sunIntensity = 0.35 + t * 0.75;
    hemiSky = '#64748b';
    hemiGround = '#1e293b';
    hemiIntensity = 0.48 + t * 0.22;
    starOpacity = Math.max(0, 0.75 * (1 - t));
  } else if (altDeg < 16) {
    const t = (altDeg - 3) / 13; // Golden hour -> morning/afternoon
    skyHex = new THREE.Color('#e29a72').lerp(new THREE.Color('#b8daf8'), t).getStyle();
    sunColor = new THREE.Color('#fb923c').lerp(new THREE.Color('#fff7e6'), t).getStyle();
    sunIntensity = 1.1 + t * 0.45;
    hemiSky = '#dbeafe';
    hemiGround = '#475569';
    hemiIntensity = 0.72 + t * 0.23;
    starOpacity = 0;
  } else {
    skyHex = '#c2ddf7';
    sunColor = '#fffaf0';
    sunIntensity = 1.55;
    hemiSky = '#e6f2ff';
    hemiGround = '#475569';
    hemiIntensity = 0.95;
    starOpacity = 0;
  }

  return {
    dateStr,
    hourLocal,
    timeLabel: formatHour(hourLocal),
    sunAltDeg: +altDeg.toFixed(1),
    sunAzDeg: +((az / DEG + 360) % 360).toFixed(1),
    sunDir,
    moonDir,
    moonAltDeg: +(moonAlt / DEG).toFixed(1),
    moonPhaseName,
    moonIllumPct,
    isNight,
    isGolden,
    skyHex,
    sunColor,
    sunIntensity,
    hemiSky,
    hemiGround,
    hemiIntensity,
    starOpacity,
  };
}

export function createSkyRig(radius = 8800) {
  const group = new THREE.Group();

  // Glowing Sun orb
  const sunMat = new THREE.MeshBasicMaterial({ color: '#fef08a', fog: false });
  const sunOrb = new THREE.Mesh(new THREE.SphereGeometry(radius * 0.026, 16, 16), sunMat);
  group.add(sunOrb);

  // Lunar disc
  const moonMat = new THREE.MeshBasicMaterial({ color: '#e2e8f0', fog: false });
  const moonOrb = new THREE.Mesh(new THREE.SphereGeometry(radius * 0.02, 14, 14), moonMat);
  group.add(moonOrb);

  // Deterministic celestial star dome (~480 stars in upper hemisphere)
  const starPos = [];
  let seed = 421907;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 480; i++) {
    const theta = rand() * Math.PI * 2;
    const phi = Math.acos(0.08 + rand() * 0.92); // Above horizon
    const r = radius * 0.96;
    starPos.push(r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta));
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
  const starMat = new THREE.PointsMaterial({
    color: '#e2e8f0',
    size: radius * 0.0045,
    transparent: true,
    opacity: 0,
    fog: false,
    depthWrite: false,
  });
  const stars = new THREE.Points(starGeo, starMat);
  group.add(stars);

  function update(sky, centerX = 0, centerZ = 0) {
    group.position.set(centerX, 0, centerZ);
    sunOrb.position.copy(sky.sunDir).multiplyScalar(radius * 0.88);
    sunOrb.visible = sky.sunAltDeg > -3;
    sunMat.color.set(sky.isGolden ? '#fb923c' : '#fef9c3');

    moonOrb.position.copy(sky.moonDir).multiplyScalar(radius * 0.86);
    moonOrb.visible = sky.moonAltDeg > 1;
    const bright = 0.55 + (sky.moonIllumPct / 100) * 0.45;
    moonMat.color.setRGB(bright, bright * 0.98, bright * 0.92);

    starMat.opacity = sky.starOpacity;
    stars.visible = sky.starOpacity > 0.02;
  }

  return { group, update };
}
