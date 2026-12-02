import { describe, expect, it } from 'vitest';
import {
  classifyMove,
  computeGameSummary,
  formatScore,
  normalizeScoreToWhite,
  scoreToWhiteWinPct,
  uciListToSan,
  winLossToAccuracy,
} from '../eval';
import { formatClock, parsePgnToGame, SAMPLE_OPERA_PGN } from '../pgn';
import { buildShareUrl, compactPgnForShare, parseShareUrl } from '../share';
import { decodeSettings, addRecentUser } from '../settings';
import { parseUciInfoLine } from '../stockfish';
import {
  addLineToTree,
  addOrGetChildMove,
  buildTreeFromPlies,
  computeCapturedMaterial,
  deleteVariationBranch,
  getFirstVariationLine,
  getNextNodeId,
  getPrevNodeId,
} from '../tree';
import { buildTacticalExplanation } from '../explain';

describe('eval math and move classification', () => {
  it('converts centipawns and mates to White win percentage', () => {
    expect(scoreToWhiteWinPct({ cp: 0, mate: null })).toBeCloseTo(50, 2);
    expect(scoreToWhiteWinPct({ cp: 300, mate: null })).toBeGreaterThan(70);
    expect(scoreToWhiteWinPct({ cp: -300, mate: null })).toBeLessThan(30);
    expect(scoreToWhiteWinPct({ cp: null, mate: 3 })).toBe(100);
    expect(scoreToWhiteWinPct({ cp: null, mate: -2 })).toBe(0);
  });

  it('formats centipawn and mate scores cleanly', () => {
    expect(formatScore({ cp: 0, mate: null })).toBe('0.0');
    expect(formatScore({ cp: 145, mate: null })).toBe('+1.5');
    expect(formatScore({ cp: -230, mate: null })).toBe('-2.3');
    expect(formatScore({ cp: null, mate: 4 })).toBe('M4');
    expect(formatScore({ cp: null, mate: -1 })).toBe('-M1');
  });

  it('classifies top move as best and massive drop as blunder', () => {
    const evalBefore = {
      depth: 14,
      score: { cp: 120, mate: null },
      bestMove: 'e2e4',
      bestMoveSan: 'e4',
      pv: ['e2e4'],
      pvSan: ['e4'],
    };
    const bestRes = classifyMove({
      ply: 12,
      moverColor: 'w',
      playedUci: 'e2e4',
      evalBefore,
      evalAfter: evalBefore,
      isCheckmateAfter: false,
    });
    expect(bestRes.classification).toBe('best');
    expect(bestRes.winLoss).toBe(0);

    const blunderRes = classifyMove({
      ply: 12,
      moverColor: 'w',
      playedUci: 'a2a3',
      evalBefore,
      evalAfter: {
        ...evalBefore,
        score: { cp: -450, mate: null },
      },
      isCheckmateAfter: false,
    });
    expect(blunderRes.classification).toBe('blunder');
    expect(blunderRes.winLoss).toBeGreaterThan(22);
    expect(winLossToAccuracy(blunderRes.winLoss)).toBeLessThan(35);
  });

  it('normalizes black-to-move engine score to white perspective', () => {
    expect(normalizeScoreToWhite({ cp: 150, mate: null }, 'b')).toEqual({
      cp: -150,
      mate: null,
    });
    expect(normalizeScoreToWhite({ cp: null, mate: 2 }, 'b')).toEqual({
      cp: null,
      mate: -2,
    });
  });

  it('parses UCI info lines accurately', () => {
    const line =
      'info depth 14 seldepth 21 multipv 1 score cp 85 nodes 12000 pv e7e5 g1f3 b8c6';
    const parsed = parseUciInfoLine(line, 'b');
    expect(parsed).not.toBeNull();
    expect(parsed?.depth).toBe(14);
    expect(parsed?.score).toEqual({ cp: -85, mate: null });
    expect(parsed?.pv).toEqual(['e7e5', 'g1f3', 'b8c6']);
  });

  it('converts UCI sequence to SAN', () => {
    const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    expect(uciListToSan(startFen, ['e2e4', 'e7e5', 'g1f3'])).toEqual(['e4', 'e5', 'Nf3']);
  });
});

