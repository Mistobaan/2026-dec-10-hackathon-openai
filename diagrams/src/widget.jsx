import { legacyNote, componentKinds, boundaryKinds } from "./semantics.js";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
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
function BoxNote({value,onChange}){
  const [preview,setPreview]=useState(Boolean(value));
  return <div className="box-note">
    <div role="group" aria-label="Box note mode">
      <button type="button" aria-pressed={!preview} onClick={()=>setPreview(false)}>Edit note</button>
      <button type="button" aria-pressed={preview} onClick={()=>setPreview(true)}>Preview</button>
    </div>
    {preview
      ? <div className="note-preview" aria-label="Note preview">
          {value ? <Markdown remarkPlugins={[remarkGfm]} skipHtml disallowedElements={["img"]}>{value}</Markdown> : <p>No note yet.</p>}
        </div>
      : <label>Markdown note<textarea value={value} onChange={event=>onChange(event.target.value)}/></label>}
  </div>;
}
function Canvas({data,expanded,dirtyRef,status}){
  const {graph}=data;
  const api=useRef(null),baseline=useRef(null);
  const fitted=useRef(false);
  const revision=useRef(data.base);
  function hasUnsavedChanges(){
    return api.current && baseline.current!==null &&
      sceneSignature(api.current.getSceneElements())!==baseline.current;
  }
  useEffect(()=>{
    dirtyRef.current=hasUnsavedChanges;
    return ()=>{dirtyRef.current=null;api.current=null};
  },[dirtyRef]);
  async function applyLayout(){
    const editor=api.current;
    if(!editor) return;
    const original=editor.getSceneElements();
    const signature=sceneSignature(original);
    status("Laying out diagram…");
    const {scene}=await call("layout_diagram",{scene:original});
    if(api.current!==editor) return;
    if(sceneSignature(editor.getSceneElements())!==signature){
      throw Error("The diagram changed during layout. Click Layout to try again.");
    }
    const byId=new Map(scene.map(element=>[element.id,element]));
    const next=editor.getSceneElementsIncludingDeleted().map(element=>{
      const replacement=byId.get(element.id);
      return replacement && sceneSignature([replacement])!==sceneSignature([element])
        ? newElementWith(element,replacement) : element;
    });
    editor.updateScene({elements:next,captureUpdate:CaptureUpdateAction.IMMEDIATELY});
    if(scene.length) editor.scrollToContent(undefined,{fitToViewport:true,viewportZoomFactor:0.9});
    status("Layout applied.");
  }
  const initial=useMemo(()=>{
    const elements=restoreElements(initialScene(graph),null,{repairBindings:true,refreshDimensions:graph.sceneVersion!==2 || graph.scene.some(element=>element.type==="text" && !(element.width>0 && element.height>0))});
    if(graph.sceneVersion!==2){
      for(const text of elements.filter(e=>e.type==="text" && e.containerId)){
        const box=elements.find(e=>e.id===text.containerId && e.type==="rectangle");
        if(box){text.x=box.x+(box.width-text.width)/2;text.y=box.y+(box.height-text.height)/2}
      }
    }
    return {elements,files:graph.files||{},
    appState:{currentItemRoughness:0,currentItemStrokeStyle:"solid",currentItemArrowType:"sharp",currentItemRoundness:"round",currentItemFontFamily:2}}},[graph]);
  const [elements,setElements]=useState(initial.elements),[selected,select]=useState(null);
  const [assets,setAssets]=useState(graph.assets||{});
  const [query,setQuery]=useState("");
  const [busy,setBusy]=useState(false);
  const item=elements.find(e=>e.id===selected);
  const semantic=item?.customData?.diagramsSemantic;
  const label=elements.find(e=>e.type==="text" && e.containerId===selected);
  const boxes=elements.filter(e=>["rectangle","frame"].includes(e.type) && !e.customData?.assetId);
  function change(elements,state){
    if (!fitted.current && api.current && elements.some(element => !element.isDeleted) &&
        state.width > 0 && state.height > 0) {
      fitted.current = true;
      api.current.scrollToContent(undefined, { fitToViewport: true, viewportZoomFactor: 0.9 });
    }
    const live=elements.filter(e=>!e.isDeleted);
    baseline.current??=sceneSignature(live);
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
    const arrow=next.find(e=>e.id===selected);
    attach(next,arrow,end,box,side);
    arrow.customData={...arrow.customData,layoutSides:{...arrow.customData?.layoutSides,[end]:side}};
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
  async function save(){
    const editor=api.current;
    if(!editor || baseline.current===null || !revision.current) return;
    const scene=editor.getSceneElements();
    const signature=sceneSignature(scene);
    if(signature===baseline.current){
      status("All changes saved.");
      return;
    }
    status("Saving…");
    const result=await call("save_diagram",{
      diagramId:graph.id,base:revision.current,scene,assets,files:editor.getFiles()
    });
    revision.current=result.base;
    baseline.current=signature;
    status(hasUnsavedChanges() ? "Newer changes are unsaved." : "All changes saved.");
  }

  async function reference(){
    if(hasUnsavedChanges()) throw Error("Save your changes before referencing this box.");
    await bridge.updateModelContext({content:[{type:"text",text:JSON.stringify({diagramId:graph.id,base:revision.current,nodeId:item.id})}]});
    status("Box referenced in chat");
  }
  return <><section><Excalidraw excalidrawAPI={value=>{api.current=value}} initialData={initial} onChange={change} viewModeEnabled={!expanded} validateEmbeddable={false} onLinkOpen={(_,event)=>event.preventDefault()} aiEnabled={false}/></section>
    {expanded && <aside><fieldset disabled={busy}>
      <div className="editor-actions" role="group" aria-label="Diagram tools">
        <button type="button" onClick={()=>run(save)}><span aria-hidden="true">↓</span> Save</button>
        <button type="button" onClick={()=>run(applyLayout)}><span aria-hidden="true">▦</span> Layout</button>
      </div>
      <h2>{item?.type==="rectangle"?"Box":item?.type==="arrow"?"Connector":"Edit diagram"}</h2>
      {item?.type==="rectangle" && <>
        <BoxNote key={item.id} value={legacyNote(item)||""} onChange={note=>update(item.id,{customData:{...item.customData,note}})}/>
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
        return <div key={end}><label>{end} endpoint<select value={bound?.elementId||""} onChange={e=>binding(end,e.target.value,side)}><option disabled value="">Choose endpoint</option>{boxes.map(b=><option value={b.id} key={b.id}>{elements.find(t=>t.containerId===b.id)?.text || b.name || b.id}</option>)}</select></label>
          <label>{end} side<select disabled={!bound} value={side} onChange={e=>binding(end,bound.elementId,e.target.value)}>{Object.keys(anchors).map(s=><option key={s}>{s}</option>)}</select></label></div>})}
      <p>Double-click a box or connector to edit its label.</p>
      {item && !item.customData?.assetId && (!semantic || semantic.schemaVersion === 1) && <label>Semantic type
        <input key={item.id} list={item.type === "arrow" ? undefined : "semantic-kinds"} defaultValue={semantic?.kind || ""} onBlur={event=>{
          const kind=event.target.value.trim();
          if(!kind || kind===semantic?.kind) return;
          const role=item.type==="arrow"?"relationship":item.type==="frame"?"boundary":"component";
          update(item.id,{customData:{...item.customData,diagramsSemantic:{...semantic,schemaVersion:1,role,kind}}});
        }}/>
        {item.type !== "arrow" && <datalist id="semantic-kinds">
          {(item.type === "frame" ? boundaryKinds : componentKinds).map(kind => <option key={kind} value={kind}/>)}
        </datalist>}
      </label>}
      </fieldset></aside>}</>;
}
function Editor(){
  const [data,setData]=useState(null),[epoch,setEpoch]=useState(0),[message,status]=useState("");
  const [expanded,setExpanded]=useState(false),[opening,setOpening]=useState(false);
  const dirtyRef=useRef(null);
  function applyMode(mode){
    if(mode) setExpanded(mode==="fullscreen");
  }
  async function openEditor(){
    setOpening(true);
    try{
      if(!dirtyRef.current?.()){
        const latest=await call("open_diagram",{diagramId:data.graph.id});
        setData(latest);
        setEpoch(value=>value+1);
      }
      const {mode}=await bridge.requestDisplayMode({mode:"fullscreen"});
      applyMode(mode);
      if(mode!=="fullscreen") status("The host could not open the editor panel.");
      else status("");
    }catch(error){status(error.message)}finally{setOpening(false)}
  }
  useEffect(()=>{
    bridge.ontoolresult=result=>{
      if(!result.structuredContent?.graph) return;
      if(dirtyRef.current?.()){
        status("The current diagram has unsaved changes. Open the editor to save them.");
        return;
      }
      setData(result.structuredContent);
      setEpoch(value=>value+1);
      status("");
    };
    bridge.onhostcontextchanged=context=>applyMode(context.displayMode);
    bridge.onteardown=async()=>({});
    bridge.connect().then(()=>applyMode(bridge.getHostContext()?.displayMode)).catch(error=>status(error.message));
  },[]);
  return <main className={expanded?"expanded":"inline"}>
    {data?.graph && <Canvas key={epoch} data={data} expanded={expanded} dirtyRef={dirtyRef} status={status}/>}
    {data && !expanded && <button className="open-editor" disabled={opening} onClick={openEditor}><span aria-hidden="true">↗</span> Open editor</button>}
    {data && !expanded && <details>
      <summary>Prompts for enriching this diagram</summary>
      <p>Ask ChatGPT to add architectural meaning to the components and connections already on the canvas. Include any facts you want recorded.</p>
      <ul>
        <li>Create a diagram with a gateway, queue, GPU worker, and database. Connect them in that order.</li>
        <li>Classify the Gateway as a gateway and the GPU Worker as a compute worker. Record that the Gateway validates requests and the Worker runs inference.</li>
        <li>Mark the Gateway-to-Worker arrow as calls over synchronous gRPC.</li>
        <li>Review this diagram and add semantic types where the labels make the roles clear. Ask me about unclear responsibilities or protocols.</li>
      </ul>
    </details>}
    <output role="status">{message}</output>
  </main>;
}
createRoot(document.getElementById("root")).render(<Editor/>);
