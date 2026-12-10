# Developing Diagrams

Diagrams runs an MCP server on your computer. ChatGPT requests a bundled Excalidraw editor from that server and displays it inside the conversation. SQLite on the server stores approved diagram revisions, including artwork. Keep the same database when restarting or updating the server.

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

Expect three passing tests. They exercise revision approval, access checks, retries, cancellation, exact-node recoloring, connector bindings and artwork recovery. The tests use isolated databases. They do not launch ChatGPT or test its UI.

For an interactive protocol check, run the MCP Inspector from the same directory:

```sh
npx @modelcontextprotocol/inspector node src/server.js
```

Open the local Inspector URL printed in Terminal and connect over stdio. List the tools and call `draw_diagram` with the following arguments:

```json
{"source":"Gateway","target":"GPU Worker","label":"inference requests"}
```

The result contains a diagram ID, a preview ID and the proposed changes. Call `save_revision` with the preview ID, then `open_diagram` with the diagram ID. Check that the reopened base revision matches the saved revision. In the Resources tab, read `ui://diagrams/editor.html` to confirm the server can serve the build.

By default, the server creates `diagrams/diagrams.sqlite`. To keep test or deployment data elsewhere, export `DIAGRAM_DB` with an absolute database path before launching the Inspector or tunnel. Its parent directory must exist and be writable. Keep the database private and back it up with SQLite's backup command or while the server is stopped.

## Deploy privately to ChatGPT

Use a tunnel restricted to your own test account. The server identifies callers by the local OS user. Anyone allowed to call this server through the same tunnel operates as that user. Shared deployment requires per-user authentication and authorization.

1. Build the editor and pass the local tests above.
2. In [Platform tunnel settings](https://platform.openai.com/settings/organization/tunnels), select the tunnel associated with your test workspace. Obtain a runtime key with **Tunnels Read + Use** and download the official tunnel client for your machine.
3. On the original development Mac, return to the repository root and run `./scripts/run-diagrams-tunnel.zsh`. Enter your runtime key at the hidden prompt. This launcher contains the original tunnel ID, checkout path, Homebrew Node path and a temporary tunnel-client path. If those paths differ or the temporary download has expired, use the portable commands below.
4. Leave the tunnel running. In [ChatGPT Plugins](https://chatgpt.com/plugins), select **+ → Add custom MCP server**, enter **Diagrams**, choose **Tunnel**, select the same tunnel and choose **Create as a plugin**. Keep the installation private. Confirm that tool discovery lists `draw_diagram` and `open_diagram`.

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

1. In a new chat, select Diagrams and ask “Draw a Gateway that sends inference requests to a GPU Worker.” Check the labels and arrow direction, approve the initial revision, and record the diagram ID.
2. Ask “Edit diagram.” Move the Worker, double-click its label to rename it, and add the note “Load model weights before accepting requests.” Check that the connector follows. Select the connector and try changing its start or end side in the inspector.
3. Select the Worker and import `assets/worker.excalidrawlib`. Choose a thumbnail. Click **Done**, check the diff, then **Save revision**. Select the artwork, click **Reference in chat**, and ask “Make this box amber.” Approve the fill change.
4. In another conversation under the same account, select the plugin and ask it to open the diagram by ID. Check the fill, artwork, note, position and connector side. Repeat the artwork test with `assets/processor.svg`.
5. Ask “Let me edit this diagram manually.” Make an edit and cancel it. Reopen to verify the previous revision. Click **Done** on an unchanged diagram and check that no revision is created.

After a code change, repeat the build and tests, restart the tunnel with the same database, and refresh the custom server in ChatGPT Plugins if the tools or editor resource changed. Start a fresh conversation for the next verification run.

## Rebuild the vendored editor

The app installs a packaged copy of the Diagrams editor fork from `diagrams/vendor`. See [the fork's rebuild instructions](diagrams/vendor/README.md) to change the toolbar, editor behavior, or bundled fonts.
