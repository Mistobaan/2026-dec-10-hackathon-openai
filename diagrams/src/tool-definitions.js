import { layoutScene } from "./layout.js";
import { resolveBlueprintSymbol } from "./blueprint.js";
import { zodToJsonSchema } from "zod-to-json-schema";
import { z } from "zod";
import { project, editSemanticScene, componentKinds, boundaryKinds } from "./semantics.js";
import { createGraph, initialScene, placeArtwork } from "./graph.js";

const diagramId = z.string().uuid();

export const toolDefinitions = [
  {
    name: "layout_diagram",
    description: "Lay out the current canvas without saving it.",
    inputShape: { scene: z.array(z.object({ id: z.string(), type: z.string() }).passthrough()) },
    inputSchema: zodToJsonSchema(z.object({
      scene: z.array(z.object({ id: z.string(), type: z.string() }).passthrough())
    }).strict()),
    visibility: ["app"],
    run: async (_store, { scene }) => ({ scene: await layoutScene(scene) })
  },
  {
    name: "open_diagram",
    description: "Open the latest saved diagram inside chat.",
    inputShape: { diagramId },
    inputSchema: {
      type: "object",
      properties: { diagramId: { type: "string", format: "uuid" } },
      required: ["diagramId"],
      additionalProperties: false
    },
    visibility: ["app", "model"],
    run: (store, args, owner) => store.open(owner, args.diagramId)
  },
  {
    name: "save_diagram",
    description: "Save canvas edits as the latest revision.",
    inputShape: {
      diagramId,
      base: diagramId,
      assets: z.record(z.any()).optional(),
      files: z.record(z.any()).optional(),
      scene: z.array(z.object({ id: z.string(), type: z.string() }).passthrough())
    },
    inputSchema: {
      type: "object",
      properties: {
        diagramId: { type: "string", format: "uuid" },
        base: { type: "string", format: "uuid" },
        assets: { type: "object", additionalProperties: true },
        files: { type: "object", additionalProperties: true },
        scene: {
          type: "array",
          items: {
            type: "object",
            properties: { id: { type: "string" }, type: { type: "string" } },
            required: ["id", "type"],
            additionalProperties: true
          }
        }
      },
      required: ["diagramId", "base", "scene"],
      additionalProperties: false
    },
    visibility: ["app"],
    run: (store, args, owner) => store.manual(owner, args.diagramId, args.base, args.scene, args.assets, args.files)
  }
];

const semanticFields = z.object({
  name: z.string().optional(),
  responsibility: z.string().optional(),
  tags: z.array(z.string()).optional(),
  capabilities: z.array(z.string()).optional(),
  protocol: z.string().optional(),
  communication: z.enum(["sync", "async", "stream"]).optional()
}).strict();

const semanticOperation = z.object({
  elementId: z.string().min(1),
  role: z.enum(["component", "relationship", "boundary"]),
  kind: z.string().min(1).describe(`Suggested component kinds include ${componentKinds.join(", ")}. Suggested frame kinds include ${boundaryKinds.join(", ")}. Custom kinds are accepted.`),
  fields: semanticFields
}).strict();

