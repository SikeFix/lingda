import { build } from "esbuild";
import fs from "node:fs";

fs.mkdirSync("dist", { recursive: true });
const common = { bundle: true, minify: true, target: "es2019", format: "iife", legalComments: "none" };
await build({ ...common, entryPoints: ["src/widget.ts"], outfile: "dist/widget.js" });
await build({ ...common, entryPoints: ["src/chat.ts"], outfile: "dist/chat.js" });
fs.copyFileSync("src/chat.html", "dist/chat.html");
console.log("widget built");
