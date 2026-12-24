//! Chess engine core: complete legal move generation, evaluation and
//! alpha-beta search. Pure `std`, zero dependencies.
//!
//! Squares are indexed `0 = a1 .. 63 = h8` (file = sq % 8, rank = sq / 8).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

pub const START_FEN: &str = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
pub const MATE_SCORE: i32 = 100_000;
const INF: i32 = 1_000_000;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Color {
    White,
    Black,
}

impl Color {
    pub fn opposite(self) -> Color {
        match self {
            Color::White => Color::Black,
            Color::Black => Color::White,
        }
    }
    fn sign(self) -> i32 {
        match self {
            Color::White => 1,
            Color::Black => -1,
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Pawn,
    Knight,
    Bishop,
    Rook,
    Queen,
    King,
}

impl Kind {
    pub fn value(self) -> i32 {
        match self {
            Kind::Pawn => 100,
            Kind::Knight => 320,
            Kind::Bishop => 330,
            Kind::Rook => 500,
            Kind::Queen => 900,
            Kind::King => 0,
        }
    }
    fn letter(self) -> char {
        match self {
            Kind::Pawn => 'P',
            Kind::Knight => 'N',
            Kind::Bishop => 'B',
            Kind::Rook => 'R',
            Kind::Queen => 'Q',
            Kind::King => 'K',
        }
    }
    fn from_char(c: char) -> Option<(Color, Kind)> {
        let kind = match c.to_ascii_uppercase() {
            'P' => Kind::Pawn,
            'N' => Kind::Knight,
            'B' => Kind::Bishop,
            'R' => Kind::Rook,
            'Q' => Kind::Queen,
            'K' => Kind::King,
            _ => return None,
        };
        Some((
            if c.is_ascii_uppercase() {
                Color::White
            } else {
                Color::Black
            },
            kind,
        ))
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Piece {
    pub color: Color,
    pub kind: Kind,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Move {
    pub from: u8,
    pub to: u8,
    pub promotion: Option<Kind>,
}

impl Move {
    pub fn uci(self) -> String {
        let mut s = format!("{}{}", square_name(self.from), square_name(self.to));
        if let Some(p) = self.promotion {
            s.push(p.letter().to_ascii_lowercase());
        }
        s
    }
}

pub fn square_name(sq: u8) -> String {
    let file = (b'a' + sq % 8) as char;
    let rank = (b'1' + sq / 8) as char;
    format!("{file}{rank}")
}

pub fn parse_square(s: &str) -> Option<u8> {
    let b = s.as_bytes();
    if b.len() != 2 || !(b'a'..=b'h').contains(&b[0]) || !(b'1'..=b'8').contains(&b[1]) {
        return None;
    }
    Some((b[1] - b'1') * 8 + (b[0] - b'a'))
}

const CASTLE_WK: u8 = 1;
const CASTLE_WQ: u8 = 2;
const CASTLE_BK: u8 = 4;
const CASTLE_BQ: u8 = 8;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Board {
    pub squares: [Option<Piece>; 64],
    pub turn: Color,
    pub castling: u8,
    pub en_passant: Option<u8>,
    pub halfmove: u32,
    pub fullmove: u32,
}

impl Default for Board {
    fn default() -> Self {
        Board::from_fen(START_FEN).expect("start fen")
    }
}

impl Board {
    pub fn from_fen(fen: &str) -> Result<Board, String> {
        let parts: Vec<&str> = fen.split_whitespace().collect();
        if parts.len() < 4 {
            return Err("FEN needs at least 4 fields".into());
        }
        let mut squares = [None; 64];
        let ranks: Vec<&str> = parts[0].split('/').collect();
        if ranks.len() != 8 {
            return Err("FEN board must have 8 ranks".into());
        }
        let (mut wk, mut bk) = (0, 0);
        for (i, rank_str) in ranks.iter().enumerate() {
            let rank = 7 - i as u8;
            let mut file: u8 = 0;
            for c in rank_str.chars() {
                if let Some(d) = c.to_digit(10) {
                    if d == 0 || d > 8 {
                        return Err("invalid empty-square count in FEN".into());
                    }
                    file += d as u8;
                } else if let Some((color, kind)) = Kind::from_char(c) {
                    if file > 7 {
                        return Err("FEN rank overflows".into());
                    }
                    if kind == Kind::Pawn && (rank == 0 || rank == 7) {
                        return Err("pawn on first/last rank".into());
                    }
                    if kind == Kind::King {
                        match color {
                            Color::White => wk += 1,
                            Color::Black => bk += 1,
                        }
                    }
                    squares[(rank * 8 + file) as usize] = Some(Piece { color, kind });
                    file += 1;
                } else {
                    return Err(format!("invalid FEN character {c:?}"));
                }
            }
            if file != 8 {
                return Err("each FEN rank must sum to 8".into());
            }
        }
        if wk != 1 || bk != 1 {
            return Err("FEN must contain exactly one king per side".into());
        }
        let turn = match parts[1] {
            "w" => Color::White,
            "b" => Color::Black,
            _ => return Err("FEN side to move must be w or b".into()),
        };
        let mut castling = 0u8;
        if parts[2] != "-" {
            for c in parts[2].chars() {
                castling |= match c {
                    'K' => CASTLE_WK,
                    'Q' => CASTLE_WQ,
                    'k' => CASTLE_BK,
                    'q' => CASTLE_BQ,
                    _ => return Err("invalid castling field".into()),
                };
            }
        }
        let en_passant = if parts[3] == "-" {
            None
        } else {
            let sq = parse_square(parts[3]).ok_or("invalid en-passant square")?;
            if sq / 8 != 2 && sq / 8 != 5 {
                return Err("en-passant square must be on rank 3 or 6".into());
            }
            Some(sq)
        };
        let halfmove = if parts.len() > 4 {
            parts[4].parse().map_err(|_| "invalid halfmove clock")?
        } else {
            0
        };
        let fullmove = if parts.len() > 5 {
            parts[5].parse().map_err(|_| "invalid fullmove number")?
        } else {
            1
        };
        Ok(Board {
            squares,
            turn,
            castling,
            en_passant,
            halfmove,
            fullmove,
        })
    }

    pub fn to_fen(&self) -> String {
        let mut out = String::new();
        for rank in (0..8u8).rev() {
            let mut empty = 0;
            for file in 0..8u8 {
                match self.squares[(rank * 8 + file) as usize] {
                    None => empty += 1,
                    Some(p) => {
                        if empty > 0 {
                            out.push_str(&empty.to_string());
                            empty = 0;
                        }
                        let c = p.kind.letter();
                        out.push(if p.color == Color::White {
                            c
                        } else {
                            c.to_ascii_lowercase()
                        });
                    }
                }
            }
            if empty > 0 {
                out.push_str(&empty.to_string());
            }
            if rank > 0 {
                out.push('/');
            }
        }
        out.push_str(if self.turn == Color::White {
            " w "
        } else {
            " b "
        });
        if self.castling == 0 {
            out.push('-');
        } else {
            if self.castling & CASTLE_WK != 0 {
                out.push('K');
            }
            if self.castling & CASTLE_WQ != 0 {
                out.push('Q');
            }
            if self.castling & CASTLE_BK != 0 {
                out.push('k');
            }
            if self.castling & CASTLE_BQ != 0 {
                out.push('q');
            }
        }
        out.push(' ');
        match self.en_passant {
            Some(sq) => out.push_str(&square_name(sq)),
            None => out.push('-'),
        }
        out.push_str(&format!(" {} {}", self.halfmove, self.fullmove));
        out
    }

    fn king_square(&self, color: Color) -> u8 {
        self.squares
            .iter()
            .position(|p| {
                *p == Some(Piece {
                    color,
                    kind: Kind::King,
                })
            })
            .expect("king present") as u8
    }

    pub fn in_check(&self, color: Color) -> bool {
        self.is_attacked(self.king_square(color), color.opposite())
    }

    pub fn is_attacked(&self, sq: u8, by: Color) -> bool {
        let (f, r) = ((sq % 8) as i32, (sq / 8) as i32);
        // Pawns: a white pawn attacks from one rank below the target.
        let pawn_rank = if by == Color::White { r - 1 } else { r + 1 };
        for df in [-1i32, 1] {
            if let Some(s) = idx(f + df, pawn_rank) {
                if self.squares[s]
                    == Some(Piece {
                        color: by,
                        kind: Kind::Pawn,
                    })
                {
                    return true;
                }
            }
        }
        for (df, dr) in [
            (1, 2),
            (2, 1),
            (-1, 2),
            (-2, 1),
            (1, -2),
            (2, -1),
            (-1, -2),
            (-2, -1),
        ] {
            if let Some(s) = idx(f + df, r + dr) {
                if self.squares[s]
                    == Some(Piece {
                        color: by,
                        kind: Kind::Knight,
                    })
                {
                    return true;
                }
            }
        }
        for df in -1..=1i32 {
            for dr in -1..=1i32 {
                if df == 0 && dr == 0 {
                    continue;
                }
                if let Some(s) = idx(f + df, r + dr) {
                    if self.squares[s]
                        == Some(Piece {
                            color: by,
                            kind: Kind::King,
                        })
                    {
                        return true;
                    }
                }
            }
        }
        let sliders: [([(i32, i32); 4], Kind); 2] = [
            ([(1, 1), (1, -1), (-1, 1), (-1, -1)], Kind::Bishop),
            ([(1, 0), (-1, 0), (0, 1), (0, -1)], Kind::Rook),
        ];
        for (dirs, kind) in sliders {
            for (df, dr) in dirs {
                let (mut nf, mut nr) = (f + df, r + dr);
                while let Some(s) = idx(nf, nr) {
                    if let Some(p) = self.squares[s] {
                        if p.color == by && (p.kind == kind || p.kind == Kind::Queen) {
                            return true;
                        }
                        break;
                    }
                    nf += df;
                    nr += dr;
                }
            }
        }
        false
    }

    /// All fully legal moves for the side to move.
    pub fn legal_moves(&self) -> Vec<Move> {
        let mut moves = Vec::with_capacity(64);
        self.pseudo_moves(&mut moves);
        let me = self.turn;
        moves.retain(|&m| !self.make(m).in_check(me));
        moves
    }

    fn pseudo_moves(&self, out: &mut Vec<Move>) {
        let me = self.turn;
        for from in 0..64u8 {
            let Some(p) = self.squares[from as usize] else {
                continue;
            };
            if p.color != me {
                continue;
            }
            let (f, r) = ((from % 8) as i32, (from / 8) as i32);
            match p.kind {
                Kind::Pawn => {
                    let dir: i32 = if me == Color::White { 1 } else { -1 };
                    let start_rank = if me == Color::White { 1 } else { 6 };
                    let promo_rank = if me == Color::White { 7 } else { 0 };
                    let push = |out: &mut Vec<Move>, to: u8| {
                        if to / 8 == promo_rank {
                            for kind in [Kind::Queen, Kind::Rook, Kind::Bishop, Kind::Knight] {
                                out.push(Move {
                                    from,
                                    to,
                                    promotion: Some(kind),
                                });
                            }
                        } else {
                            out.push(Move {
                                from,
                                to,
                                promotion: None,
                            });
                        }
                    };
                    if let Some(to) = idx(f, r + dir) {
                        if self.squares[to].is_none() {
                            push(out, to as u8);
                            if r == start_rank {
                                if let Some(to2) = idx(f, r + 2 * dir) {
                                    if self.squares[to2].is_none() {
                                        out.push(Move {
                                            from,
                                            to: to2 as u8,
                                            promotion: None,
                                        });
                                    }
                                }
                            }
                        }
                    }
                    for df in [-1i32, 1] {
                        if let Some(to) = idx(f + df, r + dir) {
                            let capture = matches!(self.squares[to], Some(q) if q.color != me);
                            let ep = self.en_passant == Some(to as u8);
                            if capture || ep {
                                push(out, to as u8);
                            }
                        }
                    }
                }
                Kind::Knight | Kind::King => {
                    let deltas: &[(i32, i32)] = if p.kind == Kind::Knight {
                        &[
                            (1, 2),
                            (2, 1),
                            (-1, 2),
                            (-2, 1),
                            (1, -2),
                            (2, -1),
                            (-1, -2),
                            (-2, -1),
                        ]
                    } else {
                        &[
                            (1, 0),
                            (-1, 0),
                            (0, 1),
                            (0, -1),
                            (1, 1),
                            (1, -1),
                            (-1, 1),
                            (-1, -1),
                        ]
                    };
                    for &(df, dr) in deltas {
                        if let Some(to) = idx(f + df, r + dr) {
                            if !matches!(self.squares[to], Some(q) if q.color == me) {
                                out.push(Move {
                                    from,
                                    to: to as u8,
                                    promotion: None,
                                });
                            }
                        }
                    }
                    if p.kind == Kind::King {
                        self.castling_moves(out, from);
                    }
                }
                Kind::Bishop | Kind::Rook | Kind::Queen => {
                    let dirs: &[(i32, i32)] = match p.kind {
                        Kind::Bishop => &[(1, 1), (1, -1), (-1, 1), (-1, -1)],
                        Kind::Rook => &[(1, 0), (-1, 0), (0, 1), (0, -1)],
                        _ => &[
                            (1, 1),
                            (1, -1),
                            (-1, 1),
                            (-1, -1),
                            (1, 0),
                            (-1, 0),
                            (0, 1),
                            (0, -1),
                        ],
                    };
                    for &(df, dr) in dirs {
                        let (mut nf, mut nr) = (f + df, r + dr);
                        while let Some(to) = idx(nf, nr) {
                            match self.squares[to] {
                                None => out.push(Move {
                                    from,
                                    to: to as u8,
                                    promotion: None,
                                }),
                                Some(q) => {
                                    if q.color != me {
                                        out.push(Move {
                                            from,
                                            to: to as u8,
                                            promotion: None,
                                        });
                                    }
                                    break;
                                }
                            }
                            nf += df;
                            nr += dr;
                        }
                    }
                }
            }
        }
    }

    fn castling_moves(&self, out: &mut Vec<Move>, king_from: u8) {
        let me = self.turn;
        let enemy = me.opposite();
        let (home, ks, qs) = if me == Color::White {
            (4u8, CASTLE_WK, CASTLE_WQ) // e1
        } else {
            (60u8, CASTLE_BK, CASTLE_BQ) // e8
        };
        if king_from != home || self.in_check(me) {
            return;
        }
        let empty = |sq: u8| self.squares[sq as usize].is_none();
        let safe = |sq: u8| !self.is_attacked(sq, enemy);
        let rook_ok = |sq: u8| {
            self.squares[sq as usize]
                == Some(Piece {
                    color: me,
                    kind: Kind::Rook,
                })
        };
        if self.castling & ks != 0
            && rook_ok(home + 3)
            && empty(home + 1)
            && empty(home + 2)
            && safe(home + 1)
            && safe(home + 2)
        {
            out.push(Move {
                from: home,
                to: home + 2,
                promotion: None,
            });
        }
        if self.castling & qs != 0
            && rook_ok(home - 4)
            && empty(home - 1)
            && empty(home - 2)
            && empty(home - 3)
            && safe(home - 1)
            && safe(home - 2)
        {
            out.push(Move {
                from: home,
                to: home - 2,
                promotion: None,
            });
        }
    }

    /// Apply a (legal or pseudo-legal) move, returning the new board.
    pub fn make(&self, m: Move) -> Board {
        let mut b = *self;
        let piece = b.squares[m.from as usize].expect("move from empty square");
        let captured = b.squares[m.to as usize];
        let is_ep = piece.kind == Kind::Pawn
            && self.en_passant == Some(m.to)
            && captured.is_none()
            && m.from % 8 != m.to % 8;
        b.squares[m.from as usize] = None;
        if is_ep {
            let cap_sq = if piece.color == Color::White {
                m.to - 8
            } else {
                m.to + 8
            };
            b.squares[cap_sq as usize] = None;
        }
        b.squares[m.to as usize] = Some(Piece {
            color: piece.color,
            kind: m.promotion.unwrap_or(piece.kind),
        });
        // Castling rook hop.
        if piece.kind == Kind::King && (m.to as i32 - m.from as i32).abs() == 2 {
            let (rook_from, rook_to) = if m.to > m.from {
                (m.from + 3, m.from + 1)
            } else {
                (m.from - 4, m.from - 1)
            };
            b.squares[rook_to as usize] = b.squares[rook_from as usize];
            b.squares[rook_from as usize] = None;
        }
        // Update castling rights.
        if piece.kind == Kind::King {
            b.castling &= if piece.color == Color::White {
                !(CASTLE_WK | CASTLE_WQ)
            } else {
                !(CASTLE_BK | CASTLE_BQ)
            };
        }
        for (sq, bit) in [
            (7u8, CASTLE_WK),
            (0, CASTLE_WQ),
            (63, CASTLE_BK),
            (56, CASTLE_BQ),
        ] {
            if m.from == sq || m.to == sq {
                b.castling &= !bit;
            }
        }
        b.en_passant = if piece.kind == Kind::Pawn && (m.to as i32 - m.from as i32).abs() == 16 {
            Some((m.from + m.to) / 2)
        } else {
            None
        };
        b.halfmove = if piece.kind == Kind::Pawn || captured.is_some() || is_ep {
            0
        } else {
            self.halfmove + 1
        };
        if piece.color == Color::Black {
            b.fullmove = self.fullmove + 1;
        }
        b.turn = self.turn.opposite();
        b
    }

    pub fn is_capture(&self, m: Move) -> bool {
        self.squares[m.to as usize].is_some()
            || (self.en_passant == Some(m.to)
                && matches!(self.squares[m.from as usize], Some(p) if p.kind == Kind::Pawn)
                && m.from % 8 != m.to % 8)
    }

    pub fn insufficient_material(&self) -> bool {
        let mut minors: Vec<(Color, Kind, u8)> = Vec::new();
        for (sq, p) in self.squares.iter().enumerate() {
            if let Some(p) = p {
                match p.kind {
                    Kind::Pawn | Kind::Rook | Kind::Queen => return false,
                    Kind::Bishop | Kind::Knight => minors.push((p.color, p.kind, sq as u8)),
                    Kind::King => {}
                }
            }
        }
        match minors.len() {
            0 | 1 => true,
            // K+B vs K+B with bishops on the same colour is a dead draw.
            2 => {
                minors[0].1 == Kind::Bishop
                    && minors[1].1 == Kind::Bishop
                    && minors[0].0 != minors[1].0
                    && (minors[0].2 % 8 + minors[0].2 / 8) % 2
                        == (minors[1].2 % 8 + minors[1].2 / 8) % 2
            }
            _ => false,
        }
    }

    /// Position hash for repetition detection (FNV-1a over the state).
    pub fn hash(&self) -> u64 {
        let mut h: u64 = 0xcbf2_9ce4_8422_2325;
        let mut mix = |v: u64| {
            h ^= v;
            h = h.wrapping_mul(0x0000_0100_0000_01b3);
        };
        for (i, p) in self.squares.iter().enumerate() {
            if let Some(p) = p {
                mix((i as u64) << 8 | (p.kind as u64) << 1 | (p.color as u64));
            }
        }
        mix(self.turn as u64);
        mix(self.castling as u64);
        // En-passant only matters if a pawn can actually capture it.
        if let Some(ep) = self.en_passant {
            let dir: i32 = if self.turn == Color::White { -1 } else { 1 };
            let (f, r) = ((ep % 8) as i32, (ep / 8) as i32);
            let capturable = [-1i32, 1].iter().any(|df| {
                idx(f + df, r + dir).is_some_and(|s| {
                    self.squares[s]
                        == Some(Piece {
                            color: self.turn,
                            kind: Kind::Pawn,
                        })
                })
            });
            if capturable {
                mix(ep as u64 + 100);
            }
        }
        h
    }

    pub fn status(&self) -> GameStatus {
        let moves = self.legal_moves();
        if moves.is_empty() {
            if self.in_check(self.turn) {
                GameStatus::Checkmate(self.turn.opposite())
            } else {
                GameStatus::Stalemate
            }
        } else if self.halfmove >= 100 {
            GameStatus::DrawFiftyMove
        } else if self.insufficient_material() {
            GameStatus::DrawInsufficientMaterial
        } else {
            GameStatus::Ongoing
        }
    }

    /// Standard Algebraic Notation for a legal move.
    pub fn san(&self, m: Move) -> String {
        let piece = self.squares[m.from as usize].expect("san from empty");
        let mut s = String::new();
        if piece.kind == Kind::King && (m.to as i32 - m.from as i32).abs() == 2 {
            s.push_str(if m.to > m.from { "O-O" } else { "O-O-O" });
        } else if piece.kind == Kind::Pawn {
            if self.is_capture(m) {
                s.push((b'a' + m.from % 8) as char);
                s.push('x');
            }
            s.push_str(&square_name(m.to));
            if let Some(p) = m.promotion {
                s.push('=');
                s.push(p.letter());
            }
        } else {
            s.push(piece.kind.letter());
            // Disambiguation against other same-kind pieces that can also reach `to`.
            let others: Vec<Move> = self
                .legal_moves()
                .into_iter()
                .filter(|&o| {
                    o.to == m.to
                        && o.from != m.from
                        && matches!(self.squares[o.from as usize], Some(p) if p.kind == piece.kind)
                })
                .collect();
            if !others.is_empty() {
                let same_file = others.iter().any(|o| o.from % 8 == m.from % 8);
                let same_rank = others.iter().any(|o| o.from / 8 == m.from / 8);
                if !same_file {
                    s.push((b'a' + m.from % 8) as char);
                } else if !same_rank {
                    s.push((b'1' + m.from / 8) as char);
                } else {
                    s.push_str(&square_name(m.from));
                }
            }
            if self.is_capture(m) {
                s.push('x');
            }
            s.push_str(&square_name(m.to));
        }
        let next = self.make(m);
        if next.in_check(next.turn) {
            s.push(if next.legal_moves().is_empty() {
                '#'
            } else {
                '+'
            });
        }
        s
    }

    /// Parse SAN (also accepts UCI like `e2e4` / `e7e8q` and `0-0`).
    pub fn parse_san(&self, text: &str) -> Option<Move> {
        let cleaned: String = text
            .trim()
            .trim_end_matches(['+', '#', '!', '?'])
            .replace('0', "O");
        let moves = self.legal_moves();
        if let Some(m) = moves
            .iter()
            .find(|m| m.uci() == cleaned.to_ascii_lowercase())
        {
            return Some(*m);
        }
        moves
            .into_iter()
            .find(|&m| self.san(m).trim_end_matches(['+', '#']) == cleaned)
    }
}

fn idx(file: i32, rank: i32) -> Option<usize> {
    if (0..8).contains(&file) && (0..8).contains(&rank) {
        Some((rank * 8 + file) as usize)
    } else {
        None
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum GameStatus {
    Ongoing,
    Checkmate(Color),
    Stalemate,
    DrawFiftyMove,
    DrawInsufficientMaterial,
}

/// Count leaf nodes of the legal move tree — the standard movegen test.
pub fn perft(board: &Board, depth: u32) -> u64 {
    if depth == 0 {
        return 1;
    }
    let moves = board.legal_moves();
    if depth == 1 {
        return moves.len() as u64;
    }
    moves
        .iter()
        .map(|&m| perft(&board.make(m), depth - 1))
        .sum()
}

// Piece-square tables, written rank 8 -> rank 1 from White's perspective.
#[rustfmt::skip]
const PST_PAWN: [i32; 64] = [
     0,  0,  0,  0,  0,  0,  0,  0,
    50, 50, 50, 50, 50, 50, 50, 50,
    10, 10, 20, 30, 30, 20, 10, 10,
     5,  5, 10, 25, 25, 10,  5,  5,
     0,  0,  0, 20, 20,  0,  0,  0,
     5, -5,-10,  0,  0,-10, -5,  5,
     5, 10, 10,-20,-20, 10, 10,  5,
     0,  0,  0,  0,  0,  0,  0,  0,
];
#[rustfmt::skip]
const PST_KNIGHT: [i32; 64] = [
   -50,-40,-30,-30,-30,-30,-40,-50,
   -40,-20,  0,  0,  0,  0,-20,-40,
   -30,  0, 10, 15, 15, 10,  0,-30,
   -30,  5, 15, 20, 20, 15,  5,-30,
   -30,  0, 15, 20, 20, 15,  0,-30,
   -30,  5, 10, 15, 15, 10,  5,-30,
   -40,-20,  0,  5,  5,  0,-20,-40,
   -50,-40,-30,-30,-30,-30,-40,-50,
];
#[rustfmt::skip]
const PST_BISHOP: [i32; 64] = [
   -20,-10,-10,-10,-10,-10,-10,-20,
   -10,  0,  0,  0,  0,  0,  0,-10,
   -10,  0,  5, 10, 10,  5,  0,-10,
   -10,  5,  5, 10, 10,  5,  5,-10,
   -10,  0, 10, 10, 10, 10,  0,-10,
   -10, 10, 10, 10, 10, 10, 10,-10,
   -10,  5,  0,  0,  0,  0,  5,-10,
   -20,-10,-10,-10,-10,-10,-10,-20,
];
#[rustfmt::skip]
const PST_ROOK: [i32; 64] = [
     0,  0,  0,  0,  0,  0,  0,  0,
     5, 10, 10, 10, 10, 10, 10,  5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
    -5,  0,  0,  0,  0,  0,  0, -5,
     0,  0,  0,  5,  5,  0,  0,  0,
];
#[rustfmt::skip]
const PST_QUEEN: [i32; 64] = [
   -20,-10,-10, -5, -5,-10,-10,-20,
   -10,  0,  0,  0,  0,  0,  0,-10,
   -10,  0,  5,  5,  5,  5,  0,-10,
    -5,  0,  5,  5,  5,  5,  0, -5,
     0,  0,  5,  5,  5,  5,  0, -5,
   -10,  5,  5,  5,  5,  5,  0,-10,
   -10,  0,  5,  0,  0,  0,  0,-10,
   -20,-10,-10, -5, -5,-10,-10,-20,
];
#[rustfmt::skip]
const PST_KING_MG: [i32; 64] = [
   -30,-40,-40,-50,-50,-40,-40,-30,
   -30,-40,-40,-50,-50,-40,-40,-30,
   -30,-40,-40,-50,-50,-40,-40,-30,
   -30,-40,-40,-50,-50,-40,-40,-30,
   -20,-30,-30,-40,-40,-30,-30,-20,
   -10,-20,-20,-20,-20,-20,-20,-10,
    20, 20,  0,  0,  0,  0, 20, 20,
    20, 30, 10,  0,  0, 10, 30, 20,
];
#[rustfmt::skip]
const PST_KING_EG: [i32; 64] = [
   -50,-40,-30,-20,-20,-30,-40,-50,
   -30,-20,-10,  0,  0,-10,-20,-30,
   -30,-10, 20, 30, 30, 20,-10,-30,
   -30,-10, 30, 40, 40, 30,-10,-30,
   -30,-10, 30, 40, 40, 30,-10,-30,
   -30,-10, 20, 30, 30, 20,-10,-30,
   -30,-30,  0,  0,  0,  0,-30,-30,
   -50,-30,-30,-30,-30,-30,-30,-50,
];

fn pst(kind: Kind, sq: u8, color: Color, endgame: bool) -> i32 {
    let table = match kind {
        Kind::Pawn => &PST_PAWN,
        Kind::Knight => &PST_KNIGHT,
        Kind::Bishop => &PST_BISHOP,
        Kind::Rook => &PST_ROOK,
        Kind::Queen => &PST_QUEEN,
        Kind::King => {
            if endgame {
                &PST_KING_EG
            } else {
                &PST_KING_MG
            }
        }
    };
    let (f, r) = (sq % 8, sq / 8);
    // Tables are written from rank 8 down; mirror vertically for Black.
    let idx = if color == Color::White {
        ((7 - r) * 8 + f) as usize
    } else {
        (r * 8 + f) as usize
    };
    table[idx]
}

/// Static evaluation in centipawns, from White's perspective.
pub fn evaluate(board: &Board) -> i32 {
    let mut score = 0i32;
    let mut phase_material = 0i32; // non-pawn material, for endgame detection
    let (mut bishops_w, mut bishops_b) = (0, 0);
    let mut pawns: [Vec<u8>; 2] = [Vec::new(), Vec::new()];
    for (sq, p) in board.squares.iter().enumerate() {
        let Some(p) = p else { continue };
        let sq = sq as u8;
        if p.kind != Kind::Pawn && p.kind != Kind::King {
            phase_material += p.kind.value();
        }
        match p.kind {
            Kind::Bishop => {
                if p.color == Color::White {
                    bishops_w += 1;
                } else {
                    bishops_b += 1;
                }
            }
            Kind::Pawn => pawns[p.color as usize].push(sq),
            _ => {}
        }
    }
    let endgame = phase_material <= 2600;
    for (sq, p) in board.squares.iter().enumerate() {
        let Some(p) = p else { continue };
        score += p.color.sign() * (p.kind.value() + pst(p.kind, sq as u8, p.color, endgame));
    }
    if bishops_w >= 2 {
        score += 30;
    }
    if bishops_b >= 2 {
        score -= 30;
    }
    // Doubled and passed pawns.
    for color in [Color::White, Color::Black] {
        let mine = &pawns[color as usize];
        let theirs = &pawns[color.opposite() as usize];
        for &sq in mine {
            let (f, r) = ((sq % 8) as i32, (sq / 8) as i32);
            if mine.iter().any(|&o| o != sq && o % 8 == sq % 8) {
                score -= color.sign() * 12;
            }
            let passed = !theirs.iter().any(|&o| {
                let (of, or) = ((o % 8) as i32, (o / 8) as i32);
                (of - f).abs() <= 1
                    && if color == Color::White {
                        or > r
                    } else {
                        or < r
                    }
            });
            if passed {
                let advance = if color == Color::White { r - 1 } else { 6 - r };
                score += color.sign() * [0, 5, 10, 20, 35, 60, 100][advance.clamp(0, 6) as usize];
            }
        }
    }
    score
}

#[derive(Clone, Debug)]
pub struct SearchLimits {
    pub max_depth: u32,
    pub movetime: Option<Duration>,
    pub max_nodes: Option<u64>,
    /// Pick randomly among root moves within this many centipawns of best
    /// (used for weaker skill levels). 0 = always best.
    pub random_window_cp: i32,
    pub seed: u64,
}

impl Default for SearchLimits {
    fn default() -> Self {
        SearchLimits {
            max_depth: 64,
            movetime: Some(Duration::from_millis(1000)),
            max_nodes: None,
            random_window_cp: 0,
            seed: 0x9e37_79b9_7f4a_7c15,
        }
    }
}

#[derive(Clone, Debug)]
pub struct SearchResult {
    pub best_move: Option<Move>,
    /// Centipawns from the side-to-move perspective; mate scores near ±MATE_SCORE.
    pub score_cp: i32,
    pub depth: u32,
    pub nodes: u64,
    pub pv: Vec<Move>,
}

impl SearchResult {
    /// Mate in N moves (positive: side to move mates), if the score is a mate.
    pub fn mate_in(&self) -> Option<i32> {
        if self.score_cp.abs() > MATE_SCORE - 1000 {
            let plies = MATE_SCORE - self.score_cp.abs();
            let moves = (plies + 1) / 2;
            Some(if self.score_cp > 0 { moves } else { -moves })
        } else {
            None
        }
    }
}

struct Searcher {
    deadline: Option<Instant>,
    max_nodes: Option<u64>,
    stop: Option<Arc<AtomicBool>>,
    nodes: u64,
    aborted: bool,
    killers: [[Option<Move>; 2]; 128],
    history_hashes: Vec<u64>,
}

impl Searcher {
    fn should_stop(&mut self) -> bool {
        if self.aborted {
            return true;
        }
        if self.nodes & 2047 == 0 {
            if let Some(d) = self.deadline {
                if Instant::now() >= d {
                    self.aborted = true;
                }
            }
            if let Some(s) = &self.stop {
                if s.load(Ordering::Relaxed) {
                    self.aborted = true;
                }
            }
        }
        if let Some(max) = self.max_nodes {
            if self.nodes >= max {
                self.aborted = true;
            }
        }
        self.aborted
    }

    fn order(&self, board: &Board, moves: &mut [Move], ply: usize, pv_move: Option<Move>) {
        let score = |m: &Move| -> i32 {
            let mut s = 0;
            if Some(*m) == pv_move {
                s += 10_000_000;
            }
            if let Some(victim) = board.squares[m.to as usize] {
                let attacker = board.squares[m.from as usize]
                    .map(|p| p.kind.value())
                    .unwrap_or(0);
                s += 1_000_000 + victim.kind.value() * 10 - attacker / 10;
            } else if board.is_capture(*m) {
                s += 1_000_000 + 1000; // en passant
            }
            if let Some(p) = m.promotion {
                s += 900_000 + p.value();
            }
            if ply < 128 {
                if self.killers[ply][0] == Some(*m) {
                    s += 500_000;
                } else if self.killers[ply][1] == Some(*m) {
                    s += 400_000;
                }
            }
            s
        };
        moves.sort_by_key(|m| -score(m));
    }

    fn qsearch(&mut self, board: &Board, mut alpha: i32, beta: i32, ply: usize) -> i32 {
        self.nodes += 1;
        if self.should_stop() {
            return alpha;
        }
        let in_check = board.in_check(board.turn);
        let stand_pat = board.turn.sign() * evaluate(board);
        if ply >= 100 {
            return stand_pat;
        }
        if !in_check {
            if stand_pat >= beta {
                return beta;
            }
            if stand_pat > alpha {
                alpha = stand_pat;
            }
        }
        let mut moves: Vec<Move> = board
            .legal_moves()
            .into_iter()
            .filter(|&m| in_check || board.is_capture(m) || m.promotion.is_some())
            .collect();
        if moves.is_empty() {
            // Checkmate inside quiescence, or quiet position: stand pat.
            return if in_check {
                -MATE_SCORE + ply as i32
            } else {
                alpha
            };
        }
        self.order(board, &mut moves, ply, None);
        for m in moves {
            let score = -self.qsearch(&board.make(m), -beta, -alpha, ply + 1);
            if self.aborted {
                return alpha;
            }
            if score >= beta {
                return beta;
            }
            if score > alpha {
                alpha = score;
            }
        }
        alpha
    }

    fn negamax(
        &mut self,
        board: &Board,
        depth: u32,
        mut alpha: i32,
        beta: i32,
        ply: usize,
    ) -> (i32, Vec<Move>) {
        self.nodes += 1;
        if self.should_stop() {
            return (alpha, Vec::new());
        }
        if ply > 0 {
            if board.halfmove >= 100 || board.insufficient_material() {
                return (0, Vec::new());
            }
            // Repetition within the search path / game history counts as draw.
            let h = board.hash();
            if self.history_hashes.iter().filter(|&&x| x == h).count() >= 1 {
                return (0, Vec::new());
            }
        }
        if depth == 0 {
            return (self.qsearch(board, alpha, beta, ply), Vec::new());
        }
        let mut moves = board.legal_moves();
        if moves.is_empty() {
            return if board.in_check(board.turn) {
                (-MATE_SCORE + ply as i32, Vec::new())
            } else {
                (0, Vec::new())
            };
        }
        self.order(board, &mut moves, ply, None);
        let mut best_pv = Vec::new();
        self.history_hashes.push(board.hash());
        for m in moves {
            let (score, pv) = self.negamax(&board.make(m), depth - 1, -beta, -alpha, ply + 1);
            let score = -score;
            if self.aborted {
                self.history_hashes.pop();
                return (alpha, Vec::new());
            }
            if score >= beta {
                if !board.is_capture(m) && ply < 128 && self.killers[ply][0] != Some(m) {
                    self.killers[ply][1] = self.killers[ply][0];
                    self.killers[ply][0] = Some(m);
                }
                self.history_hashes.pop();
                return (beta, Vec::new());
            }
            if score > alpha {
                alpha = score;
                best_pv = std::iter::once(m).chain(pv).collect();
            }
        }
        self.history_hashes.pop();
        (alpha, best_pv)
    }
}

/// Search with iterative deepening. `history` holds hashes of earlier game
/// positions (excluding the current one) for repetition avoidance.
/// `on_info` is called after each completed depth (for UCI `info` lines).
pub fn search(
    board: &Board,
    limits: &SearchLimits,
    history: &[u64],
    stop: Option<Arc<AtomicBool>>,
    on_info: &mut dyn FnMut(&SearchResult),
) -> SearchResult {
    let legal = board.legal_moves();
    if legal.is_empty() {
        return SearchResult {
            best_move: None,
            score_cp: if board.in_check(board.turn) {
                -MATE_SCORE
            } else {
                0
            },
            depth: 0,
            nodes: 0,
            pv: Vec::new(),
        };
    }
    if board.halfmove >= 100 || board.insufficient_material() {
        return SearchResult {
            best_move: Some(legal[0]),
            score_cp: 0,
            depth: 0,
            nodes: 0,
            pv: vec![legal[0]],
        };
    }
    let mut searcher = Searcher {
        deadline: limits.movetime.map(|d| Instant::now() + d),
        max_nodes: limits.max_nodes,
        stop,
        nodes: 0,
        aborted: false,
        killers: [[None; 2]; 128],
        history_hashes: history.to_vec(),
    };
    let mut ordered = legal.clone();
    searcher.order(board, &mut ordered, 0, None);
    let mut result = SearchResult {
        best_move: Some(ordered[0]),
        score_cp: board.turn.sign() * evaluate(board),
        depth: 0,
        nodes: 0,
        pv: vec![ordered[0]],
    };
    let mut root_scores: Vec<(Move, i32)> = Vec::new();
    for depth in 1..=limits.max_depth.max(1) {
        // Root: score every move so weaker levels can pick within a window.
        let mut moves = legal.clone();
        searcher.order(board, &mut moves, 0, result.best_move);
        let mut alpha = -INF;
        let mut best: Option<(Move, i32, Vec<Move>)> = None;
        let mut scores: Vec<(Move, i32)> = Vec::new();
        searcher.history_hashes.push(board.hash());
        for m in moves {
            // Full window when a weaker level may pick a non-best move, so
            // every root score is exact; otherwise use the alpha window.
            let beta = if limits.random_window_cp > 0 {
                INF
            } else {
                -alpha.max(-INF + 1)
            };
            let (score, pv) = searcher.negamax(&board.make(m), depth - 1, -INF, beta, 1);
            let score = -score;
            if searcher.aborted {
                break;
            }
            scores.push((m, score));
            if best.as_ref().is_none_or(|(_, bs, _)| score > *bs) {
                best = Some((m, score, std::iter::once(m).chain(pv).collect()));
            }
            if score > alpha {
                alpha = score;
            }
        }
        searcher.history_hashes.pop();
        if searcher.aborted {
            break;
        }
        if let Some((m, score, pv)) = best {
            result = SearchResult {
                best_move: Some(m),
                score_cp: score,
                depth,
                nodes: searcher.nodes,
                pv,
            };
            root_scores = scores;
            on_info(&result);
            if score.abs() > MATE_SCORE - 1000 {
                break; // forced mate found; deeper search changes nothing
            }
        }
        if let Some(d) = searcher.deadline {
            // Don't start a depth we almost certainly cannot finish.
            let remaining = d.saturating_duration_since(Instant::now());
            if remaining < limits.movetime.unwrap_or_default() / 4 {
                break;
            }
        }
    }
    result.nodes = searcher.nodes;
    if limits.random_window_cp > 0 && root_scores.len() > 1 {
        let best_score = result.score_cp;
        let candidates: Vec<Move> = root_scores
            .iter()
            .filter(|(_, s)| {
                *s >= best_score - limits.random_window_cp && best_score.abs() < MATE_SCORE - 1000
            })
            .map(|(m, _)| *m)
            .collect();
        if candidates.len() > 1 {
            // Deterministic xorshift pick from the caller's seed.
            let mut x = limits.seed ^ searcher.nodes.wrapping_mul(0x2545_f491_4f6c_dd1d);
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            let pick = candidates[(x as usize) % candidates.len()];
            if let Some((_, s)) = root_scores.iter().find(|(m, _)| *m == pick) {
                result.score_cp = *s;
            }
            result.best_move = Some(pick);
            result.pv = vec![pick];
        }
    }
    result
}
