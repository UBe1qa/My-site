import React, { useMemo } from 'react';
import { Play } from 'lucide-react';
import type {
  GameSummary,
  Locale,
  MoveAnalysis,
  MoveClassification,
  MoveNode,
  MoveTree,
  ParsedGame,
} from '../types/chess';
import { CLASSIFICATION_META } from '../lib/eval';
import { classificationLabel, t } from '../i18n';
import { SanText } from './MiniPieceIcon';
import { MoveBadge } from './MoveBadge';

const STAT_ORDER: MoveClassification[] = [
  'brilliant',
  'great',
  'book',
  'best',
  'excellent',
  'good',
  'inaccuracy',
  'mistake',
  'miss',
  'blunder',
];

/** One-line verdict on the whole game. Empty until every move has been analysed. */
export function summaryIntroText(locale: Locale, summary: GameSummary | null): string {
  if (!summary || summary.totalPlies <= 0 || summary.analyzedPlies < summary.totalPlies) return '';
  const avgAcc = (summary.white.accuracy + summary.black.accuracy) / 2;
  if (avgAcc >= 84) return t(locale, 'summaryIntroHigh');
  if (avgAcc >= 68) return t(locale, 'summaryIntroMid');
  return t(locale, 'summaryIntroLow');
}

interface ReportViewProps {
  locale: Locale;
  game: ParsedGame;
  tree: MoveTree;
  summary: GameSummary | null;
  nodeAnalyses: Record<string, MoveAnalysis>;
  analyzing: boolean;
  progress: { current: number; total: number };
  analysisDepth: number;
  onStartAnalyze: () => void;
  /** Called when a key moment is tapped. */
  onPickNode: (nodeId: string) => void;
}

/** Accuracy, phase accuracy, classification counts and key moments. */
export const ReportView: React.FC<ReportViewProps> = ({
  locale,
  game,
  tree,
  summary,
  nodeAnalyses,
  analyzing,
  progress,
  analysisDepth,
  onStartAnalyze,
  onPickNode,
}) => {
  const keyMoments = useMemo(() => {
    const list: Array<{ node: MoveNode; analysis: MoveAnalysis }> = [];
    for (const id of tree.mainlineIds) {
      const n = tree.nodes[id];
      const an = nodeAnalyses[id];
      if (n && an && (an.classification === 'blunder' || an.classification === 'mistake')) {
        list.push({ node: n, analysis: an });
      }
    }
    return list;
  }, [tree, nodeAnalyses]);

  const hasAnalysis = summary !== null && summary.analyzedPlies > 0;
  const summaryIntro = summaryIntroText(locale, summary);

  return (
    <div className="report-scroll">
      {hasAnalysis && summary ? (
        <>
          <div className="report-card">
            <p className="report-intro">{summaryIntro}</p>
            <div className="accuracy-row">
              <div className="acc-side">
                <span className="acc-label truncate">{game.white}</span>
                <span className="acc-value is-white tabular">
                  {summary.white.accuracy.toFixed(1)}%
                </span>
              </div>
              <span className="acc-center-label">{t(locale, 'accuracy')}</span>
              <div className="acc-side is-right">
                <span className="acc-label truncate">{game.black}</span>
                <span className="acc-value is-black tabular">
                  {summary.black.accuracy.toFixed(1)}%
                </span>
              </div>
            </div>
          </div>

          {/* Phase Accuracy */}
          <div className="report-card">
            <h3 className="report-card-title">{t(locale, 'phaseTitle')}</h3>
            <div className="stats-table">
              {(
                [
                  ['opening', 'phaseOpening'],
                  ['middlegame', 'phaseMiddlegame'],
                  ['endgame', 'phaseEndgame'],
                ] as const
              ).map(([key, labelKey]) => {
                const wv = summary.white.phases[key];
                const bv = summary.black.phases[key];
                return (
                  <div key={key} className="stats-row">
                    <span className="stats-num tabular">
                      {wv !== null ? `${wv.toFixed(0)}%` : '—'}
                    </span>
                    <span className="stats-label">{t(locale, labelKey)}</span>
                    <span className="stats-num is-right tabular">
                      {bv !== null ? `${bv.toFixed(0)}%` : '—'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Classification Counts */}
          <div className="report-card">
            <div className="stats-table">
              {STAT_ORDER.map((cls) => {
                const wCount = summary.white.counts[cls];
                const bCount = summary.black.counts[cls];
                return (
                  <div key={cls} className="stats-row">
                    <span className="stats-num tabular">{wCount}</span>
                    <span className="stats-label">
                      <MoveBadge cls={cls} size={18} />
                      {classificationLabel(locale, cls)}
                    </span>
                    <span className="stats-num is-right tabular">{bCount}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Key Moments Jump List */}
          <div className="report-card">
            <h3 className="report-card-title">{t(locale, 'keyMomentsTitle')}</h3>
            {keyMoments.length === 0 ? (
              <p className="report-muted">{t(locale, 'noKeyMoments')}</p>
            ) : (
              <div className="key-moments-list">
                {keyMoments.map(({ node, analysis }) => {
                  const meta = CLASSIFICATION_META[analysis.classification];
                  return (
                    <button
                      key={node.id}
                      type="button"
                      className="key-moment-row"
                      onClick={() => onPickNode(node.id)}
                    >
                      <span
                        className="cls-pill"
                        style={{ color: meta.color, backgroundColor: meta.bg }}
                      >
                        <MoveBadge cls={analysis.classification} size={18} />
                        {classificationLabel(locale, analysis.classification)}
                      </span>
                      <span className="key-moment-move">
                        <span className="tabular">
                          {node.color === 'w' ? `${node.moveNumber}. ` : `${node.moveNumber}... `}
                        </span>
                        <SanText san={node.san} />
                      </span>
                      <span className="key-moment-best">
                        {analysis.bestMoveSan ? (
                          <>
                            → <SanText san={analysis.bestMoveSan} />
                          </>
                        ) : (
                          ''
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </>
      ) : (
        <div className="empty-state">
          <p className="empty-desc">
            {analyzing
              ? t(locale, 'analyzingProgress', {
                  current: progress.current,
                  total: progress.total,
                  depth: analysisDepth,
                })
              : t(locale, 'startReview')}
          </p>
          {!analyzing && (
            <button type="button" className="btn btn-primary" onClick={onStartAnalyze}>
              <Play size={14} />
              <span>{t(locale, 'startReview')}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};
