import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import solid from "@solidjs/vite-plugin";
import { type Plugin, defineConfig } from "vite";

const rootDir = fileURLToPath(new URL(".", import.meta.url));
const realApiPath = resolve(rootDir, "src/api.ts");
const demoApiPath = resolve(rootDir, "src/demo-api.ts");

function demoModeAliasPlugin(isDemo: boolean): Plugin | null {
  if (!isDemo) return null;
  return {
    name: "lithemail-demo-api-alias",
    enforce: "pre",
    async resolveId(source, importer, options) {
      if (!importer || source === demoApiPath) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (resolved?.id === realApiPath) {
        return demoApiPath;
      }
      return null;
    },
  };
}

export default defineConfig(({ mode }) => ({
  base: process.env.VITE_BASE || (mode === "demo" ? "./" : "/"),
  plugins: [demoModeAliasPlugin(mode === "demo"), solid()].filter(Boolean),
  server: {
    host: "localhost",
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8787",
        changeOrigin: false,
        ws: true,
      },
      "/jmap": {
        target: "http://127.0.0.1:8787",
        changeOrigin: false,
      },
      "/.well-known/jmap": {
        target: "http://127.0.0.1:8787",
        changeOrigin: false,
      },
      "/mcp": {
        target: "http://127.0.0.1:8787",
        changeOrigin: false,
      },
    },
  },
}));
