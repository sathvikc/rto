/**
 * Fails when sw.js APP_SHELL and the files that ship disagree, so the
 * offline cache never misses a module (or lists a deleted one), and when
 * CACHE_NAME is not the hash of those files' contents.
 *
 * The hash makes any change to a shipped file change sw.js, which is what
 * makes browsers install the new worker and swap the cache in one go.
 * Usage: node scripts/check-app-shell.js [--write]  (--write stamps the hash)
 */
import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const SHIPPED_DIRS = ["src", "vendor/lume-js"];
const SHIPPED_EXT = /\.(js|mjs|css)$/;
const ALWAYS = ["./", "index.html", "manifest.webmanifest"];

/** @param {string} dir @returns {Promise<string[]>} */
async function walk(dir) {
  const entries = await readdir(join(root, dir), { withFileTypes: true });
  const nested = await Promise.all(entries.map((e) => (e.isDirectory() ? walk(join(dir, e.name)) : Promise.resolve([join(dir, e.name)]))));

  return nested.flat();
}

const sw = await readFile(join(root, "sw.js"), "utf8");
const listed = new Set([...sw.matchAll(/^\s+"([^"]+)",$/gm)].map((m) => m[1]));

const shipped = (await Promise.all(SHIPPED_DIRS.map(walk)))
  .flat()
  .filter((f) => SHIPPED_EXT.test(f))
  .map((f) => relative(root, join(root, f)));

const missing = shipped.filter((f) => !listed.has(f));
const stale = [...listed].filter((f) => !ALWAYS.includes(f) && !f.startsWith("assets/") && !shipped.includes(f));

if (missing.length || stale.length) {
  if (missing.length) console.error(`Missing from APP_SHELL in sw.js:\n  ${missing.join("\n  ")}`);
  if (stale.length) console.error(`Listed in APP_SHELL but not found:\n  ${stale.join("\n  ")}`);

  process.exit(1);
}

const hash = createHash("sha256");

for (const file of [...listed].filter((f) => f !== "./").sort()) {
  hash.update(`${file}\0`);
  hash.update(await readFile(join(root, file)));
}

const expected = `rto-${hash.digest("hex").slice(0, 12)}`;
const CACHE_LINE = /const CACHE_NAME = "[^"]*";/;

if (!CACHE_LINE.test(sw)) {
  console.error('sw.js has no `const CACHE_NAME = "...";` line.');
  process.exit(1);
}

if (process.argv.includes("--write")) {
  await writeFile(join(root, "sw.js"), sw.replace(CACHE_LINE, `const CACHE_NAME = "${expected}";`));
  console.log(`CACHE_NAME stamped: ${expected}`);
} else if (!sw.includes(`const CACHE_NAME = "${expected}";`)) {
  console.error(`CACHE_NAME in sw.js is out of date (shipped files changed). Run: npm run stamp`);
  process.exit(1);
}

console.log(`APP_SHELL OK (${listed.size} entries)`);
