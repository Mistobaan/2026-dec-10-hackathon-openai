import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const stringOptions = [
  "mcp-url", "authorization-url", "token-url", "client-mode", "registration-url",
  "client-id", "token-endpoint-auth-method", "developer-name", "website-url",
  "support-url", "privacy-url", "terms-url", "output"
];

async function main() {
  const { values } = parseArgs({
    options: {
      ...Object.fromEntries(stringOptions.map(name => [name, { type: "string" }])),
      help: { type: "boolean" }
    }
  });
  if (values.help) {
    console.log(`Usage: npm --prefix diagrams run package:plugin -- \\
  --mcp-url URL --authorization-url URL --token-url URL --client-mode cimd|dcr|provided

OAuth options: --registration-url URL (dcr), --client-id ID (provided),
  --token-endpoint-auth-method METHOD (optional, provided only)
Listing options: --developer-name NAME --website-url URL --support-url URL
  --privacy-url URL --terms-url URL
Output: --output PATH (relative to the invoking directory; defaults to diagrams/dist/diagrams-plugin.zip)`);
    return;
  }

  function httpsUrl(name, required = true) {
    const value = values[name];
    if (value === undefined && !required) return undefined;
    let url;
    try { url = new URL(value); } catch { /* Report the option name without its value. */ }
    if (url?.protocol !== "https:" || url.username || url.password || url.hash || url.search) {
      throw new Error(`--${name} requires an HTTPS URL without credentials, query parameters, or a fragment.`);
    }
    return url.href;
  }

  const mode = values["client-mode"];
  if (!["cimd", "dcr", "provided"].includes(mode)) throw new Error("Choose --client-mode cimd, dcr, or provided.");
  if (mode !== "dcr" && values["registration-url"] !== undefined) {
    throw new Error("--registration-url is only used with dcr.");
  }
  const clientId = values["client-id"]?.trim();
  const tokenEndpointAuthMethod = values["token-endpoint-auth-method"];
  if (mode === "provided" && !clientId) throw new Error("--client-id is required with provided.");
  if (mode !== "provided" && (values["client-id"] !== undefined || tokenEndpointAuthMethod !== undefined)) {
    throw new Error("--client-id and --token-endpoint-auth-method are only used with provided.");
  }
  if (tokenEndpointAuthMethod !== undefined &&
      !["none", "client_secret_post", "client_secret_basic", "private_key_jwt"].includes(tokenEndpointAuthMethod)) {
    throw new Error("Unsupported --token-endpoint-auth-method.");
  }

  const url = httpsUrl("mcp-url");
  const auth = {
    type: "oauth",
    authorizationUrl: httpsUrl("authorization-url"),
    tokenUrl: httpsUrl("token-url"),
    registrationUrl: mode === "dcr" ? httpsUrl("registration-url") : undefined,
    client: { mode, clientId, tokenEndpointAuthMethod }
  };
  const config = {
    $schema: "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
    mcpServers: {
      diagrams: { type: "streamable-http", url, extensions: { "com.openai": { auth } } }
    }
  };
  const { version } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  const description = "Create editable technical diagrams from chat, add components and connectors, and arrange the canvas with automatic layout. Sign in to save and reopen your own diagrams.";
  const manifest = {
    $schema: "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
    name: "diagrams",
    version,
    description,
    extensions: {
      "com.openai": {
        interface: {
          displayName: "Diagrams",
          shortDescription: "Editable technical diagrams",
          longDescription: description,
          developerName: values["developer-name"],
          category: "Developer Tools",
          websiteURL: httpsUrl("website-url", false),
          supportURL: httpsUrl("support-url", false),
          privacyPolicyURL: httpsUrl("privacy-url", false),
          termsOfServiceURL: httpsUrl("terms-url", false),
          defaultPrompt: ["Draw a browser, web server, SQLite database, and Redis cache with labeled connectors."],
          brandColor: "#1967D2",
          composerIcon: "./assets/diagrams.svg",
          logo: "./assets/diagrams.svg"
        }
      }
    }
  };

  const outputPath = values.output === undefined
    ? fileURLToPath(new URL("../dist/diagrams-plugin.zip", import.meta.url))
    : resolve(process.env.INIT_CWD || process.cwd(), values.output);
  await mkdir(dirname(outputPath), { recursive: true });
  const staging = await mkdtemp(join(dirname(outputPath), ".diagrams-plugin-"));
  try {
    await mkdir(join(staging, "assets"));
    await Promise.all([
      writeFile(join(staging, "plugin.json"), JSON.stringify(manifest, null, 2) + "\n"),
      writeFile(join(staging, "mcp.json"), JSON.stringify(config, null, 2) + "\n"),
      writeFile(join(staging, "assets", "diagrams.svg"), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="#1967d2"/><path d="M32 25v11M16 42v-6h32v6" fill="none" stroke="#fff" stroke-width="3"/><g fill="#fff"><rect x="22" y="11" width="20" height="14" rx="3"/><rect x="7" y="42" width="18" height="12" rx="3"/><rect x="39" y="42" width="18" height="12" rx="3"/></g></svg>\n`)
    ]);
    const archive = join(staging, "plugin.zip");
    execFileSync("zip", ["-q", "-X", archive, "plugin.json", "mcp.json", "assets/diagrams.svg"], {
      cwd: staging,
      env: { ...process.env, ZIPOPT: "" }
    });
    await rename(archive, outputPath);
    console.log(outputPath);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(`Plugin packaging failed. ${error.message}`);
  process.exitCode = 1;
});
