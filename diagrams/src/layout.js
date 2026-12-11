import ELK from "elkjs/lib/elk.bundled.js";

const elk = new ELK();
const dimensions = label => {
  const lines = (label.originalText ?? label.text ?? "").split("\n");
  const font = label.fontSize ?? 20;
  return {
    width: Math.max(1, ...lines.map(line => [...line].length * font * 0.65), label.width || 0),
    height: Math.max(lines.length * font * 1.25, label.height || 0)
  };
};

export async function layoutScene(elements) {
  const scene = structuredClone(elements);
  const live = scene.filter(element => !element.isDeleted && !element.customData?.assetId);
  const labels = new Map(live.filter(element => element.type === "text").map(label => [label.containerId, label]));
  const root = { id: "diagram-root", children: [], edges: [], layoutOptions: {
    "elk.algorithm": "layered", "elk.direction": "RIGHT", "elk.edgeRouting": "ORTHOGONAL",
    "elk.hierarchyHandling": "INCLUDE_CHILDREN", "elk.spacing.nodeNode": "48",
    "elk.layered.spacing.nodeNodeBetweenLayers": "80", "elk.spacing.edgeLabel": "12",
    "elk.layered.edgeLabels.inline": "true"
  }};
  const nodes = new Map();
  const frames = new Map();
  const artwork = new Map();
  for (const element of scene) {
    const owner = element.customData?.nodeId;
    if (!element.customData?.assetId || element.isDeleted) continue;
    if (!artwork.has(owner)) artwork.set(owner, []);
    artwork.get(owner).push(element);
  }
  for (const frame of live.filter(element => element.type === "frame")) {
    nodes.set(frame.id, frame);
    frames.set(frame.id, { id: frame.id, children: [], layoutOptions: {
      "elk.padding": "[top=36,left=24,bottom=24,right=24]",
      ...(frame.customData?.layoutDirection === "down" ? {
        "elk.direction": "DOWN", "elk.hierarchyHandling": "SEPARATE_CHILDREN",
        "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES"
      } : {})
    }});
  }
  for (const box of live.filter(element => element.type === "rectangle")) {
    const label = labels.get(box.id);
    const size = label ? dimensions(label) : { width: 0, height: 0 };
    const art = artwork.get(box.id) ?? [];
    const artHeight = art.length ? Math.max(...art.map(item => item.y + item.height)) - Math.min(...art.map(item => item.y)) : 0;
    const node = { id: box.id, width: Math.max(box.width, size.width + 32),
      height: Math.max(box.height, size.height + 2 * (artHeight + 14)) };
    nodes.set(box.id, box);
    (frames.get(box.frameId) ?? root).children.push(node);
  }
  for (const [id, frame] of frames) {
    (frames.get(nodes.get(id).frameId) ?? root).children.push(frame);
  }
  for (const [id, frame] of frames) {
    const order = new Map((nodes.get(id).customData?.memberOrder ?? []).map((member, index) => [member, index]));
    if (!frame.children.length) {
      frame.width = nodes.get(id).width;
      frame.height = nodes.get(id).height;
    }
    frame.children.sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity));
    if (nodes.get(id).customData?.layoutDirection === "down") {
      // Layout-only edges make the member order a vertical sequence.
      frame.edges = frame.children.slice(1).map((node, index) => ({
        id: `stack:${id}:${index}`, sources: [frame.children[index].id], targets: [node.id]
      }));
    }
  }
  if (!nodes.size) return scene;
  const elkNodes = new Map([root, ...frames.values()].flatMap(group => group.children.map(node => [node.id, node])));
  const sides = { top: "NORTH", right: "EAST", bottom: "SOUTH", left: "WEST" };
  function endpoint(arrow, end, nodeId) {
    const side = sides[arrow.customData?.layoutSides?.[end]];
    if (!side) return nodeId;
    const node = elkNodes.get(nodeId);
    const port = { id: `${arrow.id}:${end}`, width: 0, height: 0, layoutOptions: { "elk.port.side": side } };
    node.ports ??= [];
    node.ports.push(port);
    node.layoutOptions = { "elk.portConstraints": "FIXED_SIDE" };
    return port.id;
  }
  const arrows = new Map();
  for (const arrow of live.filter(element => element.type === "arrow")) {
    const source = arrow.startBinding?.elementId, target = arrow.endBinding?.elementId;
    if (!nodes.has(source) || !nodes.has(target)) continue;
    const label = labels.get(arrow.id);
    arrows.set(arrow.id, arrow);
    root.edges.push({ id: arrow.id, sources: [endpoint(arrow, "start", source)], targets: [endpoint(arrow, "end", target)],
      ...(label ? { labels: [{ id: label.id, ...dimensions(label) }] } : {}) });
  }
  const result = await elk.layout(root);
  function apply(graph, offsetX = 48, offsetY = 48) {
    for (const node of graph.children ?? []) {
      const x = offsetX + node.x, y = offsetY + node.y;
      const box = nodes.get(node.id) ?? live.find(element => element.id === node.id);
      Object.assign(box, { x, y, width: node.width, height: node.height });
      const label = labels.get(node.id);
      if (label) {
        const { width, height } = dimensions(label);
        Object.assign(label, { width, height, x: x + (node.width - width) / 2,
          y: y + (node.height - height) / 2, textAlign: "center", verticalAlign: "middle" });
      }
      const art = artwork.get(node.id);
      if (art?.length) {
        const left = Math.min(...art.map(item => item.x));
        const right = Math.max(...art.map(item => item.x + item.width));
        const top = Math.min(...art.map(item => item.y));
        for (const item of art) {
          item.x += x + (node.width - right + left) / 2 - left;
          item.y += y + 6 - top;
        }
      }
      apply(node, x, y);
    }
    for (const edge of graph.edges ?? []) {
      const arrow = arrows.get(edge.id);
      const route = edge.sections?.[0];
      if (!arrow || !route) continue;
      const { startPoint, bendPoints, endPoint } = route;
      const points = [startPoint, ...(bendPoints ?? []), endPoint].map(point =>
        [point.x - startPoint.x, point.y - startPoint.y]);
      const span = axis => Math.max(...points.map(point => point[axis])) - Math.min(...points.map(point => point[axis]));
      Object.assign(arrow, { x: offsetX + startPoint.x, y: offsetY + startPoint.y,
        points, width: span(0), height: span(1), angle: 0, elbowed: false, fixedSegments: null });
      for (const [end, point] of [["start", startPoint], ["end", endPoint]]) {
        const binding = arrow[end + "Binding"];
        const box = nodes.get(binding.elementId);
        binding.fixedPoint = [(offsetX + point.x - box.x) / box.width, (offsetY + point.y - box.y) / box.height];
      }
      const label = labels.get(edge.id);
      const position = edge.labels?.[0];
      if (label && position) {
        const { width, height } = position;
        const center = [position.x + width / 2 - startPoint.x, position.y + height / 2 - startPoint.y];
        // Keep the label on the route even when ELK places it alongside a bend.
        let anchor = points[0], nearest = Infinity;
        for (let index = 1; index < points.length; index++) {
          const start = points[index - 1], end = points[index];
          const candidate = center.map((value, axis) =>
            Math.max(Math.min(start[axis], end[axis]), Math.min(Math.max(start[axis], end[axis]), value)));
          const distance = Math.hypot(candidate[0] - center[0], candidate[1] - center[1]);
          if (distance < nearest) {
            anchor = candidate;
            nearest = distance;
          }
        }
        const x = arrow.x + anchor[0] - width / 2, y = arrow.y + anchor[1] - height / 2;
        Object.assign(label, { x, y, width, height, textAlign: "center",
          customData: { ...label.customData, elkLabelOffset: [x - arrow.x, y - arrow.y] } });
      }
    }
  }
  apply(result);
  return scene;
}
