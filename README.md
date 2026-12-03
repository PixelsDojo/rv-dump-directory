# RV dump station directory

Static directory site built from OpenStreetMap data. No dependencies.

## How it works
- `.github/workflows/update-data.yml` runs every Monday (or manually from the **Actions** tab): fetches listings for all 50 states + DC from OpenStreetMap and commits `data/listings.json`.
- `node scripts/build.mjs` turns the data into the site in `dist/` (home, state pages, town pages, guide, about/privacy/terms, sitemap, robots).
- Site settings, wording and ad slots live in `niche.config.json`.

## Hosting (Cloudflare Pages)
- Build command: `node scripts/build.mjs`
- Output folder: `dist`
- Environment variables: `SITE_URL` = your domain (e.g. `https://example.com`); `NOINDEX=1` on preview deployments to keep them out of Google (remove when the real domain goes live)

## Turning on ads (after AdSense approval)
In `niche.config.json` set `adsense.client` (e.g. `ca-pub-123...`) and the three slot ids. `ads.txt` is generated automatically.

## Safety
- A state that fails to download keeps its previous data.
- If the new total drops by more than 40%, nothing is written.
