//! UCI interface for the chess engine.
//!
//! Supports: uci, isready, ucinewgame, position (startpos|fen) [moves ...],
//! go (depth|movetime|wtime/btime/winc/binc/movestogo|nodes|infinite), stop,
//! setoption name Skill Level value 0..20, plus debug commands:
//! d (show board), eval, perft N, quit.

use chess_engine::{evaluate, perft, search, Board, Color, SearchLimits, MATE_SCORE};
use std::io::{BufRead, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

fn print_line(s: &str) {
    let stdout = std::io::stdout();
    let mut lock = stdout.lock();
    let _ = writeln!(lock, "{s}");
    let _ = lock.flush();
}

struct State {
    board: Board,
    history: Vec<u64>,
    skill: u32,
    stop: Arc<AtomicBool>,
    searching: Option<std::thread::JoinHandle<()>>,
}

fn skill_limits(skill: u32) -> (u32, i32) {
    // (max depth cap, random window in centipawns) per skill level.
    match skill {
        0 => (1, 300),
        1..=4 => (1, 150),
        5..=8 => (2, 80),
        9..=12 => (3, 40),
        13..=16 => (4, 15),
        17..=19 => (6, 0),
        _ => (64, 0),
    }
}

fn main() {
    let stdin = std::io::stdin();
    let state = Arc::new(Mutex::new(State {
        board: Board::default(),
        history: Vec::new(),
        skill: 20,
        stop: Arc::new(AtomicBool::new(false)),
        searching: None,
    }));

    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        let line = line.trim().to_string();
        if line.is_empty() {
            continue;
        }
        let mut parts = line.split_whitespace();
        let cmd = parts.next().unwrap_or("");
        match cmd {
            "uci" => {
                print_line("id name ChessEngine 1.0.0");
                print_line("id author Kourosh (CWRK43)");
                print_line("option name Skill Level type spin default 20 min 0 max 20");
                print_line("uciok");
            }
            "isready" => print_line("readyok"),
            "ucinewgame" => {
                let mut st = state.lock().unwrap();
                st.board = Board::default();
                st.history.clear();
            }
            "setoption" => {
                // setoption name Skill Level value N
                let rest: Vec<&str> = parts.collect();
                if let Some(pos) = rest.iter().position(|w| *w == "value") {
                    if let Some(v) = rest.get(pos + 1).and_then(|v| v.parse::<u32>().ok()) {
                        state.lock().unwrap().skill = v.min(20);
                    }
                }
            }
            "position" => {
                let rest: Vec<&str> = parts.collect();
                let (mut board, moves_start) = if rest.first() == Some(&"startpos") {
                    (Board::default(), 1)
                } else if rest.first() == Some(&"fen") {
                    let fen_end = rest
                        .iter()
                        .position(|w| *w == "moves")
                        .unwrap_or(rest.len());
                    let fen = rest[1..fen_end].join(" ");
                    match Board::from_fen(&fen) {
                        Ok(b) => (b, fen_end),
                        Err(e) => {
                            print_line(&format!("info string invalid fen: {e}"));
                            continue;
                        }
                    }
                } else {
                    continue;
                };
                let mut history = Vec::new();
                let mut idx = moves_start;
                if rest.get(idx) == Some(&"moves") {
                    idx += 1;
                    for mv in &rest[idx..] {
                        match board.parse_san(mv) {
                            Some(m) => {
                                history.push(board.hash());
                                board = board.make(m);
                            }
                            None => {
                                print_line(&format!("info string illegal move {mv}"));
                                break;
                            }
                        }
                    }
                }
                let mut st = state.lock().unwrap();
                st.board = board;
                st.history = history;
            }
            "go" => {
                let rest: Vec<&str> = parts.collect();
                let get = |key: &str| -> Option<i64> {
                    rest.iter()
                        .position(|w| *w == key)
                        .and_then(|i| rest.get(i + 1))
                        .and_then(|v| v.parse().ok())
                };
                let (board, history, skill, stop) = {
                    let mut st = state.lock().unwrap();
                    if let Some(handle) = st.searching.take() {
                        st.stop.store(true, Ordering::Relaxed);
                        let _ = handle.join();
                    }
                    st.stop = Arc::new(AtomicBool::new(false));
                    (st.board, st.history.clone(), st.skill, st.stop.clone())
                };
                let (skill_depth, window) = skill_limits(skill);
                let mut limits = SearchLimits {
                    max_depth: skill_depth,
                    movetime: None,
                    max_nodes: None,
                    random_window_cp: window,
                    seed: std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .map(|d| d.as_nanos() as u64)
                        .unwrap_or(1),
                };
                if let Some(d) = get("depth") {
                    limits.max_depth = (d.max(1) as u32).min(skill_depth.max(1));
                    if skill >= 20 {
                        limits.max_depth = d.max(1) as u32;
                    }
                }
                if let Some(n) = get("nodes") {
                    limits.max_nodes = Some(n.max(1) as u64);
                }
                if let Some(ms) = get("movetime") {
                    limits.movetime = Some(Duration::from_millis(ms.max(1) as u64));
                } else if rest.contains(&"infinite") {
                    limits.movetime = None;
                    if skill >= 20 {
                        limits.max_depth = 64;
                    }
                } else {
                    let (time_key, inc_key) = if board.turn == Color::White {
                        ("wtime", "winc")
                    } else {
                        ("btime", "binc")
                    };
                    if let Some(remaining) = get(time_key) {
                        let inc = get(inc_key).unwrap_or(0);
                        let movestogo = get("movestogo").unwrap_or(30).max(1);
                        let budget = (remaining / movestogo + inc * 3 / 4)
                            .clamp(10, (remaining / 2).max(10));
                        limits.movetime = Some(Duration::from_millis(budget as u64));
                    } else if limits.max_nodes.is_none() && get("depth").is_none() {
                        limits.movetime = Some(Duration::from_millis(1000));
                    }
                }
                let handle = std::thread::spawn(move || {
                    let result = search(&board, &limits, &history, Some(stop), &mut |info| {
                        let score = match info.mate_in() {
                            Some(m) => format!("mate {m}"),
                            None => format!("cp {}", info.score_cp),
                        };
                        let pv: Vec<String> = info.pv.iter().map(|m| m.uci()).collect();
                        print_line(&format!(
                            "info depth {} score {} nodes {} pv {}",
                            info.depth,
                            score,
                            info.nodes,
                            pv.join(" ")
                        ));
                    });
                    let _ = MATE_SCORE;
                    match result.best_move {
                        Some(m) => print_line(&format!("bestmove {}", m.uci())),
                        None => print_line("bestmove (none)"),
                    }
                });
                state.lock().unwrap().searching = Some(handle);
            }
            "stop" => {
                let mut st = state.lock().unwrap();
                st.stop.store(true, Ordering::Relaxed);
                if let Some(handle) = st.searching.take() {
                    drop(st);
                    let _ = handle.join();
                }
            }
            "d" => {
                let st = state.lock().unwrap();
                print_line(&st.board.to_fen());
            }
            "eval" => {
                let st = state.lock().unwrap();
                print_line(&format!(
                    "info string eval {} cp (white perspective)",
                    evaluate(&st.board)
                ));
            }
            "perft" => {
                let depth: u32 = parts.next().and_then(|v| v.parse().ok()).unwrap_or(3);
                let st = state.lock().unwrap();
                let nodes = perft(&st.board, depth);
                print_line(&format!("info string perft {depth} = {nodes}"));
            }
            "quit" => {
                let mut st = state.lock().unwrap();
                st.stop.store(true, Ordering::Relaxed);
                if let Some(handle) = st.searching.take() {
                    drop(st);
                    let _ = handle.join();
                }
                break;
            }
            _ => {}
        }
    }
}
