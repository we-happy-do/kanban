import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadEcharts, resetEchartsLoaderForTest } from '@/ui/charts/echart';

type EChartsModule = typeof import('@/ui/charts/echarts-setup');

afterEach(() => {
  resetEchartsLoaderForTest();
});

describe('loadEcharts lazy chunk cache', () => {
  it('clears cached rejection so subsequent loads can recover', async () => {
    const fakeModule = { echarts: {} } as unknown as EChartsModule;
    const loader = vi
      .fn<() => Promise<EChartsModule>>()
      .mockRejectedValueOnce(new Error('ChunkLoadError'))
      .mockResolvedValueOnce(fakeModule);

    await expect(loadEcharts(loader)).rejects.toThrow('ChunkLoadError');
    expect(loader).toHaveBeenCalledTimes(1);

    const recovered = await loadEcharts(loader);
    expect(recovered).toBe(fakeModule);
    expect(loader).toHaveBeenCalledTimes(2);

    // Resolved module remains cached on later mounts
    const cached = await loadEcharts(loader);
    expect(cached).toBe(fakeModule);
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('deduplicates concurrent loads and resets when the shared load rejects', async () => {
    let rejectFirst!: (error: Error) => void;
    const firstPromise = new Promise<EChartsModule>((_, reject) => {
      rejectFirst = reject;
    });
    const fakeModule = { echarts: {} } as unknown as EChartsModule;
    const loader = vi
      .fn<() => Promise<EChartsModule>>()
      .mockReturnValueOnce(firstPromise)
      .mockResolvedValueOnce(fakeModule);

    const p1 = loadEcharts(loader);
    const p2 = loadEcharts(loader);
    expect(loader).toHaveBeenCalledTimes(1);

    rejectFirst(new Error('network offline'));
    await expect(Promise.allSettled([p1, p2])).resolves.toEqual([
      { status: 'rejected', reason: expect.objectContaining({ message: 'network offline' }) },
      { status: 'rejected', reason: expect.objectContaining({ message: 'network offline' }) },
    ]);

    await expect(loadEcharts(loader)).resolves.toBe(fakeModule);
    expect(loader).toHaveBeenCalledTimes(2);
  });
});