const fillOperation = z.object({
  op: z.literal("set_fill"),
  elementId: z.string().min(1),
  color: z.string().regex(/^#[0-9a-f]{6}$/i)
}).strict();

const noteOperation = z.object({
  op: z.literal("update_note"),
  elementId: z.string().min(1),
  markdown: z.string(),
  operation: z.enum(["append", "replace"]).optional()
}).strict();

const id = z.string().min(1);
const named = { name: z.string().optional(), kind: z.string().optional() };
const node = z.object({
  ...named, x: z.number().optional(), y: z.number().optional(),
  width: z.number().positive().optional(), height: z.number().positive().optional()
}).strict();
const edge = z.object({ ...named, sourceId: id, targetId: id }).strict();
const group = node.extend({ memberIds: z.array(id).optional(), direction: z.enum(["right", "down"]).optional() });
const operations = z.array(z.union([
  semanticOperation, fillOperation, noteOperation,
  z.object({ op: z.literal("set_symbol"), elementId: id, symbol: id.describe("A supported component kind or Google Cloud product, such as database, compute-worker, or Cloud Run.") }).strict(),
  z.object({ op: z.literal("add_node"), node: node.extend({ id }) }).strict(),
  z.object({ op: z.literal("update_node"), id, patch: node.partial() }).strict(),
  z.object({ op: z.literal("remove_node"), id }).strict(),
  z.object({ op: z.literal("add_edge"), edge: edge.extend({ id }) }).strict(),
  z.object({ op: z.literal("update_edge"), id, patch: edge.partial() }).strict(),
  z.object({ op: z.literal("remove_edge"), id }).strict(),
  z.object({ op: z.literal("add_group"), group: group.extend({ id }) }).strict(),
  z.object({ op: z.literal("update_group"), id, patch: group.partial() }).strict(),
  z.object({ op: z.literal("remove_group"), id }).strict()
])).min(1);

for (const definition of [
  {
    name: "create_diagram",
    description: "Create and open a complete editable architecture diagram in one call. Supply all components as nodes and connect them using the node IDs in edges.",
    inputShape: {
      nodes: z.array(z.object({
        id: z.string().trim().min(1), name: z.string().trim().min(1),
        kind: z.string().optional(), product: z.string().optional()
      }).strict()).min(1),
      edges: z.array(z.object({
        sourceId: z.string().trim().min(1), targetId: z.string().trim().min(1),
        label: z.string().optional(), kind: z.string().optional()
      }).strict()).default([])
    },
    run: async (store, args, owner) => {
      const {graph,nodeIds}=createGraph(args.nodes,args.edges);
      graph.scene = await layoutScene(graph.scene);
      return {...await store.create(owner,graph),nodeIds};
    }
  },
  {
    name: "get_diagram",
    description: "Read the current revision and semantic metadata for a saved diagram. Unclassified elements are omitted. Use open_diagram to get existing node IDs before enriching an older diagram.",
    inputShape: { diagramId },
    run: async (store, args, owner) => {
      const { base, graph } = await store.open(owner, args.diagramId);
      return { diagramId: args.diagramId, revisionId: base, elements: project(initialScene(graph)) };
    }
  },
  {
    name: "update_diagram",
    description: "Add, update, and remove nodes and edges, add, update, and remove nested frame groups, edit semantic metadata, and change box fills in one revision-checked batch. Group memberIds can contain boxes or groups. Use direction down to stack members in the given order. Connectors can start or end at a group. Use op set_fill with the elementId and a six-digit hex color. Use op set_symbol to place a semantic icon on a component. Use op update_note with elementId and markdown. Notes append by default. Use operation replace to overwrite or clear a note. Use exact element IDs and the latest revision. Choose a semantic kind based on architectural function, independent of shape (for example gateway, compute-worker, database, queue, or calls). Give each component a short responsibility and include capabilities or tags when supported by the conversation. On arrows, record protocol and sync, async, or stream only when specified. Leave unknown fields unset and ask about consequential gaps. After a conflict, read the latest revision and verify the intended targets before retrying.",
    inputShape: { diagramId, baseRevision: diagramId.optional(), baseRevisionId: diagramId.optional(), operations,
      layout: z.enum(["preserve", "incremental", "full"]).default("full").describe("Legacy layout hint. Every update runs ELK.") },
    run: async (store, args, owner) => {
      const { base, graph } = await store.open(owner, args.diagramId);
      if (base !== (args.baseRevision ?? args.baseRevisionId)) throw Error("Revision changed. Reopen before editing.");
      let scene = editSemanticScene(initialScene(graph), args.operations.filter(operation => operation.op !== "set_symbol"), "preserve");
      const assets = {};
      const files = {};
      for (const operation of args.operations.filter(operation => operation.op === "set_symbol")) {
        const target = scene.find(element => element.id === operation.elementId && element.type === "rectangle" && !element.customData?.assetId);
        if (!target) throw Error("Choose a component to place its symbol.");
        const asset = resolveBlueprintSymbol(operation.symbol);
        assets[asset.id] = asset;
        files[asset.id] = asset.file;
        scene = placeArtwork(scene, target.id, asset);
      }
      return store.manual(owner, args.diagramId, base, await layoutScene(scene), assets, files);
    }
  }
]) {
  toolDefinitions.push({
    ...definition,
    visibility: ["app", "model"],
    inputSchema: zodToJsonSchema(z.object(definition.inputShape).strict(), { $refStrategy: "none" })
  });
}

export async function callDiagramTool(store, name, input, owner) {
  const definition = toolDefinitions.find(tool => tool.name === name);
  if (!definition) throw new Error(`Unknown tool: ${name}`);

  const args = z.object(definition.inputShape).strict().parse(input ?? {});
  const result = await definition.run(store, args, owner);
  const { graph, ...summary } = result;
  const response = {
    ...(name === "layout_diagram" ? { laidOut: true } : summary),
    diagramId: graph?.id ?? summary.diagramId,
    nodes: graph?.nodes.map(({ id, label }) => ({ id, label }))
  };
  return {
    content: [{ type: "text", text: JSON.stringify(response) }],
    structuredContent: result
  };
}
