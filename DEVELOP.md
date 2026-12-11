# Developing Diagrams

Diagrams runs an MCP server on your computer. ChatGPT requests a bundled Excalidraw editor from that server and displays it inside the conversation. SQLite on the server stores saved diagram revisions, including artwork. Keep the same database when restarting or updating the server.

## Build

Use Node.js 26 and npm. Start in the repository root and run the following commands in one terminal.

```sh
cd diagrams
node --version
npm ci
npm run build
```

A successful build creates `dist/index.html`. The server reads this file when the host requests the editor. Opening the HTML directly will not load a diagram because the editor needs a host tool result.

## Test locally

From `diagrams/`, run:

```sh
npm test
```

The suite covers revision persistence, access checks, stale writes, Markdown notes, connector bindings and artwork recovery. The tests use isolated databases. They do not launch ChatGPT or test its UI.

For an interactive protocol check, run the MCP Inspector from the same directory:

```sh
npx @modelcontextprotocol/inspector node src/server.js
```

Open the local Inspector URL printed in Terminal and connect over stdio. List the tools and call `create_diagram` with the following arguments:

```json
{"nodes":[{"id":"gateway","name":"Gateway","kind":"gateway"},{"id":"queue","name":"Queue","kind":"queue"},{"id":"worker","name":"GPU Worker","kind":"compute-worker"},{"id":"db","name":"Database","kind":"database"}],"edges":[{"sourceId":"gateway","targetId":"queue"},{"sourceId":"queue","targetId":"worker"},{"sourceId":"worker","targetId":"db"}]}
```

The result contains the diagram ID, node IDs and the saved base revision. Call `open_diagram` with the diagram ID and verify the base matches. To check Markdown notes, call `update_diagram` with the diagram ID, `baseRevisionId`, and an operation with `op: "update_note"`, the exact node ID as `elementId`, and a `markdown` string. Reopen the diagram and verify the saved note. Older diagrams with an initial preview can be recovered by opening their diagram ID. In the Resources tab, read `ui://diagrams/editor.html` to confirm the server can serve the build.

By default, the server creates `diagrams/diagrams.sqlite`. To keep test or deployment data elsewhere, export `DIAGRAM_DB` with an absolute database path before launching the Inspector or tunnel. Its parent directory must exist and be writable. Keep the database private and back it up with SQLite's backup command or while the server is stopped.

## Deploy privately to ChatGPT

Use a tunnel restricted to your own test account. The server identifies callers by the local OS user. Anyone allowed to call this server through the same tunnel operates as that user. Shared deployment requires per-user authentication and authorization.

