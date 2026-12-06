// PROTOTYPE build: bundles gravity.prototype.ts (+ d3-force + real src/ modules) and the
// plugin's styles.css into one double-clickable HTML file.
import { build } from "esbuild";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = await build({
  entryPoints: [join(here, "gravity.prototype.ts")],
  bundle: true,
  format: "iife",
  target: "es2021",
  write: false,
});
const html = readFileSync(join(here, "shell.html"), "utf8")
  .replace("/*__STYLES__*/", () => readFileSync(join(here, "../../styles.css"), "utf8"))
  .replace("/*__SCRIPT__*/", () => out.outputFiles[0].text.replace(/<\/script/g, "<\\/script"));
const target = join(here, "graph-gravity.prototype.html");
writeFileSync(target, html);
console.log(target);
