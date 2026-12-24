// Настройки сборки в одном месте: их берут и `npm run build`, и `npm run dev`.
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

export const OPTIONS = {
  entryPoints: ["src/main.mjs"], outfile: "main.js", bundle: true, format: "cjs", target: "es2022", charset: "utf8",
  external: ["obsidian", "child_process", "tls", "net", "http", "https", "zlib"],
};
if (import.meta.url === pathToFileURL(process.argv[1]).href) await build({ ...OPTIONS, logLevel: "info" });
