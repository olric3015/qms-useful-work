// Publishes dist/ to Vercel as static files, with the rewrites and headers of vercel.json.
// Only built files are uploaded. Run `npx vercel login` and `npx vercel link` in site/ once before.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const site = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));
mkdirSync(site("dist/.vercel"), { recursive: true });
copyFileSync(site(".vercel/project.json"), site("dist/.vercel/project.json"));
copyFileSync(site("vercel.json"), site("dist/vercel.json"));
process.exitCode = spawnSync("npx --yes vercel@latest deploy --prod --yes", { cwd: site("dist"), stdio: "inherit", shell: true }).status ?? 1;
