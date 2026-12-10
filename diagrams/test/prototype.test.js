import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {Store} from "../src/store.js";
import {draw} from "../src/graph.js";
test("saved snapshots survive restart and reject stale or unauthorized edits",()=>{
  const path=join(mkdtempSync(join(tmpdir(),"diagram-test-")),"test.sqlite");
  let store=new Store(path);
  assert.throws(()=>draw("","Worker","requests"));
  const graph=draw("Worker","Worker","inference requests");
  const {base}=store.create("alice",graph);
  const edit=(node,color)=>store.recolor("alice",graph.id,base,node,color);
  assert.throws(()=>edit("Worker","#ffaa00"));
  const node=graph.nodes[1].id;
  assert.deepEqual(edit(node,"#ffffff").diff,[]);
  const saved=edit(node,"#ffaa00");
  assert.throws(()=>edit(node,"#eeffff"),/Revision changed/);
  assert.throws(()=>store.open("bob",graph.id));
  store.db.close();store=new Store(path);
  const reopened = store.open("alice", graph.id);
  assert.deepEqual(reopened, { base: saved.base, graph: saved.graph });
  assert.equal(reopened.graph.nodes[1].fill, "#ffaa00");
  const snapshot = JSON.parse(store.db.prepare("SELECT snapshot FROM revisions WHERE id=?").get(saved.base).snapshot);
  assert.equal(snapshot.schemaVersion, 3);
  assert.equal(Object.hasOwn(snapshot, "nodes"), false);
  assert.equal(Object.hasOwn(snapshot, "edges"), false);
  assert.equal(store.db.prepare("SELECT count(*) AS n FROM revisions").get().n,2);
  store.db.close();
});

import {initialScene,attach} from "../src/graph.js";
test("manual saves preserve node identity, notes, anchors and free-standing arrows",()=>{
  const store=new Store(":memory:");
  const original=draw("Gateway","GPU Worker","inference requests");
  let {base}=store.create("alice",original);
  const scene=initialScene(original);
  const node=original.nodes[1];
  const box=scene.find(e=>e.id===node.id);
  const label=scene.find(e=>e.containerId===box.id);
  const arrow=scene.find(e=>e.type==="arrow");
  assert.deepEqual(store.manual("alice",original.id,base,scene).diff,[]);
  box.x+=90;box.y+=100;label.text="Inference Worker";
  box.customData.note="Load model weights before accepting requests.";
  scene.push({...arrow,id:"free-arrow",startBinding:null,endBinding:null,elbowed:false});
  for(const end of ["start","end"]) for(const side of ["top","left","bottom","right"]){
    attach(scene,arrow,end,end==="start"?original.nodes[0].id:box.id,side);
    const saved=store.manual("alice",original.id,base,scene);
    assert.equal(saved.graph.edges[0][end==="start"?"fromSide":"toSide"],side);
    base=saved.base;
  }
  assert.throws(()=>store.manual("bob",original.id,base,scene));
  const saved=store.open("alice",original.id);
  const amber=store.recolor("alice",original.id,saved.base,node.id,"#ffc107");
  const reopened=store.open("alice",original.id).graph;
  assert.deepEqual(reopened,amber.graph);
  assert.deepEqual(reopened.nodes[1],{...saved.graph.nodes[1],fill:"#ffc107"});
  assert.deepEqual(reopened.edges,saved.graph.edges);
  assert.deepEqual(reopened.scene.find(e=>e.id===arrow.id),arrow);
  assert.equal(reopened.nodes[1].label,"Inference Worker");
  assert.equal(reopened.nodes[1].note,box.customData.note);
  assert.ok(reopened.scene.some(e=>e.id==="free-arrow"));
  store.db.close();
});

