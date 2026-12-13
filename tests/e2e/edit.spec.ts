import fs from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

function parsePngDimensions(buf: Buffer): { width: number; height: number } {
  // Standard PNG signature + IHDR chunk
  expect(buf.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return { width, height };
}

test.describe('Time Brush multi-exposure cloning, undo/redo, extra slot & PNG export', () => {
  test('paints 4 runner poses on Stride Clone, verifies provenance, undo/redo, arbitrary scrub & PNG downloads', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');
    await page.waitForFunction(() => Boolean(window.__TIMEBRUSH__));
    await page.evaluate(() => window.__TIMEBRUSH__!.whenReady());

    // Switch to Stride Clone demo
    await page.getByTestId('demo-stride').click();
    await page.evaluate(() => window.__TIMEBRUSH__!.whenReady());

    const initSnap = (await page.evaluate(() => window.__TIMEBRUSH__!.snapshot())) as Record<string, any>;
    expect(initSnap.sourceId).toBe('stride-clone');
    expect(initSnap.tool).toBe('brush');

    const baseHash = await page.evaluate(() => window.__TIMEBRUSH__!.hash('photo'));

    const manifest = JSON.parse(
      await fs.readFile(path.join(ROOT, 'public/demos/manifest.json'), 'utf8')
    );
    const strideDemo = manifest.demos.find((d: { id: string }) => d.id === 'stride-clone');
    const strokes = strideDemo.recommendedStrokes;
    expect(strokes).toHaveLength(4);

    // Paint all 4 recommended runner poses via real pointer drags!
    for (const st of strokes) {
      await page.getByTestId(`sample-${st.sampleIndex}`).click();
      const start = await page.evaluate(
        ({ x, y }) => window.__TIMEBRUSH__!.imageToClient(x, y),
        st.points[0]
      );
      const mid = await page.evaluate(
        ({ x, y }) => window.__TIMEBRUSH__!.imageToClient(x, y),
        st.points[1]
      );
      const end = await page.evaluate(
        ({ x, y }) => window.__TIMEBRUSH__!.imageToClient(x, y),
        st.points[2]
      );
      expect(start && mid && end).toBeTruthy();

      await page.mouse.move(start!.clientX, start!.clientY);
      await page.mouse.down();
      await page.mouse.move(mid!.clientX, mid!.clientY, { steps: 6 });
      await page.mouse.move(end!.clientX, end!.clientY, { steps: 6 });
      await page.mouse.up();
    }

    const clonedHash = await page.evaluate(() => window.__TIMEBRUSH__!.hash('photo'));
    expect(clonedHash).not.toBe(baseHash);

    // Verify each of the 4 painted runner centers comes from its exact distinct source frame!
    for (const st of strokes) {
      const center = st.points[1];
      const probe = (await page.evaluate(
        ({ x, y }) => window.__TIMEBRUSH__!.probe(x, y),
        center
      )) as Record<string, any>;
      expect(probe.effectiveFrameId).toBe(st.sampleIndex);
      expect(probe.fromBrush).toBe(true);
      expect(probe.rgba).toEqual(probe.sourceRgba);
    }

    // Undo last stroke, verify hash changes, Redo restores exact clonedHash!
    const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
    await page.keyboard.press(`${modifier}+z`);
    const afterUndoHash = await page.evaluate(() => window.__TIMEBRUSH__!.hash('photo'));
    expect(afterUndoHash).not.toBe(clonedHash);

    await page.keyboard.press(`${modifier}+Shift+z`);
    const afterRedoHash = await page.evaluate(() => window.__TIMEBRUSH__!.hash('photo'));
    expect(afterRedoHash).toBe(clonedHash);

    // Test Erase tool on first runner center -> restores base plate label
    await page.getByTestId('erase').click();
    const p0 = await page.evaluate(
      ({ x, y }) => window.__TIMEBRUSH__!.imageToClient(x, y),
      strokes[0].points[1]
    );
    await page.mouse.click(p0!.clientX, p0!.clientY);
    const erasedProbe = (await page.evaluate(
      ({ x, y }) => window.__TIMEBRUSH__!.probe(x, y),
      strokes[0].points[1]
    )) as Record<string, any>;
    expect(erasedProbe.fromBrush).toBe(false);

    // Undo the erase so all 4 clones are back for export
    await page.getByTestId('undo').click();
    expect(await page.evaluate(() => window.__TIMEBRUSH__!.hash('photo'))).toBe(clonedHash);

    // Scrub timeline to an arbitrary non-sample timestamp (e.g. 53.7% of strip) to test on-demand extra frame fetch!
    const stripBox = await page.locator('#timeline-strip-area').boundingBox();
    expect(stripBox).not.toBeNull();
    await page.mouse.move(stripBox!.x + stripBox!.width * 0.505, stripBox!.y + stripBox!.height / 2);
    await page.mouse.down();
    await page.mouse.move(stripBox!.x + stripBox!.width * 0.542, stripBox!.y + stripBox!.height / 2, { steps: 5 });
    await page.mouse.up();
    await page.waitForFunction(() => {
      const s = window.__TIMEBRUSH__!.snapshot() as Record<string, any>;
      return s.phase === 'ready' && s.slotCount >= 21;
    });
    const afterScrub = (await page.evaluate(() => window.__TIMEBRUSH__!.snapshot())) as Record<string, any>;
    expect(afterScrub.slotCount).toBeGreaterThanOrEqual(21);

    // Export Working Photo PNG and HD Time Map PNG and verify valid PNG dimensions!
    await page.getByTestId('export').click();
    await page.locator('#exp-size-work').click();
    const [photoDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-photo').click(),
    ]);
    const photoPath = await photoDownload.path();
    expect(photoPath).toBeTruthy();
    const photoBuf = await fs.readFile(photoPath!);
    const photoDims = parsePngDimensions(photoBuf);
    expect(photoDims.width).toBe(960);
    expect(photoDims.height).toBe(540);

    // Export HD Time Map PNG
    await page.locator('#exp-size-hd').click();
    const [timeDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-time-map').click(),
    ]);
    const timePath = await timeDownload.path();
    expect(timePath).toBeTruthy();
    const timeBuf = await fs.readFile(timePath!);
    const timeDims = parsePngDimensions(timeBuf);
    expect(timeDims.width).toBe(1920);
    expect(timeDims.height).toBe(1080);

    expect(pageErrors).toEqual([]);
  });
});
