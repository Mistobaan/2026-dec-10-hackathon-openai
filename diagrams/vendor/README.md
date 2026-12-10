# Diagrams editor fork

The source in [excalidraw](excalidraw) comes from upstream tag [v0.18.1](https://github.com/excalidraw/excalidraw/tree/v0.18.1), commit `a2ec2889babf7d2295469c6d90ebe77fae57df84`. The MIT license is included in the source, the npm archive, and the built widget. The fork keeps upstream scene and library identifiers so existing diagrams and symbol files can still be opened.

The app lockfile installs `excalidraw-0.18.1-diagrams.tgz`. The archive contains the fork's built npm package, including the legacy editor fonts. CJK glyphs that relied on the optional Xiaolai fallback use the platform fallback in the widget to keep the MCP resource within the stdio message limit. Rebuild the archive whenever the fork changes.

## Rebuild

Use Node 22 and Yarn Classic 1.22.22 for the upstream build. From the repository root:

```sh
cd diagrams/vendor/excalidraw
HUSKY=0 corepack yarn@1.22.22 install --frozen-lockfile --registry https://registry.npmjs.org
corepack yarn@1.22.22 run build:package
npm pack ./packages/excalidraw --pack-destination ..
mv ../excalidraw-excalidraw-0.18.1.tgz ../excalidraw-0.18.1-diagrams.tgz
cd ../../..
```

Switch to the Node version used by the app build (currently Node 26), then refresh the archive integrity in the npm lockfile and verify the widget and site.

```sh
(cd diagrams && npm install --package-lock-only ./vendor/excalidraw-0.18.1-diagrams.tgz)
npm --prefix diagrams ci
npm --prefix diagrams run build
npm --prefix diagrams test
npm --prefix diagrams run build:site
```

