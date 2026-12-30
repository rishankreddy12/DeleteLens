import { registerHooks } from "node:module";
registerHooks({
  resolve(id, context, next) {
    if (
      id === "../api/index.js" &&
      /\/(native|preview)\.test\.mjs$/.test(context.parentURL)
    )
      return {
        url: new URL("./http.mjs", import.meta.url).href,
        shortCircuit: true,
      };
    return next(id, context);
  },
});
