# Chess Engine

**Chess engine in Rust (UCI) with graphical board — play, analyze, export PGN. Bilingual EN/FA.**

[فارسی](README.fa.md) · Web version: [cwrk43.github.io/chess-engine](https://cwrk43.github.io/chess-engine/) · All tools: [cwrk43.github.io](https://cwrk43.github.io/)

Play chess against your own engine, right on your phone or computer — no account, no internet, no ads. Pick a level from Beginner to Master, watch the evaluation bar swing as the position changes, take back moves, play with a clock if you like, and export your game as PGN to share or study later.

## For everyone

1. Open the web version above (you can install it like an app), or download the desktop app from the [Releases](../../releases) page.
2. Choose your colour and the engine level, then press **New game**.
3. Tap a piece and then a highlighted square — or drag the piece. When a pawn reaches the last rank you choose what it promotes to.
4. The bar next to the board shows who is better: white filling up means White is winning, and the number is the advantage in pawns.
5. **Undo** takes back your last move (and the engine's reply). **Offer draw** asks the engine; it accepts when it is not clearly better.
6. **Export PGN** writes your game in the standard chess format — copy it or download it. You can also paste a PGN from anywhere and press **Import PGN** to replay it, or load any position from a FEN.

Everything runs offline on your device. Nothing is uploaded anywhere.

## What is inside

- **UCI engine in Rust** (`crates/engine`, pure `std`, zero dependencies): complete legal move generation (castling, en passant, promotion, check/checkmate/stalemate), alpha-beta search with quiescence, move ordering and iterative deepening, material + piece-square evaluation with passed/doubled pawns and the bishop pair, repetition and fifty-move awareness, and a `Skill Level` option (0–20) for weaker play. It speaks UCI, so it also works in any chess GUI (Arena, Cute Chess, BanksiaGUI, …): download a `chess-engine-*` binary from Releases and add it as a UCI engine.
- **Graphical board** (Tauri 2, `src-tauri/` + `ui/`): play vs the engine at five levels or two-player on one device, evaluation bar, move list, captured pieces, optional clock (1/3/5/10 minutes), undo, flip, resign, draw offers, PGN import/export and FEN load — fully bilingual English/Persian with real RTL.
- **Web/PWA** (`web/`): the same board, installable and offline, with a JavaScript mirror of the engine running in a Web Worker. The mirror is held to the same perft test positions as the Rust engine, so the two cannot silently drift apart.

Correctness of move generation is verified with the standard perft positions (start position depth 4 = 197,281; Kiwipete depth 3 = 97,862; en-passant/pin and promotion positions) in both Rust and JavaScript tests.

Honest limits: this is a solid club-level engine, not Stockfish — no opening book, no tablebases, no neural network. Installers are unsigned, so Windows SmartScreen / macOS Gatekeeper may warn on first launch. Draws by threefold repetition are declared automatically.

## Development

```sh
cargo test -p chess-engine
cargo clippy -p chess-engine --all-targets -- -D warnings
cargo fmt --check
node --test tests/engine.test.js tests/ui.test.js tests/ui-dom.test.js
node scripts/sync-web.mjs        # after editing ui/
python3 scripts/generate-icons.py
# UCI engine:
cargo run --release -p chess-engine
# desktop app (needs Tauri prerequisites for your OS):
cargo tauri dev --config src-tauri/tauri.conf.json
```

MIT licensed.
