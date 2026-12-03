// Builds the static site into dist/ from data/listings.json + niche.config.json.
// No dependencies. Run: node scripts/build.mjs
import fs from 'node:fs';
import path from 'node:path';
import { STATES, slugify } from './states.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const C = JSON.parse(fs.readFileSync(path.join(ROOT, 'niche.config.json'), 'utf8'));
const DATA_FILE = process.env.DATA_FILE || path.join(ROOT, 'data', 'listings.json');
const DIST = path.join(ROOT, 'dist');
const SITE = (process.env.SITE_URL || C.siteUrl).replace(/\/$/, '');
const data = fs.existsSync(DATA_FILE) ? JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) : { updated: null, listings: [] };
const ADS = C.adsense || {};
const YEAR = new Date().getFullYear();
const NOINDEX = process.env.NOINDEX === '1'; // preview deployments: keep out of Google

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fill = (tpl, v) => String(tpl).replace(/\{(\w+)\}/g, (_, k) => (v[k] ?? `{${k}}`));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const toRad = (d) => (d * Math.PI) / 180;
function miles(a, b) {
  const R = 3958.8, dLat = toRad(b.lat - a.lat), dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// ---------- organise data ----------
const stateByCode = new Map(STATES.map((s) => [s.code, s]));
const byState = new Map();
for (const l of data.listings) {
  if (!stateByCode.has(l.state)) continue;
  if (!byState.has(l.state)) byState.set(l.state, new Map());
  const cities = byState.get(l.state);
  if (!cities.has(l.citySlug)) cities.set(l.citySlug, { name: l.city, slug: l.citySlug, items: [] });
  cities.get(l.citySlug).items.push(l);
}
for (const cities of byState.values()) {
  for (const c of cities.values()) {
    c.lat = c.items.reduce((s, i) => s + i.lat, 0) / c.items.length;
    c.lon = c.items.reduce((s, i) => s + i.lon, 0) / c.items.length;
  }
}

function displayName(l) {
  if (l.tags.name) return l.tags.name;
  if (l.tags.operator) return `${C.itemTitle} – ${l.tags.operator}`;
  return `${C.itemTitle} in ${l.city}`;
}
function attrValue(l, a) {
  for (const k of a.keys) {
    const v = l.tags[k];
    if (v == null || v === '') continue;
    if (a.map) {
      if (a.map[v] === null) continue; // value deliberately hidden
      return a.map[v] ?? (a.mapOther ? fill(a.mapOther, { v: String(v).replace(/;/g, ', ') }) : String(v).replace(/;/g, ', '));
    }
    return String(v).replace(/;/g, ', ');
  }
  return null;
}
const countWhere = (items, f) => items.filter((l) => f.values.includes(l.tags[f.key])).length;

// ---------- html shell ----------
function adSlot(position) {
  const id = ADS.slots?.[position];
  if (!ADS.client || !id) return '';
  return `<div class="ad"><ins class="adsbygoogle" style="display:block" data-ad-client="${esc(ADS.client)}" data-ad-slot="${esc(id)}" data-ad-format="auto" data-full-width-responsive="true"></ins><script>(adsbygoogle=window.adsbygoogle||[]).push({});</script></div>`;
}

function page({ title, description, pathname, body, map = null, breadcrumbs = [], jsonld = [] }) {
  const canonical = SITE + pathname;
  const crumbs = breadcrumbs.length
    ? `<nav class="crumbs" aria-label="Breadcrumb">${breadcrumbs.map(([t, u], i) => (u && i < breadcrumbs.length - 1 ? `<a href="${u}">${esc(t)}</a>` : `<span>${esc(t)}</span>`)).join(' › ')}</nav>`
    : '';
  if (breadcrumbs.length) {
    jsonld.push({
      '@context': 'https://schema.org', '@type': 'BreadcrumbList',
      itemListElement: breadcrumbs.map(([t, u], i) => ({ '@type': 'ListItem', position: i + 1, name: t, item: SITE + (u || pathname) })),
    });
  }
  const mapHead = map ? `<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">` : '';
  const mapScript = map
    ? `<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>(function(){var pts=${JSON.stringify(map)};var m=L.map('map',{scrollWheelZoom:false});
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:18,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'}).addTo(m);
var b=[];pts.forEach(function(p){var mk=L.marker([p[0],p[1]]).addTo(m);mk.bindPopup(p[2]);b.push([p[0],p[1]]);});
if(b.length===1){m.setView(b[0],12);}else if(b.length){m.fitBounds(b,{padding:[30,30]});}else{m.setView([39.5,-98.35],4);}})();</script>`
    : '';
  const adHead = ADS.client ? `<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${esc(ADS.client)}" crossorigin="anonymous"></script>` : '';
  const analytics = C.analyticsHtml || '';
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(canonical)}">${NOINDEX ? '<meta name="robots" content="noindex,nofollow">' : ''}
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="website"><meta property="og:url" content="${esc(canonical)}"><meta property="og:site_name" content="${esc(C.siteName)}">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/style.css">
${mapHead}${adHead}${analytics}
${jsonld.map((j) => `<script type="application/ld+json">${JSON.stringify(j).replace(/</g, '\\u003c')}</script>`).join('\n')}
</head><body>
<header class="top"><div class="wrap"><a class="brand" href="/">${esc(C.siteName)}</a>
<nav><a href="/#states">States</a><a href="/guide/${esc(C.guide.slug)}/">Guide</a><a href="/about/">About</a></nav></div></header>
<main class="wrap">${crumbs}${body}</main>
<footer class="foot"><div class="wrap">
<p>${esc(C.siteName)} – ${esc(C.tagline)}</p>
<p>Listing data © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>, available under the Open Database License.${data.updated ? ` Last updated ${esc(data.updated)}.` : ''} Always check details with the location before you travel.</p>
<p><a href="/about/">About</a> · <a href="/privacy/">Privacy</a> · <a href="/terms/">Terms</a> · <a href="/sitemap.xml">Sitemap</a></p>
<p>© ${YEAR} ${esc(C.siteName)}</p>
</div></footer>
${mapScript}
</body></html>`;
}

function card(l, extra = '') {
  const name = displayName(l);
  const rows = C.attributes.map((a) => [a.label, attrValue(l, a)]).filter(([, v]) => v);
  const addr = [[l.tags['addr:housenumber'], l.tags['addr:street']].filter(Boolean).join(' '), l.tags['addr:city'], l.tags['addr:postcode']].filter(Boolean).join(', ');
  const badges = (C.badges || []).filter((b) => b.values.includes(l.tags[b.key])).map((b) => `<span class="badge">${esc(b.text)}</span>`).join('');
  const dir = `https://www.google.com/maps/dir/?api=1&destination=${l.lat},${l.lon}`;
  return `<article class="card" id="${esc(l.id.replace('/', '-'))}">
<h3>${esc(name)} ${badges}</h3>
${addr ? `<p class="addr">${esc(addr)}</p>` : ''}
${l.distToCity != null && l.distToCity > 0.5 ? `<p class="muted">About ${esc(l.distToCity)} miles from ${esc(l.city)}</p>` : ''}
${rows.length ? `<dl>${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : '<p class="muted">No extra details recorded yet – call ahead or check on arrival.</p>'}
${l.tags.description ? `<p>${esc(l.tags.description)}</p>` : ''}
<p class="actions"><a class="btn" href="${dir}" rel="nofollow noopener" target="_blank">Get directions</a>${l.tags.website ? ` <a href="${esc(l.tags.website)}" rel="nofollow noopener" target="_blank">Website</a>` : ''}${l.tags.phone ? ` <a href="tel:${esc(l.tags.phone)}">${esc(l.tags.phone)}</a>` : ''}</p>
${extra}</article>`;
}
const popup = (l, href) => `<b>${esc(displayName(l))}</b><br><a href="${href}">Details</a> · <a href="https://www.google.com/maps/dir/?api=1&destination=${l.lat},${l.lon}" target="_blank" rel="nofollow noopener">Directions</a>`;

// ---------- write helpers ----------
const sitemap = [];
function write(rel, html, { priority = '0.6', inSitemap = true } = {}) {
  const file = path.join(DIST, rel, rel.endsWith('.html') || rel.includes('.') ? '' : 'index.html');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, html);
  if (inSitemap) sitemap.push({ loc: SITE + '/' + rel.replace(/^\//, ''), priority });
}

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });
for (const f of fs.readdirSync(path.join(ROOT, 'static'))) fs.copyFileSync(path.join(ROOT, 'static', f), path.join(DIST, f));
fs.writeFileSync(path.join(DIST, 'style.css'), fs.readFileSync(path.join(ROOT, 'static', 'style.css'), 'utf8').replace(/--accent:[^;]+;/, `--accent:${C.accent};`));

const total = data.listings.length;
const statesWithData = STATES.filter((s) => byState.has(s.code));
const statCount = (items) => (C.highlight ? countWhere(items, C.highlight) : null);

// ---------- home ----------
{
  const searchIndex = [];
  for (const s of statesWithData) {
    searchIndex.push([s.name, `/${s.slug}/`, [...byState.get(s.code).values()].reduce((n, c) => n + c.items.length, 0)]);
    for (const c of byState.get(s.code).values()) searchIndex.push([`${c.name}, ${s.code}`, `/${s.slug}/${c.slug}/`, c.items.length]);
  }
  fs.writeFileSync(path.join(DIST, 'search-index.json'), JSON.stringify(searchIndex));
  const hl = statCount(data.listings);
  const body = `
<section class="hero">
<h1>${esc(fill(C.home.h1, {}))}</h1>
<p class="lead">${esc(fill(C.home.lead, { count: total.toLocaleString('en-US'), states: statesWithData.length }))}</p>
<div class="search"><input id="q" type="search" placeholder="Type a city or state…" aria-label="Search by city or state" autocomplete="off"><ul id="results"></ul></div>
${hl != null && total ? `<p class="muted">${esc(fill(C.highlight.summary, { n: hl.toLocaleString('en-US') }))}</p>` : ''}
</section>
${adSlot('top')}
<section id="states"><h2>Browse by state</h2>
<ul class="grid">${STATES.map((s) => {
    const n = byState.has(s.code) ? [...byState.get(s.code).values()].reduce((a, c) => a + c.items.length, 0) : 0;
    return n ? `<li><a href="/${s.slug}/">${esc(s.name)}</a> <span class="muted">${n}</span></li>` : `<li class="muted">${esc(s.name)} <span>0</span></li>`;
  }).join('')}</ul></section>
<section class="prose">${C.home.html || ''}
<p><a class="btn" href="/guide/${esc(C.guide.slug)}/">${esc(C.guide.title)} →</a></p></section>
${adSlot('bottom')}
<script>(function(){var idx=null,q=document.getElementById('q'),r=document.getElementById('results');
function show(){var v=q.value.trim().toLowerCase();r.innerHTML='';if(v.length<2||!idx)return;
idx.filter(function(e){return e[0].toLowerCase().indexOf(v)!==-1}).slice(0,12).forEach(function(e){var li=document.createElement('li');var a=document.createElement('a');a.href=e[1];a.textContent=e[0]+' ('+e[2]+')';li.appendChild(a);r.appendChild(li);});}
q.addEventListener('input',function(){if(!idx){fetch('/search-index.json').then(function(x){return x.json()}).then(function(j){idx=j;show();});}else show();});})();</script>`;
  write('', page({
    title: `${C.home.title}`, description: fill(C.home.description, { count: total.toLocaleString('en-US') }), pathname: '/', body,
    jsonld: [{ '@context': 'https://schema.org', '@type': 'WebSite', name: C.siteName, url: SITE + '/' }],
  }), { priority: '1.0' });
}

// ---------- state + city pages ----------
for (const s of statesWithData) {
  const cities = [...byState.get(s.code).values()].sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name));
  const items = cities.flatMap((c) => c.items);
  const v = { state: s.name, st: s.code, count: items.length, cities: cities.length, item: C.itemSingular, items: C.itemPlural, top: cities[0]?.name || '' };
  const hl = statCount(items);
  const faq = (C.stateFaq || []).map((f) => ({ q: fill(f.q, v), a: fill(f.a, { ...v, highlight: hl ?? '' }) }));
  const body = `
<h1>${esc(fill(C.state.h1, v))}</h1>
<p class="lead">${esc(fill(C.state.lead, v))}${hl != null ? ' ' + esc(fill(C.highlight.stateLine, { n: hl, state: s.name })) : ''}</p>
<div id="map" class="map"></div>
${adSlot('top')}
<h2>${esc(fill(C.state.citiesHeading, v))}</h2>
<ul class="grid">${cities.map((c) => `<li><a href="/${s.slug}/${c.slug}/">${esc(c.name)}</a> <span class="muted">${c.items.length}</span></li>`).join('')}</ul>
${faq.length ? `<section class="faq"><h2>Frequently asked questions</h2>${faq.map((f) => `<details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join('')}</section>` : ''}
${adSlot('bottom')}`;
  const map = items.slice(0, 1500).map((l) => [l.lat, l.lon, popup(l, `/${s.slug}/${l.citySlug}/#${l.id.replace('/', '-')}`)]);
  write(`${s.slug}/`, page({
    title: fill(C.state.title, v), description: fill(C.state.description, v), pathname: `/${s.slug}/`, body, map,
    breadcrumbs: [['Home', '/'], [s.name, `/${s.slug}/`]],
    jsonld: faq.length ? [{ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) }] : [],
  }), { priority: '0.8' });

  for (const c of cities) {
    const cv = { ...v, city: c.name, count: c.items.length };
    const nearbyCities = cities.filter((o) => o !== c).map((o) => ({ o, d: miles(c, o) })).sort((a, b) => a.d - b.d).slice(0, 8);
    const ownIds = new Set(c.items.map((i) => i.id));
    const nearbyItems = items.filter((l) => !ownIds.has(l.id)).map((l) => ({ l, d: miles(c, l) })).filter((x) => x.d <= 60).sort((a, b) => a.d - b.d).slice(0, 4);
    const chl = statCount(c.items);
    const body = `
<h1>${esc(fill(C.city.h1, cv))}</h1>
<p class="lead">${esc(fill(c.items.length === 1 ? C.city.leadOne : C.city.lead, cv))}${chl ? ' ' + esc(fill(C.highlight.cityLine, { n: chl })) : ''}</p>
<div id="map" class="map"></div>
${adSlot('top')}
<section class="cards">${c.items.map((l, i) => card(l) + (i === 1 ? adSlot('inline') : '')).join('')}</section>
${nearbyItems.length ? `<h2>${esc(fill(C.city.nearbyHeading, cv))}</h2><section class="cards">${nearbyItems.map(({ l, d }) => card(l, `<p class="muted">${Math.round(d)} miles away · <a href="/${s.slug}/${l.citySlug}/">More near ${esc(l.city)}</a></p>`)).join('')}</section>` : ''}
${nearbyCities.length ? `<h2>Nearby towns</h2><ul class="grid">${nearbyCities.map(({ o, d }) => `<li><a href="/${s.slug}/${o.slug}/">${esc(o.name)}</a> <span class="muted">${Math.round(d)} mi</span></li>`).join('')}</ul>` : ''}
<section class="prose"><h2>${esc(fill(C.city.tipsHeading, cv))}</h2>${fill(C.city.tipsHtml, { ...cv, guide: `/guide/${C.guide.slug}/` })}</section>
${adSlot('bottom')}`;
    const map = [...c.items.map((l) => [l.lat, l.lon, popup(l, `#${l.id.replace('/', '-')}`)]), ...nearbyItems.map(({ l }) => [l.lat, l.lon, popup(l, `/${s.slug}/${l.citySlug}/#${l.id.replace('/', '-')}`)])];
    write(`${s.slug}/${c.slug}/`, page({
      title: fill(C.city.title, cv), description: fill(C.city.description, cv), pathname: `/${s.slug}/${c.slug}/`, body, map,
      breadcrumbs: [['Home', '/'], [s.name, `/${s.slug}/`], [c.name, `/${s.slug}/${c.slug}/`]],
    }), { priority: '0.6' });
  }
}

