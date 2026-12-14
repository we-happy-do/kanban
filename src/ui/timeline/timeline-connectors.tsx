'use client';

import type { Id } from '@/shared/contracts';
import type { TimelineConnector } from '@/shared/timeline-model';
import { useLocale } from '@/ui/i18n/locale-context';

type Props = {
  projectCode: string;
  connectors: readonly TimelineConnector[];
  width: number;
  height: number;
  hoveredItemId: Id | null;
  hoveredEdgeId: Id | null;
  onHoverEdge: (edgeId: Id | null) => void;
};

/**
 * SVG overlay rendering Finish-to-Start dependency orthogonal paths, arrowheads, hover emphasis, and schedule conflicts.
 */
export function TimelineConnectors({
  projectCode,
  connectors,
  width,
  height,
  hoveredItemId,
  hoveredEdgeId,
  onHoverEdge,
}: Props) {
  const { t } = useLocale();
  if (connectors.length === 0 || width <= 0 || height <= 0) {
    return null;
  }

  return (
    <>
      {/* Hit-test layer below TimelineBar (z-[15]) so task bars keep click/drag priority on overlap */}
      <svg
        className="pointer-events-none absolute top-0 left-0 z-10 overflow-visible"
        width={width}
        height={height}
        role="group"
        aria-label={t('ins.tl.connectorsAria')}
      >
        {connectors.map((connector) => {
          const sourceLabel = `${projectCode}-${connector.sourceNumber}`;
          const targetLabel = `${projectCode}-${connector.targetNumber}`;
          const titleText = connector.conflict
            ? t('ins.tl.connectorConflict', {
                source: sourceLabel,
                target: targetLabel,
                sourceEnd: connector.sourceEndDate.slice(5),
                targetStart: connector.targetStartDate.slice(5),
              })
            : t('ins.tl.connectorBlocks', { source: sourceLabel, target: targetLabel });

          return (
            <g
              key={`hit-${connector.id}`}
              className="pointer-events-none"
              onMouseEnter={() => onHoverEdge(connector.id)}
              onMouseLeave={() => onHoverEdge(null)}
            >
              <title>{titleText}</title>
              <path
                className="pointer-events-auto"
                data-connector-id={connector.id}
                data-conflict={connector.conflict ? 'true' : 'false'}
                d={connector.path}
                fill="none"
                stroke="transparent"
                strokeWidth={10}
              />
            </g>
          );
        })}
      </svg>

      {/* Visual-only layer above TimelineBar (z-[15]) so conflict lines & arrows remain visible without intercepting pointer events */}
      <svg
        className="pointer-events-none absolute top-0 left-0 z-[16] overflow-visible"
        width={width}
        height={height}
        aria-hidden="true"
      >
        {connectors.map((connector) => {
          const isHighlighted =
            hoveredEdgeId === connector.id ||
            hoveredItemId === connector.sourceId ||
            hoveredItemId === connector.targetId;
          const stroke = connector.conflict
            ? 'var(--ws-rose-dot)'
            : isHighlighted
              ? 'var(--ws-primary)'
              : 'var(--ws-slate-dot)';
          const strokeWidth = connector.conflict ? (isHighlighted ? 2.5 : 2) : isHighlighted ? 2 : 1.5;
          const arrowPath = `M ${connector.targetX - 6} ${connector.targetY - 3.5} L ${connector.targetX} ${connector.targetY} L ${connector.targetX - 6} ${connector.targetY + 3.5} Z`;

          return (
            <g key={connector.id} className="pointer-events-none">
              <path
                className="pointer-events-none"
                data-connector-id={connector.id}
                data-conflict={connector.conflict ? 'true' : 'false'}
                d={connector.path}
                fill="none"
                stroke={stroke}
                strokeWidth={strokeWidth}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              <path className="pointer-events-none" d={arrowPath} fill={stroke} />
            </g>
          );
        })}
      </svg>
    </>
  );
}