1. Build the editor and pass the local tests above.
2. In [Platform tunnel settings](https://platform.openai.com/settings/organization/tunnels), select the tunnel associated with your test workspace. Obtain a runtime key with **Tunnels Read + Use** and download the official tunnel client for your machine.
3. On the original development Mac, return to the repository root and run `./scripts/run-diagrams-tunnel.zsh`. Enter your runtime key at the hidden prompt. This launcher contains the original tunnel ID, checkout path, Homebrew Node path and a temporary tunnel-client path. If those paths differ or the temporary download has expired, use the portable commands below.
4. Leave the tunnel running. In [ChatGPT Plugins](https://chatgpt.com/plugins), select **+ → Add custom MCP server**, enter **Diagrams**, choose **Tunnel**, select the same tunnel and choose **Create as a plugin**. Keep the installation private. Confirm that tool discovery lists `create_diagram` and `open_diagram`.

### Start the tunnel from another checkout

Put the downloaded `tunnel-client` executable on your PATH. From the repository root, run the following in zsh. Enter the tunnel ID and key when prompted.

```zsh
cd diagrams
read 'CONTROL_PLANE_TUNNEL_ID?Tunnel ID: '
export CONTROL_PLANE_TUNNEL_ID
read -rs 'CONTROL_PLANE_API_KEY?Tunnel runtime key: '; echo
export CONTROL_PLANE_API_KEY
server_command='node src/server.js'
tunnel-client doctor --mcp-command "$server_command" --explain &&
  tunnel-client run --mcp-command "$server_command"
```

Use Ctrl+C to stop the tunnel. Run `unset CONTROL_PLANE_API_KEY` after stopping it. For connection or permission errors, check the workspace association and the runtime key's tunnel permissions. See the [official tunnel guide](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels).

## Verify the private installation

1. In a new chat, draw a Gateway connected to a GPU Worker. Confirm the result has a saved revision and that tool discovery includes `update_diagram`.
2. Open the editor, select the Worker and click **Reference in chat**. Ask ChatGPT to add a note with a Markdown heading and a bullet list. Reopen the diagram and select the Worker to check the rendered note.
3. Click **Edit note**, change the Markdown, click **Save**, then close the panel. Reopen and verify the updated note renders in **Preview**. Repeat with an artwork or connector edit to check that canvas changes also persist.

After a code change, repeat the build and tests, restart the tunnel with the same database, and refresh the custom server in ChatGPT Plugins if the tools or editor resource changed. Start a fresh conversation for the next verification run.

## Publish the OAuth-enabled MCP on ChatGPT Sites

1. In a ChatGPT Sites project you own, use the `diagrams` package as the source. Run `npm --prefix diagrams run build:site` from the repository root. The publish output is `diagrams/dist`, including `server/index.js` and `.openai/hosting.json`. Bind the Site database as `DB` and apply `diagrams/migrations/0001_initial.sql` to a new database.
2. Configure an OAuth authorization server to allow tester sign-up and issue signed JWT access tokens with the `diagrams:access` scope. Use authorization code with PKCE (S256) and register the ChatGPT client using the connection's reported redirect URI and supported registration mode. Configure these hosted environment values.

   | Variable | Value |
   | --- | --- |
   | `OAUTH_ISSUER` | Issuer URL as published by the authorization server |
   | `OAUTH_JWKS_URL` | URL of the provider's public signing keys |
   | `OAUTH_RESOURCE` | Stable HTTPS URL of the Site's `/mcp` endpoint |
   | `OAUTH_AUDIENCE` | Expected JWT audience if the provider uses a different identifier |

   The worker supports RS256 and ES256 access tokens and stores each diagram under the verified issuer and subject. Use a separate database for public testing if an existing database was populated under Site header-based identities.
3. Save a Site version and publish it as the owner. Confirm the protected-resource metadata at `/.well-known/oauth-protected-resource/mcp` and install the generated plugin. Connect with OAuth, create a diagram, then try opening the same diagram from a second account. The second account should see an access error.
4. For workspace testing, share both the plugin and Site with testers. For public distribution beyond the workspace, package Diagrams as a remote MCP plugin using the stable Site URL, complete domain verification, and submit it for directory review. [Sites plugin hosting](https://help.openai.com/en/articles/20001547-hosting-a-plugin-with-chatgpt-sites) · [Plugin submission](https://developers.openai.com/plugins/deploy/submission)

## Generate the plugin upload ZIP

Once the hosted MCP and OAuth provider have stable URLs, run this from the repository root. The script uses the system `zip` command.

```sh
npm --prefix diagrams run package:plugin -- \
  --mcp-url https://diagrams.example.com/mcp \
  --authorization-url https://login.example.com/authorize \
  --token-url https://login.example.com/token \
  --client-mode cimd
```

Replace the example URLs with the deployed endpoints. For DCR, use `--client-mode dcr --registration-url <url>`. For a registered client, use `--client-mode provided --client-id <id>`. Run with `--help` for publisher metadata and output options. Enter client secrets and reviewer credentials in the submission dashboard.

Upload `diagrams/dist/diagrams-plugin.zip` in the plugin submission dashboard. The ZIP contains the plugin manifest, OAuth MCP connection settings, and listing icon. For public review, provide the developer name and the website, support, privacy, and terms URLs through the script or dashboard, then complete domain verification and review details. [Plugin submission guide](https://developers.openai.com/plugins/deploy/submission)

## Sample ChatGPT prompt

With the Diagrams app connected, paste this into ChatGPT to create an editable version of the IoT stream-processing architecture.

> Use the Diagrams app to create, save, and open an editable architecture diagram titled **Real-Time Stream Processing for IoT**. Create the component boxes first and use the returned node IDs to build the groups and connectors in a revision-checked update.
>
> Arrange the main flow from left to right. Build these groups and put their members in the listed order. Use a vertical stack for each group below.
>
> - **Constrained Devices (BLE, non-TCP)** — Smart bulb, Speaker, Embedded controller
> - **Standard Devices (HTTPS)** — Laptop, Gateway, Mobile and wearables
> - **Ingest** — Pub/Sub, Cloud Monitoring, Cloud Logging
> - **Pipelines** — Dataflow (stream processing)
> - **Storage** — Cloud Storage, Datastore, Cloud Bigtable
> - **Analytics** — Dataflow (analytics), BigQuery, Dataproc
> - **Application & Presentation** — App Engine, Google Kubernetes Engine, Compute Engine
>
> Nest Ingest, Pipelines, Storage, Analytics, and Application & Presentation inside an outer **Google Cloud** group. Keep both device groups outside it. Use separate boxes for the two Dataflow roles. Apply supported Google Cloud product symbols where available and use supported category symbols for the other services and devices.
>
> Draw only these connectors. Use group boundaries as endpoints wherever a group name appears.
>
> - Constrained Devices → Gateway, labeled **BLE**
> - Standard Devices → Ingest, labeled **HTTPS**
> - Pub/Sub → Dataflow (stream processing), labeled **Events**
> - Dataflow (stream processing) → Storage and → Analytics
> - Cloud Logging → Analytics, labeled **Logs**
> - Storage → Application & Presentation
> - Analytics → Application & Presentation
>
> Let ELK route the connectors and place their labels inline. Open the finished diagram in chat.

## Rebuild the vendored editor

The app installs a packaged copy of the Diagrams editor fork from `diagrams/vendor`. See [the fork's rebuild instructions](diagrams/vendor/README.md) to change the toolbar, editor behavior, or bundled fonts.