// ---------- static content pages ----------
const read = (f) => fs.readFileSync(path.join(ROOT, 'content', f), 'utf8');
write(`guide/${C.guide.slug}/`, page({
  title: `${C.guide.title} | ${C.siteName}`, description: C.guide.description, pathname: `/guide/${C.guide.slug}/`,
  body: `<article class="prose"><h1>${esc(C.guide.title)}</h1>${adSlot('top')}${read('guide.html')}${adSlot('bottom')}</article>`,
  breadcrumbs: [['Home', '/'], ['Guide', `/guide/${C.guide.slug}/`]],
}), { priority: '0.7' });
const simple = (slug, title, html, desc) => write(`${slug}/`, page({
  title: `${title} | ${C.siteName}`, description: desc, pathname: `/${slug}/`,
  body: `<article class="prose"><h1>${esc(title)}</h1>${fill(html, { site: esc(C.siteName), count: total.toLocaleString('en-US'), updated: esc(data.updated || 'regularly'), items: esc(C.itemPlural) })}</article>`,
  breadcrumbs: [['Home', '/'], [title, `/${slug}/`]],
}), { priority: '0.3' });
simple('about', 'About', read('about.html'), `About ${C.siteName} and where our data comes from.`);
simple('privacy', 'Privacy policy', read('privacy.html'), `Privacy policy for ${C.siteName}.`);
simple('terms', 'Terms of use', read('terms.html'), `Terms of use for ${C.siteName}.`);
fs.writeFileSync(path.join(DIST, '404.html'), page({
  title: `Page not found | ${C.siteName}`, description: 'Page not found', pathname: '/404',
  body: `<h1>Page not found</h1><p>That page doesn't exist (or moved). <a href="/">Search by city or state</a>.</p>`,
}));

// ---------- seo files ----------
fs.writeFileSync(path.join(DIST, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemap.map((u) => `<url><loc>${esc(u.loc)}</loc>${data.updated ? `<lastmod>${data.updated}</lastmod>` : ''}<priority>${u.priority}</priority></url>`).join('\n')}
</urlset>`);
fs.writeFileSync(path.join(DIST, 'robots.txt'), NOINDEX ? 'User-agent: *\nDisallow: /\n' : `User-agent: *\nAllow: /\nSitemap: ${SITE}/sitemap.xml\n`);
if (ADS.client) fs.writeFileSync(path.join(DIST, 'ads.txt'), `google.com, ${ADS.client.replace('ca-', '')}, DIRECT, f08c47fec0942fa0\n`);

console.log(`Built ${sitemap.length} pages from ${total} listings in ${statesWithData.length} states → dist/`);
