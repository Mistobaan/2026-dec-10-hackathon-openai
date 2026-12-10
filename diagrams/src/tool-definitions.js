import { z } from "zod";
import { draw } from "./graph.js";

const diagramId = z.string().uuid();

export const toolDefinitions = [
  {
    name: "draw_diagram",
    description: "Create and save two connected boxes.",
    inputShape: { source: z.string(), target: z.string(), label: z.string() },
    inputSchema: {
      type: "object",
      properties: {
        source: { type: "string" },
        target: { type: "string" },
        label: { type: "string" }
      },
      required: ["source", "target", "label"],
      additionalProperties: false
    },
    visibility: ["app", "model"],
    run: (store, args, owner) => store.create(owner, draw(args.source, args.target, args.label))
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
    name: "recolor_box",
    description: "Save a fill change. Require a referenced node ID and its base revision.",
    inputShape: {
      diagramId,
      base: diagramId,
      nodeId: z.string().min(1),
      color: z.string()
    },
    inputSchema: {
      type: "object",
      properties: {
        diagramId: { type: "string", format: "uuid" },
        base: { type: "string", format: "uuid" },
        nodeId: { type: "string", minLength: 1 },
        color: { type: "string" }
      },
      required: ["diagramId", "base", "nodeId", "color"],
      additionalProperties: false
    },
    visibility: ["app", "model"],
    run: (store, args, owner) => store.recolor(owner, args.diagramId, args.base, args.nodeId, args.color)
  },
  {
    name: "save_manual_edit",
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

export async function callDiagramTool(store, name, input, owner) {
  const definition = toolDefinitions.find(tool => tool.name === name);
  if (!definition) throw new Error(`Unknown tool: ${name}`);

  const args = z.object(definition.inputShape).strict().parse(input ?? {});
  const result = await definition.run(store, args, owner);
  const { graph, ...summary } = result;
  const response = {
    ...summary,
    diagramId: graph?.id,
    nodes: graph?.nodes.map(({ id, label }) => ({ id, label }))
  };
  return {
    content: [{ type: "text", text: JSON.stringify(response) }],
    structuredContent: result
  };
}
