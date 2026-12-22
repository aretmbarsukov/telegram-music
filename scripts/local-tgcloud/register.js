// Lets Node load tgcloud/ modules: `sdk` and `sdk/db` resolve to the local stand-ins.
import { registerHooks } from 'node:module';

const modules = { sdk: './sdk.js', 'sdk/db': './sdk-db.js' };
registerHooks({
  resolve(specifier, context, nextResolve) {
    const file = modules[specifier];
    return file ? { url: new URL(file, import.meta.url).href, shortCircuit: true } : nextResolve(specifier, context);
  },
});
