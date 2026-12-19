import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const [runtime] = process.argv.slice(2);
if (!runtime || process.argv.length !== 3) throw new Error("Pass the extracted Node distribution.");
const root = fileURLToPath(new URL("../", import.meta.url));
const out = new URL("../../../dist/windows-payload/", import.meta.url);
// A clean staging tree prevents a stray file in an older build from being shipped.
await mkdir(out);
process.env.NODE_ENV = "production";
const output = await build({
  root,
  configFile: false,
  envDir: false,
  ssr: { noExternal: true },
  build: {
    ssr: "src/main.ts",
    target: "node26",
    write: false,
    minify: false,
    license: { fileName: "server-licenses.txt" },
    rolldownOptions: {
      output: { entryFileNames: "server.mjs", codeSplitting: false },
    },
  },
});
if (Array.isArray(output) || !("output" in output)) {
  throw new Error("Expected a single server bundle.");
}
const entry = output.output.find((item) => item.type === "chunk" && item.fileName === "server.mjs");
const licenses = output.output.find(
  (item) => item.type === "asset" && item.fileName === "server-licenses.txt",
);
if (entry?.type !== "chunk" || licenses?.type !== "asset" || output.output.length !== 2) {
  throw new Error("Expected a server bundle and dependency licenses.");
}
await writeFile(new URL("server.mjs", out), entry.code);
await writeFile(new URL("server-licenses.txt", out), licenses.source);
for (const name of ["node.exe", "LICENSE"]) {
  await cp(resolve(runtime, name), new URL(name, out));
}
for (const name of ["launch.mjs", "start.cmd", "local.env.example"]) {
  await cp(new URL(`../../../packaging/windows/${name}`, import.meta.url), new URL(name, out));
}
const web = new URL("../../web/dist/", import.meta.url);
await mkdir(new URL("web/", out));
await mkdir(new URL("web/data/", out));
for (const name of [
  "index.html",
  "assets",
  "data/universe.json",
  "data/ships.json",
  "licenses.txt",
]) {
  await cp(new URL(name, web), new URL(`web/${name}`, out), { recursive: true });
}
const { version } = JSON.parse(await readFile(new URL("../../../package.json", import.meta.url)));
await writeFile(new URL("version.txt", out), version + "\n");
