"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const E = require("../ui/engine.js");

// Same perft positions as crates/engine/tests/engine.rs — the JS mirror
// must not drift from the Rust engine.
const PERFT = [
  [E.START_FEN, 3, 8902],
  [E.START_FEN, 4, 197281],
  ["r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1", 3, 97862],
  ["8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1", 4, 43238],
  ["r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1", 3, 9467],
  ["rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8", 3, 62379],
  ["r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10", 3, 89890],
];

test("perft matches known values (and the Rust engine)", () => {
  for (const [fen, depth, expected] of PERFT) {
    assert.equal(E.perft(E.parseFEN(fen), depth), expected, fen);
  }
});

test("FEN round trip and validation", () => {
  for (const [fen] of PERFT) assert.equal(E.toFEN(E.parseFEN(fen)), fen);
  assert.throws(() => E.parseFEN("garbage"));
  assert.throws(() => E.parseFEN("8/8/8/8/8/8/8/8 w - - 0 1"));
});

test("checkmate, stalemate, en-passant pin, castling through check", () => {
  const mate = E.parseFEN("rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3");
  assert.deepEqual(E.status(mate), { over: true, result: "0-1", reason: "checkmate" });
  const stale = E.parseFEN("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1");
  assert.equal(E.status(stale).reason, "stalemate");
  const pin = E.parseFEN("8/8/8/KPp4r/8/8/8/4k3 w - c6 0 1");
  assert.ok(!E.legalMoves(pin).some((m) => E.moveUCI(m) === "b5c6"));
  const castle = E.parseFEN("5rk1/8/8/8/8/8/8/R3K2R w KQ - 0 1");
  const ucis = E.legalMoves(castle).map(E.moveUCI);
  assert.ok(!ucis.includes("e1g1") && ucis.includes("e1c1"));
});

test("SAN generation and parsing", () => {
  let b = E.parseFEN(E.START_FEN);
  for (const san of ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Ba4", "Nf6", "O-O", "Be7"]) {
    const m = E.parseSAN(b, san);
    assert.ok(m, san);
    assert.equal(E.san(b, m), san);
    b = E.makeMove(b, m);
  }
  const promo = E.parseFEN("k7/2P5/8/8/8/8/2K5/8 w - - 0 1");
  assert.equal(E.san(promo, E.parseSAN(promo, "c8=Q")), "c8=Q+");
  assert.equal(E.parseSAN(promo, "Ke9"), null);
});

test("search finds mate in one and wins a free queen", () => {
  const mate = E.parseFEN("6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1");
  const r = E.search(mate, { depth: 3, movetime: 5000 });
  assert.equal(E.moveUCI(r.move), "a1a8");
  assert.equal(r.mate, 1);
  const queen = E.parseFEN("4k3/8/8/3q4/4P3/8/8/4K3 w - - 0 1");
  const r2 = E.search(queen, { depth: 3, movetime: 5000 });
  assert.equal(E.moveUCI(r2.move), "e4d5");
});

test("evaluation is symmetric at start", () => {
  assert.equal(E.evaluate(E.parseFEN(E.START_FEN)), 0);
});

test("PGN export/import round trip with comments and variations", () => {
  const pgn = E.exportPGN(["e4", "e5", "Nf3", "Nc6"], { Result: "1/2-1/2" });
  const parsed = E.importPGN(pgn);
  assert.deepEqual(parsed.sans, ["e4", "e5", "Nf3", "Nc6"]);
  assert.equal(parsed.result, "1/2-1/2");
  const messy = E.importPGN(
    '[Event "x"]\n1. e4 {best by test} e5 (1... c5 2. Nf3) 2. Nf3 $1 Nc6 ; comment\n1-0');
  assert.deepEqual(messy.sans, ["e4", "e5", "Nf3", "Nc6"]);
  assert.equal(messy.result, "1-0");
  // Black-to-move start numbering.
  const blackStart = E.exportPGN(["Nf6", "d4"],
    { _startTurn: "b", _startMove: 7, FEN: "x" });
  assert.ok(blackStart.includes("7... Nf6 8. d4"), blackStart);
});
