// Bundle the shared rules at build time. The server has no Node or Vercel runtime.
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve } from "node:path";
process.chdir(fileURLToPath(new URL(".", import.meta.url)));
const require = createRequire(resolve("../frontend/package.json"));
const { rolldown } = await import(pathToFileURL(require.resolve("rolldown")));
const bundle = await rolldown({
  input: "engine/operations.mjs",
  platform: "neutral",
  plugins: [
    {
      name: "jdbc",
      resolveId(id) {
        if (["node:crypto", "./native-driver.mjs", "./store.mjs"].includes(id))
          return resolve("engine/bridge.mjs");
        if (!id.startsWith(".") && !id.includes("/") && !id.includes("\\"))
          this.error("Unexpected external import " + id);
      },
    },
  ],
});
await bundle.write({
  file: "target/classes/engine.js",
  format: "iife",
  name: "operations",
  minify: false,
});
await bundle.close();
