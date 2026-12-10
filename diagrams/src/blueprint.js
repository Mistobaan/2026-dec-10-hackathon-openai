import icons from "../assets/google-cloud-icons.json" with { type: "json" };

export const blueprint = { stroke: "#1967d2", text: "#17408b" };

const products = new Map(Object.entries({
  apigee: ["Apigee", "gateway"],
  gke: ["GKE", "container-platform"],
  "google kubernetes engine": ["GKE", "container-platform"],
  "cloud storage": ["Cloud Storage", "object-storage"],
  bigquery: ["BigQuery", "data-warehouse"],
  "vertex ai": ["Vertex AI", "machine-learning"],
  "cloud run": ["Cloud Run", "serverless-compute"],
  "compute engine": ["Compute Engine", "compute-worker"],
  "cloud sql": ["Cloud SQL", "database"],
  spanner: ["Cloud Spanner", "database"],
  "cloud spanner": ["Cloud Spanner", "database"],
  alloydb: ["AlloyDB", "database"],
  looker: ["Looker", "analytics"],
  "security command center": ["Security Command Center", "security"],
  hyperdisk: ["Hyperdisk", "block-storage"]
}));

const categories = new Map(Object.entries({
  gateway: "Networking",
  "load-balancer": "Networking",
  "compute-worker": "Compute",
  database: "Databases",
  queue: "Integration Services",
  "message-broker": "Integration Services",
  "object-storage": "Storage",
  "block-storage": "Storage",
  security: "Security Identity",
  observability: "Observability",
  analytics: "Data Analytics",
  "data-warehouse": "Data Analytics",
  "container-platform": "Containers",
  "serverless-compute": "Serverless Computing",
  "machine-learning": "AI _ Machine Learning"
}));

export function blueprintComponent(name, kind, productName) {
  const normalizedName = name.trim().toLowerCase();
  const product = products.get(productName?.trim().toLowerCase() || normalizedName);
  const inferredKind = categories.has(normalizedName) ? normalizedName : "unclassified";
  kind = kind?.trim().toLowerCase() || product?.[1] || inferredKind;
  return {
    metadata: { schemaVersion: 1, role: "component", kind, name },
    icon: product?.[0] ?? categories.get(kind)
  };
}

export function blueprintAsset(icon) {
  const id = "google-cloud-" + icon.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const dataURL = "data:image/svg+xml;base64," + btoa(icons[icon]);
  return {
    id, name: icon === "AI _ Machine Learning" ? "AI & Machine Learning" : icon,
    kind: "svg", width: 512, height: 512, bounds: [0, 0, 512, 512], thumbnail: dataURL,
    file: { id, mimeType: "image/svg+xml", dataURL, created: Date.now() }
  };
}

export function resolveBlueprintSymbol(symbol) {
  const key = symbol.trim().toLowerCase();
  const icon = products.get(key)?.[0] ?? categories.get(key) ??
    Object.keys(icons).find(name => name.toLowerCase() === key);
  if (!icon) throw Error("Unknown semantic symbol: " + symbol);
  return blueprintAsset(icon);
}
