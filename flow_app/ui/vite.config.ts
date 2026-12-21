import { defineConfig } from "vite-plus";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { Agent } from "node:http";

import path from "node:path";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const repo = path.resolve(import.meta.dirname, "../..");
function devServer() {
  const p = path.join(import.meta.dirname, "../server.port");
  return { frontend: 5173, backend: existsSync(p) ? Number(readFileSync(p,"utf8")) : 3900 };
}
const LICENCES = "third-party-licenses.md";

function cssLicences(): string {
  const css = readFileSync(path.join(import.meta.dirname, "src/index.css"), "utf8");
  const packages = [...css.matchAll(/^@import\s+"([^"./][^"]*)"/gm)].map((m) => m[1]);
  return packages
    .map((name) => {
      const folder = [repo, import.meta.dirname]
        .map((root) => path.join(root, "node_modules", name))
        .find((candidate) => existsSync(path.join(candidate, "package.json")));
      const file =
        folder &&
        ["LICENSE", "LICENSE.md", "LICENSE.txt"].find((f) => existsSync(path.join(folder, f)));
      if (!folder || !file)
        throw new Error(`No licence found for ${name}, which src/index.css takes in`);
      const { version, license } = JSON.parse(
        readFileSync(path.join(folder, "package.json"), "utf8"),
      );
      const text = readFileSync(path.join(folder, file), "utf8").trim();
      return `\n## ${name} - ${version} (${license})\n\n${text}\n`;
    })
    .join("");
}

export default defineConfig(async ({ command }) => {
  const dev = command === "serve" ? await devServer() : null;
  const backend = dev ? `http://127.0.0.1:${dev.backend}` : "";
  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: "css-licences",
        apply: "build",

        writeBundle(options) {
          const file = path.join(options.dir ?? "dist", LICENCES);
          const text = readFileSync(file, "utf8") + cssLicences();
          writeFileSync(file, text.replace(/\r\n/g, "\n"));
        },
      },
    ],
    resolve: { alias: { "@": path.resolve(import.meta.dirname, "./src") } },

    build: { license: { fileName: LICENCES } },
    server: dev
      ? {
          host: "127.0.0.1",
          port: dev.frontend,
          strictPort: true,

          proxy: {
            "/v1": { target: backend, agent: new Agent({ keepAlive: true, timeout: 4000 }) },
            "/mcp": backend,
            "/health": backend,
          },
        }
      : undefined,
  };
});
