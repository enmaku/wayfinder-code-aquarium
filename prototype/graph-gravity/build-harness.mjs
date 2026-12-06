// PROTOTYPE: bundle plugin-harness.ts (real src/graph.ts, obsidian stubbed) into one HTML file.
import { build } from "esbuild";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const stub = {
  name: "obsidian-stub",
  setup(b) {
    b.onResolve({ filter: /^obsidian$/ }, () => ({ path: "obsidian", namespace: "stub" }));
    b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
      contents: `export class Menu { addItem(){return this;} addSeparator(){return this;} showAtMouseEvent(){} }
export const Platform = { isMobile: false };
export const getIcon = () => null;
export class Component {} export class Modal { constructor(){} open(){} close(){} }
export const MarkdownRenderer = {}; export class App {}`,
      loader: "js",
    }));
  },
};
const out = await build({ entryPoints: [join(here, "plugin-harness.ts")], bundle: true, format: "iife", target: "es2021", write: false, plugins: [stub] });
const html = readFileSync(join(here, "plugin-harness.html"), "utf8")
  .replace("/*__STYLES__*/", () => readFileSync(join(here, "../../styles.css"), "utf8"))
  .replace("/*__SCRIPT__*/", () => out.outputFiles[0].text.replace(/<\/script/g, "<\\/script"));
const target = join(here, "plugin-harness.prototype.html");
writeFileSync(target, html);
console.log(target);
