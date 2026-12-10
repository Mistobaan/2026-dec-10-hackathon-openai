import { migrateLegacyNote } from "./semantics.js";
import { encodeDocument, decodeDocument } from "./document.js";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { readScene, graphDiff, initialScene, sceneSignature, updateNodeNote } from "./graph.js";
export class Store {
  constructor(path) {
    this.db=new DatabaseSync(path);
    this.db.exec(`PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS diagrams(id TEXT PRIMARY KEY,owner TEXT NOT NULL,head TEXT);
      CREATE TABLE IF NOT EXISTS revisions(id TEXT PRIMARY KEY,diagram TEXT,snapshot TEXT);
      CREATE TABLE IF NOT EXISTS previews(id TEXT PRIMARY KEY,diagram TEXT,base TEXT,snapshot TEXT,diff TEXT,result TEXT);`);
  }
  transaction(fn) {
    this.db.exec("BEGIN IMMEDIATE");
    try {const value=fn(); this.db.exec("COMMIT"); return value}
    catch(error){this.db.exec("ROLLBACK"); throw error}
  }
  access(owner,id) {
    const row=this.db.prepare("SELECT * FROM diagrams WHERE id=? AND owner=?").get(id,owner);
    if(!row) throw Error("Diagram unavailable");
    return row;
  }
  commit(owner, graph, base) {
    const snapshot = encodeDocument(graph);
    const revision = randomUUID();
    const change = this.db.prepare("UPDATE diagrams SET head=? WHERE id=? AND owner=? AND head IS ?")
      .run(revision, graph.id, owner, base);
    if (!change.changes) throw Error("Another revision was saved. Reopen before editing.");
    this.db.prepare("INSERT INTO revisions VALUES(?,?,?)").run(revision, graph.id, snapshot);
    return { base: revision, graph: decodeDocument(snapshot) };
  }
  create(owner, graph) {
    return this.transaction(() => {
      this.db.prepare("INSERT INTO diagrams VALUES(?,?,NULL)").run(graph.id, owner);
      return this.commit(owner, graph, null);
    });
  }
  open(owner,id) {
    if(this.access(owner,id).head) return this.readHead(owner,id);
    return this.transaction(()=>{
      if(this.access(owner,id).head) return this.readHead(owner,id);
      const initial=this.db.prepare("SELECT snapshot FROM previews WHERE diagram=? AND base IS NULL ORDER BY rowid LIMIT 1").get(id);
      if(!initial) throw Error("Diagram has no saved revision");
      return this.commit(owner,JSON.parse(initial.snapshot),null);
    });
  }
  readHead(owner,id) {
    const {head}=this.access(owner,id);
    if(!head) throw Error("Diagram has no saved revision");
    return {base:head,graph:decodeDocument(this.db.prepare("SELECT snapshot FROM revisions WHERE id=?").get(head).snapshot)};
  }
  manual(owner,id,base,scene,assets={},files={}) {
    return this.transaction(()=>{
      const current=this.readHead(owner,id);
      if(current.base!==base) throw Error("Another revision was saved. Reopen before editing.");
      const graph=readScene(current.graph,scene);
      graph.assets={};
      const binaryFiles={};
      for(const element of graph.scene){
        const id=element.customData?.assetId;
        if(id){
          const asset=current.graph.assets[id] || assets[id];
          if(!asset || asset.id!==id) throw Error("Missing source artwork.");
          graph.assets[id]=asset;
        }
        if(element.type==="image"){
          const file=current.graph.files?.[element.fileId] || files[element.fileId];
          if(!file || file.id!==element.fileId || !file.dataURL?.startsWith("data:image/"))throw Error("Missing embedded image.");
          binaryFiles[file.id]=file;
        }
      }
      if(Object.keys(binaryFiles).length || current.graph.files) graph.files=binaryFiles;
      const diff=graphDiff(current.graph,graph);
      if(!diff.length && sceneSignature(graph.scene.map(migrateLegacyNote))!==sceneSignature(initialScene(current.graph).map(migrateLegacyNote)))
        diff.push("Update canvas artwork or formatting");
      return diff.length ? {...this.commit(owner,graph,base),diff} : {...current,diff};
    });
  }
  note(owner, id, base, nodeId, markdown, operation) {
    return this.transaction(() => {
      const current = this.readHead(owner, id);
      if (current.base !== base) throw Error("Revision changed. Reopen before editing.");
      if (!updateNodeNote(current.graph, nodeId, markdown, operation)) return current;
      return this.commit(owner, current.graph, base);
    });
  }

  recolor(owner,id,base,nodeId,color) {
    return this.transaction(()=>{
      const current=this.readHead(owner,id);
      if(current.base!==base) throw Error("Revision changed. Reopen before editing.");
      const node=current.graph.nodes.find(n=>n.id===nodeId);
      if(!node) throw Error("Select the exact box and reference it in chat.");
      if(!/^#[0-9a-f]{6}$/i.test(color)) throw Error("Expected a six-digit hex fill");
      if(node.fill.toLowerCase()===color.toLowerCase()) return {...current,diff:[]};
      const diff=[`${node.label} (${node.id}) fill ${node.fill} → ${color}`];
      node.fill=color;
      current.graph.scene.find(e=>e.id===nodeId).backgroundColor=color;
      return {...this.commit(owner,current.graph,base),diff};
    });
  }
}
