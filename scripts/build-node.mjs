import { build } from "vite";

await build({
  configFile: false,
  build: {
    ssr: "server/node.ts",
    outDir: "dist-server",
    emptyOutDir: true,
    target: "node22",
    minify: false,
    rollupOptions: {
      external: [/^node:/],
      output: {
        format: "es",
        entryFileNames: "node.mjs",
      },
    },
  },
  ssr: {
    noExternal: true,
  },
});
