import assert from "node:assert/strict";
import { test } from "node:test";
import { generateKeyPair, SignJWT } from "jose";
import { authenticate, diagramScope, oauthConfig } from "../src/oauth.js";
import worker from "../worker/index.js";

const env = {
  OAUTH_ISSUER: "https://id.example.test/",
  OAUTH_JWKS_URL: "https://id.example.test/jwks",
  OAUTH_RESOURCE: "https://diagrams.example.test/mcp"
};
const config = oauthConfig(env);

test("OAuth verifies identity, audience, signature, expiration and scopes", async () => {
  const { publicKey, privateKey } = await generateKeyPair("ES256");
  const otherKey = await generateKeyPair("ES256");
  async function verify({ audience = config.resource, issuer = config.issuer,
    expiration = "5m", scope = diagramScope, key = privateKey, subject = "alice" } = {}) {
    const token = await new SignJWT({ scope })
      .setProtectedHeader({ alg: "ES256" }).setSubject(subject)
      .setIssuer(issuer).setAudience(audience).setExpirationTime(expiration).sign(key);
    return authenticate(new Request(config.resource, {
      headers: { Authorization: `Bearer ${token}` }
    }), config, () => publicKey);
  }
  assert.equal(await verify(), JSON.stringify([config.issuer, "alice"]));
  assert.notEqual(await verify({ subject: "bob" }), await verify());
  assert.equal(await verify({ audience: "https://other.example.test/mcp" }), null);
  assert.equal(await verify({ issuer: "https://other.example.test/" }), null);
  assert.equal(await verify({ expiration: 1 }), null);
  assert.equal(await verify({ scope: "openid" }), null);
  assert.equal(await verify({ key: otherKey.privateKey }), null);
});

test("the worker advertises OAuth and rejects an unverified identity header", async () => {
  const metadataUrl = new URL("/.well-known/oauth-protected-resource/mcp", config.resource);
  const metadata = await worker.fetch(new Request(metadataUrl), env);
  assert.equal((await metadata.json()).resource, config.resource);
  async function rpc(method, params) {
    const response = await worker.fetch(new Request(config.resource, {
      method: "POST", headers: { "oai-authenticated-user-id": "alice" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })
    }), env);
    return (await response.json()).result;
  }
  const discovery = await rpc("tools/list");
  assert.ok(discovery.tools.every(tool => tool.securitySchemes[0].type === "oauth2"));
  const denied = await rpc("tools/call", { name: "open_diagram" });
  assert.equal(denied.isError, true);
  assert.ok(denied._meta["mcp/www_authenticate"][0].includes(metadataUrl.href));
});
