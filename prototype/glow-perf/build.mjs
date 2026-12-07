// PROTOTYPE: bundle the real src/graph.ts + glow variants into prototype/glow-perf/glow-perf.prototype.html (gitignored).
import { build } from "esbuild";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
const stub = { name: "obsidian-stub", setup(b) {
  b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "stub" }));
  b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ loader: "js", contents: `export class Menu { addItem(){return this;} addSeparator(){return this;} showAtMouseEvent(){} }
export const Platform = { isMobile: false }; export const getIcon = () => null;
export class Component {} export class Modal { constructor(){} open(){} close(){} } export const MarkdownRenderer = {}; export class App {}` }));
}};
const out = await build({ entryPoints: [join(here, "harness.ts")], bundle: true, format: "iife", target: "es2021", write: false, plugins: [stub] });
const html = readFileSync(join(here, "../graph-gravity/plugin-harness.html"), "utf8")
  .replace("/*__STYLES__*/", () => readFileSync(join(here, "../../styles.css"), "utf8") + "\n" + readFileSync(join(here, "glow.css"), "utf8"))
  .replace("/*__SCRIPT__*/", () => out.outputFiles[0].text.replace(/<\/script/g, "<\\/script"));
const target = join(here, "glow-perf.prototype.html");
writeFileSync(target, html);
console.log(target);
