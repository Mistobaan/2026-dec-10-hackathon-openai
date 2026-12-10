import React,{useEffect,useMemo,useRef,useState} from "react";
import {createRoot} from "react-dom/client";
import {App} from "@modelcontextprotocol/ext-apps";
import {Excalidraw,loadLibraryFromBlob,getCommonBounds,exportToSvg,restoreElements,newElementWith,CaptureUpdateAction} from "@excalidraw/excalidraw";
import {initialScene,anchors,attach,sceneSignature,referenceId,placeArtwork} from "./graph.js";
import "@excalidraw/excalidraw/index.css";
import "./widget.css";

const bridge=new App({name:"Diagrams",version:"0.1.0"});
async function call(name,args){
  const result=await bridge.callServerTool({name,arguments:args});
  if(result.isError) throw Error(result.content?.[0]?.text || "Request failed");
  return result.structuredContent;
}
async function contentId(value){
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
}
function fileData(blob){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
async function importArtwork(file){
  if(file.name.toLowerCase().endsWith(".svg")){
    const source=await file.text();
    const root=new DOMParser().parseFromString(source,"image/svg+xml").documentElement;
    if(root.localName!=="svg")throw Error("Choose a valid SVG file.");
    const dataURL=await fileData(new Blob([source],{type:"image/svg+xml"}));
    const image=new Image();
    image.src=dataURL;
    await image.decode();
    const viewBox=root.getAttribute("viewBox")?.trim().split(/[ ,]+/).map(Number);
    const intrinsic=root.hasAttribute("width") && root.hasAttribute("height");
    const width=intrinsic?image.naturalWidth:viewBox?.[2]||image.naturalWidth;
    const height=intrinsic?image.naturalHeight:viewBox?.[3]||image.naturalHeight;
    if(!(width>0 && height>0))throw Error("SVG needs a positive width and height.");
    const id=await contentId(source);
    return [{id,kind:"svg",name:file.name,width,height,bounds:[0,0,width,height],thumbnail:dataURL,
      file:{id,mimeType:"image/svg+xml",dataURL,created:Date.now()}}];
  }
  const library=await loadLibraryFromBlob(file);
  if(!library.length)throw Error("The library contains no symbols.");
  const choices=await Promise.all(library.map(async(item,index)=>{
    const elements=item.elements;
    const bounds=getCommonBounds(elements);
    if(bounds[2]<=bounds[0] || bounds[3]<=bounds[1])throw Error("Symbol has empty bounds.");
    const svg=await exportToSvg({elements,appState:{exportBackground:false},files:{}});
    const thumbnail=await fileData(new Blob([svg.outerHTML],{type:"image/svg+xml"}));
    return {id:await contentId(JSON.stringify(elements)),kind:"library",name:item.name||file.name+" "+(index+1),
      elements,bounds,thumbnail};
  }));
  return choices;
}
function Canvas({data,expanded,flushRef,status}){
  const {graph}=data;
  const api=useRef(null),baseline=useRef(null);
  const revision=useRef(data.base),timer=useRef(null),inFlight=useRef(null);
  const initial=useMemo(()=>{
    const elements=restoreElements(initialScene(graph),null,{repairBindings:true,refreshDimensions:graph.sceneVersion!==2});
    if(graph.sceneVersion!==2){
      for(const text of elements.filter(e=>e.type==="text" && e.containerId)){
        const box=elements.find(e=>e.id===text.containerId && e.type==="rectangle");
        if(box){text.x=box.x+(box.width-text.width)/2;text.y=box.y+(box.height-text.height)/2}
      }
    }
    return {elements,files:graph.files||{},
    scrollToContent:true,appState:{currentItemRoughness:0,currentItemStrokeStyle:"solid",currentItemArrowType:"sharp",currentItemRoundness:"sharp",currentItemFontFamily:2}}},[graph]);
  const [elements,setElements]=useState(initial.elements),[selected,select]=useState(null);
  const [assets,setAssets]=useState(graph.assets||{});
  const [query,setQuery]=useState("");
  const [busy,setBusy]=useState(false);
  const item=elements.find(e=>e.id===selected);
  const label=elements.find(e=>e.type==="text" && e.containerId===selected);
  const boxes=elements.filter(e=>e.type==="rectangle" && !e.customData?.assetId);
  function change(elements,state){
    const live=elements.filter(e=>!e.isDeleted);
    const signature=sceneSignature(live);
    baseline.current??=signature;
    if(expanded && (signature!==baseline.current || inFlight.current)){
      clearTimeout(timer.current);
      timer.current=setTimeout(()=>save().catch(reportSaveError),650);
    }
    setElements(previous=>previous.length===live.length && previous.every((e,i)=>e===live[i])?previous:live);
    const ids=new Set(live.filter(e=>state.selectedElementIds[e.id]).map(referenceId));
    select(ids.size===1?[...ids][0]:null);
  }
  function update(id,patch){
    const next=api.current.getSceneElements().map(e=>e.id===id?newElementWith(e,patch):e);
    api.current.updateScene({elements:next,captureUpdate:CaptureUpdateAction.IMMEDIATELY});
  }
  function binding(end,box,side){
    const original=api.current.getSceneElements();
    const next=structuredClone(original);
    attach(next,next.find(e=>e.id===selected),end,box,side);
    api.current.updateScene({elements:next.map((e,i)=>JSON.stringify(e)===JSON.stringify(original[i])?original[i]:newElementWith(original[i],e)),captureUpdate:CaptureUpdateAction.IMMEDIATELY});
  }
  async function run(action){
    setBusy(true);
    try{await action()}catch(e){status(e.message)}finally{setBusy(false)}
  }
  function place(asset){
    if(asset.file)api.current.addFiles([asset.file]);
    const old=api.current.getSceneElements();
    const originals=new Map(old.map(e=>[e.id,e]));
    const placed=placeArtwork(old,item.id,asset);
    const restored=restoreElements(placed,null,{repairBindings:true});
    const next=restored.map(e=>originals.has(e.id)?newElementWith(originals.get(e.id),e):e);
    api.current.updateScene({elements:next,captureUpdate:CaptureUpdateAction.IMMEDIATELY});
  }
  function reportSaveError(error){
    status("Autosave failed. "+error.message);
  }
  async function save(){
    clearTimeout(timer.current);
    while(inFlight.current) await inFlight.current;
    if(!api.current || baseline.current===null || !revision.current) return;
    const scene=api.current.getSceneElements();
    const signature=sceneSignature(scene);
    if(signature===baseline.current) return;
    status("Saving…");
    const request=call("save_manual_edit",{diagramId:graph.id,base:revision.current,scene,assets,files:api.current.getFiles()})
      .then(result=>{
        revision.current=result.base;
        baseline.current=signature;
        status("All changes saved");
      }).finally(()=>{inFlight.current=null});
    inFlight.current=request;
    await request;
  }
  async function flush(){
    do{
      await save();
    }while(api.current && revision.current && baseline.current!==null &&
      sceneSignature(api.current.getSceneElements())!==baseline.current);
  }
  useEffect(()=>{
    flushRef.current=async()=>{
      try{await flush()}catch(error){reportSaveError(error);throw error}
    };
  });
  useEffect(()=>()=>{clearTimeout(timer.current);flushRef.current=null},[flushRef]);

  async function reference(){
    await flush();
    await bridge.updateModelContext({content:[{type:"text",text:JSON.stringify({diagramId:graph.id,base:revision.current,nodeId:item.id})}]});
    status("Box referenced in chat");
  }
  return <><section><Excalidraw excalidrawAPI={value=>{api.current=value}} initialData={initial} onChange={change} viewModeEnabled={!expanded} validateEmbeddable={false} onLinkOpen={(_,event)=>event.preventDefault()} aiEnabled={false}/></section>
    {expanded && <aside><fieldset disabled={busy}>
      <h2>{item?.type==="rectangle"?"Box":item?.type==="arrow"?"Connector":"Edit diagram"}</h2>
      {item?.type==="rectangle" && <>
        <label>Note<textarea value={item.customData?.note||""} onChange={e=>update(item.id,{customData:{...item.customData,note:e.target.value}})}/></label>
        {[["Fill",item,"backgroundColor"],["Border",item,"strokeColor"],["Label color",label,"strokeColor"]].map(([name,target,key])=>target && <label key={name}>{name}<input type="color" value={/^#[0-9a-f]{6}$/i.test(target[key])?target[key]:"#ffffff"} onChange={e=>update(target.id,{[key]:e.target.value})}/></label>)}
        <label>Import artwork<input aria-label="Import artwork" type="file" accept=".svg,.excalidrawlib" onChange={e=>{
          const file=e.target.files[0];e.target.value="";
          if(file)run(async()=>{const choices=await importArtwork(file);setAssets(previous=>({...previous,...Object.fromEntries(choices.map(a=>[a.id,a]))}));setQuery("")});
        }}/></label>
        {Object.keys(assets).length>0 && <><label>Find symbol<input value={query} onChange={e=>setQuery(e.target.value)}/></label>
          <div className="symbols">{Object.values(assets).filter(a=>a.name.toLowerCase().includes(query.toLowerCase())).map(a=><button key={a.id} onClick={()=>run(()=>place(a))}><img src={a.thumbnail} alt=""/>{a.name}</button>)}</div></>}
        <button onClick={()=>run(reference)}>Reference in chat</button></>}
      {item?.type==="arrow" && ["start","end"].map(end=>{
        const bound=item[end+"Binding"];
        const side=Object.keys(anchors).find(s=>String(anchors[s])===String(bound?.fixedPoint)) || (end==="start"?"right":"left");
        return <div key={end}><label>{end} box<select value={bound?.elementId||""} onChange={e=>binding(end,e.target.value,side)}><option disabled value="">Choose box</option>{boxes.map(b=><option value={b.id} key={b.id}>{elements.find(t=>t.containerId===b.id)?.text || b.id}</option>)}</select></label>
          <label>{end} side<select disabled={!bound} value={side} onChange={e=>binding(end,bound.elementId,e.target.value)}>{Object.keys(anchors).map(s=><option key={s}>{s}</option>)}</select></label></div>})}
      <p>Double-click a box or connector to edit its label.</p>
      </fieldset></aside>}</>;
}
function Editor(){
  const [data,setData]=useState(null),[epoch,setEpoch]=useState(0),[message,status]=useState("");
  const [expanded,setExpanded]=useState(false),[opening,setOpening]=useState(false);
  const flushRef=useRef(null),modeRef=useRef("inline");
  function applyMode(mode){
    if(!mode) return;
    const leaving=modeRef.current==="fullscreen" && mode!=="fullscreen";
    modeRef.current=mode;
    if(leaving) flushRef.current?.().catch(()=>{});
    setExpanded(mode==="fullscreen");
  }
  async function openEditor(){
    setOpening(true);
    try{
      await flushRef.current?.();
      const latest=await call("open_diagram",{diagramId:data.graph.id});
      setData(latest);
      setEpoch(value=>value+1);
      const {mode}=await bridge.requestDisplayMode({mode:"fullscreen"});
      applyMode(mode);
      if(mode!=="fullscreen") status("The host could not open the editor panel.");
      else status("");
    }catch(error){status(error.message)}finally{setOpening(false)}
  }
  useEffect(()=>{
    bridge.ontoolresult=result=>{
      if(!result.structuredContent?.graph) return;
      const show=()=>{
        setData(result.structuredContent);
        setEpoch(value=>value+1);
        status("");
      };
      if(flushRef.current) flushRef.current().then(show).catch(()=>{});
      else show();
    };
    bridge.onhostcontextchanged=context=>applyMode(context.displayMode);
    bridge.onteardown=async()=>{
      await flushRef.current?.();
      return {};
    };
    function saveWhenHidden(){
      if(document.visibilityState==="hidden") flushRef.current?.().catch(()=>{});
    }
    document.addEventListener("visibilitychange",saveWhenHidden);
    bridge.connect().then(()=>applyMode(bridge.getHostContext()?.displayMode)).catch(error=>status(error.message));
    return ()=>document.removeEventListener("visibilitychange",saveWhenHidden);
  },[]);
  return <main className={expanded?"expanded":"inline"}>
    {data?.graph && <Canvas key={epoch} data={data} expanded={expanded} flushRef={flushRef} status={status}/>}
    {data && !expanded && <button className="open-editor" disabled={opening} onClick={openEditor}>Open editor</button>}
    <output role="status">{message}</output>
  </main>;
}
createRoot(document.getElementById("root")).render(<Editor/>);
