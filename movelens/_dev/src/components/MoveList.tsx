import React, { useEffect, useRef } from 'react';
import { GitBranch, X } from 'lucide-react';
import type { Locale, MoveAnalysis, MoveNode, MoveTree } from '../types/chess';
import { getFirstVariationLine } from '../lib/tree';
import { t } from '../i18n';
import { SanText } from './MiniPieceIcon';
import { MoveBadge } from './MoveBadge';

interface MoveListProps {
  locale: Locale;
  tree: MoveTree;
  currentNodeId: string;
  nodeAnalyses: Record<string, MoveAnalysis>;
  onSelectNode: (nodeId: string) => void;
  onDeleteVariation: (nodeId: string) => void;
}

/**
 * Two-column move table with indented what-if branches. Shared by the desktop review panel and
 * the phone bottom sheet.
 */
export const MoveList: React.FC<MoveListProps> = ({
  locale,
  tree,
  currentNodeId,
  nodeAnalyses,
  onSelectNode,
  onDeleteVariation,
}) => {
  const activeMoveRef = useRef<HTMLButtonElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const firstScrollRef = useRef(true);

  // Keep the active move visible by scrolling the move list only. scrollIntoView would also
  // scroll the page on phones, moving the next-move button out from under the thumb.
  useEffect(() => {
    const el = activeMoveRef.current;
    const wrap = wrapRef.current;
    const first = firstScrollRef.current;
    firstScrollRef.current = false;
    if (!el || !wrap) return;
    const elRect = el.getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();
    const margin = 6;
    let delta = 0;
    if (elRect.top < wrapRect.top + margin) {
      delta = elRect.top - wrapRect.top - margin;
    } else if (elRect.bottom > wrapRect.bottom - margin) {
      delta = elRect.bottom - wrapRect.bottom + margin;
    }
    if (delta !== 0) {
      wrap.scrollTo({ top: wrap.scrollTop + delta, behavior: first ? 'auto' : 'smooth' });
    }
  }, [currentNodeId]);

  // Build move rows from mainlineIds (skip root at index 0)
  const moveRows: Array<{
    moveNumber: number;
    white?: MoveNode;
    black?: MoveNode;
    whiteVarRoots: string[];
    blackVarRoots: string[];
  }> = [];

  for (let i = 1; i < tree.mainlineIds.length; i++) {
    const node = tree.nodes[tree.mainlineIds[i]];
    if (!node) continue;
    const parent = node.parentId ? tree.nodes[node.parentId] : null;
    const siblingVars = parent
      ? parent.children.filter((cid) => cid !== node.id && !tree.nodes[cid]?.isMainline)
      : [];

    if (node.color === 'w') {
      moveRows.push({
        moveNumber: node.moveNumber,
        white: node,
        whiteVarRoots: siblingVars,
        blackVarRoots: [],
      });
    } else {
      const last = moveRows[moveRows.length - 1];
      if (last && !last.black && last.moveNumber === node.moveNumber) {
        last.black = node;
        last.blackVarRoots = siblingVars;
      } else {
        moveRows.push({
          moveNumber: node.moveNumber,
          black: node,
          whiteVarRoots: [],
          blackVarRoots: siblingVars,
        });
      }
    }
  }

  // Also check variations hung off the very last mainline node
  const lastMainlineNode = tree.nodes[tree.mainlineIds[tree.mainlineIds.length - 1]];
  const trailingVarRoots = lastMainlineNode
    ? lastMainlineNode.children.filter((cid) => !tree.nodes[cid]?.isMainline)
    : [];

  let hasVariations = false;
  for (const id in tree.nodes) {
    if (!tree.nodes[id].isMainline) {
      hasVariations = true;
      break;
    }
  }

  const renderVariationBranches = (rootIds: string[]) => {
    if (rootIds.length === 0) return null;
    return (
      <div className="var-branch-group">
        {rootIds.map((vid) => {
          const line = getFirstVariationLine(tree, vid);
          if (line.length === 0) return null;
          return (
            <div key={vid} className="var-branch-row">
              <div className="var-branch-line">
                <GitBranch size={11} className="var-branch-icon" />
                {line.map((vn, idx) => {
                  const an = nodeAnalyses[vn.id];
                  const cls = an?.classification;
                  const isActive = currentNodeId === vn.id;
                  const prefix =
                    vn.color === 'w'
                      ? `${vn.moveNumber}.`
                      : idx === 0
                      ? `${vn.moveNumber}...`
                      : '';
                  return (
                    <button
                      key={vn.id}
                      ref={isActive ? activeMoveRef : undefined}
                      type="button"
                      className={`var-move-chip ${isActive ? 'is-active' : ''}`}
                      onClick={() => onSelectNode(vn.id)}
                    >
                      {prefix && <span className="var-move-num tabular">{prefix}</span>}
                      <SanText san={vn.san} color={vn.color} />
                      {cls && cls !== 'good' && (
                        <MoveBadge cls={cls} size={15} className="var-move-glyph-badge" />
                      )}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                className="var-delete-btn"
                onClick={() => onDeleteVariation(vid)}
                title={t(locale, 'deleteVariation')}
                aria-label={t(locale, 'deleteVariation')}
              >
                <X size={12} />
              </button>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="move-list-wrap" ref={wrapRef}>
      <div className="move-list">
        {moveRows.map((row) => (
          <React.Fragment key={row.moveNumber}>
            <div className="move-pair-row">
              <span className="move-num tabular">{row.moveNumber}.</span>

              {row.white ? (
                <MoveCell
                  node={row.white}
                  analysis={nodeAnalyses[row.white.id]}
                  active={currentNodeId === row.white.id}
                  activeRef={activeMoveRef}
                  onSelectNode={onSelectNode}
                />
              ) : (
                <span className="move-cell-empty" />
              )}

              {row.black ? (
                <MoveCell
                  node={row.black}
                  analysis={nodeAnalyses[row.black.id]}
                  active={currentNodeId === row.black.id}
                  activeRef={activeMoveRef}
                  onSelectNode={onSelectNode}
                />
              ) : (
                <span className="move-cell-empty" />
              )}
            </div>

            {renderVariationBranches(row.whiteVarRoots)}
            {renderVariationBranches(row.blackVarRoots)}
          </React.Fragment>
        ))}

        {renderVariationBranches(trailingVarRoots)}
      </div>

      {!hasVariations && <p className="sandbox-tip">{t(locale, 'sandboxTip')}</p>}
    </div>
  );
};

interface MoveCellProps {
  node: MoveNode;
  analysis?: MoveAnalysis;
  active: boolean;
  activeRef: React.MutableRefObject<HTMLButtonElement | null>;
  onSelectNode: (nodeId: string) => void;
}

const MoveCell: React.FC<MoveCellProps> = React.memo(
  ({ node, analysis, active, activeRef, onSelectNode }) => {
    const cls = analysis?.classification;
    const showGlyph =
      cls === 'brilliant' ||
      cls === 'great' ||
      cls === 'miss' ||
      cls === 'blunder' ||
      cls === 'mistake' ||
      cls === 'inaccuracy' ||
      cls === 'best' ||
      cls === 'book';

    return (
      <button
        ref={active ? activeRef : undefined}
        type="button"
        className={`move-cell ${active ? 'is-active' : ''}`}
        onClick={() => onSelectNode(node.id)}
      >
        <span className="move-san">
          <SanText san={node.san} color={node.color} />
          {showGlyph && cls && <MoveBadge cls={cls} size={16} className="move-glyph-badge" />}
        </span>
        {node.clock && <span className="move-clock tabular">{node.clock}</span>}
      </button>
    );
  }
);

MoveCell.displayName = 'MoveCell';
