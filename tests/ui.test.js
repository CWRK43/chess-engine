"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

test("web/ is a byte-identical copy of ui/ (run scripts/sync-web.mjs)", () => {
  for (const file of ["app.js", "engine.js", "styles.css"]) {
    assert.equal(read("web/" + file), read("ui/" + file), file);
  }
  const webHtml = read("web/index.html");
  assert.ok(webHtml.includes('rel="manifest"'));
  assert.ok(webHtml.includes("apple-touch-icon"));
});

test("every data-i18n key exists in both languages", () => {
  const html = read("ui/index.html");
  const app = read("ui/app.js");
  const keys = [...html.matchAll(/data-i18n="(\w+)"/g)].map((m) => m[1]);
  assert.ok(keys.length > 15);
  // Extract the two STR blocks by their language markers.
  const enBlock = app.split("en: {")[1].split("},")[0];
  const faBlock = app.split("fa: {")[1].split("},")[0];
  for (const key of keys) {
    assert.ok(new RegExp(`\\b${key}:`).test(enBlock), "en missing " + key);
    assert.ok(new RegExp(`\\b${key}:`).test(faBlock), "fa missing " + key);
  }
  // EN and FA dictionaries have exactly the same keys.
  const keysOf = (block) => [...block.matchAll(/(\w+): "/g)].map((m) => m[1]).sort();
  assert.deepEqual(keysOf(enBlock), keysOf(faBlock));
});

test("service worker caches every web asset that exists", () => {
  const sw = read("web/sw.js");
  for (const asset of ["index.html", "styles.css", "app.js", "engine.js",
    "manifest.webmanifest", "icon-192.png", "icon-512.png",
    "icon-maskable-512.png", "apple-touch-icon.png"]) {
    assert.ok(sw.includes(`"${asset}"`), asset);
    assert.ok(fs.existsSync(path.join(root, "web", asset)), asset + " exists");
  }
});

test("manifest is valid and icons exist", () => {
  const manifest = JSON.parse(read("web/manifest.webmanifest"));
  assert.equal(manifest.display, "standalone");
  for (const icon of manifest.icons) {
    assert.ok(fs.existsSync(path.join(root, "web", icon.src)), icon.src);
  }
});

test("no external network references in the UI", () => {
  for (const file of ["ui/index.html", "ui/app.js", "ui/engine.js", "ui/styles.css"]) {
    const content = read(file);
    assert.ok(!/https?:\/\//.test(content), file + " must be fully offline");
  }
});
