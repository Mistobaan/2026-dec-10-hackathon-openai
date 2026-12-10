import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerAppTool, registerAppResource, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import {readFile} from "node:fs/promises";
import {userInfo} from "node:os";
import {fileURLToPath} from "node:url";
import {Store} from "./store.js";
import {callDiagramTool, toolDefinitions} from "./tool-definitions.js";

// Private stdio transport inherits the local OS account's access.
const owner=userInfo().username;
const store=new Store(process.env.DIAGRAM_DB || fileURLToPath(new URL("../diagrams.sqlite",import.meta.url)));
const server=new McpServer({name:"diagrams",version:"0.1.0"});
const uri="ui://diagrams/editor.html";
for (const definition of toolDefinitions) {
  registerAppTool(server, definition.name, {
    description: definition.description,
    inputSchema: definition.inputShape,
    _meta: { ui: { ...(definition.visibility.includes("model") ? { resourceUri: uri } : {}), visibility: definition.visibility } }
  }, args => callDiagramTool(store, definition.name, args, owner));
}
registerAppResource(server,"Diagram editor",uri,{},async()=>{
  const start=Date.now();
  const tag=`[diagrams ${process.pid}] resources/read ${uri}`;
  console.error(tag,"requested",new Date(start).toISOString());
  try {
    const text=await readFile(new URL("../dist/index.html",import.meta.url),"utf8");
    console.error(tag,"ready",Buffer.byteLength(text),"bytes",Date.now()-start,"ms");
    return {contents:[{uri,mimeType:RESOURCE_MIME_TYPE,text, _meta: { "openai/ui": { availableDisplayModes: ["inline", "fullscreen"] } }}]};
  } catch(error) {
    console.error(tag,"failed",error.message);
    throw error;
  }
});
console.error(`[diagrams ${process.pid}] starting with widget ${uri}`);
await server.connect(new StdioServerTransport());
