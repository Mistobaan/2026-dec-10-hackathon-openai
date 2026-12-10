import type { ToolType } from "../types";

import "./DiagramToolbar.scss";

export const DIAGRAM_TOOLS = [
  { type: "selection", label: "Select" },
  { type: "hand", label: "Pan" },
  { type: "rectangle", label: "Box" },
  { type: "arrow", label: "Connector" },
  { type: "text", label: "Text" },
] as const;

type DiagramTool = typeof DIAGRAM_TOOLS[number]["type"];
type ToolbarAction = "undo" | "redo" | "zoomIn" | "zoomOut" | "zoomToFit";

export function DiagramToolbar({
  activeTool,
  readOnly,
  zoom,
  selectTool,
  runAction,
}: {
  activeTool: ToolType | "custom";
  readOnly: boolean;
  zoom: number;
  selectTool: (tool: DiagramTool) => void;
  runAction: (action: ToolbarAction) => void;
}) {
  return (
    <div className="diagrams-toolbar" role="group" aria-label="Diagram tools">
      <div className="diagrams-toolbar-group">
        {DIAGRAM_TOOLS.filter(({ type }) => !readOnly || type === "hand").map(
          ({ type, label }) => (
            <button
              key={type}
              type="button"
              aria-pressed={activeTool === type || readOnly}
              onClick={() => selectTool(type)}
            >
              {label}
            </button>
          ),
        )}
      </div>
      {!readOnly && (
        <div className="diagrams-toolbar-group">
          <button type="button" onClick={() => runAction("undo")}>
            Undo
          </button>
          <button type="button" onClick={() => runAction("redo")}>
            Redo
          </button>
        </div>
      )}
      <div className="diagrams-toolbar-group" role="group" aria-label="Zoom">
        <button
          type="button"
          aria-label="Zoom out"
          onClick={() => runAction("zoomOut")}
        >
          −
        </button>
        <span aria-label="Zoom level">{Math.round(zoom * 100)}%</span>
        <button
          type="button"
          aria-label="Zoom in"
          onClick={() => runAction("zoomIn")}
        >
          +
        </button>
        <button
          type="button"
          aria-label="Fit to diagram"
          onClick={() => runAction("zoomToFit")}
        >
          Fit
        </button>
      </div>
    </div>
  );
}
