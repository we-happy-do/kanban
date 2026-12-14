'use client';

import { palette } from '../palette';
import { Download } from 'lucide-react';
import { memo, useCallback, useEffect, useRef, type MutableRefObject } from 'react';
import { toast } from 'sonner';
import { useLocale } from '@/ui/i18n/locale-context';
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

export const EChart = memo(function EChart({
  option,
  height,
  ariaLabel,
  exportFilename,
  hideExportButton = false,
  exportTriggerRef,
  onDatumClick,
  className,
}: EChartProps) {
  const { t } = useLocale();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<ECharts | null>(null);
  const optionRef = useRef<EChartsCoreOption>(option);
  const lastAppliedOptionRef = useRef<EChartsCoreOption | null>(null);
  const lastAppliedHeightRef = useRef<number>(height);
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
        backgroundColor: palette.surface,
      });
      const isSvg = dataUrl.startsWith('data:image/svg+xml');
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `${baseName}.${isSvg ? 'svg' : 'png'}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
    } catch {
      toast.error(t('ins.ch.exportFailed'));
    }
  }, [exportFilename, t]);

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
    const initialOption = optionRef.current;
    chart.setOption(initialOption, { notMerge: true });
    lastAppliedOptionRef.current = initialOption;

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
    let resizeRafId: number | null = null;
    let lastWidth = el.clientWidth;
    let lastHeight = el.clientHeight;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        if (resizeRafId !== null) return;
        resizeRafId = window.requestAnimationFrame(() => {
          resizeRafId = null;
          if (chart.isDisposed()) return;
          const nextWidth = el.clientWidth;
          const nextHeight = el.clientHeight;
          if (nextWidth === lastWidth && nextHeight === lastHeight) return;
          lastWidth = nextWidth;
          lastHeight = nextHeight;
          chart.resize();
        });
      });
      observer.observe(el);
    }

    return () => {
      if (resizeRafId !== null) {
        window.cancelAnimationFrame(resizeRafId);
      }
      observer?.disconnect();
      chart.off('click', onChartClick);
      chart.dispose();
      chartRef.current = null;
      lastAppliedOptionRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || chart.isDisposed()) return;
    if (lastAppliedOptionRef.current === option) return;
    chart.setOption(option, { notMerge: true });
    lastAppliedOptionRef.current = option;
  }, [option]);

  useEffect(() => {
    if (lastAppliedHeightRef.current === height) return;
    lastAppliedHeightRef.current = height;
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
            {t('ins.ch.exportImage')}
          </button>
        </div>
      )}
      <div ref={containerRef} className="chart-canvas" role="img" aria-label={ariaLabel} style={{ height }} />
    </div>
  );
});
