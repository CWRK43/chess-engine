"use strict";
/* Chess engine (JavaScript mirror of crates/engine) for the web/PWA build.
   Complete legal move generation, evaluation, alpha-beta search with
   quiescence. Squares: 0 = a1 .. 63 = h8. Pieces: 'P'..'K' white,
   'p'..'k' black. Also runs as a Web Worker (see bottom). */
(function (global) {
  const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  const MATE = 100000;
  const INF = 1000000;
  const VALUES = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };

  const PST = {
    p: [0,0,0,0,0,0,0,0, 50,50,50,50,50,50,50,50, 10,10,20,30,30,20,10,10,
        5,5,10,25,25,10,5,5, 0,0,0,20,20,0,0,0, 5,-5,-10,0,0,-10,-5,5,
        5,10,10,-20,-20,10,10,5, 0,0,0,0,0,0,0,0],
    n: [-50,-40,-30,-30,-30,-30,-40,-50, -40,-20,0,0,0,0,-20,-40,
        -30,0,10,15,15,10,0,-30, -30,5,15,20,20,15,5,-30,
        -30,0,15,20,20,15,0,-30, -30,5,10,15,15,10,5,-30,
        -40,-20,0,5,5,0,-20,-40, -50,-40,-30,-30,-30,-30,-40,-50],
    b: [-20,-10,-10,-10,-10,-10,-10,-20, -10,0,0,0,0,0,0,-10,
        -10,0,5,10,10,5,0,-10, -10,5,5,10,10,5,5,-10,
        -10,0,10,10,10,10,0,-10, -10,10,10,10,10,10,10,-10,
        -10,5,0,0,0,0,5,-10, -20,-10,-10,-10,-10,-10,-10,-20],
    r: [0,0,0,0,0,0,0,0, 5,10,10,10,10,10,10,5, -5,0,0,0,0,0,0,-5,
        -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5,
        -5,0,0,0,0,0,0,-5, 0,0,0,5,5,0,0,0],
    q: [-20,-10,-10,-5,-5,-10,-10,-20, -10,0,0,0,0,0,0,-10,
        -10,0,5,5,5,5,0,-10, -5,0,5,5,5,5,0,-5, 0,0,5,5,5,5,0,-5,
        -10,5,5,5,5,5,0,-10, -10,0,5,0,0,0,0,-10, -20,-10,-10,-5,-5,-10,-10,-20],
    k: [-30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30,
        -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30,
        -20,-30,-30,-40,-40,-30,-30,-20, -10,-20,-20,-20,-20,-20,-20,-10,
        20,20,0,0,0,0,20,20, 20,30,10,0,0,10,30,20],
    kEg: [-50,-40,-30,-20,-20,-30,-40,-50, -30,-20,-10,0,0,-10,-20,-30,
        -30,-10,20,30,30,20,-10,-30, -30,-10,30,40,40,30,-10,-30,
        -30,-10,30,40,40,30,-10,-30, -30,-10,20,30,30,20,-10,-30,
        -30,-30,0,0,0,0,-30,-30, -50,-30,-30,-30,-30,-30,-30,-50],
  };

  const fileOf = (sq) => sq % 8;
  const rankOf = (sq) => (sq / 8) | 0;
  const idx = (f, r) => (f >= 0 && f < 8 && r >= 0 && r < 8 ? r * 8 + f : -1);
  const colorOf = (p) => (p === p.toUpperCase() ? "w" : "b");
  const opp = (c) => (c === "w" ? "b" : "w");
  const squareName = (sq) => "abcdefgh"[fileOf(sq)] + (rankOf(sq) + 1);
  function parseSquare(s) {
    if (!/^[a-h][1-8]$/.test(s)) return -1;
    return (s.charCodeAt(1) - 49) * 8 + (s.charCodeAt(0) - 97);
  }

  function parseFEN(fen) {
    const parts = String(fen).trim().split(/\s+/);
    if (parts.length < 4) throw new Error("FEN needs at least 4 fields");
    const squares = new Array(64).fill(null);
    const ranks = parts[0].split("/");
    if (ranks.length !== 8) throw new Error("FEN board must have 8 ranks");
    let wk = 0, bk = 0;
    ranks.forEach((rankStr, i) => {
      const rank = 7 - i;
      let file = 0;
      for (const c of rankStr) {
        if (c >= "1" && c <= "8") {
          file += c.charCodeAt(0) - 48;
        } else if ("pnbrqkPNBRQK".includes(c)) {
          if (file > 7) throw new Error("FEN rank overflows");
          if ((c === "P" || c === "p") && (rank === 0 || rank === 7))
            throw new Error("pawn on first/last rank");
          if (c === "K") wk++;
          if (c === "k") bk++;
          squares[rank * 8 + file] = c;
          file++;
        } else throw new Error("invalid FEN character " + c);
      }
      if (file !== 8) throw new Error("each FEN rank must sum to 8");
    });
    if (wk !== 1 || bk !== 1) throw new Error("FEN must contain exactly one king per side");
    if (parts[1] !== "w" && parts[1] !== "b") throw new Error("side to move must be w or b");
    let castling = "";
    if (parts[2] !== "-") {
      for (const c of parts[2]) {
        if (!"KQkq".includes(c)) throw new Error("invalid castling field");
        if (!castling.includes(c)) castling += c;
      }
    }
    let ep = -1;
    if (parts[3] !== "-") {
      ep = parseSquare(parts[3]);
      if (ep < 0 || (rankOf(ep) !== 2 && rankOf(ep) !== 5))
        throw new Error("invalid en-passant square");
    }
    const half = parts.length > 4 ? Number(parts[4]) : 0;
    const full = parts.length > 5 ? Number(parts[5]) : 1;
    if (!Number.isInteger(half) || half < 0 || !Number.isInteger(full) || full < 1)
      throw new Error("invalid move counters");
    return { squares, turn: parts[1], castling, ep, half, full };
  }

  function toFEN(b) {
    let out = "";
    for (let rank = 7; rank >= 0; rank--) {
      let empty = 0;
      for (let file = 0; file < 8; file++) {
        const p = b.squares[rank * 8 + file];
        if (!p) empty++;
        else {
          if (empty) { out += empty; empty = 0; }
          out += p;
        }
      }
      if (empty) out += empty;
      if (rank > 0) out += "/";
    }
    const castling = "KQkq".split("").filter((c) => b.castling.includes(c)).join("") || "-";
    return `${out} ${b.turn} ${castling} ${b.ep >= 0 ? squareName(b.ep) : "-"} ${b.half} ${b.full}`;
  }

  function isAttacked(b, sq, by) {
    const f = fileOf(sq), r = rankOf(sq);
    const pawn = by === "w" ? "P" : "p";
    const pawnRank = by === "w" ? r - 1 : r + 1;
    for (const df of [-1, 1]) {
      const s = idx(f + df, pawnRank);
      if (s >= 0 && b.squares[s] === pawn) return true;
    }
    const knight = by === "w" ? "N" : "n";
    for (const [df, dr] of [[1,2],[2,1],[-1,2],[-2,1],[1,-2],[2,-1],[-1,-2],[-2,-1]]) {
      const s = idx(f + df, r + dr);
      if (s >= 0 && b.squares[s] === knight) return true;
    }
    const king = by === "w" ? "K" : "k";
    for (let df = -1; df <= 1; df++) for (let dr = -1; dr <= 1; dr++) {
      if (!df && !dr) continue;
      const s = idx(f + df, r + dr);
      if (s >= 0 && b.squares[s] === king) return true;
    }
    const sliders = [
      [[[1,1],[1,-1],[-1,1],[-1,-1]], by === "w" ? "B" : "b"],
      [[[1,0],[-1,0],[0,1],[0,-1]], by === "w" ? "R" : "r"],
    ];
    const queen = by === "w" ? "Q" : "q";
    for (const [dirs, kind] of sliders) {
      for (const [df, dr] of dirs) {
        let nf = f + df, nr = r + dr, s = idx(nf, nr);
        while (s >= 0) {
          const p = b.squares[s];
          if (p) {
            if (p === kind || p === queen) return true;
            break;
          }
          nf += df; nr += dr; s = idx(nf, nr);
        }
      }
    }
    return false;
  }

  function inCheck(b, color) {
    const king = color === "w" ? "K" : "k";
    return isAttacked(b, b.squares.indexOf(king), opp(color));
  }

  function pseudoMoves(b) {
    const moves = [];
    const me = b.turn;
    for (let from = 0; from < 64; from++) {
      const p = b.squares[from];
      if (!p || colorOf(p) !== me) continue;
      const kind = p.toLowerCase();
      const f = fileOf(from), r = rankOf(from);
      if (kind === "p") {
        const dir = me === "w" ? 1 : -1;
        const startRank = me === "w" ? 1 : 6;
        const promoRank = me === "w" ? 7 : 0;
        const push = (to) => {
          if (rankOf(to) === promoRank) {
            for (const pr of ["q", "r", "b", "n"]) moves.push({ from, to, promo: pr });
          } else moves.push({ from, to, promo: null });
        };
        const one = idx(f, r + dir);
        if (one >= 0 && !b.squares[one]) {
          push(one);
          const two = idx(f, r + 2 * dir);
          if (r === startRank && two >= 0 && !b.squares[two])
            moves.push({ from, to: two, promo: null });
        }
        for (const df of [-1, 1]) {
          const to = idx(f + df, r + dir);
          if (to < 0) continue;
          const target = b.squares[to];
          if ((target && colorOf(target) !== me) || to === b.ep) push(to);
        }
      } else if (kind === "n" || kind === "k") {
        const deltas = kind === "n"
          ? [[1,2],[2,1],[-1,2],[-2,1],[1,-2],[2,-1],[-1,-2],[-2,-1]]
          : [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
        for (const [df, dr] of deltas) {
          const to = idx(f + df, r + dr);
          if (to >= 0 && !(b.squares[to] && colorOf(b.squares[to]) === me))
            moves.push({ from, to, promo: null });
        }
        if (kind === "k") castlingMoves(b, from, moves);
      } else {
        const dirs = kind === "b" ? [[1,1],[1,-1],[-1,1],[-1,-1]]
          : kind === "r" ? [[1,0],[-1,0],[0,1],[0,-1]]
          : [[1,1],[1,-1],[-1,1],[-1,-1],[1,0],[-1,0],[0,1],[0,-1]];
        for (const [df, dr] of dirs) {
          let nf = f + df, nr = r + dr, to = idx(nf, nr);
          while (to >= 0) {
            const target = b.squares[to];
            if (!target) moves.push({ from, to, promo: null });
            else {
              if (colorOf(target) !== me) moves.push({ from, to, promo: null });
              break;
            }
            nf += df; nr += dr; to = idx(nf, nr);
          }
        }
      }
    }
    return moves;
  }

  function castlingMoves(b, kingFrom, moves) {
    const me = b.turn;
    const home = me === "w" ? 4 : 60;
    if (kingFrom !== home || inCheck(b, me)) return;
    const enemy = opp(me);
    const empty = (sq) => !b.squares[sq];
    const safe = (sq) => !isAttacked(b, sq, enemy);
    const rook = me === "w" ? "R" : "r";
    const ks = me === "w" ? "K" : "k";
    const qs = me === "w" ? "Q" : "q";
    if (b.castling.includes(ks) && b.squares[home + 3] === rook &&
        empty(home + 1) && empty(home + 2) && safe(home + 1) && safe(home + 2))
      moves.push({ from: home, to: home + 2, promo: null });
    if (b.castling.includes(qs) && b.squares[home - 4] === rook &&
        empty(home - 1) && empty(home - 2) && empty(home - 3) &&
        safe(home - 1) && safe(home - 2))
      moves.push({ from: home, to: home - 2, promo: null });
  }

  function makeMove(b, m) {
    const squares = b.squares.slice();
    const piece = squares[m.from];
    const captured = squares[m.to];
    const isEp = piece.toLowerCase() === "p" && m.to === b.ep && !captured &&
      fileOf(m.from) !== fileOf(m.to);
    squares[m.from] = null;
    if (isEp) squares[m.to + (colorOf(piece) === "w" ? -8 : 8)] = null;
    squares[m.to] = m.promo
      ? (colorOf(piece) === "w" ? m.promo.toUpperCase() : m.promo)
      : piece;
    if (piece.toLowerCase() === "k" && Math.abs(m.to - m.from) === 2) {
      const rookFrom = m.to > m.from ? m.from + 3 : m.from - 4;
      const rookTo = m.to > m.from ? m.from + 1 : m.from - 1;
      squares[rookTo] = squares[rookFrom];
      squares[rookFrom] = null;
    }
    let castling = b.castling;
    if (piece === "K") castling = castling.replace("K", "").replace("Q", "");
    if (piece === "k") castling = castling.replace("k", "").replace("q", "");
    for (const [sq, bit] of [[7, "K"], [0, "Q"], [63, "k"], [56, "q"]]) {
      if (m.from === sq || m.to === sq) castling = castling.replace(bit, "");
    }
    return {
      squares,
      turn: opp(b.turn),
      castling,
      ep: piece.toLowerCase() === "p" && Math.abs(m.to - m.from) === 16
        ? (m.from + m.to) / 2 : -1,
      half: piece.toLowerCase() === "p" || captured || isEp ? 0 : b.half + 1,
      full: b.turn === "b" ? b.full + 1 : b.full,
    };
  }

  function legalMoves(b) {
    return pseudoMoves(b).filter((m) => !inCheck(makeMove(b, m), b.turn));
  }

  function isCapture(b, m) {
    const piece = b.squares[m.from];
    return Boolean(b.squares[m.to]) ||
      (piece && piece.toLowerCase() === "p" && m.to === b.ep &&
        fileOf(m.from) !== fileOf(m.to));
  }

  function insufficientMaterial(b) {
    const minors = [];
    b.squares.forEach((p, sq) => {
      if (!p) return;
      const kind = p.toLowerCase();
      if (kind === "p" || kind === "r" || kind === "q") minors.push("major");
      else if (kind === "b" || kind === "n") minors.push({ p, sq });
    });
    if (minors.includes("major")) return false;
    if (minors.length <= 1) return true;
    if (minors.length === 2) {
      const [a, c] = minors;
      return a.p.toLowerCase() === "b" && c.p.toLowerCase() === "b" &&
        colorOf(a.p) !== colorOf(c.p) &&
        (fileOf(a.sq) + rankOf(a.sq)) % 2 === (fileOf(c.sq) + rankOf(c.sq)) % 2;
    }
    return false;
  }

  function status(b) {
    const moves = legalMoves(b);
    if (moves.length === 0) {
      return inCheck(b, b.turn)
        ? { over: true, result: b.turn === "w" ? "0-1" : "1-0", reason: "checkmate" }
        : { over: true, result: "1/2-1/2", reason: "stalemate" };
    }
    if (b.half >= 100) return { over: true, result: "1/2-1/2", reason: "fifty" };
    if (insufficientMaterial(b))
      return { over: true, result: "1/2-1/2", reason: "material" };
    return { over: false, result: "*", reason: null };
  }

  function positionKey(b) {
    // Repetition identity: placement, turn, castling, capturable ep.
    const fen = toFEN(b).split(" ");
    let ep = fen[3];
    if (b.ep >= 0) {
      const dir = b.turn === "w" ? -1 : 1;
      const pawn = b.turn === "w" ? "P" : "p";
      const capturable = [-1, 1].some((df) => {
        const s = idx(fileOf(b.ep) + df, rankOf(b.ep) + dir);
        return s >= 0 && b.squares[s] === pawn;
      });
      if (!capturable) ep = "-";
    }
    return [fen[0], fen[1], fen[2], ep].join(" ");
  }

  const moveUCI = (m) => squareName(m.from) + squareName(m.to) + (m.promo || "");

  function san(b, m) {
    const piece = b.squares[m.from];
    const kind = piece.toLowerCase();
    let s = "";
    if (kind === "k" && Math.abs(m.to - m.from) === 2) {
      s = m.to > m.from ? "O-O" : "O-O-O";
    } else if (kind === "p") {
      if (isCapture(b, m)) s += "abcdefgh"[fileOf(m.from)] + "x";
      s += squareName(m.to);
      if (m.promo) s += "=" + m.promo.toUpperCase();
    } else {
      s += kind.toUpperCase();
      const others = legalMoves(b).filter((o) =>
        o.to === m.to && o.from !== m.from &&
        b.squares[o.from] && b.squares[o.from].toLowerCase() === kind);
      if (others.length) {
        const sameFile = others.some((o) => fileOf(o.from) === fileOf(m.from));
        const sameRank = others.some((o) => rankOf(o.from) === rankOf(m.from));
        if (!sameFile) s += "abcdefgh"[fileOf(m.from)];
        else if (!sameRank) s += rankOf(m.from) + 1;
        else s += squareName(m.from);
      }
      if (isCapture(b, m)) s += "x";
      s += squareName(m.to);
    }
    const next = makeMove(b, m);
    if (inCheck(next, next.turn)) s += legalMoves(next).length === 0 ? "#" : "+";
    return s;
  }

  function parseSAN(b, text) {
    const cleaned = String(text).trim().replace(/[+#?!]+$/, "").replace(/0/g, "O");
    const moves = legalMoves(b);
    const byUci = moves.find((m) => moveUCI(m) === cleaned.toLowerCase());
    if (byUci) return byUci;
    return moves.find((m) => san(b, m).replace(/[+#]$/, "") === cleaned) || null;
  }

  function perft(b, depth) {
    if (depth === 0) return 1;
    const moves = legalMoves(b);
    if (depth === 1) return moves.length;
    return moves.reduce((sum, m) => sum + perft(makeMove(b, m), depth - 1), 0);
  }

  function evaluate(b) {
    let phase = 0, bishopsW = 0, bishopsB = 0;
    const pawns = { w: [], b: [] };
    b.squares.forEach((p, sq) => {
      if (!p) return;
      const kind = p.toLowerCase();
      if (kind !== "p" && kind !== "k") phase += VALUES[kind];
      if (kind === "b") (colorOf(p) === "w" ? bishopsW++ : bishopsB++);
      if (kind === "p") pawns[colorOf(p)].push(sq);
    });
    const endgame = phase <= 2600;
    let score = 0;
    b.squares.forEach((p, sq) => {
      if (!p) return;
      const kind = p.toLowerCase();
      const table = kind === "k" && endgame ? PST.kEg : PST[kind];
      const f = fileOf(sq), r = rankOf(sq);
      const pstIdx = colorOf(p) === "w" ? (7 - r) * 8 + f : r * 8 + f;
      score += (colorOf(p) === "w" ? 1 : -1) * (VALUES[kind] + table[pstIdx]);
    });
    if (bishopsW >= 2) score += 30;
    if (bishopsB >= 2) score -= 30;
    for (const color of ["w", "b"]) {
      const sign = color === "w" ? 1 : -1;
      for (const sq of pawns[color]) {
        const f = fileOf(sq), r = rankOf(sq);
        if (pawns[color].some((o) => o !== sq && fileOf(o) === f)) score -= sign * 12;
        const passed = !pawns[opp(color)].some((o) =>
          Math.abs(fileOf(o) - f) <= 1 &&
          (color === "w" ? rankOf(o) > r : rankOf(o) < r));
        if (passed) {
          const advance = color === "w" ? r - 1 : 6 - r;
          score += sign * [0, 5, 10, 20, 35, 60, 100][Math.max(0, Math.min(6, advance))];
        }
      }
    }
    return score;
  }

  function orderMoves(b, moves, pvMove) {
    const score = (m) => {
      let s = 0;
      if (pvMove && m.from === pvMove.from && m.to === pvMove.to && m.promo === pvMove.promo)
        s += 10000000;
      const victim = b.squares[m.to];
      if (victim) s += 1000000 + VALUES[victim.toLowerCase()] * 10 -
        VALUES[b.squares[m.from].toLowerCase()] / 10;
      else if (isCapture(b, m)) s += 1001000;
      if (m.promo) s += 900000 + VALUES[m.promo];
      return s;
    };
    return moves.slice().sort((a, c) => score(c) - score(a));
  }

  function search(b, opts) {
    const options = Object.assign(
      { depth: 3, movetime: 1000, randomWindow: 0, historyKeys: [] }, opts || {});
    const legal = legalMoves(b);
    if (legal.length === 0) {
      return { move: null, score: inCheck(b, b.turn) ? -MATE : 0,
               mate: inCheck(b, b.turn) ? 0 : null, depth: 0, nodes: 0, pv: [] };
    }
    const deadline = Date.now() + options.movetime;
    let nodes = 0, aborted = false;
    const pathKeys = options.historyKeys.slice();

    function qsearch(board, alpha, beta, ply) {
      nodes++;
      if ((nodes & 2047) === 0 && Date.now() >= deadline) aborted = true;
      if (aborted) return alpha;
      const checked = inCheck(board, board.turn);
      const standPat = (board.turn === "w" ? 1 : -1) * evaluate(board);
      if (ply >= 100) return standPat;
      if (!checked) {
        if (standPat >= beta) return beta;
        if (standPat > alpha) alpha = standPat;
      }
      const moves = orderMoves(board, legalMoves(board).filter(
        (m) => checked || isCapture(board, m) || m.promo), null);
      if (moves.length === 0) return checked ? -MATE + ply : alpha;
      for (const m of moves) {
        const score = -qsearch(makeMove(board, m), -beta, -alpha, ply + 1);
        if (aborted) return alpha;
        if (score >= beta) return beta;
        if (score > alpha) alpha = score;
      }
      return alpha;
    }

    function negamax(board, depth, alpha, beta, ply) {
      nodes++;
      if ((nodes & 2047) === 0 && Date.now() >= deadline) aborted = true;
      if (aborted) return { score: alpha, pv: [] };
      if (ply > 0) {
        if (board.half >= 100 || insufficientMaterial(board))
          return { score: 0, pv: [] };
        if (pathKeys.includes(positionKey(board))) return { score: 0, pv: [] };
      }
      if (depth === 0) return { score: qsearch(board, alpha, beta, ply), pv: [] };
      const moves = orderMoves(board, legalMoves(board), null);
      if (moves.length === 0) {
        return { score: inCheck(board, board.turn) ? -MATE + ply : 0, pv: [] };
      }
      let bestPv = [];
      pathKeys.push(positionKey(board));
      for (const m of moves) {
        const child = negamax(makeMove(board, m), depth - 1, -beta, -alpha, ply + 1);
        const score = -child.score;
        if (aborted) { pathKeys.pop(); return { score: alpha, pv: [] }; }
        if (score >= beta) { pathKeys.pop(); return { score: beta, pv: [] }; }
        if (score > alpha) { alpha = score; bestPv = [m].concat(child.pv); }
      }
      pathKeys.pop();
      return { score: alpha, pv: bestPv };
    }

    const ordered = orderMoves(b, legal, null);
    let result = { move: ordered[0],
      score: (b.turn === "w" ? 1 : -1) * evaluate(b), depth: 0, pv: [ordered[0]] };
    let rootScores = [];
    for (let depth = 1; depth <= Math.max(1, options.depth); depth++) {
      const moves = orderMoves(b, legal, result.move);
      let alpha = -INF, best = null;
      const scores = [];
      pathKeys.push(positionKey(b));
      for (const m of moves) {
        const beta = options.randomWindow > 0 ? INF : -Math.max(alpha, -INF + 1);
        const child = negamax(makeMove(b, m), depth - 1, -INF, beta, 1);
        const score = -child.score;
        if (aborted) break;
        scores.push({ move: m, score });
        if (!best || score > best.score)
          best = { move: m, score, pv: [m].concat(child.pv) };
        if (score > alpha) alpha = score;
      }
      pathKeys.pop();
      if (aborted || !best) break;
      result = { move: best.move, score: best.score, depth, pv: best.pv };
      rootScores = scores;
      if (Math.abs(result.score) > MATE - 1000) break;
      if (Date.now() >= deadline) break;
    }
    if (options.randomWindow > 0 && rootScores.length > 1 &&
        Math.abs(result.score) < MATE - 1000) {
      const candidates = rootScores.filter(
        (s) => s.score >= result.score - options.randomWindow);
      if (candidates.length > 1) {
        const pick = candidates[Math.floor(Math.random() * candidates.length)];
        result = { move: pick.move, score: pick.score, depth: result.depth, pv: [pick.move] };
      }
    }
    const mate = Math.abs(result.score) > MATE - 1000
      ? Math.sign(result.score) * Math.ceil((MATE - Math.abs(result.score)) / 2)
      : null;
    return { move: result.move, score: result.score, mate,
             depth: result.depth, nodes, pv: result.pv };
  }

  /* ---- PGN ---- */
  function exportPGN(sans, headers) {
    const h = Object.assign({
      Event: "Casual game", Site: "Chess Engine", Date: new Date().toISOString().slice(0, 10).replace(/-/g, "."),
      Round: "-", White: "White", Black: "Black", Result: "*",
    }, headers || {});
    let out = "";
    for (const key of ["Event", "Site", "Date", "Round", "White", "Black", "Result"]) {
      out += `[${key} "${String(h[key]).replace(/"/g, "'")}"]\n`;
    }
    if (h.FEN) out += `[SetUp "1"]\n[FEN "${h.FEN}"]\n`;
    out += "\n";
    const tokens = [];
    const startTurn = h._startTurn === "b" ? "b" : "w";
    let moveNo = Number.isInteger(h._startMove) ? h._startMove : 1;
    sans.forEach((s, i) => {
      const turn = i % 2 === 0 ? startTurn : (startTurn === "w" ? "b" : "w");
      if (turn === "w") tokens.push(`${moveNo}.`);
      else if (i === 0) tokens.push(`${moveNo}...`);
      tokens.push(s);
      if (turn === "b") moveNo++;
    });
    tokens.push(h.Result);
    let line = "";
    for (const t of tokens) {
      if (line.length + t.length + 1 > 80) { out += line.trim() + "\n"; line = ""; }
      line += t + " ";
    }
    return out + line.trim() + "\n";
  }

  function importPGN(text) {
    const headers = {};
    const body = String(text).replace(/\[(\w+)\s+"([^"]*)"\]/g, (_, k, v) => {
      headers[k] = v;
      return " ";
    });
    // Strip comments, variations (nested) and NAGs.
    let cleaned = "", depth = 0;
    for (let i = 0; i < body.length; i++) {
      const c = body[i];
      if (c === "{") { while (i < body.length && body[i] !== "}") i++; continue; }
      if (c === ";") { while (i < body.length && body[i] !== "\n") i++; continue; }
      if (c === "(") depth++;
      else if (c === ")") depth = Math.max(0, depth - 1);
      else if (depth === 0) cleaned += c;
    }
    cleaned = cleaned.replace(/\$\d+/g, " ");
    const tokens = cleaned.split(/\s+/).filter(Boolean)
      .map((t) => t.replace(/^\d+\.(\.\.)?/, ""))
      .filter((t) => t && !/^\d+\.$/.test(t));
    const sans = [];
    let result = headers.Result || "*";
    for (const t of tokens) {
      if (["1-0", "0-1", "1/2-1/2", "*"].includes(t)) { result = t; break; }
      sans.push(t);
    }
    return { headers, sans, result, fen: headers.FEN || START_FEN };
  }

  const api = {
    START_FEN, MATE, parseFEN, toFEN, legalMoves, makeMove, isCapture,
    inCheck, insufficientMaterial, status, positionKey, moveUCI, san,
    parseSAN, perft, evaluate, search, exportPGN, importPGN, squareName,
    parseSquare, colorOf,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.ChessEngine = api;

  // Web Worker entry: {id, fen, depth, movetime, randomWindow, historyKeys}
  if (typeof self !== "undefined" && typeof window === "undefined" &&
      typeof self.postMessage === "function" && typeof module === "undefined") {
    self.onmessage = (event) => {
      const { id, fen, depth, movetime, randomWindow, historyKeys } = event.data;
      try {
        const board = parseFEN(fen);
        const r = search(board, { depth, movetime, randomWindow, historyKeys });
        const sign = board.turn === "w" ? 1 : -1;
        self.postMessage({ id, ok: true,
          bestMove: r.move ? moveUCI(r.move) : null,
          scoreCp: sign * r.score,
          mateIn: r.mate === null ? null : sign * r.mate,
          depth: r.depth, nodes: r.nodes, pv: r.pv.map(moveUCI) });
      } catch (err) {
        self.postMessage({ id, ok: false, error: String(err && err.message || err) });
      }
    };
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