import {readFileSync} from "node:fs";
import {placeArtwork,referenceId,readScene} from "../src/graph.js";
test("two asset kinds remain editable, separately addressable and durable",()=>{
  const fixture=name=>readFileSync(new URL("../assets/"+name,import.meta.url),"utf8");
  const library=JSON.parse(fixture("worker.excalidrawlib")).libraryItems[0];
  const symbol={id:"symbol",kind:"library",name:library.name,bounds:[0,0,38,24],elements:library.elements};
  const svg={id:"processor",kind:"svg",name:"Processor",bounds:[0,0,72,40],width:72,height:40};
  const file={id:svg.id,mimeType:"image/svg+xml",dataURL:"data:image/svg+xml;base64,"+Buffer.from(fixture("processor.svg")).toString("base64")};
  const path=join(mkdtempSync(join(tmpdir(),"art-test-")),"test.sqlite");
  let store=new Store(path);
  const graph=draw("Worker","Worker","inference requests");
  const {base}=store.create("me",graph);
  const [first,second]=graph.nodes;
  let scene=placeArtwork(initialScene(graph),first.id,symbol);
  scene=placeArtwork(scene,second.id,symbol);
  const parts=id=>scene.filter(e=>e.customData?.assetId && referenceId(e)===id);
  assert.equal(parts(first.id).length,4);
  assert.notEqual(parts(first.id)[0].groupIds.at(-1),parts(second.id)[0].groupIds.at(-1));
  parts(first.id)[0].backgroundColor="#abbcdd";
  assert.notEqual(parts(second.id)[0].backgroundColor,"#abbcdd");
  scene=placeArtwork(scene,second.id,svg);
  const image=parts(second.id)[0];
  assert.equal(image.width/image.height,72/40);
  scene.find(e=>e.id===second.id).customData.note="Load model weights before accepting requests.";
  const saved=store.manual("me",graph.id,base,scene,{processor:svg,symbol},{processor:file});
  const {base: latest,graph: updated}=store.recolor("me",graph.id,saved.base,referenceId(image),"#ffc107");
  store.db.close();store=new Store(path);
  const reopened=store.open("me",graph.id);
  assert.deepEqual(reopened,{base:latest,graph:updated});
  assert.deepEqual(reopened.graph.files.processor,file);
  assert.deepEqual(reopened.graph.edges,saved.graph.edges);
  assert.deepEqual(reopened.graph.scene.filter(e=>e.id!==second.id),saved.graph.scene.filter(e=>e.id!==second.id));
  assert.deepEqual(readScene(reopened.graph,reopened.graph.scene).nodes,reopened.graph.nodes);
  store.db.close();
});

import {callDiagramTool} from "../src/tool-definitions.js";

test("Markdown note tool recovers a legacy diagram and persists exact-node revisions", async ()=>{
  const store=new Store(":memory:");
  const graph=draw("Gateway","Gateway","requests");
  store.db.prepare("INSERT INTO diagrams VALUES(?,?,NULL)").run(graph.id,"alice");
  store.db.prepare("INSERT INTO previews VALUES(?,?,?,?,?,NULL)")
    .run(crypto.randomUUID(),graph.id,null,JSON.stringify(graph),"[]");
  const opened=store.open("alice",graph.id);
  const nodeId=graph.nodes[1].id;
  const save=({base=opened.base,nodeId:elementId=nodeId,markdown="## API",operation}={},owner="alice") =>
    callDiagramTool(store,"update_diagram",{
      diagramId:graph.id,baseRevisionId:base,operations:[{op:"update_note",elementId,markdown,operation}]
    },owner);
  await assert.rejects(save({nodeId:"Gateway"}),/Element unavailable/);
  await assert.rejects(save({},"bob"),/unavailable/);
  const first=(await save()).structuredContent;
  await assert.rejects(save(),/Revision changed/);
  const second=(await save({base:first.base,markdown:"- Routing"})).structuredContent;
  const reopened=store.open("alice",graph.id);
  assert.deepEqual(reopened,{base:second.base,graph:second.graph});
  assert.equal(reopened.graph.nodes[0].note,"");
  assert.equal(reopened.graph.nodes[1].note,"## API\n\n- Routing");
  assert.equal(reopened.graph.scene.find(e=>e.id===nodeId).customData.diagramsSemantic.annotations[0].markdown,"## API\n\n- Routing");
  const replaced=(await save({base:second.base,operation:"replace"})).structuredContent;
  assert.equal(replaced.graph.nodes[1].note,"## API");
  const cleared=(await save({base:replaced.base,operation:"replace",markdown:""})).structuredContent;
  assert.equal(cleared.graph.nodes[1].note,"");
  assert.equal((await save({base:cleared.base,operation:"replace",markdown:""})).structuredContent.base,cleared.base);
  store.db.close();
});

