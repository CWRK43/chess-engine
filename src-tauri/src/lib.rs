use chess_engine::{search, Board, SearchLimits};
use serde::Serialize;
use std::time::Duration;

#[derive(Serialize)]
struct AnalysisDto {
    best_move: Option<String>,
    /// Centipawns from White's perspective (mate scores clamped to ±100000).
    score_cp: i32,
    /// Mate in N for White (positive) or Black (negative), if forced.
    mate_in: Option<i32>,
    depth: u32,
    nodes: u64,
    pv: Vec<String>,
}

/// Analyze a position with the Rust engine. Pure local computation.
#[tauri::command]
fn analyze(
    fen: String,
    depth: u32,
    movetime_ms: u64,
    random_window_cp: i32,
    history_fens: Vec<String>,
) -> Result<AnalysisDto, String> {
    let board = Board::from_fen(&fen)?;
    let history: Vec<u64> = history_fens
        .iter()
        .filter_map(|f| Board::from_fen(f).ok())
        .map(|b| b.hash())
        .collect();
    let limits = SearchLimits {
        max_depth: depth.clamp(1, 24),
        movetime: Some(Duration::from_millis(movetime_ms.clamp(10, 30_000))),
        max_nodes: None,
        random_window_cp: random_window_cp.clamp(0, 1000),
        seed: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos() as u64)
            .unwrap_or(1),
    };
    let result = search(&board, &limits, &history, None, &mut |_| {});
    let sign = if board.turn == chess_engine::Color::White {
        1
    } else {
        -1
    };
    Ok(AnalysisDto {
        best_move: result.best_move.map(|m| m.uci()),
        score_cp: sign * result.score_cp,
        mate_in: result.mate_in().map(|m| sign * m),
        depth: result.depth,
        nodes: result.nodes,
        pv: result.pv.iter().map(|m| m.uci()).collect(),
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![analyze])
        .run(tauri::generate_context!())
        .expect("error while running Chess Engine");
}
