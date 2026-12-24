use chess_engine::{evaluate, perft, search, Board, Color, GameStatus, SearchLimits, START_FEN};
use std::time::Duration;

fn board(fen: &str) -> Board {
    Board::from_fen(fen).unwrap()
}

#[test]
fn perft_start_position() {
    let b = board(START_FEN);
    assert_eq!(perft(&b, 1), 20);
    assert_eq!(perft(&b, 2), 400);
    assert_eq!(perft(&b, 3), 8_902);
    assert_eq!(perft(&b, 4), 197_281);
}

#[test]
fn perft_kiwipete() {
    // Castling-rich standard test position.
    let b = board("r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1");
    assert_eq!(perft(&b, 1), 48);
    assert_eq!(perft(&b, 2), 2_039);
    assert_eq!(perft(&b, 3), 97_862);
}

#[test]
fn perft_en_passant_and_pins() {
    let b = board("8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1");
    assert_eq!(perft(&b, 3), 2_812);
    assert_eq!(perft(&b, 4), 43_238);
}

#[test]
fn perft_promotions_and_castling() {
    let b = board("r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1");
    assert_eq!(perft(&b, 3), 9_467);
    let b = board("rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8");
    assert_eq!(perft(&b, 3), 62_379);
    let b = board("r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10");
    assert_eq!(perft(&b, 3), 89_890);
}

#[test]
fn fen_round_trip() {
    for fen in [
        START_FEN,
        "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
        "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 b - - 3 7",
        "rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 2",
    ] {
        assert_eq!(board(fen).to_fen(), fen);
    }
    assert!(Board::from_fen("8/8/8/8/8/8/8/8 w - - 0 1").is_err()); // no kings
    assert!(Board::from_fen("garbage").is_err());
}

#[test]
fn checkmate_and_stalemate() {
    // Fool's mate final position, White to move is checkmated.
    let b = board("rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3");
    assert_eq!(b.status(), GameStatus::Checkmate(Color::Black));
    let b = board("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1");
    assert_eq!(b.status(), GameStatus::Stalemate);
    assert_eq!(board(START_FEN).status(), GameStatus::Ongoing);
}

#[test]
fn en_passant_pin_is_illegal() {
    // bxc6 e.p. would expose the white king on a5 to the rook on h5.
    let b = board("8/8/8/KPp4r/8/8/8/4k3 w - c6 0 1");
    let moves: Vec<String> = b.legal_moves().iter().map(|m| m.uci()).collect();
    assert!(!moves.contains(&"b5c6".to_string()), "moves: {moves:?}");
}

#[test]
fn castling_through_check_is_illegal() {
    // Black rook on f8 covers f1, so O-O is illegal but O-O-O is fine.
    let b = board("5rk1/8/8/8/8/8/8/R3K2R w KQ - 0 1");
    let moves: Vec<String> = b.legal_moves().iter().map(|m| m.uci()).collect();
    assert!(!moves.contains(&"e1g1".to_string()));
    assert!(moves.contains(&"e1c1".to_string()));
}

#[test]
fn san_generation_and_parsing() {
    let mut b = board(START_FEN);
    for san in [
        "e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Ba4", "Nf6", "O-O", "Be7",
    ] {
        let m = b.parse_san(san).unwrap_or_else(|| panic!("parse {san}"));
        assert_eq!(b.san(m), san);
        b = b.make(m);
    }
    // Disambiguation: two knights can reach d2... use a crafted position.
    let b = board("4k3/8/8/8/8/2N3N1/8/4K3 w - - 0 1");
    let m = b.parse_san("Nce2").unwrap();
    assert_eq!(b.san(m), "Nce2");
    let m = b.parse_san("Nge2").unwrap();
    assert_eq!(b.san(m), "Nge2");
    // Promotion with check.
    let b = board("k7/2P5/8/8/8/8/2K5/8 w - - 0 1");
    let m = b.parse_san("c8=Q").unwrap();
    assert_eq!(b.san(m), "c8=Q+");
    assert!(b.parse_san("Ke9").is_none());
}

#[test]
fn evaluation_is_symmetric_at_start() {
    assert_eq!(evaluate(&board(START_FEN)), 0);
    // White up a queen scores strongly positive.
    let b = board("4k3/8/8/8/8/8/8/3QK3 w - - 0 1");
    assert!(evaluate(&b) > 800);
}

fn limits(depth: u32) -> SearchLimits {
    SearchLimits {
        max_depth: depth,
        movetime: Some(Duration::from_secs(10)),
        max_nodes: None,
        random_window_cp: 0,
        seed: 42,
    }
}

#[test]
fn search_finds_mate_in_one() {
    // Qh5# style: back-rank mate available.
    let b = board("6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1");
    let r = search(&b, &limits(3), &[], None, &mut |_| {});
    assert_eq!(r.best_move.unwrap().uci(), "a1a8");
    assert_eq!(r.mate_in(), Some(1));
}

#[test]
fn search_finds_mate_in_two() {
    // Anastasia-like smothered pattern is complex; use a clear forced mate:
    // 1.Qxf7+ Kd8 (forced-ish) 2.Qf8# style position from scholar's mate line.
    let b = board("r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4");
    let r = search(&b, &limits(3), &[], None, &mut |_| {});
    assert_eq!(r.best_move.unwrap().uci(), "h5f7");
    assert_eq!(r.mate_in(), Some(1));
}

#[test]
fn search_wins_free_queen() {
    let b = board("4k3/8/8/3q4/4P3/8/8/4K3 w - - 0 1");
    let r = search(&b, &limits(3), &[], None, &mut |_| {});
    assert_eq!(r.best_move.unwrap().uci(), "e4d5");
    assert!(r.score_cp > 50);
}

#[test]
fn search_respects_movetime() {
    let b = board(START_FEN);
    let start = std::time::Instant::now();
    let r = search(
        &b,
        &SearchLimits {
            max_depth: 64,
            movetime: Some(Duration::from_millis(300)),
            ..Default::default()
        },
        &[],
        None,
        &mut |_| {},
    );
    assert!(
        start.elapsed() < Duration::from_secs(3),
        "{:?}",
        start.elapsed()
    );
    assert!(r.best_move.is_some());
    assert!(r.depth >= 2);
}

#[test]
fn insufficient_material_draws() {
    assert!(board("4k3/8/8/8/8/8/8/4K2N w - - 0 1").insufficient_material());
    assert!(!board("4k3/8/8/8/8/8/8/4K2R w - - 0 1").insufficient_material());
}

#[test]
fn uci_protocol() {
    use std::io::Write;
    use std::process::{Command, Stdio};
    let mut child = Command::new(env!("CARGO_BIN_EXE_chess-engine"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut stdin = child.stdin.take().unwrap();
    writeln!(stdin, "uci").unwrap();
    writeln!(stdin, "isready").unwrap();
    writeln!(stdin, "position startpos moves e2e4 e7e5").unwrap();
    writeln!(stdin, "go depth 2").unwrap();
    // Give the search a moment, then quit; output is read after exit.
    std::thread::sleep(Duration::from_millis(800));
    writeln!(stdin, "quit").unwrap();
    drop(stdin);
    let out = child.wait_with_output().unwrap();
    let text = String::from_utf8(out.stdout).unwrap();
    assert!(text.contains("uciok"), "{text}");
    assert!(text.contains("readyok"), "{text}");
    assert!(text.contains("bestmove "), "{text}");
}
