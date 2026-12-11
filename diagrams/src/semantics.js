export function project(scene) {
  return scene.filter(element => !element.isDeleted && element.customData?.diagramsSemantic?.schemaVersion === 1)
    .map(element => ({
      ...element.customData.diagramsSemantic,
      id: element.id,
      boundaryId: element.frameId ?? null,
      ...(element.type === "arrow" ? {
        sourceId: element.startBinding?.elementId ?? null,
        targetId: element.endBinding?.elementId ?? null
      } : {})
    }));
}

export function editSemanticScene(scene, operations, layout) {
  let next = structuredClone(scene);
  for (const operation of operations) {
    if (/^(add|update|remove)_(node|edge|group)$/.test(operation.op ?? "")) {
      next = editTopology(next, operation);
      continue;
    }
    const element = next.find(item => item.id === operation.elementId && !item.isDeleted);
    if (!element) throw Error("Element unavailable");
    if (operation.op === "set_fill") {
      if (element.type !== "rectangle" || element.customData?.assetId) {
        throw Error("Choose a box to recolor.");
      }
      if (element.backgroundColor?.toLowerCase() !== operation.color.toLowerCase()) {
        element.backgroundColor = operation.color;
      }
      continue;
    }
    if (operation.op === "update_note") {
      if (element.type !== "rectangle" || element.customData?.assetId) {
        throw Error("Choose a box to update its note.");
      }
      const previous = legacyNote(element) ?? "";
      const note = operation.operation === "replace" ? operation.markdown :
        [previous, operation.markdown].filter(Boolean).join("\n\n");
      if (note !== previous) element.customData = { ...element.customData, note };
      continue;
    }
    const metadata = element.customData?.diagramsSemantic;
    if (metadata && metadata.schemaVersion !== 1) throw Error("Unsupported semantic metadata version");
    const { role, kind } = operation;
    if ((role === "relationship") !== (element.type === "arrow") ||
        (role === "boundary") !== (element.type === "frame")) {
      throw Error("Semantic role does not match the element");
    }
    element.customData = {
      ...element.customData,
      diagramsSemantic: { ...metadata, ...operation.fields, schemaVersion: 1, role, kind }
    };
  }
  return routeTopology(next, layout);
}

export function legacyNote(element) {
  const data = element.customData;
  return data?.note ?? data?.diagramsSemantic?.annotations?.find(
    annotation => annotation.id === `legacy-note:${element.id}`
  )?.markdown;
}

export function migrateLegacyNote(element) {
  const data = element.customData;
  if (!data || typeof data.note !== "string") return element;
  const { note, diagramsSemantic, ...customData } = data;
  if (diagramsSemantic && diagramsSemantic.schemaVersion !== 1) return element;

  const id = `legacy-note:${element.id}`;
  const annotations = (diagramsSemantic?.annotations ?? []).filter(annotation => annotation.id !== id);
  if (note) annotations.push({ id, kind: "note", title: "Notes", markdown: note });
  if (diagramsSemantic || annotations.length) {
    customData.diagramsSemantic = {
      schemaVersion: 1,
      role: "component",
      kind: "unclassified",
      ...diagramsSemantic,
      annotations
    };
  }
  return { ...element, customData };
}

