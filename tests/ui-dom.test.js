"use strict";
/* Loads ui/app.js against a minimal DOM stub and plays real moves:
   click e2 -> e4, the (inline) engine must reply, undo must restore
   the start position, and the language toggle must switch to RTL. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

class El {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.dataset = {};
    this.style = {};
    this.listeners = {};
    this._text = "";
    this.value = "";
    this.hidden = false;
    this.disabled = false;
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.classList = {
      _set: new Set(),
      add: (...c) => c.forEach((x) => this.classList._set.add(x)),
      toggle: (c, force) => {
        if (force) this.classList._set.add(c); else this.classList._set.delete(c);
      },
      contains: (c) => this.classList._set.has(c),
    };
  }
  set className(v) { this.classList._set = new Set(String(v).split(/\s+/).filter(Boolean)); }
  get className() { return [...this.classList._set].join(" "); }
  set textContent(v) { this._text = String(v); this.children = []; }
  get textContent() {
    return this._text + this.children.map((c) => c.textContent).join("");
  }
  set innerHTML(v) { if (v === "") { this.children = []; this._text = ""; } }
  get innerHTML() { return ""; }
  appendChild(child) { this.children.push(child); return child; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  setAttribute() {}
  closest(selector) {
    return selector === ".sq" && this.classList.contains("sq") ? this : null;
  }
  click() { (this.listeners.click || []).forEach((fn) => fn({ target: this })); }
}

const byId = {};
const IDS = ["board", "status", "moveList", "fenText", "pgnText", "evalFill",
  "evalText", "topName", "bottomName", "topCaptured", "bottomCaptured",
  "topClock", "bottomClock", "modeSel", "colorSel", "levelSel", "timerSel",
  "colorLabel", "levelLabel", "newBtn", "undoBtn", "flipBtn", "resignBtn",
  "drawBtn", "exportBtn", "importBtn", "copyPgnBtn", "downloadPgnBtn",
  "loadFenBtn", "copyFenBtn", "langBtn", "promoOverlay", "promoChoices",
  "promoCancel"];
for (const id of IDS) byId[id] = new El("div");
byId.modeSel.value = "engine";
byId.colorSel.value = "w";
byId.levelSel.value = "2";
byId.timerSel.value = "0";
byId.promoOverlay.hidden = true;

global.window = global;
global.ChessEngine = require("../ui/engine.js");
global.document = {
  getElementById: (id) => byId[id],
  createElement: (tag) => new El(tag),
  querySelector: () => new El("div"),
  querySelectorAll: () => [],
  documentElement: { lang: "en", dir: "ltr" },
  body: new El("body"),
  title: "",
};
global.localStorage = {
  _data: {},
  getItem(k) { return this._data[k] || null; },
  setItem(k, v) { this._data[k] = v; },
};
global.location = { protocol: "file:" };
global.addEventListener = () => {};
const realSetInterval = setInterval;
global.setInterval = (fn, ms) => {
  const id = realSetInterval(fn, ms);
  if (id.unref) id.unref();
  return id;
};
// No Worker in this environment: app.js must fall back to inline search.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test("board UI: move, engine reply, undo, RTL toggle", async () => {
  const code = fs.readFileSync(path.join(__dirname, "..", "ui", "app.js"), "utf8");
  eval(code);
  await sleep(50);
  assert.equal(byId.board.children.length, 64);
  assert.ok(byId.fenText.value.startsWith("rnbqkbnr/pppppppp"));

  const square = (sq) => byId.board.children.find((c) => Number(c.dataset.sq) === sq);
  const boardClick = (sq) =>
    byId.board.listeners.click.forEach((fn) => fn({ target: square(sq) }));

  boardClick(12); // e2
  boardClick(28); // e4
  // Engine (level 2, inline) replies asynchronously.
  for (let i = 0; i < 50 && !byId.moveList.textContent.includes("e4"); i++) {
    await sleep(100);
  }
  await sleep(1500);
  const movesText = byId.moveList.textContent;
  assert.ok(movesText.includes("e4"), "player move listed: " + movesText);
  // Two SANs listed => the engine replied.
  const sans = byId.moveList.children.flatMap((li) =>
    li.children.map((s) => s.textContent.trim()).filter(Boolean));
  assert.equal(sans.length, 2, "engine reply listed: " + JSON.stringify(sans));
  assert.ok(byId.fenText.value.endsWith("w KQkq - 0 2") ||
            byId.fenText.value.includes(" w KQkq "),
    "position advanced: " + byId.fenText.value);

  byId.undoBtn.click();
  await sleep(50);
  assert.ok(byId.fenText.value.startsWith("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP"),
    "undo restores start: " + byId.fenText.value);

  byId.langBtn.click();
  assert.equal(global.document.documentElement.dir, "rtl");
  assert.equal(global.document.documentElement.lang, "fa");
  byId.langBtn.click();
  assert.equal(global.document.documentElement.dir, "ltr");
});
