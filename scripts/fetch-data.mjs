// Fetches listings from OpenStreetMap (Overpass API), state by state, and writes data/listings.json.
// Runs in GitHub Actions (needs open internet). Safe by design:
//  - a state that fails keeps its previous data
//  - if the new total drops by more than 40%, nothing is written (protects the live site)
import fs from 'node:fs';
import path from 'node:path';
import { STATES, slugify } from './states.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'niche.config.json'), 'utf8'));
const OUT = path.join(ROOT, 'data', 'listings.json');
const ENDPOINTS = [
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const onlyState = process.env.ONLY_STATE; // e.g. ONLY_STATE=CA for a quick test
const STARTED = Date.now();
const BUDGET_MS = Number(process.env.TIME_BUDGET_MIN || 95) * 60000; // stop fetching before the job limit; unfetched states keep old data

function buildQuery(code) {
  const sel = config.overpassSelectors.map((s) => `  ${s}(area.s);`).join('\n');
  return `[out:json][timeout:300];
area["ISO3166-2"="US-${code}"][admin_level=4]->.s;
(
${sel}
);
out center tags;
node["place"~"^(city|town)$"](area.s);
out;`;
}

async function overpass(query) {
  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (Date.now() - STARTED > BUDGET_MS) break;
    const url = ENDPOINTS[attempt % ENDPOINTS.length];
    try {
      const res = await fetch(url, {
        method: 'POST',
        signal: AbortSignal.timeout(330000),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': `${config.siteName} directory builder` },
        body: 'data=' + encodeURIComponent(query),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
      return await res.json();
    } catch (e) {
      lastErr = e;
      console.warn(`  attempt ${attempt + 1} failed: ${e.message}`);
      await sleep(8000 * (attempt + 1));
    }
  }
  throw lastErr || new Error('time budget used up');
}

const toRad = (d) => (d * Math.PI) / 180;
function miles(a, b) {
  const R = 3958.8;
  const dLat = toRad(b.lat - a.lat), dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function processState(state, json) {
  const places = [];
  const features = [];
  for (const el of json.elements || []) {
    const t = el.tags || {};
    if (el.type === 'node' && t.place && t.name) {
      places.push({ name: t.name, lat: el.lat, lon: el.lon, pop: Number(t.population) || 0 });
    } else {
      const lat = el.lat ?? el.center?.lat, lon = el.lon ?? el.center?.lon;
      if (lat == null || lon == null) continue;
      features.push({ id: `${el.type}/${el.id}`, lat, lon, tags: t });
    }
  }
  // Optional: merge features that sit close together (e.g. 6 separate court shapes in one park = 1 listing)
  let merged = features;
  if (config.clusterMeters) {
    const maxMi = config.clusterMeters / 1609.34;
    merged = [];
    for (const f of [...features].sort((a, b) => (b.tags.name ? 1 : 0) - (a.tags.name ? 1 : 0))) {
      const hit = merged.find((m) => miles(m, f) <= maxMi);
      if (hit) {
        hit.count += 1;
        for (const [k, v] of Object.entries(f.tags)) if (hit.tags[k] == null) hit.tags[k] = v;
      } else merged.push({ ...f, tags: { ...f.tags }, count: 1 });
    }
    for (const m of merged) if (m.count > 1) m.tags._count = String(m.count);
  }
  return merged.map((f) => {
    let city = null, dist = null;
    if (places.length) {
      let best = null;
      for (const p of places) {
        const d = miles(f, p);
        if (!best || d < best.d) best = { p, d };
      }
      city = best.p.name; dist = Math.round(best.d * 10) / 10;
    }
    const t = f.tags;
    if (t['addr:city'] && (dist == null || dist > 3)) { city = t['addr:city']; dist = null; }
    city = city || state.name;
    return {
      id: f.id, lat: +f.lat.toFixed(6), lon: +f.lon.toFixed(6),
      state: state.code, city, citySlug: slugify(city), distToCity: dist,
      name: t.name || null, tags: pickTags(t),
    };
  });
}

function pickTags(t) {
  const keep = {};
  const keys = new Set(['name', 'operator', 'brand', 'fee', 'charge', 'opening_hours', 'access', 'website', 'phone',
    'addr:street', 'addr:housenumber', 'addr:city', 'addr:postcode', 'description', '_count',
    ...config.attributes.flatMap((a) => a.keys)]);
  for (const k of keys) if (t[k] != null) keep[k] = t[k];
  return keep;
}

const previous = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : { listings: [] };
const prevByState = new Map();
for (const l of previous.listings) {
  if (!prevByState.has(l.state)) prevByState.set(l.state, []);
  prevByState.get(l.state).push(l);
}

const fetchedAt = { ...(previous.fetched || {}) };
// Never-fetched states first, then the stalest – so slow runs still make progress
const order = [...STATES].sort((a, b) => (fetchedAt[a.code] || '').localeCompare(fetchedAt[b.code] || ''));
const all = [];
const failed = [];
for (const state of order) {
  if ((onlyState && state.code !== onlyState) || Date.now() - STARTED > BUDGET_MS) {
    if (!onlyState) failed.push(state.code);
    all.push(...(prevByState.get(state.code) || []));
    continue;
  }
  try {
    const json = await overpass(buildQuery(state.code));
    const rows = processState(state, json);
    all.push(...rows);
    fetchedAt[state.code] = new Date().toISOString();
    console.log(`${state.code}: ${rows.length}`);
  } catch (e) {
    failed.push(state.code);
    all.push(...(prevByState.get(state.code) || []));
    console.warn(`${state.code}: FAILED (${e.message}) - kept previous data`);
  }
  await sleep(2000);
}

const prevCount = previous.listings.length;
if (prevCount > 50 && all.length < prevCount * 0.6) {
  console.error(`New total ${all.length} is far below previous ${prevCount}. Not writing - check Overpass.`);
  process.exit(1);
}

all.sort((a, b) => a.state.localeCompare(b.state) || a.city.localeCompare(b.city) || a.id.localeCompare(b.id));
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify({ updated: new Date().toISOString().slice(0, 10), source: 'OpenStreetMap contributors (ODbL)', fetched: fetchedAt, listings: all }, null, 0));
console.log(`Wrote ${all.length} listings. Failed states: ${failed.join(', ') || 'none'}`);
