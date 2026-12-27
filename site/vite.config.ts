import { fileURLToPath } from "node:url";
import { defineConfig, type ProxyOptions } from "vite";

const repo = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// The same two paths as the rewrites in vercel.json: /qubo/:block and /qubo/:block/instance.
const quboProxy: Record<string, ProxyOptions> = {
  "^/qubo/\\d+(/instance)?$": {
    target: "https://testnet.qmsscan.io",
    changeOrigin: true,
    rewrite: (path) => path.replace(/^\/qubo\/(\d+)/, "/v1/blocks/$1/qubo"),
  },
};

export default defineConfig({
  // Only what the site imports. The repo root holds .env and .secrets, so it must not be served.
  server: {
    proxy: quboProxy,
    fs: { allow: [".", "../shared", "../scripts", "../research", "../deployments"].map(repo) },
  },
  preview: { proxy: quboProxy },
  oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
  worker: { format: "es" },
});
