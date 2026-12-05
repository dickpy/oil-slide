import { readFile, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";

const indexPath = new URL("../../dsh-market.json", import.meta.url);
const manifest = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
const published = JSON.parse(readFileSync(0, "utf8"));
const { name, version } = manifest;
const timestamp = Date.parse(published.time?.[version]);
if (published.name !== name || published.version !== version || !published.dist?.integrity ||
    published.engines?.dsh !== manifest.engines.dsh ||
    published.dsh?.bundle?.patch !== manifest.dsh.bundle.patch || !Number.isFinite(timestamp)) {
  throw new Error(`The registry has not confirmed the expected ${name}@${version} bundle`);
}

const index = JSON.parse(await readFile(indexPath, "utf8"));
const legacy = index.plugins.find(plugin => plugin.name === "dsh-oil-slide");
let entry = index.plugins.find(plugin => plugin.name === name);
if (!entry) {
  if (!legacy) throw new Error("Missing Oil Slide listing");
  entry = { ...legacy, name, versions: [] };
  legacy.title = { en: "Oil Slide (legacy Git)", zh: "Oil Slide（旧版 Git）" };
  index.plugins.unshift(entry);
}

if (!entry.versions.some(row => row.version === version)) {
  entry.versions.unshift({
    version,
    publishTimestamp: Math.floor(timestamp / 1000),
    source: { type: "npm" },
    engines: { dsh: manifest.engines.dsh },
  });
}
await writeFile(indexPath, JSON.stringify(index, null, 2) + "\n");
