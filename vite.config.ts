import solid from "@solidjs/vite-plugin";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [solid()],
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
});
