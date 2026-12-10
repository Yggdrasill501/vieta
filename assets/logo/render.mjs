// Renders the SVGs in this folder to PNGs and builds preview.png (mark + wordmark; the bust is shelved for now).
// Run after build.py:  node assets/logo/render.mjs   (needs Playwright with Chromium)
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// require() so a global Playwright works via NODE_PATH; it is not a project dependency.
const { chromium } = createRequire(import.meta.url)("playwright");

const dir = dirname(fileURLToPath(import.meta.url));
const svg = (name) => readFileSync(join(dir, name), "utf8");

const browser = await chromium.launch();
const page = await browser.newPage();

async function render(name, out, width, height, bg = "transparent") {
  await page.setViewportSize({ width, height });
  await page.setContent(
    `<html><body style="margin:0;background:${bg}">${svg(name).replace("<svg", `<svg width="${width}" height="${height}"`)}</body></html>`,
  );
  await page.screenshot({ path: join(dir, out), omitBackground: bg === "transparent" });
}

const wordmarkRatio = (() => {
  const [, , w, h] = /viewBox="([\d.\s-]+)"/.exec(svg("wordmark.svg"))[1].trim().split(/\s+/).map(Number);
  return w / h;
})();

await render("logo.svg", "logo.png", 512, 512);
await render("logo-dark.svg", "logo-dark.png", 512, 512);
await render("mark.svg", "mark.png", 512, 512);
await render("mark.svg", "mark-32.png", 32, 32);
await render("mark.svg", "mark-16.png", 16, 16);
await render("wordmark.svg", "wordmark.png", Math.round(512 * wordmarkRatio), 512);
await render("wordmark-dark.svg", "wordmark-dark.png", Math.round(512 * wordmarkRatio), 512);

const row = (bg, word, label) => `
  <div style="background:${bg};display:flex;align-items:center;gap:72px;padding:48px 96px;height:284px">
    <div style="display:flex;flex-direction:column;align-items:center;gap:10px">
      <div style="display:flex;align-items:flex-end;gap:14px">
        ${svg("mark.svg").replace("<svg", '<svg width="96" height="96"')}
        ${svg("mark.svg").replace("<svg", '<svg width="32" height="32"')}
        ${svg("mark.svg").replace("<svg", '<svg width="16" height="16"')}
      </div>
      <div style="font:11px system-ui;color:${label}">mark · 96 / 32 / 16 px</div>
    </div>
    <div style="height:130px">${svg(word).replace("<svg", '<svg height="130"')}</div>
  </div>`;
await page.setViewportSize({ width: 1000, height: 760 });
await page.setContent(`<html><body style="margin:0">${row("#fff", "wordmark.svg", "#777")}${row("#111", "wordmark-dark.svg", "#999")}</body></html>`);
await page.screenshot({ path: join(dir, "preview.png") });

await browser.close();
