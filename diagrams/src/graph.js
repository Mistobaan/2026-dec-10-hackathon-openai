const randomUUID = () => crypto.randomUUID();

export function draw(source, target, label) {
  if (![source,target,label].every(value => typeof value === "string" && value.trim())) throw Error("Two box labels and a connector label are required");
  const nodes = [source,target].map((name,i) => ({
    id:randomUUID(), label:name, x:60+i*360, y:100, width:190, height:88,
    fill:"#ffffff", border:"#243447", labelColor:"#182532", note:"", assetId:null
  }));
  const edge = {id:randomUUID(), label, from:nodes[0].id, to:nodes[1].id, fromSide:"right", toSide:"left"};
  const elements = nodes.flatMap(node => [
    {type:"rectangle",id:node.id,x:node.x,y:node.y,width:node.width,height:node.height,backgroundColor:node.fill,strokeColor:node.border,fillStyle:"solid",roughness:0,roundness:null,customData:{nodeId:node.id}},
    {type:"text",id:randomUUID(),x:node.x+15,y:node.y+28,text:node.label,fontSize:20,fontFamily:2,strokeColor:node.labelColor,customData:{nodeId:node.id}}
  ]);
  elements.push({type:"arrow",id:edge.id,x:250,y:144,width:170,height:0,points:[[0,0],[170,0]],endArrowhead:"arrow",roughness:0},
    {type:"text",id:randomUUID(),x:257,y:113,text:label,fontSize:16,fontFamily:2});
  return {id:randomUUID(),nodes,edges:[edge],scene:elements,assets:{}};
}

// Older snapshots contain unbound labels and a straight arrow skeleton.
export function initialScene(graph) {
  const scene = structuredClone(graph.scene);
  if (graph.sceneVersion === 2) return scene;
  for (const node of graph.nodes) {
    const box = scene.find(e => e.id === node.id);
    const text = scene.find(e => e.type === "text" && e.customData?.nodeId === node.id);
    box.customData = {...box.customData, note:node.note};
    if (text) bindLabel(box, text);
  }
  for (const edge of graph.edges) {
    const arrow = scene.find(e => e.id === edge.id);
    const label = scene[scene.indexOf(arrow)+1];
    if (label?.type === "text") bindLabel(arrow,label);
    attach(scene,arrow,"start",edge.from,edge.fromSide);
    attach(scene,arrow,"end",edge.to,edge.toSide);
  }
  return scene;
}
function bindLabel(container,text) {
  text.containerId=container.id;
  text.textAlign="center";
  text.verticalAlign="middle";
  container.boundElements=[...(container.boundElements || []),{type:"text",id:text.id}];
}
export const anchors={top:[0.5,0],right:[1,0.5],bottom:[0.5,1],left:[0,0.5]};
export function attach(scene,arrow,end,boxId,side) {
  const box=scene.find(e=>e.id===boxId);
  const fixedPoint=anchors[side];
  if (!box || !fixedPoint) throw Error("Choose a box and a side.");
  arrow[end+"Binding"]={elementId:box.id,focus:0,gap:1,fixedPoint};
  arrow.elbowed=true;
  for (const element of scene.filter(e=>e.type==="rectangle")) {
    const refs=(element.boundElements||[]).filter(b=>b.id!==arrow.id);
    if ([arrow.startBinding?.elementId,arrow.endBinding?.elementId].includes(element.id)) refs.push({id:arrow.id,type:"arrow"});
    element.boundElements=refs;
  }
  if (!arrow.startBinding || !arrow.endBinding) return;
  const [start,finish]=[arrow.startBinding,arrow.endBinding].map(binding=>{
    const b=scene.find(e=>e.id===binding.elementId);
    const [x,y]=binding.fixedPoint || [0.5,0.5];
    return [b.x+x*b.width,b.y+y*b.height];
  });
  const dx=finish[0]-start[0],dy=finish[1]-start[1];
  Object.assign(arrow,{x:start[0],y:start[1],width:Math.abs(dx),height:Math.abs(dy),
    points:dx && dy ? [[0,0],[dx/2,0],[dx/2,dy],[dx,dy]] : [[0,0],[dx,dy]],fixedSegments:null});
}
function sideFor(binding,box,point) {
  const [x,y]=binding.fixedPoint || [(point[0]-box.x)/box.width,(point[1]-box.y)/box.height];
  const distances={top:Math.abs(y),right:Math.abs(1-x),bottom:Math.abs(1-y),left:Math.abs(x)};
  return Object.keys(distances).reduce((a,b)=>distances[a]<=distances[b]?a:b);
}
export function readScene(graph,elements) {
  const scene=elements.filter(e=>!e.isDeleted);
  if(new Set(scene.map(e=>e.id)).size!==scene.length) throw Error("Duplicate scene element IDs.");
  const labels=new Map(scene.filter(e=>e.type==="text" && e.containerId).map(e=>[e.containerId,e]));
  const previous=new Map(graph.nodes.map(n=>[n.id,n]));
  const nodes=scene.filter(e=>e.type==="rectangle" && !e.customData?.assetId).map(box=>{
    const old=previous.get(box.id), text=labels.get(box.id);
    return {...old,id:box.id,label:text?.originalText??text?.text??"",x:box.x,y:box.y,width:box.width,height:box.height,
      fill:box.backgroundColor,border:box.strokeColor,labelColor:text?.strokeColor??old?.labelColor??"#182532",
      note:box.customData?.note??old?.note??"",assetId:scene.find(e=>e.customData?.nodeId===box.id && e.customData?.assetId)?.customData.assetId??null};
  });
  const boxes=new Map(nodes.map(n=>[n.id,n]));
  const edges=scene.filter(e=>e.type==="arrow" && !e.customData?.assetId).flatMap(arrow=>{
    const a=arrow.startBinding,b=arrow.endBinding;
    if (!boxes.has(a?.elementId)||!boxes.has(b?.elementId)) return [];
    const last=arrow.points.at(-1),text=labels.get(arrow.id);
    return {id:arrow.id,label:text?.originalText??text?.text??"",from:a.elementId,to:b.elementId,
      fromSide:sideFor(a,boxes.get(a.elementId),[arrow.x,arrow.y]),
      toSide:sideFor(b,boxes.get(b.elementId),[arrow.x+last[0],arrow.y+last[1]])};
  });
  return {...graph,sceneVersion:2,scene,nodes,edges};
}
export function graphDiff(before,after) {
  const lines=[];
  for(const [field,kind] of [["nodes","Box"],["edges","Connector"]]){
    const old=new Map(before[field].map(item=>[item.id,item]));
    for(const item of after[field]){
      const previous=old.get(item.id);
      const title=kind+" “"+(previous?.label||item.label)+"”";
      if(!previous) lines.push("Add "+title);
      else for(const key of Object.keys(item)){
        if(previous[key]!==item[key]) lines.push(title+" "+key+": "+JSON.stringify(previous[key])+" → "+JSON.stringify(item[key]));
      }
      old.delete(item.id);
    }
    for(const item of old.values()) lines.push("Remove "+kind+" “"+item.label+"”");
  }
  return lines;
}
export function sceneSignature(scene) {
  return JSON.stringify(scene,(key,value)=>["updated","version","versionNonce","index","seed"].includes(key)?undefined:value);
}