describe('PGN parser', () => {
  it('parses the Opera Game with all plies and checkmate flag', () => {
    const game = parsePgnToGame(SAMPLE_OPERA_PGN, { source: 'sample' });
    expect(game.white).toBe('Paul Morphy');
    expect(game.result).toBe('1-0');
    expect(game.plies.length).toBe(34); // ply 0 + 33 half-moves
    expect(game.plies[33].san).toBe('Rd8#');
    expect(game.plies[33].isCheckmate).toBe(true);

    const summary = computeGameSummary(game.plies, {});
    expect(summary.totalPlies).toBe(33);
    expect(summary.analyzedPlies).toBe(0);
  });

  it('formats Chess.com clock annotations', () => {
    expect(formatClock('0:04:58.2')).toBe('4:58');
    expect(formatClock('0:00:08.4')).toBe('0:08.4');
    expect(formatClock('1:05:03')).toBe('1:05:03');
  });
});

describe('share links and settings', () => {
  it('encodes and decodes user + game share URLs', () => {
    const url = buildShareUrl('https://movelens.example/', {
      user: 'Hikaru',
      gameId: '123456789',
    });
    expect(url).toBe('https://movelens.example/?user=Hikaru&game=123456789');
    expect(parseShareUrl(url!)).toEqual({ user: 'Hikaru', gameId: '123456789', pgn: undefined });
  });

  it('encodes and decodes compact PGN share URLs', () => {
    const url = buildShareUrl('https://movelens.example/', { pgn: SAMPLE_OPERA_PGN });
    expect(url).not.toBeNull();
    const parsed = parseShareUrl(url!);
    expect(parsed.pgn).toContain('Paul Morphy');
    expect(parsed.pgn).toContain('17. Rd8#');
  });

  it('strips bulky clock comments when compacting PGN', () => {
    const pgnWithClk = '[White "A"]\n[Black "B"]\n\n1. e4 {[%clk 0:09:59]} e5 {[%clk 0:09:58]}';
    const compact = compactPgnForShare(pgnWithClk);
    expect(compact).not.toContain('%clk');
    expect(compact).toContain('1. e4 e5');
  });

  it('safely decodes partial or corrupted settings without crashing', () => {
    const decoded = decodeSettings({
      locale: 'invalid',
      analysisDepth: 999,
      boardTheme: 'slate',
      liveMaxTimeSec: 10,
      multiPv: 5,
    });
    expect(decoded.locale).toBe('ko');
    expect(decoded.analysisDepth).toBe(20);
    expect(decoded.boardTheme).toBe('slate');
    expect(decoded.liveMaxTimeSec).toBe(10);
    expect(decoded.multiPv).toBe(5);
    expect(decoded.soundEnabled).toBe(true);
    expect(addRecentUser(['Alice', 'Bob'], 'alice')).toEqual(['alice', 'Bob']);
  });
});

