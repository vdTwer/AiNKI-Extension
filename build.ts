/**
 * Builds the extension into dist/: the scripts compiled by tsc (types
 * stripped, nothing bundled or minified) next to the manifest, pages,
 * styles, fonts and icons, which are copied as they are.
 */
import { cp, rm } from "node:fs/promises";

const STATIC = ["manifest.json", "icons", "src/popup.html", "src/options.html", "src/popup.css", "src/style.css", "src/fonts"];

await rm("dist", { recursive: true, force: true });
const tsc = Bun.spawnSync(["bun", "--bun", "tsc", "-p", "tsconfig.build.json"], { stdout: "inherit", stderr: "inherit" });
if (tsc.exitCode !== 0) {
  console.error("tsc failed: nothing was built.");
  process.exit(1);
}
await Promise.all(STATIC.map((p) => cp(p, `dist/${p}`, { recursive: true })));
console.log("Built dist/. Load dist/manifest.json as a temporary add-on.");