export function editTopology(scene, operation) {
  const { op, id, patch } = operation;
  const item = operation.node ?? operation.edge ?? operation.group;
  const type = op.endsWith("_edge") ? "arrow" : op.endsWith("_group") ? "frame" : "rectangle";
  if (op.startsWith("add_")) {
    if (scene.some(element => element.id === item.id)) throw Error("Element ID already exists");
    const x = item.x ?? Math.max(0, ...scene.map(element => element.x + element.width)) + 80;
    const y = item.y ?? 80;
    scene.push({ id: item.id, type, x, y, width: type === "frame" ? 400 : 180, height: 90, ...(type === "rectangle" ? { roundness: { type: 3 } } : {}) });
  }
  const element = scene.find(entry => entry.id === (id ?? item.id) && entry.type === type);
  if (!element) throw Error("Element unavailable");
  if (op.startsWith("remove_")) {
    const removed = new Set([id]);
    for (const entry of scene) {
      if ([entry.startBinding?.elementId, entry.endBinding?.elementId].includes(id)) removed.add(entry.id);
      if (entry.frameId === id) entry.frameId = null;
    }
    return scene.filter(entry => !removed.has(entry.id) && !removed.has(entry.containerId))
      .map(entry => ({ ...entry, ...(entry.boundElements ? {
        boundElements: entry.boundElements.filter(binding => !removed.has(binding.id))
      } : {}) }));
  }

  const { name, kind, sourceId, targetId, memberIds, direction, ...geometry } = item ?? patch;
  delete geometry.id;
  Object.assign(element, geometry);
  element.customData = { ...element.customData, diagramsSemantic: {
    schemaVersion: 1,
    role: type === "arrow" ? "relationship" : type === "frame" ? "boundary" : "component",
    kind: "unclassified",
    ...element.customData?.diagramsSemantic,
    ...(name !== undefined ? { name } : {}),
    ...(kind !== undefined ? { kind } : {})
  } };
  if (type !== "frame" && name !== undefined) {
    const label = scene.find(entry => entry.type === "text" && entry.containerId === element.id);
    if (label) Object.assign(label, { text: name, originalText: name });
    else {
      const labelId = crypto.randomUUID();
      scene.push({ id: labelId, type: "text", containerId: element.id,
        x: element.x + 12, y: element.y + 12, text: name, originalText: name,
        fontSize: type === "arrow" ? 16 : 20, fontFamily: 2, textAlign: "center", verticalAlign: "middle" });
      element.boundElements = [...(element.boundElements ?? []), { id: labelId, type: "text" }];
    }
  }
  if (type === "frame") {
    element.name = name ?? element.name;
    if (direction) element.customData.layoutDirection = direction;
    if (memberIds) {
      for (const entry of scene) if (entry.frameId === element.id) entry.frameId = null;
      element.customData.memberOrder = memberIds;
    }
    for (const memberId of memberIds ?? []) {
      const member = scene.find(entry => entry.id === memberId && ["rectangle", "frame"].includes(entry.type));
      if (!member) throw Error("Group member unavailable");
      for (let ancestor = element; ancestor; ancestor = scene.find(entry => entry.id === ancestor.frameId)) {
        if (ancestor.id === member.id) throw Error("Group membership cannot contain a cycle");
      }
      member.frameId = element.id;
    }
  }
  if (type === "arrow") {
    const endpoints = [sourceId ?? element.startBinding?.elementId, targetId ?? element.endBinding?.elementId]
      .map(endpoint => scene.find(entry => entry.id === endpoint && ["rectangle", "frame"].includes(entry.type)));
    if (endpoints.some(endpoint => !endpoint)) throw Error("Edge endpoint unavailable");
    for (const entry of scene) {
      if (entry.boundElements) entry.boundElements = entry.boundElements.filter(binding => binding.id !== element.id);
    }
    for (const endpoint of new Set(endpoints)) {
      endpoint.boundElements = [...(endpoint.boundElements ?? []), { type: "arrow", id: element.id }];
    }
    element.startBinding = { elementId: endpoints[0].id, focus: 0, gap: 1 };
    element.endBinding = { elementId: endpoints[1].id, focus: 0, gap: 1 };
    element.endArrowhead = "arrow";
    delete element.points;
  }
  return scene;
}

export function routeTopology(scene, layout) {
  const nodes = scene.filter(element => element.type === "rectangle" && !element.customData?.assetId);
  if (layout === "full") nodes.forEach((node, index) => {
    node.x = 80 + index % 4 * 300;
    node.y = 80 + Math.floor(index / 4) * 200;
  });
  const byId = new Map(nodes.map(node => [node.id, node]));
  for (const arrow of scene.filter(element => element.type === "arrow")) {
    const from = byId.get(arrow.startBinding?.elementId);
    const to = byId.get(arrow.endBinding?.elementId);
    if (!from || !to || (layout !== "full" && arrow.points)) continue;
    arrow.x = from.x + from.width;
    arrow.y = from.y + from.height / 2;
    const dx = to.x - arrow.x;
    const dy = to.y + to.height / 2 - arrow.y;
    arrow.points = [[0, 0], [dx, dy]];
    arrow.width = Math.abs(dx);
    arrow.height = Math.abs(dy);
  }
  return scene;
}

export const componentKinds = [
  "external-system", "service", "data-store", "database", "cache", "queue",
  "compute-worker", "gateway", "actor", "process", "container", "data-artifact",
  "storage", "network"
];
export const boundaryKinds = ["security-boundary", "deployment-environment"];