describe('variation tree and captured material', () => {
  it('branches a user variation from mid-game and navigates inside it', () => {
    const game = parsePgnToGame(SAMPLE_OPERA_PGN, { source: 'sample' });
    let tree = buildTreeFromPlies(game.plies);
    const parentId = tree.mainlineIds[4]; // after 2... d6

    const added = addOrGetChildMove(tree, parentId, 'f1c4', 'user');
    expect(added).not.toBeNull();
    expect(added?.created).toBe(true);
    tree = added!.tree;

    const childNode = tree.nodes[added!.nodeId];
    expect(childNode.san).toBe('Bc4');
    expect(childNode.isMainline).toBe(false);
    expect(getPrevNodeId(tree, childNode.id)).toBe(parentId);

    // Continue inside variation
    const follow = addLineToTree(tree, childNode.id, ['b8c6', 'e1g1'], 'engine');
    tree = follow.tree;
    expect(follow.firstNodeId).not.toBeNull();
    expect(getNextNodeId(tree, childNode.id)).toBe(follow.firstNodeId);

    const line = getFirstVariationLine(tree, childNode.id);
    expect(line.map((n) => n.san)).toEqual(['Bc4', 'Nc6', 'O-O']);

    // Delete variation cleanly
    const removed = deleteVariationBranch(tree, childNode.id);
    expect(removed.fallbackNodeId).toBe(parentId);
    expect(removed.tree.nodes[childNode.id]).toBeUndefined();
  });

  it('computes captured pieces and material diff accurately', () => {
    // White is up a Queen (black queen missing from standard board)
    const fen = 'rnb1kbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const mat = computeCapturedMaterial(fen);
    expect(mat.whiteCaptured).toEqual(['q']);
    expect(mat.blackCaptured).toEqual([]);
    expect(mat.diff).toBe(9);
  });

  it('explains blunder that hangs a queen concretely in Korean', () => {
    // Position from user screenshot: after 5. Bg5, Black plays 5... Ne4?? allowing 6. Bxd8
    const game = parsePgnToGame('1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. cxd5 exd5 5. Bg5 c5');
    let tree = buildTreeFromPlies(game.plies);
    const beforeId = tree.mainlineIds[9]; // after 5. Bg5
    const beforeNode = tree.nodes[beforeId];
    const added = addOrGetChildMove(tree, beforeId, 'f6e4', 'user')!;
    const blunderNode = added.tree.nodes[added.nodeId];

    const evalBefore = {
      depth: 12,
      score: { cp: 40, mate: null },
      bestMove: 'c7c6',
      bestMoveSan: 'c6',
      pv: ['c7c6'],
      pvSan: ['c6'],
    };
    const evalAfter = {
      depth: 12,
      score: { cp: 880, mate: null },
      bestMove: 'g5d8',
      bestMoveSan: 'Bxd8',
      pv: ['g5d8'],
      pvSan: ['Bxd8'],
    };
    const analysis = classifyMove({
      ply: blunderNode.ply,
      moverColor: 'b',
      playedUci: blunderNode.uci!,
      evalBefore,
      evalAfter,
      isCheckmateAfter: false,
    });
    const explanation = buildTacticalExplanation({
      locale: 'ko',
      node: blunderNode,
      parentFen: beforeNode.fen,
      analysis,
    });
    expect(analysis.classification).toBe('blunder');
    expect(explanation).toContain('Bxd8');
    expect(explanation).toContain('퀸');
  });
});

import { estimateRatingFromAccuracy, gameAccuracy, isSacrifice } from '../eval';

describe('new review summary helpers', () => {
  it('one blunder pulls game accuracy well below the plain average', () => {
    const accs = [100, 100, 95, 98, 100, 92, 100, 5, 100, 100];
    const plain = accs.reduce((a, b) => a + b, 0) / accs.length;
    expect(gameAccuracy(accs, accs.map(() => 1))).toBeLessThan(plain - 15);
    expect(gameAccuracy([100, 100, 100], [1, 1, 1])).toBeGreaterThan(95);
  });

  it('maps accuracy to a rough game level and skips very short games', () => {
    expect(estimateRatingFromAccuracy(91, 20)).toBe(1800);
    expect(estimateRatingFromAccuracy(60, 20)).toBeLessThan(estimateRatingFromAccuracy(80, 20)!);
    expect(estimateRatingFromAccuracy(90, 3)).toBeNull();
  });

  it('detects a real piece sacrifice but not a safe or winning capture', () => {
    // Bxf7+ in the Italian: bishop takes a pawn defended by the king
    const italian = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 2 3';
    expect(isSacrifice(italian, 'c4f7')).toBe(true);
    // Nc3 from the start: nothing can take it
    expect(isSacrifice('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'b1c3')).toBe(false);
  });
});
