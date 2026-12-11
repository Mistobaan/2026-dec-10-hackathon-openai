import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const editorLicense = readFileSync(new URL("./vendor/excalidraw/LICENSE", import.meta.url), "utf8");

export default defineConfig({
    plugins: [
        {
            name: "diagrams-editor-license",
            transformIndexHtml: {
                order: "post",
                handler: (html) => html.replace("<head>", () => "<head>\n<!--\n" + editorLicense + "-->"),
            },
        },
        {
            name: "diagrams-elk-label-positions",
            enforce: "pre",
            transform(source, id) {
                if (!id.includes("/@excalidraw/excalidraw/dist/") || !id.endsWith(".js")) return;
                // The pinned editor computes bound arrow label positions from the path.
                const positioner = /("getBoundTextElementPosition",\s*\(\s*(\w+),\s*(\w+),\s*\w+\s*\)\s*=>\s*\{)/;
                if (!positioner.test(source)) return;
                return source.replace(positioner, (_, start, arrow, label) => start +
                    `const offset=${label}.customData?.elkLabelOffset;
                    if(Array.isArray(offset)) return {x:${arrow}.x+offset[0],y:${arrow}.y+offset[1]};`);
            },
        },
        viteSingleFile(),
    ],
    build: { reportCompressedSize: false },
});
