import { migrateLegacyNote } from "./semantics.js";
import { initialScene, readScene } from "./graph.js";

export function encodeDocument(graph) {
  return JSON.stringify({
    schemaVersion: 3,
    id: graph.id,
    scene: initialScene(graph).map(migrateLegacyNote),
    assets: graph.assets ?? {},
    files: graph.files ?? {}
  });
}

export function decodeDocument(snapshot) {
  const document = JSON.parse(snapshot);
  if (document.schemaVersion !== 3) return document;
  return readScene({
    id: document.id,
    nodes: [],
    edges: [],
    assets: document.assets,
    files: document.files
  }, document.scene);
}
