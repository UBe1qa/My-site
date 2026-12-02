import { Chess } from 'chess.js';
import type { CapturedState, MoveNode, MoveTree, PieceType, PlyNode } from '../types/chess';

let varCounter = 0;

function nextVariationId(parentId: string, uci: string): string {
  varCounter += 1;
  return `v-${parentId}-${uci}-${varCounter}`;
}

export function mainlineIdForPly(ply: number): string {
  return `m-${ply}`;
}

export function buildTreeFromPlies(plies: PlyNode[]): MoveTree {
  const nodes: Record<string, MoveNode> = {};
  const mainlineIds: string[] = [];

  for (let i = 0; i < plies.length; i++) {
    const p = plies[i];
    const id = mainlineIdForPly(p.ply);
    const parentId = i === 0 ? null : mainlineIdForPly(plies[i - 1].ply);
    const san = p.san ?? '';
    const isCapture = p.isCapture ?? san.includes('x');
    const isCastle = p.isCastle ?? (san.startsWith('O-O') || san.startsWith('0-0'));

    nodes[id] = {
      ...p,
      id,
      parentId,
      children: [],
      isMainline: true,
      source: 'game',
      isCapture,
      isCastle,
    };

    if (parentId && nodes[parentId]) {
      nodes[parentId].children.push(id);
    }
    mainlineIds.push(id);
  }

  return {
    rootId: mainlineIds[0] ?? 'm-0',
    nodes,
    mainlineIds,
  };
}

/**
 * Play a UCI move on parentId. If an identical child already exists, return it;
 * otherwise create a new variation child node and attach it to parentId.
 */
export function addOrGetChildMove(
  tree: MoveTree,
  parentId: string,
  uci: string,
  source: 'user' | 'engine' = 'user'
): { tree: MoveTree; nodeId: string; created: boolean } | null {
  const parent = tree.nodes[parentId];
  if (!parent || uci.length < 4) return null;

  const cleanUci = uci.toLowerCase();
  for (const childId of parent.children) {
    const child = tree.nodes[childId];
    if (child?.uci?.toLowerCase() === cleanUci) {
      return { tree, nodeId: childId, created: false };
    }
  }

  const chess = new Chess(parent.fen);
  let mv;
  try {
    mv = chess.move({
      from: cleanUci.slice(0, 2),
      to: cleanUci.slice(2, 4),
      promotion: cleanUci.length >= 5 ? cleanUci[4] : undefined,
    });
  } catch {
    return null;
  }
  if (!mv) return null;

  const nextPly = parent.ply + 1;
  const fullUci = `${mv.from}${mv.to}${mv.promotion ?? ''}`;
  const newId = nextVariationId(parentId, fullUci);

  const newNode: MoveNode = {
    id: newId,
    parentId,
    ply: nextPly,
    fen: chess.fen(),
    san: mv.san,
    uci: fullUci,
    from: mv.from,
    to: mv.to,
    color: mv.color,
    moveNumber: Math.ceil(nextPly / 2),
    clock: null,
    inCheck: chess.inCheck(),
    isCheckmate: chess.isCheckmate(),
    isDraw: chess.isDraw(),
    isCapture: Boolean(mv.captured),
    isCastle: mv.flags.includes('k') || mv.flags.includes('q'),
    children: [],
    isMainline: false,
    source,
  };

  const nextNodes: Record<string, MoveNode> = {
    ...tree.nodes,
    [parentId]: {
      ...parent,
      children: [...parent.children, newId],
    },
    [newId]: newNode,
  };

  return {
    tree: { ...tree, nodes: nextNodes },
    nodeId: newId,
    created: true,
  };
}

/**
 * Append a sequence of UCI moves (e.g. an engine PV line) starting from startParentId.
 */
export function addLineToTree(
  tree: MoveTree,
  startParentId: string,
  uciMoves: string[],
  source: 'engine' | 'user' = 'engine'
): { tree: MoveTree; firstNodeId: string | null; lastNodeId: string | null } {
  let currentTree = tree;
  let parentId = startParentId;
  let firstNodeId: string | null = null;
  let lastNodeId: string | null = null;

  for (const uci of uciMoves) {
    const res = addOrGetChildMove(currentTree, parentId, uci, source);
    if (!res) break;
    currentTree = res.tree;
    if (!firstNodeId) firstNodeId = res.nodeId;
    lastNodeId = res.nodeId;
    parentId = res.nodeId;
  }

  return { tree: currentTree, firstNodeId, lastNodeId };
}

/**
 * Delete a non-mainline node and all its descendants.
 */
