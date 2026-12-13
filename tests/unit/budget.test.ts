import { describe, expect, it } from 'vitest';
import { getTierLimits, planVideoBudget } from '../../src/media/budget.ts';

describe('planVideoBudget', () => {
  it('plans desktop 1080p 10s demo within 112 MiB budget', () => {
    const res = planVideoBudget(
      { width: 1920, height: 1080, duration: 10, demoSampleCount: 20 },
      'desktop'
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.plan.workWidth).toBe(960);
    expect(res.plan.workHeight).toBe(540);
    expect(res.plan.baseSamples).toBe(20);
    expect(res.plan.totalSlots).toBe(28);
    expect(res.plan.estimatedPeakBytes).toBeLessThanOrEqual(res.plan.budgetBytes);
    expect(res.plan.canExportHd).toBe(true);
    expect(res.plan.hdWidth).toBe(1920);
    expect(res.plan.hdHeight).toBe(1080);
  });

  it('caps slots at 32 and keeps worst-case peak under budget on both tiers', () => {
    const desk = planVideoBudget({ width: 3840, height: 2160, duration: 25 }, 'desktop');
    expect(desk.ok).toBe(true);
    if (desk.ok) {
      expect(desk.plan.baseSamples).toBe(24);
      expect(desk.plan.totalSlots).toBe(32);
      expect(desk.plan.workWidth).toBeLessThanOrEqual(960);
      expect(desk.plan.estimatedPeakBytes).toBeLessThanOrEqual(getTierLimits('desktop').budgetBytes);
    }

    const low = planVideoBudget({ width: 1920, height: 1080, duration: 25 }, 'low');
    expect(low.ok).toBe(true);
    if (low.ok) {
      expect(low.plan.workWidth).toBeLessThanOrEqual(640);
      expect(low.plan.workWidth * low.plan.workHeight).toBeLessThanOrEqual(230_400);
      expect(low.plan.estimatedPeakBytes).toBeLessThanOrEqual(getTierLimits('low').budgetBytes);
    }
  });

  it('handles portrait video without upscaling small sources', () => {
    const portrait = planVideoBudget({ width: 1080, height: 1920, duration: 6 }, 'desktop');
    expect(portrait.ok).toBe(true);
    if (portrait.ok) {
      expect(portrait.plan.workHeight).toBe(960);
      expect(portrait.plan.workWidth).toBe(540);
    }

    const tiny = planVideoBudget({ width: 320, height: 240, duration: 4 }, 'desktop');
    expect(tiny.ok).toBe(true);
    if (tiny.ok) {
      expect(tiny.plan.workWidth).toBe(320);
      expect(tiny.plan.workHeight).toBe(240);
      expect(tiny.plan.canExportHd).toBe(false);
    }
  });

  it('rejects out-of-range dimensions, durations, NaN, and oversized files', () => {
    expect(planVideoBudget({ width: 5000, height: 2000, duration: 5 }).ok).toBe(false);
    expect(planVideoBudget({ width: 1920, height: 100, duration: 5 }).ok).toBe(false); // scaled height < 64
    expect(planVideoBudget({ width: 1920, height: 1080, duration: Number.NaN }).ok).toBe(false);
    expect(planVideoBudget({ width: 1920, height: 1080, duration: 0.2 }).ok).toBe(false);
    expect(planVideoBudget({ width: 1920, height: 1080, duration: 45 }).ok).toBe(false);
    expect(
      planVideoBudget({
        width: 1920,
        height: 1080,
        duration: 8,
        fileSizeBytes: 300 * 1024 * 1024,
      }).ok
    ).toBe(false);
  });
});
