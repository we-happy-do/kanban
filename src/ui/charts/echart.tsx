'use client';

import { palette } from '../palette';
import { Download } from 'lucide-react';
import { memo, useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { toast } from 'sonner';
import { useLocale } from '@/ui/i18n/locale-context';
import type { ECElementEvent, ECharts, EChartsCoreOption } from './echarts-setup';

type EChartsModule = typeof import('./echarts-setup');
let echartsModulePromise: Promise<EChartsModule> | null = null;

export function loadEcharts(
  loader: () => Promise<EChartsModule> = () => import('./echarts-setup'),
): Promise<EChartsModule> {
  if (!echartsModulePromise) {
    let raw: Promise<EChartsModule>;
    try {
      raw = loader();
    } catch (error: unknown) {
      return Promise.reject(error);
    }
    const pending = raw.catch((error: unknown) => {
      if (echartsModulePromise === pending) {
        echartsModulePromise = null;
      }
      throw error;
    });
    echartsModulePromise = pending;
  }
  return echartsModulePromise;
}

export function resetEchartsLoaderForTest(): void {
  echartsModulePromise = null;
}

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
  const [loadFailed, setLoadFailed] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  const handleRetry = useCallback(() => {
    setLoadFailed(false);
    setRetryCount((count) => count + 1);
  }, []);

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

    let disposed = false;
    let observer: ResizeObserver | null = null;
    let resizeRafId: number | null = null;
    let chart: ECharts | null = null;

    const onChartClick = (params: ECElementEvent) => {
      onClickRef.current?.({
        seriesName: params.seriesName,
        name: params.name,
        dataIndex: params.dataIndex,
        data: params.data,
      });
    };

    loadEcharts()
      .then(({ echarts }) => {
        if (disposed || !containerRef.current) return;
        const instance = echarts.init(el, undefined, { renderer: 'svg' });
        chart = instance;
        chartRef.current = instance;
        const initialOption = optionRef.current;
        instance.setOption(initialOption, { notMerge: true });
        lastAppliedOptionRef.current = initialOption;
        instance.on('click', onChartClick);

        let lastWidth = el.clientWidth;
        let lastHeight = el.clientHeight;
        if (typeof ResizeObserver !== 'undefined') {
          observer = new ResizeObserver(() => {
            if (resizeRafId !== null) return;
            resizeRafId = window.requestAnimationFrame(() => {
              resizeRafId = null;
              if (instance.isDisposed()) return;
              const nextWidth = el.clientWidth;
              const nextHeight = el.clientHeight;
              if (nextWidth === lastWidth && nextHeight === lastHeight) return;
              lastWidth = nextWidth;
              lastHeight = nextHeight;
              instance.resize();
            });
          });
          observer.observe(el);
        }
      })
      .catch(() => {
        if (!disposed) {
          setLoadFailed(true);
        }
      });

    return () => {
      disposed = true;
      if (resizeRafId !== null) {
        window.cancelAnimationFrame(resizeRafId);
      }
      observer?.disconnect();
      if (chart) {
        chart.off('click', onChartClick);
        chart.dispose();
      }
      chartRef.current = null;
      lastAppliedOptionRef.current = null;
    };
  }, [retryCount]);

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

  const showInlineExport = Boolean(exportFilename) && !hideExportButton && !loadFailed;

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
      {loadFailed ? (
        <div className="chart-empty flex-col gap-2" role="alert" style={{ height }}>
          <span>{t('ins.ch.loadFailed')}</span>
          <button type="button" className="chart-export-btn" onClick={handleRetry}>
            {t('ins.ch.retry')}
          </button>
        </div>
      ) : (
        <div ref={containerRef} className="chart-canvas" role="img" aria-label={ariaLabel} style={{ height }} />
      )}
    </div>
  );
});