export function referenceId(element) {
  return element.customData?.nodeId || element.containerId || element.id;
}

// Keep the saved source reusable. Give every placement its own editable geometry.
export function placeArtwork(elements,boxId,asset) {
  const scene=structuredClone(elements.filter(e=>!(e.customData?.assetId && e.customData.nodeId===boxId)));
  const box=scene.find(e=>e.id===boxId);
  if(!box) throw Error("Select a box for this artwork.");
  const outer=box.customData?.artGroup || randomUUID();
  box.customData={...box.customData,artGroup:outer};
  for(const element of scene.filter(e=>e.id===boxId || e.containerId===boxId)){
    element.groupIds=[...new Set([...(element.groupIds||[]),outer])];
  }
  const originals=asset.kind==="svg"?[{id:"svg",type:"image",x:0,y:0,width:asset.width,height:asset.height,
    fileId:asset.id,status:"saved",scale:[1,1],crop:null}]:asset.elements;
  const [left,top,right,bottom]=asset.bounds;
  const scale=Math.min(box.width*0.25/(right-left),box.height*0.32/(bottom-top));
  const ids=new Map(originals.map(e=>[e.id,randomUUID()]));
  const groups=new Map(),inner=randomUUID();
  for(const source of originals){
    const e=structuredClone(source);
    Object.assign(e,{id:ids.get(e.id),x:box.x+7+(source.x-left)*scale,y:box.y+5+(source.y-top)*scale,
      width:e.width*scale,height:e.height*scale,customData:{...e.customData,nodeId:boxId,assetId:asset.id}});
    if(e.points)e.points=e.points.map(point=>point.map(v=>v*scale));
    if(e.fontSize)e.fontSize*=scale;
    if(e.strokeWidth)e.strokeWidth*=scale;
    if(e.containerId)e.containerId=ids.get(e.containerId)??null;
    if(e.frameId)e.frameId=ids.get(e.frameId)??null;
    if(e.boundElements)e.boundElements=e.boundElements.filter(b=>ids.has(b.id)).map(b=>({...b,id:ids.get(b.id)}));
    for(const key of ["startBinding","endBinding"])if(e[key])e[key]=ids.has(e[key].elementId)?{...e[key],gap:e[key].gap*scale,elementId:ids.get(e[key].elementId)}:null;
    e.groupIds=(e.groupIds||[]).map(id=>{if(!groups.has(id))groups.set(id,randomUUID());return groups.get(id)});
    e.groupIds.push(inner,outer);
    scene.push(e);
  }
  return scene;
}
