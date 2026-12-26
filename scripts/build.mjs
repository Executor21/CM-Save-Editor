import { build } from "esbuild";
import fs from "fs";

const W7 = process.argv.includes("win7"); // Windows 7/8 build: Electron 22 = Node 16, Chromium 108
const what = process.argv[2] || "app";
if (what === "test") {
  fs.rmSync("dist-test", { recursive: true, force: true });
  const tests = fs.readdirSync("test").filter((f) => f.endsWith(".test.ts")).map((f) => "test/" + f);
  await build({ entryPoints: tests, outdir: "dist-test", bundle: true, platform: "node", format: "cjs", target: "node22", logLevel: "warning" });
  fs.copyFileSync("src/cm0102-core/schema/schema.json", "dist-test/schema.json");
} else {
  fs.rmSync("dist", { recursive: true, force: true });
  const node = { bundle: true, platform: "node", format: "cjs", target: W7 ? "node16" : "node20", external: ["electron"], logLevel: "warning" };
  await build({ ...node, entryPoints: ["src/main/main.ts"], outfile: "dist/main/main.js" });
  await build({ ...node, entryPoints: ["src/main/preload.ts"], outfile: "dist/main/preload.js" });
  await build({ entryPoints: ["src/renderer/app.ts"], outfile: "dist/renderer/app.js", bundle: true, platform: "browser", format: "iife", target: W7 ? "chrome108" : "chrome120", logLevel: "warning" });
  fs.copyFileSync("src/cm0102-core/schema/schema.json", "dist/main/schema.json");
  for (const f of ["index.html", "style.css", "icon.png", "titlecase.js", "longlist.js"]) fs.copyFileSync("src/renderer/" + f, "dist/renderer/" + f);
}
