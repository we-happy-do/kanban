'use client';

import { Download } from 'lucide-react';
import { useCallback, useEffect, useRef, type MutableRefObject } from 'react';
import { echarts, type ECElementEvent, type ECharts, type EChartsCoreOption } from './echarts-setup';

export type EChartDatumClick = {
  seriesName?: string;
  name?: string;
  dataIndex?: number;
  data?: unknown;
};

export type EChartProps = {
  option: EChartsCoreOption;
  height: number;
  ariaLabel: string;
  exportFilename?: string;
  hideExportButton?: boolean;
  exportTriggerRef?: MutableRefObject<(() => void) | null>;
  onDatumClick?: (params: EChartDatumClick) => void;
  className?: string;
};

export function EChart({
  option,
  height,
  ariaLabel,
  exportFilename,
  hideExportButton = false,
  exportTriggerRef,
  onDatumClick,
  className,
}: EChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<ECharts | null>(null);
  const optionRef = useRef<EChartsCoreOption>(option);
  const onClickRef = useRef(onDatumClick);

  useEffect(() => {
    onClickRef.current = onDatumClick;
  }, [onDatumClick]);

  useEffect(() => {
    optionRef.current = option;
  }, [option]);

  const handleExport = useCallback(() => {
    const chart = chartRef.current;
    if (!chart || chart.isDisposed()) return;
    const baseName = (exportFilename ?? 'chart').replace(/\.(png|svg)$/i, '');
    try {
      const dataUrl = chart.getDataURL({
        type: 'png',
        pixelRatio: 2,
        backgroundColor: '#ffffff',
      });
      const isSvg = dataUrl.startsWith('data:image/svg+xml');
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `${baseName}.${isSvg ? 'svg' : 'png'}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch {
      // Ignore export errors in restricted environments
    }
  }, [exportFilename]);

  useEffect(() => {
    if (!exportTriggerRef) return;
    exportTriggerRef.current = handleExport;
    return () => {
      exportTriggerRef.current = null;
    };
  }, [exportTriggerRef, handleExport]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = echarts.init(el, undefined, { renderer: 'svg' });
    chartRef.current = chart;
    chart.setOption(optionRef.current, { notMerge: true });

    const onChartClick = (params: ECElementEvent) => {
      onClickRef.current?.({
        seriesName: params.seriesName,
        name: params.name,
        dataIndex: params.dataIndex,
        data: params.data,
      });
    };
    chart.on('click', onChartClick);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        if (!chart.isDisposed()) {
          chart.resize();
        }
      });
      observer.observe(el);
    }

    return () => {
      observer?.disconnect();
      chart.off('click', onChartClick);
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || chart.isDisposed()) return;
    chart.setOption(option, { notMerge: true });
  }, [option]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || chart.isDisposed()) return;
    chart.resize({ height });
  }, [height]);

  const showInlineExport = Boolean(exportFilename) && !hideExportButton;

  return (
    <div className={className ? `chart-host ${className}` : 'chart-host'}>
      {showInlineExport && (
        <div className="chart-host-header">
          <button type="button" className="chart-export-btn" onClick={handleExport}>
            <Download size={14} strokeWidth={1.75} aria-hidden="true" />
            导出图片
          </button>
        </div>
      )}
      <div ref={containerRef} className="chart-canvas" role="img" aria-label={ariaLabel} style={{ height }} />
    </div>
  );
}
