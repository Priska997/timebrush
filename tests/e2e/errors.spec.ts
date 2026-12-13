import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';

test.describe('Error recovery & invalid file handling', () => {
  test('surfaces a clear recoverable error for corrupt video files and recovers on demo switch', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');
    await page.waitForFunction(() => Boolean(window.__TIMEBRUSH__));
    await page.evaluate(() => window.__TIMEBRUSH__!.whenReady());

    const badPath = path.join(os.tmpdir(), 'timebrush-corrupt-test.mp4');
    await fs.writeFile(badPath, Buffer.from('not-a-valid-video-stream'));

    await page.getByTestId('file-input').setInputFiles(badPath);
    await expect(page.getByTestId('error')).toBeVisible();

    const failSnap = (await page.evaluate(() => window.__TIMEBRUSH__!.snapshot())) as Record<string, any>;
    expect(failSnap.phase).toBe('failed');
    expect(failSnap.errorMessage).toBeTruthy();

    // Recover cleanly by clicking Busy Street demo
    await page.getByTestId('demo-street').click();
    await page.evaluate(() => window.__TIMEBRUSH__!.whenReady());
    const recovered = (await page.evaluate(() => window.__TIMEBRUSH__!.snapshot())) as Record<string, any>;
    expect(recovered.phase).toBe('ready');
    expect(recovered.sourceId).toBe('crowd-street');
    await expect(page.getByTestId('error')).toBeHidden();

    await fs.rm(badPath, { force: true });
    expect(pageErrors).toEqual([]);
  });
});
