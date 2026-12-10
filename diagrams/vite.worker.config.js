import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const packageRoot = resolve(fileURLToPath(new URL(".", import.meta.url)));

export default defineConfig({
  build: {
    lib: {
      entry: resolve(packageRoot, "worker/index.js"),
      formats: ["es"],
      fileName: "index"
    },
    outDir: resolve(packageRoot, "dist/server"),
    emptyOutDir: false,
    reportCompressedSize: false
  }
});
