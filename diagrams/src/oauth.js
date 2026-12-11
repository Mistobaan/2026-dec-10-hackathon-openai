import { createRemoteJWKSet, jwtVerify } from "jose";

export const diagramScope = "diagrams:access";
export const securitySchemes = [{ type: "oauth2", scopes: [diagramScope] }];

export function oauthConfig(env) {
  const { OAUTH_ISSUER: issuer, OAUTH_JWKS_URL: jwks, OAUTH_RESOURCE: resource } = env;
  for (const value of [issuer, jwks, resource]) {
    if (!value || new URL(value).protocol !== "https:") {
      throw new Error("OAuth requires HTTPS issuer, JWKS and resource URLs.");
    }
  }
  return { issuer, jwks, resource, audience: env.OAUTH_AUDIENCE || resource };
}

export function resourceMetadata({ issuer, resource }) {
  return {
    resource,
    authorization_servers: [issuer],
    scopes_supported: [diagramScope],
    bearer_methods_supported: ["header"]
  };
}

const keySets = new Map();

export async function authenticate(request, config, getKeys) {
  const token = /^Bearer ([^\s]+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) return null;
  if (!getKeys) {
    if (!keySets.has(config.jwks)) keySets.set(config.jwks, createRemoteJWKSet(new URL(config.jwks)));
    getKeys = keySets.get(config.jwks);
  }
  try {
    const { payload } = await jwtVerify(token, getKeys, {
      issuer: config.issuer, audience: config.audience, requiredClaims: ["exp", "sub"],
      algorithms: ["RS256", "ES256"]
    });
    const scopes = typeof payload.scope === "string" ? payload.scope.split(/\s+/) : [];
    return typeof payload.sub === "string" && payload.sub.trim() && scopes.includes(diagramScope)
      ? JSON.stringify([payload.iss, payload.sub]) : null;
  } catch {
    return null;
  }
}

export function oauthChallenge({ resource }) {
  const metadata = new URL("/.well-known/oauth-protected-resource/mcp", resource);
  return `Bearer resource_metadata="${metadata.href}", scope="${diagramScope}"`;
}
