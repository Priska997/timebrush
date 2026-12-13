import fs from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

test.describe('TimeBrush built-in demos, provenance & views', () => {
  test('auto-loads Busy Street, cleans crowd, verifies provenance click & toggles with zero errors', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const badRequests: string[] = [];

    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('request', (req) => {
      const url = req.url();
      if (!url.startsWith('http://127.0.0.1:') && !url.startsWith('blob:') && !url.startsWith('data:')) {
        badRequests.push(url);
      }
    });
    page.on('requestfailed', (req) => {
      if (!req.url().startsWith('blob:')) {
        badRequests.push(`FAILED ${req.url()}`);
      }
    });

    await page.goto('/');
    await page.waitForFunction(() => Boolean(window.__TIMEBRUSH__), { timeout: 15_000 });
    await page.evaluate(() => window.__TIMEBRUSH__!.whenReady());

    const snap = (await page.evaluate(() => window.__TIMEBRUSH__!.snapshot())) as Record<string, any>;
    expect(snap.phase).toBe('ready');
    expect(snap.sourceId).toBe('crowd-street');
    expect(snap.slotCount).toBe(20);
    expect(snap.alignEnabled).toBe(true);
    expect(snap.alignUnreliable).toBe(false);
    expect(snap.acceptedCount).toBeGreaterThanOrEqual(16);
    expect(snap.stableEvidenceRatio).toBeGreaterThan(0.97);

    console.log(
      `[e2e timing] Busy Street (${snap.codec}): align=${snap.timings.alignMs?.toFixed(0)}ms, ` +
      `solve=${snap.timings.solveMs?.toFixed(0)}ms, plateReady=${snap.timings.plateReadyMs?.toFixed(0)}ms, ` +
      `afterPaint=${snap.timings.afterPaintMs?.toFixed(0)}ms`
    );

    // Click pre-verified crosswalk wheel checkpoint & verify zero-generative-fill provenance
    const manifest = JSON.parse(
      await fs.readFile(path.join(ROOT, 'public/demos/manifest.json'), 'utf8')
    );
    const streetDemo = manifest.demos.find((d: { id: string }) => d.id === 'crowd-street');
    const pt1 = streetDemo.inspectPoints[0];
    const pt2 = streetDemo.inspectPoints[1];

    const client1 = await page.evaluate(
      ({ x, y }) => window.__TIMEBRUSH__!.imageToClient(x, y),
      pt1
    );
    expect(client1).not.toBeNull();
    await page.mouse.click(client1!.clientX, client1!.clientY);

    const probe1 = (await page.evaluate(
      ({ x, y }) => window.__TIMEBRUSH__!.probe(x, y),
      pt1
    )) as Record<string, any>;
    expect(probe1).not.toBeNull();
    expect(probe1.rgba).toEqual(probe1.sourceRgba);
    expect(probe1.effectiveFrameId).not.toBe(streetDemo.posterSampleIndex);

    // Verify source inspector UI displays exact millisecond timecode, reticle metadata & locked state
    await expect(page.getByTestId('source-time')).not.toHaveText('--:--.---');
    const reticleFrame = await page.getByTestId('source-reticle').getAttribute('data-frame-id');
    expect(Number(reticleFrame)).toBe(probe1.effectiveFrameId);
    await expect(page.getByTestId('patch-strip').locator('button')).toHaveCount(20);

    // Click second inspect point and verify reticle updates
    const client2 = await page.evaluate(
      ({ x, y }) => window.__TIMEBRUSH__!.imageToClient(x, y),
      pt2
    );
    await page.mouse.click(client2!.clientX, client2!.clientY);
    const probe2 = (await page.evaluate(
      ({ x, y }) => window.__TIMEBRUSH__!.probe(x, y),
      pt2
    )) as Record<string, any>;
    expect(probe2.rgba).toEqual(probe2.sourceRgba);
    expect(Number(await page.getByTestId('source-reticle').getAttribute('data-qx'))).toBe(probe2.qx);

    // Press Esc to unlock Inspect
    await page.keyboard.press('Escape');
    const afterEsc = (await page.evaluate(() => window.__TIMEBRUSH__!.snapshot())) as Record<string, any>;
    expect(afterEsc.inspectLocked).toBe(false);

    // Compare split slider: toggle on, move to 0 / 50 / 100%
    await page.getByTestId('compare').click();
    await expect(page.getByTestId('split')).toBeVisible();
    const stageBox = await page.getByTestId('photo').boundingBox();
    expect(stageBox).not.toBeNull();
    const splitBox = await page.getByTestId('split').boundingBox();
    expect(splitBox).not.toBeNull();
    await page.mouse.move(splitBox!.x + splitBox!.width / 2, splitBox!.y + splitBox!.height / 2);
    await page.mouse.down();
    await page.mouse.move(stageBox!.x + stageBox!.width * 0.25, splitBox!.y + splitBox!.height / 2);
    await page.mouse.up();
    const splitSnap = (await page.evaluate(() => window.__TIMEBRUSH__!.snapshot())) as Record<string, any>;
    expect(splitSnap.splitRatio).toBeLessThan(0.35);
    await page.getByTestId('compare').click();

    // Toggle Align Off then On and verify shifts zero out then restore
    const hashBeforeAlignToggle = await page.evaluate(() => window.__TIMEBRUSH__!.hash('photo'));
    await page.getByTestId('align').click();
    await page.evaluate(() => window.__TIMEBRUSH__!.whenReady());
    const offSnap = (await page.evaluate(() => window.__TIMEBRUSH__!.snapshot())) as Record<string, any>;
    expect(offSnap.alignEnabled).toBe(false);
    expect(offSnap.shifts.every((s: { dx: number; dy: number }) => s.dx === 0 && s.dy === 0)).toBe(true);

    await page.getByTestId('align').click();
    await page.evaluate(() => window.__TIMEBRUSH__!.whenReady());
    const onSnap = (await page.evaluate(() => window.__TIMEBRUSH__!.snapshot())) as Record<string, any>;
    expect(onSnap.alignEnabled).toBe(true);
    const hashAfterRestore = await page.evaluate(() => window.__TIMEBRUSH__!.hash('photo'));
    expect(hashAfterRestore).toBe(hashBeforeAlignToggle);

    // Toggle Time Map & Coverage overlay without mutating underlying photo hash
    await page.getByTestId('time-map').click();
    await expect(page.getByTestId('view-mode')).toHaveAttribute('data-view-mode', 'time-map');
    await page.getByTestId('time-map').click();
    await expect(page.getByTestId('view-mode')).toHaveAttribute('data-view-mode', 'photo');

    await page.getByTestId('coverage').click();
    await expect(page.getByTestId('coverage-overlay')).toBeAttached();
    expect(await page.evaluate(() => window.__TIMEBRUSH__!.hash('photo'))).toBe(hashBeforeAlignToggle);

    // Open Blocked Corner via "Why warnings?" and verify uncertain area detected
    await page.getByTestId('demo-blocked').click();
    await page.evaluate(() => window.__TIMEBRUSH__!.whenReady());
    const blockedSnap = (await page.evaluate(() => window.__TIMEBRUSH__!.snapshot())) as Record<string, any>;
    expect(blockedSnap.sourceId).toBe('blocked-corner');
    expect(blockedSnap.coverageOverlay).toBe(true);
    expect(blockedSnap.stableEvidenceRatio).toBeLessThan(0.90);
    expect(blockedSnap.uncertainPixelCount).toBeGreaterThan(50_000);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
    expect(badRequests).toEqual([]);
  });
});
