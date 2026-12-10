// Builds standalone binaries for every release platform into dist/release/, plus SHA256SUMS.
// bun scripts/compile-all.ts [version]
import { $ } from "bun";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const version = process.argv[2] ?? (JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version;
const targets = [
  ["bun-darwin-arm64", "darwin-arm64"],
  ["bun-darwin-x64", "darwin-x64"],
  ["bun-linux-x64", "linux-x64"],
  ["bun-linux-arm64", "linux-arm64"],
  ["bun-windows-x64", "windows-x64"],
] as const;

const out = "dist/release";
mkdirSync(out, { recursive: true });
const sums: string[] = [];

for (const [target, name] of targets) {
  const dir = `${out}/vieta-${version}-${name}`;
  const exe = name.startsWith("windows") ? "vieta.exe" : "vieta";
  await $`bun build src/cli.ts --compile --minify --target=${target} --outfile ${dir}/${exe}`.quiet();
  await $`cp README.md LICENSE ${dir}/`;
  const archive = `vieta-${version}-${name}.tar.gz`;
  await $`tar -czf ${out}/${archive} -C ${out} vieta-${version}-${name}`;
  const hash = createHash("sha256").update(readFileSync(`${out}/${archive}`)).digest("hex");
  sums.push(`${hash}  ${archive}`);
  console.log(`${archive}  ${hash}`);
}

writeFileSync(`${out}/SHA256SUMS`, sums.join("\n") + "\n");
