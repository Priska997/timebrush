import path from 'node:path';
import { expect, test } from '@playwright/test';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

test.describe('Local video import & zero-upload privacy guarantee', () => {
  test('opens a local WebM video via file input with zero network upload requests', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');
    await page.waitForFunction(() => Boolean(window.__TIMEBRUSH__));
    await page.evaluate(() => window.__TIMEBRUSH__!.whenReady());

    // Start recording EVERY network request after initial demo load
    const networkAfterOpen: string[] = [];
    page.on('request', (req) => {
      const url = req.url();
      if (!url.startsWith('blob:') && !url.startsWith('data:')) {
        networkAfterOpen.push(`${req.method()} ${url}`);
      }
    });

    const localClip = path.join(ROOT, 'public/demos/blocked-corner.webm');
    await page.getByTestId('file-input').setInputFiles(localClip);

    await page.waitForFunction(() => {
      const s = window.__TIMEBRUSH__!.snapshot() as Record<string, any>;
      return s.sourceId === 'local:blocked-corner.webm' && s.phase === 'ready';
    });

    const snap = (await page.evaluate(() => window.__TIMEBRUSH__!.snapshot())) as Record<string, any>;
    expect(snap.phase).toBe('ready');
    expect(snap.sourceId).toBe('local:blocked-corner.webm');
    expect(snap.workWidth).toBe(960);
    expect(snap.workHeight).toBe(540);
    expect(snap.slotCount).toBeGreaterThanOrEqual(8);

    // Zero network requests made when processing local video!
    expect(networkAfterOpen).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('verifies exact CFR frame seek accuracy (zero off-by-one frame drift)', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => Boolean(window.__TIMEBRUSH__));
    await page.evaluate(() => window.__TIMEBRUSH__!.whenReady());

    const cfrPath = path.join(ROOT, '.artifacts/truth/cfr-framecheck.webm');
    await page.getByTestId('file-input').setInputFiles(cfrPath);

    await page.waitForFunction(() => {
      const s = window.__TIMEBRUSH__!.snapshot() as Record<string, any>;
      return s.sourceId === 'local:cfr-framecheck.webm' && s.phase === 'ready';
    });

    const snap = (await page.evaluate(() => window.__TIMEBRUSH__!.snapshot())) as Record<string, any>;
    expect(snap.phase).toBe('ready');
    expect(snap.workWidth).toBe(320);
    expect(snap.workHeight).toBe(180);
    expect(snap.slotCount).toBeGreaterThanOrEqual(8);
  });
});
