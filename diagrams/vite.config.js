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
        viteSingleFile(),
    ],
    build: { reportCompressedSize: false },
});