export function deleteVariationBranch(
  tree: MoveTree,
  targetId: string
): { tree: MoveTree; fallbackNodeId: string } {
  const target = tree.nodes[targetId];
  if (!target || target.isMainline || !target.parentId) {
    return { tree, fallbackNodeId: targetId };
  }

  const toDelete = new Set<string>();
  const stack = [targetId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (toDelete.has(id)) continue;
    toDelete.add(id);
    const n = tree.nodes[id];
    if (n) {
      for (const c of n.children) stack.push(c);
    }
  }

  const nextNodes: Record<string, MoveNode> = {};
  for (const [id, node] of Object.entries(tree.nodes)) {
    if (toDelete.has(id)) continue;
    if (id === target.parentId) {
      nextNodes[id] = {
        ...node,
        children: node.children.filter((c) => !toDelete.has(c)),
      };
    } else {
      nextNodes[id] = node;
    }
  }

  return {
    tree: { ...tree, nodes: nextNodes },
    fallbackNodeId: target.parentId,
  };
}

export function getPrevNodeId(tree: MoveTree, nodeId: string): string | null {
  return tree.nodes[nodeId]?.parentId ?? null;
}

export function getNextNodeId(tree: MoveTree, nodeId: string): string | null {
  const node = tree.nodes[nodeId];
  if (!node || node.children.length === 0) return null;
  if (node.isMainline) {
    const mlChild = node.children.find((cid) => tree.nodes[cid]?.isMainline);
    if (mlChild) return mlChild;
  }
  return node.children[0] ?? null;
}

export function getFirstVariationLine(tree: MoveTree, startNodeId: string): MoveNode[] {
  const line: MoveNode[] = [];
  let cur: MoveNode | undefined = tree.nodes[startNodeId];
  const guard = new Set<string>();
  while (cur && !guard.has(cur.id)) {
    guard.add(cur.id);
    line.push(cur);
    const nextId: string | undefined = cur.children[0];
    cur = nextId ? tree.nodes[nextId] : undefined;
  }
  return line;
}

export function getAncestorsSet(tree: MoveTree, nodeId: string): Set<string> {
  const set = new Set<string>();
  let cur: MoveNode | undefined = tree.nodes[nodeId];
  while (cur) {
    set.add(cur.id);
    cur = cur.parentId ? tree.nodes[cur.parentId] : undefined;
  }
  return set;
}

const START_COUNTS: Record<Exclude<PieceType, 'k'>, number> = {
  q: 1,
  r: 2,
  b: 2,
  n: 2,
  p: 8,
};

const PIECE_VALUES: Record<Exclude<PieceType, 'k'>, number> = {
  q: 9,
  r: 5,
  b: 3,
  n: 3,
  p: 1,
};

const DISPLAY_ORDER: Array<Exclude<PieceType, 'k'>> = ['q', 'r', 'b', 'n', 'p'];

/**
 * Compute captured pieces and material difference from a FEN string.
 */
export function computeCapturedMaterial(fen: string): CapturedState {
  const boardPart = fen.split(' ')[0] ?? '';
  const whiteOnBoard: Record<Exclude<PieceType, 'k'>, number> = { q: 0, r: 0, b: 0, n: 0, p: 0 };
  const blackOnBoard: Record<Exclude<PieceType, 'k'>, number> = { q: 0, r: 0, b: 0, n: 0, p: 0 };

  for (const ch of boardPart) {
    if (ch === '/' || (ch >= '1' && ch <= '8')) continue;
    const lower = ch.toLowerCase();
    if (lower === 'k' || !(lower in START_COUNTS)) continue;
    const key = lower as Exclude<PieceType, 'k'>;
    if (ch === lower) {
      blackOnBoard[key] += 1;
    } else {
      whiteOnBoard[key] += 1;
    }
  }

  const whiteCaptured: PieceType[] = [];
  const blackCaptured: PieceType[] = [];
  let whiteMat = 0;
  let blackMat = 0;

  for (const p of DISPLAY_ORDER) {
    whiteMat += whiteOnBoard[p] * PIECE_VALUES[p];
    blackMat += blackOnBoard[p] * PIECE_VALUES[p];

    const missingBlack = Math.max(0, START_COUNTS[p] - blackOnBoard[p]);
    for (let i = 0; i < missingBlack; i++) whiteCaptured.push(p);

    const missingWhite = Math.max(0, START_COUNTS[p] - whiteOnBoard[p]);
    for (let i = 0; i < missingWhite; i++) blackCaptured.push(p);
  }

  return {
    whiteCaptured,
    blackCaptured,
    diff: whiteMat - blackMat,
  };
}
