import { migrateLegacyNote } from "./semantics.js";
import { encodeDocument, decodeDocument } from "./document.js";
import { graphDiff, initialScene, readScene, sceneSignature, updateNodeNote } from "./graph.js";

export class SiteStore {
  constructor(db) {
    this.db = db;
  }

  async access(owner, id) {
    const row = await this.db.prepare("SELECT * FROM diagrams WHERE id=? AND owner=?").bind(id, owner).first();
    if (!row) throw new Error("Diagram unavailable");
    return row;
  }

  async commit(owner, graph, base) {
    const snapshot = encodeDocument(graph);
    const revision = crypto.randomUUID();
    const [updated] = await this.db.batch([
      this.db.prepare("UPDATE diagrams SET head=? WHERE id=? AND owner=? AND head IS ?")
        .bind(revision, graph.id, owner, base),
      this.db.prepare(`INSERT INTO revisions SELECT ?,?,?
        WHERE EXISTS (SELECT 1 FROM diagrams WHERE id=? AND owner=? AND head=?)`)
        .bind(revision, graph.id, snapshot, graph.id, owner, revision)
    ]);
    if (!updated.meta.changes) throw new Error("Another revision was saved. Reopen before editing.");
    return { base: revision, graph: decodeDocument(snapshot) };
  }

  async create(owner, graph) {
    const snapshot = encodeDocument(graph);
    const revision = crypto.randomUUID();
    await this.db.batch([
      this.db.prepare("INSERT INTO diagrams VALUES(?,?,?)").bind(graph.id, owner, revision),
      this.db.prepare("INSERT INTO revisions VALUES(?,?,?)").bind(revision, graph.id, snapshot)
    ]);
    return { base: revision, graph: decodeDocument(snapshot) };
  }

  async open(owner, id) {
    const { head } = await this.access(owner, id);
    if (!head) {
      const initial = await this.db.prepare("SELECT snapshot FROM previews WHERE diagram=? AND base IS NULL ORDER BY rowid LIMIT 1").bind(id).first();
      if (!initial) throw new Error("Diagram has no saved revision");
      try {
        return await this.commit(owner, JSON.parse(initial.snapshot), null);
      } catch (error) {
        if (!(await this.access(owner, id)).head) throw error;
        return this.open(owner, id);
      }
    }
    const row = await this.db.prepare("SELECT snapshot FROM revisions WHERE id=?").bind(head).first();
    return { base: head, graph: decodeDocument(row.snapshot) };
  }

  async manual(owner, id, base, scene, assets = {}, files = {}) {
    const current = await this.open(owner, id);
    if (current.base !== base) throw new Error("Another revision was saved. Reopen before editing.");
    const graph = readScene(current.graph, scene);
    graph.assets = {};
    const binaryFiles = {};
    for (const element of graph.scene) {
      const assetId = element.customData?.assetId;
      if (assetId) {
        const asset = current.graph.assets[assetId] || assets[assetId];
        if (!asset || asset.id !== assetId) throw new Error("Missing source artwork.");
        graph.assets[assetId] = asset;
      }
      if (element.type === "image") {
        const file = current.graph.files?.[element.fileId] || files[element.fileId];
        if (!file || file.id !== element.fileId || !file.dataURL?.startsWith("data:image/")) {
          throw new Error("Missing embedded image.");
        }
        binaryFiles[file.id] = file;
      }
    }
    if (Object.keys(binaryFiles).length || current.graph.files) graph.files = binaryFiles;
    const diff = graphDiff(current.graph, graph);
    if (!diff.length && sceneSignature(graph.scene.map(migrateLegacyNote)) !== sceneSignature(initialScene(current.graph).map(migrateLegacyNote))) {
      diff.push("Update canvas artwork or formatting");
    }
    return diff.length ? { ...await this.commit(owner, graph, base), diff } : { ...current, diff };
  }

  async note(owner, id, base, nodeId, markdown, operation) {
    const current = await this.open(owner, id);
    if (current.base !== base) throw Error("Revision changed. Reopen before editing.");
    if (!updateNodeNote(current.graph, nodeId, markdown, operation)) return current;
    return this.commit(owner, current.graph, base);
  }

  async recolor(owner, id, base, nodeId, color) {
    const current = await this.open(owner, id);
    if (current.base !== base) throw new Error("Revision changed. Reopen before editing.");
    const node = current.graph.nodes.find(item => item.id === nodeId);
    if (!node) throw new Error("Select the exact box and reference it in chat.");
    if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error("Expected a six-digit hex fill");
    if (node.fill.toLowerCase() === color.toLowerCase()) return { ...current, diff: [] };
    const diff = [`${node.label} (${node.id}) fill ${node.fill} → ${color}`];
    node.fill = color;
    current.graph.scene.find(element => element.id === nodeId).backgroundColor = color;
    return { ...await this.commit(owner, current.graph, base), diff };
  }

}
