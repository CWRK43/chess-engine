"use strict";
/* Chess Engine board UI. Bilingual EN/FA (RTL), offline.
   Desktop (Tauri): analysis runs in the Rust engine.
   Web/PWA: analysis runs in a Web Worker with the JS engine mirror. */
(function () {
  const E = window.ChessEngine;
  const $ = (id) => document.getElementById(id);
  const GLYPH = { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" };
  const LEVELS = {
    1: { depth: 1, movetime: 300, randomWindow: 250 },
    2: { depth: 2, movetime: 500, randomWindow: 100 },
    3: { depth: 3, movetime: 1000, randomWindow: 30 },
    4: { depth: 4, movetime: 2000, randomWindow: 0 },
    5: { depth: 12, movetime: 3000, randomWindow: 0 },
  };

  const STR = {
    en: {
      title: "Chess Engine", mode: "Mode", vsEngine: "Play vs engine",
      twoPlayers: "Two players", playAs: "Play as", white: "White", black: "Black",
      level: "Engine level", level1: "1 · Beginner", level2: "2 · Easy",
      level3: "3 · Medium", level4: "4 · Hard", level5: "5 · Master",
      timer: "Clock", timerOff: "No clock", newGame: "New game", undo: "Undo",
      flip: "Flip board", resign: "Resign", draw: "Offer draw", moves: "Moves",
      exportPgn: "Export PGN", importPgn: "Import PGN", copy: "Copy",
      download: "Download", loadFen: "Load FEN", copyFen: "Copy current FEN",
      hint: "Tap a piece, then a highlighted square — or drag it. Everything runs offline on your device.",
      promoteTo: "Promote to", cancel: "Cancel", you: "You", engine: "Engine",
      whiteToMove: "White to move", blackToMove: "Black to move",
      check: "Check!", thinking: "Engine is thinking…",
      checkmate: "Checkmate", stalemate: "Stalemate — draw",
      drawFifty: "Draw by the fifty-move rule",
      drawMaterial: "Draw — insufficient material",
      drawRepetition: "Draw by threefold repetition",
      drawAgreed: "Draw agreed", resigned: "resigned", timeout: "Time out",
      whiteWins: "White wins", blackWins: "Black wins",
      drawDeclined: "The engine declines the draw.",
      invalidPgn: "Could not import PGN: illegal or unreadable move",
      invalidFen: "Invalid FEN", copied: "Copied.",
      evalLabel: "Evaluation (pawns, + = White better)",
      mateIn: "mate in", gameOver: "Game over",
    },
    fa: {
      title: "موتور شطرنج", mode: "حالت بازی", vsEngine: "بازی با موتور",
      twoPlayers: "دو نفره", playAs: "بازی با مهرهٔ", white: "سفید", black: "سیاه",
      level: "سطح موتور", level1: "۱ · مبتدی", level2: "۲ · آسان",
      level3: "۳ · متوسط", level4: "۴ · سخت", level5: "۵ · استاد",
      timer: "ساعت بازی", timerOff: "بدون ساعت", newGame: "بازی جدید", undo: "برگشت حرکت",
      flip: "چرخاندن صفحه", resign: "تسلیم", draw: "پیشنهاد مساوی", moves: "حرکت‌ها",
      exportPgn: "خروجی PGN", importPgn: "وارد کردن PGN", copy: "کپی",
      download: "دانلود", loadFen: "بارگذاری FEN", copyFen: "کپی FEN فعلی",
      hint: "روی یک مهره و بعد روی خانهٔ مشخص‌شده بزنید — یا مهره را بکشید. همه‌چیز آفلاین روی دستگاه شما اجرا می‌شود.",
      promoteTo: "ترفیع به", cancel: "لغو", you: "شما", engine: "موتور",
      whiteToMove: "نوبت سفید است", blackToMove: "نوبت سیاه است",
      check: "کیش!", thinking: "موتور در حال فکر کردن است…",
      checkmate: "کیش‌ومات", stalemate: "پات — مساوی",
      drawFifty: "مساوی با قانون پنجاه حرکت",
      drawMaterial: "مساوی — مهرهٔ کافی برای مات نیست",
      drawRepetition: "مساوی با تکرار سه‌بارهٔ وضعیت",
      drawAgreed: "مساوی توافقی", resigned: "تسلیم شد", timeout: "وقت تمام شد",
      whiteWins: "سفید برنده شد", blackWins: "سیاه برنده شد",
      drawDeclined: "موتور پیشنهاد مساوی را رد کرد.",
      invalidPgn: "وارد کردن PGN ممکن نشد: حرکت نامعتبر یا ناخوانا",
      invalidFen: "FEN نامعتبر است", copied: "کپی شد.",
      evalLabel: "ارزیابی (برحسب پیاده، + یعنی سفید بهتر است)",
      mateIn: "مات در", gameOver: "بازی تمام شد",
    },
  };

  let lang = "en";
  try { lang = localStorage.getItem("chess-lang") || "en"; } catch (e) { /* private mode */ }
  if (!STR[lang]) lang = "en";
  const t = (key) => STR[lang][key] || STR.en[key] || key;

  /* ---- engine transport ---- */
  let worker = null;
  const pending = new Map();
  let nextId = 1;
  function getWorker() {
    if (worker === null) {
      try {
        worker = new Worker("engine.js");
        worker.onmessage = (event) => {
          const { id, ok, error, ...rest } = event.data;
          const entry = pending.get(id);
          if (!entry) return;
          pending.delete(id);
          if (ok) entry.resolve(rest); else entry.reject(new Error(error));
        };
        worker.onerror = () => {
          worker = false;
          for (const entry of pending.values()) entry.reject(new Error("worker failed"));
          pending.clear();
        };
      } catch (e) { worker = false; }
    }
    return worker || null;
  }

  // Returns {bestMove (uci|null), scoreCp (white perspective), mateIn, depth, nodes, pv}
  async function analyze(fen, opts) {
    const tauri = window.__TAURI__;
    if (tauri && tauri.core && tauri.core.invoke) {
      const r = await tauri.core.invoke("analyze", {
        fen, depth: opts.depth, movetimeMs: opts.movetime,
        randomWindowCp: opts.randomWindow || 0,
        historyFens: opts.historyFens || [],
      });
      return { bestMove: r.best_move, scoreCp: r.score_cp, mateIn: r.mate_in,
               depth: r.depth, nodes: r.nodes, pv: r.pv };
    }
    const w = getWorker();
    if (w) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        w.postMessage({ id, fen, depth: opts.depth, movetime: opts.movetime,
                        randomWindow: opts.randomWindow || 0,
                        historyKeys: opts.historyKeys || [] });
      });
    }
    // Last resort: run inline (blocks briefly).
    const board = E.parseFEN(fen);
    const r = E.search(board, opts);
    const sign = board.turn === "w" ? 1 : -1;
    return { bestMove: r.move ? E.moveUCI(r.move) : null,
             scoreCp: sign * r.score,
             mateIn: r.mate === null ? null : sign * r.mate,
             depth: r.depth, nodes: r.nodes, pv: r.pv.map(E.moveUCI) };
  }

  /* ---- game state ---- */
  let board = E.parseFEN(E.START_FEN);
  let startFen = E.START_FEN;
  let history = [{ fen: startFen, san: null, uci: null, key: E.positionKey(board) }];
  let orientation = "w";
  let selected = -1;
  let legalCache = E.legalMoves(board);
  let gameOver = null; // {result, reasonKey, winner}
  let engineSeq = 0;
  let thinking = false;
  let clocks = null; // {w: ms, b: ms}
  let lastTick = null;
  let pendingPromo = null;
  let statusOverride = null;

  const mode = () => $("modeSel").value;
  const playerColor = () => $("colorSel").value;
  const isEngineTurn = () =>
    mode() === "engine" && !gameOver && board.turn !== playerColor();
  const isHumanTurn = () =>
    !gameOver && !thinking &&
    (mode() === "two" || board.turn === playerColor());

  function applyMove(move) {
    const san = E.san(board, move);
    board = E.makeMove(board, move);
    history.push({ fen: E.toFEN(board), san, uci: E.moveUCI(move),
                   key: E.positionKey(board) });
    selected = -1;
    legalCache = E.legalMoves(board);
    statusOverride = null;
    checkGameEnd();
    render();
    updateEval();
    maybeEngineMove();
  }

  function checkGameEnd() {
    const st = E.status(board);
    if (st.over) {
      const winner = st.reason === "checkmate" ? (board.turn === "w" ? "b" : "w") : null;
      const reasonKey = { checkmate: "checkmate", stalemate: "stalemate",
        fifty: "drawFifty", material: "drawMaterial" }[st.reason];
      gameOver = { result: st.result, reasonKey, winner };
      return;
    }
    const key = E.positionKey(board);
    const count = history.filter((h) => h.key === key).length;
    if (count >= 3) {
      gameOver = { result: "1/2-1/2", reasonKey: "drawRepetition", winner: null };
    }
  }

  async function maybeEngineMove() {
    if (!isEngineTurn()) return;
    const seq = ++engineSeq;
    thinking = true;
    renderStatus();
    const level = LEVELS[$("levelSel").value] || LEVELS[3];
    try {
      const r = await analyze(E.toFEN(board), {
        ...level,
        historyKeys: history.slice(0, -1).map((h) => h.key),
        historyFens: history.slice(0, -1).map((h) => h.fen),
      });
      if (seq !== engineSeq) return; // undone / new game meanwhile
      thinking = false;
      if (!r.bestMove) { render(); return; }
      const move = legalCache.find((m) => E.moveUCI(m) === r.bestMove);
      if (move) applyMove(move);
      else render();
    } catch (e) {
      if (seq === engineSeq) { thinking = false; render(); }
    }
  }

  let evalSeq = 0;
  async function updateEval() {
    const seq = ++evalSeq;
    const st = E.status(board);
    if (st.over && st.reason === "checkmate") {
      setEval(board.turn === "w" ? -100000 : 100000, board.turn === "w" ? -0 : 0);
      return;
    }
    try {
      const r = await analyze(E.toFEN(board),
        { depth: 3, movetime: 600, randomWindow: 0 });
      if (seq !== evalSeq) return;
      setEval(r.scoreCp, r.mateIn);
    } catch (e) { /* keep previous eval */ }
  }

  function setEval(scoreCp, mateIn) {
    const clamped = Math.max(-1500, Math.min(1500, scoreCp));
    const pct = 50 + 50 * (2 / (1 + Math.exp(-clamped / 400)) - 1);
    $("evalFill").style.height = pct.toFixed(1) + "%";
    $("evalText").textContent = mateIn !== null && mateIn !== undefined
      ? "#" + Math.abs(mateIn)
      : (scoreCp >= 0 ? "+" : "") + (scoreCp / 100).toFixed(1);
    document.querySelector(".eval-wrap").title = t("evalLabel");
  }

  /* ---- rendering ---- */
  function squareOrder() {
    const order = [];
    const ranks = orientation === "w" ? [7,6,5,4,3,2,1,0] : [0,1,2,3,4,5,6,7];
    const files = orientation === "w" ? [0,1,2,3,4,5,6,7] : [7,6,5,4,3,2,1,0];
    for (const r of ranks) for (const f of files) order.push(r * 8 + f);
    return order;
  }

  function renderBoard() {
    const el = $("board");
    el.innerHTML = "";
    const last = history[history.length - 1];
    const lastMove = last && last.uci
      ? { from: E.parseSquare(last.uci.slice(0, 2)), to: E.parseSquare(last.uci.slice(2, 4)) }
      : null;
    const targets = selected >= 0
      ? legalCache.filter((m) => m.from === selected) : [];
    const checkedKing = E.inCheck(board, board.turn)
      ? board.squares.indexOf(board.turn === "w" ? "K" : "k") : -1;
    squareOrder().forEach((sq, i) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sq " + (((sq % 8) + ((sq / 8) | 0)) % 2 === 0 ? "dark" : "light");
      btn.dataset.sq = sq;
      btn.setAttribute("role", "gridcell");
      const piece = board.squares[sq];
      btn.setAttribute("aria-label",
        E.squareName(sq) + (piece ? " " + piece : ""));
      if (lastMove && (sq === lastMove.from || sq === lastMove.to)) btn.classList.add("last");
      if (sq === selected) btn.classList.add("selected");
      if (sq === checkedKing) btn.classList.add("check");
      if (i % 8 === 0) {
        const c = document.createElement("span");
        c.className = "coord rank";
        c.textContent = ((sq / 8) | 0) + 1;
        btn.appendChild(c);
      }
      if (i >= 56) {
        const c = document.createElement("span");
        c.className = "coord file";
        c.textContent = "abcdefgh"[sq % 8];
        btn.appendChild(c);
      }
      const target = targets.find((m) => m.to === sq);
      if (target) {
        const marker = document.createElement("span");
        marker.className = board.squares[sq] ? "ring" : "dot";
        btn.appendChild(marker);
      }
      if (piece) {
        const span = document.createElement("span");
        span.className = "piece " + (E.colorOf(piece) === "w" ? "white" : "black");
        span.textContent = GLYPH[piece.toLowerCase()];
        btn.appendChild(span);
      }
      el.appendChild(btn);
    });
  }

  function capturedBy(color) {
    // Pieces of the opponent missing from the board (promotion-safe cap).
    const start = { p: 8, n: 2, b: 2, r: 2, q: 1 };
    const present = { p: 0, n: 0, b: 0, r: 0, q: 0 };
    board.squares.forEach((p) => {
      if (p && E.colorOf(p) !== color && present[p.toLowerCase()] !== undefined)
        present[p.toLowerCase()]++;
    });
    let out = "";
    for (const kind of ["q", "r", "b", "n", "p"]) {
      const missing = Math.max(0, start[kind] - present[kind]);
      out += GLYPH[kind].repeat(missing);
    }
    return out;
  }

  function fmtClock(ms) {
    if (ms === null || ms === undefined) return "–";
    const total = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(total / 60), s = total % 60;
    return m + ":" + String(s).padStart(2, "0");
  }

  function renderPlayers() {
    const topColor = orientation === "w" ? "b" : "w";
    const bottomColor = orientation;
    const nameFor = (color) => {
      const base = color === "w" ? t("white") : t("black");
      if (mode() === "engine")
        return base + " · " + (color === playerColor() ? t("you") : t("engine"));
      return base;
    };
    $("topName").textContent = nameFor(topColor);
    $("bottomName").textContent = nameFor(bottomColor);
    $("topCaptured").textContent = capturedBy(topColor);
    $("bottomCaptured").textContent = capturedBy(bottomColor);
    $("topCaptured").style.color = topColor === "w" ? "#111827" : "#f8fafc";
    $("bottomCaptured").style.color = bottomColor === "w" ? "#111827" : "#f8fafc";
    for (const [id, color] of [["topClock", topColor], ["bottomClock", bottomColor]]) {
      const el = $(id);
      el.textContent = clocks ? fmtClock(clocks[color]) : "–";
      el.classList.toggle("active", Boolean(clocks) && !gameOver && board.turn === color);
      el.classList.toggle("low", Boolean(clocks) && clocks[color] < 20000);
    }
  }

  function renderMoves() {
    const list = $("moveList");
    list.innerHTML = "";
    const sans = history.slice(1).map((h) => h.san);
    const start = E.parseFEN(startFen);
    let moveNo = start.full;
    let i = 0;
    if (start.turn === "b" && sans.length) {
      const li = document.createElement("li");
      li.value = moveNo;
      const span = document.createElement("span");
      span.className = "mv";
      span.textContent = "… " + sans[0];
      if (sans.length === 1) span.classList.add("current");
      li.appendChild(span);
      list.appendChild(li);
      i = 1;
      moveNo++;
    }
    for (; i < sans.length; i += 2) {
      const li = document.createElement("li");
      li.value = moveNo++;
      const w = document.createElement("span");
      w.className = "mv" + (i === sans.length - 1 ? " current" : "");
      w.textContent = sans[i];
      li.appendChild(w);
      if (sans[i + 1]) {
        const b = document.createElement("span");
        b.className = "mv" + (i + 1 === sans.length - 1 ? " current" : "");
        b.textContent = sans[i + 1];
        li.appendChild(b);
      }
      list.appendChild(li);
    }
    list.scrollTop = list.scrollHeight;
    $("fenText").value = E.toFEN(board);
  }

  function renderStatus() {
    const el = $("status");
    if (statusOverride) { el.textContent = statusOverride; return; }
    if (gameOver) {
      let text = t(gameOver.reasonKey);
      if (gameOver.winner)
        text += " — " + (gameOver.winner === "w" ? t("whiteWins") : t("blackWins"));
      el.textContent = text + "  (" + gameOver.result + ")";
      return;
    }
    if (thinking) { el.textContent = t("thinking"); return; }
    let text = board.turn === "w" ? t("whiteToMove") : t("blackToMove");
    if (E.inCheck(board, board.turn)) text += " · " + t("check");
    el.textContent = text;
  }

  function render() {
    renderBoard();
    renderPlayers();
    renderMoves();
    renderStatus();
    $("undoBtn").disabled = history.length <= 1;
    $("resignBtn").disabled = Boolean(gameOver);
    $("drawBtn").disabled = Boolean(gameOver);
    $("colorLabel").style.display = mode() === "engine" ? "" : "none";
    $("levelLabel").style.display = mode() === "engine" ? "" : "none";
  }

  /* ---- interaction ---- */
  function tryMove(from, to) {
    const candidates = legalCache.filter((m) => m.from === from && m.to === to);
    if (!candidates.length) return false;
    if (candidates[0].promo) {
      pendingPromo = { from, to };
      showPromo(board.turn);
      return true;
    }
    applyMove(candidates[0]);
    return true;
  }

  function onSquare(sq) {
    if (!isHumanTurn()) return;
    const piece = board.squares[sq];
    if (selected >= 0 && sq !== selected && tryMove(selected, sq)) return;
    if (piece && E.colorOf(piece) === board.turn &&
        (mode() === "two" || E.colorOf(piece) === playerColor())) {
      selected = selected === sq ? -1 : sq;
    } else {
      selected = -1;
    }
    renderBoard();
  }

  let drag = null;
  let suppressClick = false;
  $("board").addEventListener("pointerdown", (event) => {
    const btn = event.target.closest(".sq");
    if (!btn || !isHumanTurn()) return;
    const sq = Number(btn.dataset.sq);
    const piece = board.squares[sq];
    if (piece && E.colorOf(piece) === board.turn &&
        (mode() === "two" || E.colorOf(piece) === playerColor())) {
      drag = { from: sq, x: event.clientX, y: event.clientY, ghost: null };
    }
  });
  window.addEventListener("pointermove", (event) => {
    if (!drag) return;
    if (!drag.ghost && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 8) {
      selected = drag.from;
      renderBoard();
      const piece = board.squares[drag.from];
      drag.ghost = document.createElement("div");
      drag.ghost.className = "drag-ghost " + (E.colorOf(piece) === "w" ? "white" : "black");
      drag.ghost.textContent = GLYPH[piece.toLowerCase()];
      document.body.appendChild(drag.ghost);
    }
    if (drag.ghost) {
      drag.ghost.style.left = event.clientX + "px";
      drag.ghost.style.top = event.clientY + "px";
    }
  });
  window.addEventListener("pointerup", (event) => {
    if (!drag) return;
    const wasDragging = Boolean(drag.ghost);
    if (drag.ghost) drag.ghost.remove();
    const from = drag.from;
    drag = null;
    if (wasDragging) {
      suppressClick = true;
      const el = document.elementFromPoint(event.clientX, event.clientY);
      const btn = el && el.closest ? el.closest(".sq") : null;
      if (btn) {
        const to = Number(btn.dataset.sq);
        if (to !== from) tryMove(from, to);
      }
      renderBoard();
    }
  });
  $("board").addEventListener("click", (event) => {
    if (suppressClick) { suppressClick = false; return; }
    const btn = event.target.closest(".sq");
    if (btn) onSquare(Number(btn.dataset.sq));
  });

  function showPromo(color) {
    const box = $("promoChoices");
    box.innerHTML = "";
    for (const kind of ["q", "r", "b", "n"]) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = GLYPH[kind];
      btn.setAttribute("aria-label", kind);
      btn.addEventListener("click", () => {
        $("promoOverlay").hidden = true;
        if (!pendingPromo) return;
        const move = legalCache.find((m) =>
          m.from === pendingPromo.from && m.to === pendingPromo.to && m.promo === kind);
        pendingPromo = null;
        if (move) applyMove(move);
      });
      box.appendChild(btn);
    }
    box.style.color = color === "w" ? "#fafafa" : "#94a3b8";
    $("promoOverlay").hidden = false;
  }
  $("promoCancel").addEventListener("click", () => {
    $("promoOverlay").hidden = true;
    pendingPromo = null;
    selected = -1;
    renderBoard();
  });

  /* ---- controls ---- */
  function newGame(fen) {
    pendingPromo = null;
    $("promoOverlay").hidden = true;
    engineSeq++;
    evalSeq++;
    thinking = false;
    startFen = fen || E.START_FEN;
    board = E.parseFEN(startFen);
    history = [{ fen: startFen, san: null, uci: null, key: E.positionKey(board) }];
    selected = -1;
    gameOver = null;
    statusOverride = null;
    legalCache = E.legalMoves(board);
    checkGameEnd();
    const secs = Number($("timerSel").value);
    clocks = secs > 0 ? { w: secs * 1000, b: secs * 1000 } : null;
    lastTick = null;
    if (mode() === "engine") orientation = playerColor();
    render();
    setEval(E.evaluate(board), null);
    updateEval();
    maybeEngineMove();
  }

  $("newBtn").addEventListener("click", () => newGame());
  $("modeSel").addEventListener("change", () => newGame());
  $("colorSel").addEventListener("change", () => newGame());
  $("timerSel").addEventListener("change", () => {
    const secs = Number($("timerSel").value);
    clocks = secs > 0 ? { w: secs * 1000, b: secs * 1000 } : null;
    lastTick = null;
    renderPlayers();
  });
  $("levelSel").addEventListener("change", () => {
    try { localStorage.setItem("chess-level", $("levelSel").value); } catch (e) {}
  });
  $("flipBtn").addEventListener("click", () => {
    orientation = orientation === "w" ? "b" : "w";
    render();
  });
  $("undoBtn").addEventListener("click", () => {
    if (history.length <= 1) return;
    pendingPromo = null;
    $("promoOverlay").hidden = true;
    engineSeq++;
    thinking = false;
    history.pop();
    // In engine mode, land back on the player's turn when possible.
    if (mode() === "engine" && history.length > 1) {
      const prev = E.parseFEN(history[history.length - 1].fen);
      if (prev.turn !== playerColor()) history.pop();
    }
    board = E.parseFEN(history[history.length - 1].fen);
    legalCache = E.legalMoves(board);
    gameOver = null;
    selected = -1;
    statusOverride = null;
    render();
    updateEval();
    maybeEngineMove();
  });
  $("resignBtn").addEventListener("click", () => {
    if (gameOver) return;
    const loser = mode() === "engine" ? playerColor() : board.turn;
    const winner = loser === "w" ? "b" : "w";
    engineSeq++;
    thinking = false;
    gameOver = { result: winner === "w" ? "1-0" : "0-1",
                 reasonKey: "resigned", winner };
    render();
  });
  $("drawBtn").addEventListener("click", async () => {
    if (gameOver) return;
    if (mode() === "two") {
      gameOver = { result: "1/2-1/2", reasonKey: "drawAgreed", winner: null };
      render();
      return;
    }
    if (thinking) return;
    // Engine accepts when it is not clearly better.
    const fenAtOffer = E.toFEN(board);
    try {
      const r = await analyze(fenAtOffer, { depth: 3, movetime: 600 });
      if (gameOver || E.toFEN(board) !== fenAtOffer) return;
      const engineScore = playerColor() === "w" ? -r.scoreCp : r.scoreCp;
      if (engineScore <= 30 && r.mateIn === null) {
        engineSeq++;
        thinking = false;
        gameOver = { result: "1/2-1/2", reasonKey: "drawAgreed", winner: null };
        render();
      } else {
        statusOverride = t("drawDeclined");
        renderStatus();
        setTimeout(() => { statusOverride = null; renderStatus(); }, 2500);
      }
    } catch (e) { /* ignore */ }
  });

  /* ---- PGN / FEN ---- */
  function currentPGN() {
    const start = E.parseFEN(startFen);
    const names = mode() === "engine"
      ? { White: playerColor() === "w" ? t("you") : t("engine"),
          Black: playerColor() === "b" ? t("you") : t("engine") }
      : { White: t("white"), Black: t("black") };
    return E.exportPGN(history.slice(1).map((h) => h.san), {
      ...names,
      Result: gameOver ? gameOver.result : "*",
      FEN: startFen !== E.START_FEN ? startFen : undefined,
      _startTurn: start.turn,
      _startMove: start.full,
    });
  }
  $("exportBtn").addEventListener("click", () => {
    $("pgnText").value = currentPGN();
  });
  $("copyPgnBtn").addEventListener("click", async () => {
    $("pgnText").value = currentPGN();
    try { await navigator.clipboard.writeText($("pgnText").value); flash(t("copied")); }
    catch (e) { $("pgnText").select(); }
  });
  $("downloadPgnBtn").addEventListener("click", () => {
    const blob = new Blob([currentPGN()], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "chess-game.pgn";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  $("importBtn").addEventListener("click", () => {
    try {
      const parsed = E.importPGN($("pgnText").value);
      let b = E.parseFEN(parsed.fen);
      const entries = [{ fen: E.toFEN(b), san: null, uci: null, key: E.positionKey(b) }];
      for (const sanText of parsed.sans) {
        const move = E.parseSAN(b, sanText);
        if (!move) throw new Error(sanText);
        const san = E.san(b, move);
        b = E.makeMove(b, move);
        entries.push({ fen: E.toFEN(b), san, uci: E.moveUCI(move),
                       key: E.positionKey(b) });
      }
      engineSeq++;
      thinking = false;
      startFen = E.toFEN(E.parseFEN(parsed.fen));
      board = b;
      history = entries;
      legalCache = E.legalMoves(board);
      gameOver = null;
      selected = -1;
      statusOverride = null;
      $("modeSel").value = "two";
      const secs = Number($("timerSel").value);
      clocks = secs > 0 ? { w: secs * 1000, b: secs * 1000 } : null;
      checkGameEnd();
      if (!gameOver && parsed.result !== "*") {
        const winner = parsed.result === "1-0" ? "w"
          : parsed.result === "0-1" ? "b" : null;
        gameOver = { result: parsed.result, reasonKey: "gameOver", winner };
      }
      render();
      updateEval();
    } catch (e) {
      flash(t("invalidPgn") + (e.message ? ": " + e.message : ""));
    }
  });
  $("loadFenBtn").addEventListener("click", () => {
    try {
      const fen = E.toFEN(E.parseFEN($("fenText").value));
      $("modeSel").value = "two";
      newGame(fen);
    } catch (e) {
      flash(t("invalidFen"));
    }
  });
  $("copyFenBtn").addEventListener("click", async () => {
    $("fenText").value = E.toFEN(board);
    try { await navigator.clipboard.writeText($("fenText").value); flash(t("copied")); }
    catch (e) { $("fenText").select(); }
  });

  function flash(message) {
    statusOverride = message;
    renderStatus();
    setTimeout(() => { statusOverride = null; renderStatus(); }, 3000);
  }

  /* ---- clock ---- */
  setInterval(() => {
    if (!clocks || gameOver || history.length <= 1) { lastTick = null; return; }
    const now = Date.now();
    if (lastTick !== null) {
      clocks[board.turn] -= now - lastTick;
      if (clocks[board.turn] <= 0) {
        clocks[board.turn] = 0;
        const winner = board.turn === "w" ? "b" : "w";
        // Flag fall is only a loss if the opponent can possibly mate.
        const opponentPieces = board.squares.filter(
          (p) => p && E.colorOf(p) === winner && p.toLowerCase() !== "k");
        const canMate = opponentPieces.some((p) => "pqr".includes(p.toLowerCase())) ||
          opponentPieces.length >= 2;
        engineSeq++;
        thinking = false;
        gameOver = canMate
          ? { result: winner === "w" ? "1-0" : "0-1", reasonKey: "timeout", winner }
          : { result: "1/2-1/2", reasonKey: "drawMaterial", winner: null };
        render();
        return;
      }
      renderPlayers();
    }
    lastTick = now;
  }, 100);

  /* ---- language ---- */
  function applyLang() {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "fa" ? "rtl" : "ltr";
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      el.textContent = t(el.dataset.i18n);
    });
    $("langBtn").textContent = lang === "fa" ? "English" : "فارسی";
    document.title = t("title") + " — Chess Engine";
    render();
  }
  $("langBtn").addEventListener("click", () => {
    lang = lang === "fa" ? "en" : "fa";
    try { localStorage.setItem("chess-lang", lang); } catch (e) {}
    applyLang();
  });

  try {
    const savedLevel = localStorage.getItem("chess-level");
    if (savedLevel && LEVELS[savedLevel]) $("levelSel").value = savedLevel;
  } catch (e) {}

  if ("serviceWorker" in navigator && !window.__TAURI__ &&
      (location.protocol === "https:" || location.protocol === "http:")) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }

  applyLang();
  newGame();
})();
