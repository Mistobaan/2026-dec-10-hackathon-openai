import { SiteStore } from "../src/site-store.js";
import { callDiagramTool, toolDefinitions } from "../src/tool-definitions.js";

const RESOURCE_URI = "ui://diagrams/editor.html";
const EDITOR_HTML_GZIP_BASE64 = "__DIAGRAMS_EDITOR_HTML_GZIP__";
let editorHtmlPromise;

function editorHtml() {
  if (!editorHtmlPromise) {
    const compressed = Uint8Array.from(atob(EDITOR_HTML_GZIP_BASE64), character => character.charCodeAt(0));
    const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("gzip"));
    editorHtmlPromise = new Response(stream).text();
  }
  return editorHtmlPromise;
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" }
  });
}

function mcpResult(id, result) {
  return jsonResponse({ jsonrpc: "2.0", id, result });
}

function toolsList() {
  return {
    tools: toolDefinitions.map(definition => ({
      name: definition.name,
      description: definition.description,
      inputSchema: definition.inputSchema,
      _meta: { ui: { ...(definition.visibility.includes("model") ? { resourceUri: RESOURCE_URI } : {}), visibility: definition.visibility } }
    }))
  };
}

async function handleMcp(request, env) {
  let message;
  try {
    message = await request.json();
  } catch {
    return jsonResponse({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Invalid JSON" } }, 400);
  }

  if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return jsonResponse({ jsonrpc: "2.0", id: message?.id ?? null, error: { code: -32600, message: "Invalid request" } }, 400);
  }
  if (!Object.hasOwn(message, "id")) return new Response(null, { status: 202 });

  const { id, method, params = {} } = message;
  if (method === "server/discover") {
    return mcpResult(id, { supportedVersions: ["2026-07-28"], capabilities: { tools: {} } });
  }
  if (method === "tools/list") return mcpResult(id, toolsList());
  if (method === "resources/read") {
    if (params.uri !== RESOURCE_URI) {
      return jsonResponse({ jsonrpc: "2.0", id, error: { code: -32602, message: "Unknown resource" } });
    }
    return mcpResult(id, {
      contents: [{ uri: RESOURCE_URI, mimeType: "text/html;profile=mcp-app", text: await editorHtml(), _meta: { "openai/ui": { availableDisplayModes: ["inline", "fullscreen"] } } }]
    });
  }
  if (method === "tools/call") {
    const owner = request.headers.get("oai-authenticated-user-id");
    if (!owner) {
      return mcpResult(id, {
        content: [{ type: "text", text: "Missing authenticated Site user identity." }],
        isError: true
      });
    }
    try {
      const store = new SiteStore(env.DB);
      const result = await callDiagramTool(store, params.name, params.arguments, owner);
      return mcpResult(id, result);
    } catch (error) {
      return mcpResult(id, { content: [{ type: "text", text: error.message }], isError: true });
    }
  }
  return jsonResponse({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/" && request.method === "GET") {
      return new Response(await editorHtml(), { headers: { "content-type": "text/html; charset=utf-8" } });
    }
    if (url.pathname === "/mcp" && request.method === "POST") return handleMcp(request, env);
    return new Response("Not found", { status: 404 });
  }
};
