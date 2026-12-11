import assert from "node:assert/strict";
import { test } from "node:test";
import { createGraph } from "../src/graph.js";
import { layoutScene } from "../src/layout.js";

test("ELK centers component text and separates icons and connector labels", async () => {
  const { graph, nodeIds } = createGraph([
    { id: "browser", name: "Browser" },
    { id: "server", name: "Local Web Server\n(localhost:3000)" },
    { id: "db", name: "SQLite Database\n(local file)", kind: "database" },
    { id: "cache", name: "Redis Cache" }
  ], [
    { sourceId: "browser", targetId: "server", label: "HTTP requests / HTML / JSON" },
    { sourceId: "server", targetId: "db", label: "SQL queries / transactions" },
    { sourceId: "server", targetId: "cache" }
  ]);
  const scene = await layoutScene(graph.scene);
  const db = scene.find(element => element.id === nodeIds.db);
  const label = scene.find(element => element.containerId === db.id);
  const icon = scene.find(element => element.customData?.nodeId === db.id && element.type === "image");
  assert.equal(label.x + label.width / 2, db.x + db.width / 2);
  assert.equal(label.y + label.height / 2, db.y + db.height / 2);
  assert.ok(icon.y + icon.height < label.y);
  for (const arrow of scene.filter(element => element.type === "arrow")) {
    for (let i = 1; i < arrow.points.length; i++) {
      assert.ok(arrow.points[i][0] === arrow.points[i - 1][0] || arrow.points[i][1] === arrow.points[i - 1][1]);
    }
  }
  const edgeLabels = scene.filter(element => element.customData?.elkLabelOffset);
  assert.equal(edgeLabels.length, 2);
  for (const label of edgeLabels) {
    const arrow = scene.find(element => element.id === label.containerId);
    const [x, y] = label.customData.elkLabelOffset;
    const center = [x + label.width / 2, y + label.height / 2];
    assert.ok(arrow.points.slice(1).some((end, index) => {
      const start = arrow.points[index];
      return center.every((value, axis) =>
        value >= Math.min(start[axis], end[axis]) - 0.001 &&
        value <= Math.max(start[axis], end[axis]) + 0.001);
    }));
  }
});

test("nested groups stack members in order and route edges to group boundaries", async () => {
  const { editSemanticScene } = await import("../src/semantics.js");
  const scene = editSemanticScene([], [
    ...["first", "second", "client"].map(id => ({ op: "add_node", node: { id, name: id } })),
    { op: "add_group", group: { id: "inner", direction: "down", memberIds: ["first", "second"] } },
    { op: "add_group", group: { id: "outer", memberIds: ["inner"] } },
    { op: "add_edge", edge: { id: "flow", sourceId: "client", targetId: "inner", name: "requests" } }
  ], "preserve");
  const laidOut = await layoutScene(scene);
  const get = id => laidOut.find(element => element.id === id);
  assert.ok(get("first").y + get("first").height < get("second").y);
  assert.equal(get("inner").frameId, "outer");
  assert.ok(get("inner").x > get("outer").x);
  assert.ok(get("flow").points.length >= 2);
  assert.equal(get("flow").endBinding.elementId, "inner");
});
