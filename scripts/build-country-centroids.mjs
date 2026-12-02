// Builds public/geo/country-centroids.v1.json for the Audience globe: one
// [lat, lng] label point per ISO alpha-2 country, from Natural Earth 1:50m
// admin-0 countries (public domain). The globe itself (cobe) draws the land;
// this file only says where each country's marker goes. Run by hand:
//
//   node scripts/build-country-centroids.mjs <ne_50m_admin_0_countries.geojson> [--out=<file>]
//
// Download the input from
//   https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson
//
// The output is served with a one-year immutable cache header (next.config.ts),
// so once a version has shipped, write a changed file under a new name (v2...)
// and update CENTROIDS_URL in lib/geo/world.ts.

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";

const [input, ...flags] = process.argv.slice(2);
const options = Object.fromEntries(flags.map((f) => f.replace(/^--/, "").split("=")));
if (!input) {
  console.error("usage: node scripts/build-country-centroids.mjs <ne_50m_admin_0_countries.geojson> [--out=<file>]");
  process.exit(2);
}
const OUT = options.out ?? path.join(import.meta.dirname, "..", "public", "geo", "country-centroids.v1.json");

const source = JSON.parse(readFileSync(input, "utf8"));
const centroids = {};
const skipped = [];
for (const f of source.features) {
  const p = f.properties;
  const a2 = p.ISO_A2_EH; // fixes the -99 Natural Earth gives France and Norway
  if (!/^[A-Z]{2}$/.test(a2) || !Number.isFinite(p.LABEL_Y) || !Number.isFinite(p.LABEL_X)) {
    skipped.push(p.NAME); // areas with no ISO code of their own; their visitors carry the parent's code
    continue;
  }
  centroids[a2] = [Number(p.LABEL_Y.toFixed(2)), Number(p.LABEL_X.toFixed(2))];
}

mkdirSync(path.dirname(OUT), { recursive: true });
const json = JSON.stringify({ source: "Natural Earth 1:50m admin-0 label points (public domain)", centroids });
writeFileSync(OUT, json);
console.log(`${Object.keys(centroids).length} countries, ${(json.length / 1024).toFixed(1)} kB -> ${OUT}`);
if (skipped.length) console.log(`no code of their own: ${skipped.join(", ")}`);
