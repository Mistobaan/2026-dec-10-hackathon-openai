import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const distRoot = resolve(packageRoot, "dist");
const htmlPath = resolve(distRoot, "index.html");
const outputPath = resolve(distRoot, "server/index.js");
const hostingPath = resolve(packageRoot, ".openai/hosting.json");

const [html, workerSource] = await Promise.all([
  readFile(htmlPath, "utf8"),
  readFile(outputPath, "utf8")
]);
const placeholder = '"__DIAGRAMS_EDITOR_HTML_GZIP__"';
if (!workerSource.includes(placeholder)) throw new Error("Worker HTML placeholder is missing.");

await mkdir(dirname(outputPath), { recursive: true });
const compressedHtml = gzipSync(html).toString("base64");
await writeFile(outputPath, workerSource.replace(placeholder, JSON.stringify(compressedHtml)));
await mkdir(resolve(distRoot, ".openai"), { recursive: true });
await copyFile(hostingPath, resolve(distRoot, ".openai/hosting.json"));