test("update_diagram applies topology operations and rejects invalid batches", async () => {
  const store = new Store(":memory:");
  const { base, graph } = store.create("alice", draw("Gateway", "Worker", "Calls"));
  const update = (baseRevision, operations) => callDiagramTool(store, "update_diagram", {
    diagramId: graph.id, baseRevision, operations
  }, "alice");
  const added = (await update(base, [
    { op: "add_node", node: { id: "queue", name: "Queue", kind: "queue" } },
    { op: "add_edge", edge: { id: "publish", sourceId: graph.nodes[0].id, targetId: "queue" } },
    { op: "add_group", group: { id: "boundary", name: "Region", memberIds: ["queue"] } },
    { op: "update_node", id: "queue", patch: { name: "Job Queue" } },
    { op: "update_edge", id: "publish", patch: { kind: "publishes-to" } }
  ])).structuredContent;
  assert.equal(added.graph.nodes.find(node => node.id === "queue").label, "Job Queue");
  assert.equal(added.graph.edges.find(edge => edge.id === "publish").to, "queue");
  await assert.rejects(update(added.base, [
    { op: "remove_group", id: "boundary" },
    { op: "remove_node", id: "missing" }
  ]), /Element unavailable/);
  assert.equal(store.open("alice", graph.id).base, added.base);
  const removed = (await update(added.base, [
    { op: "remove_group", id: "boundary" },
    { op: "remove_edge", id: "publish" },
    { op: "remove_node", id: "queue" }
  ])).structuredContent;
  assert.deepEqual(removed.graph.scene.map(element => element.id), added.graph.scene
    .filter(element => !["boundary", "publish", "queue"].includes(element.id) && element.containerId !== "queue")
    .map(element => element.id));
  store.db.close();
});

test("create_diagram saves a multi-component graph in one revision", async () => {
  const store = new Store(":memory:");
  const call = (name, args) => callDiagramTool(store, name, args, "alice");
  const nodes = ["gateway", "queue", "compute-worker", "database"].map(kind => ({ id: kind, name: kind, kind }));
  const edges = [
    {sourceId:"gateway",targetId:"queue"},
    {sourceId:"queue",targetId:"compute-worker"},
    {sourceId:"compute-worker",targetId:"gateway"}
  ];
  await assert.rejects(call("create_diagram", {nodes, edges:[{sourceId:"gateway",targetId:"missing"}]}), /Unknown edge endpoint/);
  await assert.rejects(call("create_diagram", {nodes:[nodes[0], nodes[0]]}), /Duplicate node ID/);
  assert.equal(store.db.prepare("SELECT count(*) AS n FROM diagrams").get().n,0);
  const {graph,base,nodeIds} = (await call("create_diagram", {nodes, edges})).structuredContent;
  assert.equal(graph.nodes.length,4);
  assert.equal(graph.edges.length,3);
  assert.equal(graph.edges[0].from,nodeIds.gateway);
  assert.equal(store.open("alice",graph.id).base,base);
  assert.equal(store.db.prepare("SELECT count(*) AS n FROM revisions").get().n,1);
  await call("update_diagram",{diagramId:graph.id,baseRevision:base,
    operations:[{op:"set_fill",elementId:nodeIds.gateway,color:"#ffaa00"}]});
  const single = (await call("create_diagram", {nodes:[nodes[0]]})).structuredContent;
  assert.equal(single.graph.nodes.length,1);
  assert.equal(single.graph.edges.length,0);
  store.db.close();
});
