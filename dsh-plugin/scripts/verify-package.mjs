import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";

const archive = process.argv[2];
assert(archive, "Pass the npm .tgz file");
const tar = (...args) => execFileSync("tar", [...args, archive], { encoding: "utf8" });
const files = new Set(tar("-tzf").trimEnd().split(/\r?\n/));
const manifest = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
const packed = JSON.parse(execFileSync("tar", ["-xOzf", archive, "package/package.json"], { encoding: "utf8" }));
assert.equal(packed.name, manifest.name);
assert.equal(packed.version, manifest.version);
assert.deepEqual(packed.dsh, manifest.dsh);
const patch = execFileSync("tar", ["-xOzf", archive, "package/cordis.patch.yml"], { encoding: "utf8" });
assert(patch.includes("name: " + JSON.stringify(manifest.name)), "Bundle patch must load the npm package");
const clientPath = "package/" + packed.exports["./client"].replace(/^\.\//, "");
const client = execFileSync("tar", ["-xOzf", archive, clientPath], { encoding: "utf8" });
const registration = /^window\.__ModuleLoader__\.load\(\{\s*id:\s*("(?:[^"\\]|\\.)*")\s*,/.exec(client);
assert(registration, "Client bundle must register with the DSH module loader");
assert.equal(JSON.parse(registration[1]), packed.name, "Client module ID must match the npm package name");

for (const file of [
  packed.main,
  packed.exports["./client"],
  packed.dsh.bundle.patch,
  "LICENSE",
  "bundled-assets/brand/oil-slide-mark-512.png",
  "bundled-assets/brand/empty-deck-cobalt.webp",
  "bundled-assets/skill/SKILL.md",
  "bundled-assets/skill/scripts/slide_workflow.py",
  "bundled-assets/skill/vendor/codex-ppt/LICENSE",
  "bundled-assets/skill/vendor/image-to-editable-ppt/cli/pyproject.toml",
]) {
  assert(files.has("package/" + file.replace(/^\.\//, "")), `Package is missing ${file}`);
}
assert(![...files].some(file => /(^|\/)(node_modules|__pycache__|\.env[^/]*|\.npmrc)(\/|$)/.test(file)),
  "Package contains local runtime or configuration files");
console.log(`Verified ${packed.name}@${packed.version} and ${files.size} packaged files`);
