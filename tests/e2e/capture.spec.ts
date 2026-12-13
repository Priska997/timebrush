// Real-browser 1920x1080 asset capture for Step 3 Video-as-Code launch promo (PLAN.md §7).
// Run via: npm run capture

import fs from 'node:fs/promises';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const CAPTURE_DIR = path.join(ROOT, '.artifacts', 'capture');

test.describe('@capture Real TimeBrush 1920x1080 launch assets', () => {
  test.use({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
  });

  test('captures authentic UI frames, HD PNGs, provenance clicks, alignment, coverage & 4-pose Stride Clone', async ({
    browser,
    baseURL,
  }) => {
    await fs.mkdir(CAPTURE_DIR, { recursive: true });
    const manifest = JSON.parse(
      await fs.readFile(path.join(ROOT, 'public/demos/manifest.json'), 'utf8')
    );
    const streetDemo = manifest.demos.find((d: { id: string }) => d.id === 'crowd-street');
    const strideDemo = manifest.demos.find((d: { id: string }) => d.id === 'stride-clone');

    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1,
      recordVideo: {
        dir: CAPTURE_DIR,
        size: { width: 1920, height: 1080 },
      },
    });
    const page = await context.newPage();

    const captureMeta: Record<string, any> = {
      capturedAt: new Date().toISOString(),
      viewport: { width: 1920, height: 1080 },
      shots: {},
    };

    // 01: Busy Street cold open -> wait until ready + sweep finishes
    await page.goto(baseURL!);
    await page.waitForFunction(() => Boolean(window.__TIMEBRUSH__));
    await page.evaluate(() => window.__TIMEBRUSH__!.whenReady());
    // Wait for 400ms reveal sweep to finish smoothly
    await page.waitForTimeout(550);

    const streetSnap = (await page.evaluate(() => window.__TIMEBRUSH__!.snapshot())) as Record<string, any>;
    captureMeta.streetTimings = streetSnap.timings;
    await page.screenshot({ path: path.join(CAPTURE_DIR, '01-street-clean-ui.png') });

    // 02: Before / 50% Split / After comparison UI
    await page.getByTestId('compare').click();
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(CAPTURE_DIR, '02-street-split-50.png') });
    await page.getByTestId('compare').click();
    await page.waitForTimeout(100);

    // Export HD clean empty street PNG + HD Source Time Map PNG
    await page.getByTestId('export').click();
    await page.locator('#exp-size-hd').click();
    const [dlStreetPhoto] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-photo').click(),
    ]);
    await dlStreetPhoto.saveAs(path.join(CAPTURE_DIR, '02-street-empty-hd.png'));

    const [dlStreetTime] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-time-map').click(),
    ]);
    await dlStreetTime.saveAs(path.join(CAPTURE_DIR, '02-street-timemap-hd.png'));
    await page.keyboard.press('Escape'); // close export popover

    // 03: Provenance clicks — click 3 distinct spots showing 3 different real timestamps!
    const provenancePoints = [
      streetDemo.inspectPoints[0],
      streetDemo.inspectPoints[1],
      { id: 'cafe-awning', label: 'Café sidewalk', x: 248, y: 342 },
    ];
    captureMeta.provenance = [];
    for (let idx = 0; idx < provenancePoints.length; idx++) {
      const pt = provenancePoints[idx];
      const c = await page.evaluate(({ x, y }) => window.__TIMEBRUSH__!.imageToClient(x, y), pt);
      await page.mouse.move(c!.clientX, c!.clientY, { steps: 10 });
      await page.mouse.click(c!.clientX, c!.clientY);
      await page.waitForTimeout(200);
      const probe = (await page.evaluate(({ x, y }) => window.__TIMEBRUSH__!.probe(x, y), pt)) as Record<string, any>;
      const timeText = await page.getByTestId('source-time').textContent();
      await page.screenshot({ path: path.join(CAPTURE_DIR, `03-provenance-${idx + 1}-${pt.id}.png`) });
      captureMeta.provenance.push({
        ...pt,
        timeText,
        effectiveFrameId: probe.effectiveFrameId,
        qx: probe.qx,
        qy: probe.qy,
        support: probe.support,
      });
    }

    // Also capture Time Map UI view on Busy Street
    await page.getByTestId('time-map').click();
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(CAPTURE_DIR, '03-street-timemap-ui.png') });
    await page.getByTestId('time-map').click();

    // 04: Alignment Off vs On UI screenshots
    await page.getByTestId('align').click();
    await page.evaluate(() => window.__TIMEBRUSH__!.whenReady());
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(CAPTURE_DIR, '04-alignment-off-ui.png') });
    await page.getByTestId('align').click();
    await page.evaluate(() => window.__TIMEBRUSH__!.whenReady());
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(CAPTURE_DIR, '04-alignment-on-ui.png') });

    // 05: Blocked Corner honest coverage warning screenshot
    await page.getByTestId('demo-blocked').click();
    await page.evaluate(() => window.__TIMEBRUSH__!.whenReady());
    await page.waitForTimeout(200);
    const blockedSnap = (await page.evaluate(() => window.__TIMEBRUSH__!.snapshot())) as Record<string, any>;
    captureMeta.blockedStablePct = Number((blockedSnap.stableEvidenceRatio * 100).toFixed(1));
    await page.screenshot({ path: path.join(CAPTURE_DIR, '05-warning-blocked-ui.png') });

    // 06: Stride Clone — empty bridge -> step-by-step painting 4 runner poses -> HD exports -> inspect shoe
    await page.getByTestId('demo-stride').click();
    await page.evaluate(() => window.__TIMEBRUSH__!.whenReady());
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(CAPTURE_DIR, '06-stride-empty-bridge-ui.png') });

    const strokes = strideDemo.recommendedStrokes;
    for (let i = 0; i < strokes.length; i++) {
      const st = strokes[i];
      await page.getByTestId(`sample-${st.sampleIndex}`).click();
      await page.waitForTimeout(120);
      if (i === 0) {
        await page.screenshot({ path: path.join(CAPTURE_DIR, '06-stride-ghost-preview-ui.png') });
      }
      const p0 = await page.evaluate(({ x, y }) => window.__TIMEBRUSH__!.imageToClient(x, y), st.points[0]);
      const p1 = await page.evaluate(({ x, y }) => window.__TIMEBRUSH__!.imageToClient(x, y), st.points[1]);
      const p2 = await page.evaluate(({ x, y }) => window.__TIMEBRUSH__!.imageToClient(x, y), st.points[2]);
      await page.mouse.move(p0!.clientX, p0!.clientY, { steps: 6 });
      await page.mouse.down();
      await page.mouse.move(p1!.clientX, p1!.clientY, { steps: 10 });
      await page.mouse.move(p2!.clientX, p2!.clientY, { steps: 10 });
      await page.mouse.up();
      await page.waitForTimeout(160);
      await page.screenshot({ path: path.join(CAPTURE_DIR, `06-stride-pose-${i + 1}-ui.png`) });
    }

    // Turn off Ghost & switch to Inspect, click 2nd runner's torso/shoe to prove brushed pixel provenance!
    await page.getByTestId('inspect').click();
    const shoePt = strokes[1].points[1];
    const shoeClient = await page.evaluate(({ x, y }) => window.__TIMEBRUSH__!.imageToClient(x, y), shoePt);
    await page.mouse.click(shoeClient!.clientX, shoeClient!.clientY);
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(CAPTURE_DIR, '06-stride-4clones-inspect-ui.png') });

    // Export HD 4-clone Photo PNG + HD 4-clone Source Time Map PNG
    await page.getByTestId('export').click();
    await page.locator('#exp-size-hd').click();
    const [dlStridePhoto] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-photo').click(),
    ]);
    await dlStridePhoto.saveAs(path.join(CAPTURE_DIR, '07-stride-4clones-hd.png'));

    const [dlStrideTime] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('export-time-map').click(),
    ]);
    await dlStrideTime.saveAs(path.join(CAPTURE_DIR, '07-stride-4clones-timemap-hd.png'));

    const video = page.video();
    await context.close();
    if (video) {
      const vidPath = await video.path();
      const targetVid = path.join(CAPTURE_DIR, '00-full-session-recording.webm');
      await fs.rename(vidPath, targetVid);
      captureMeta.sessionVideo = '00-full-session-recording.webm';
    }

    await fs.writeFile(
      path.join(CAPTURE_DIR, 'capture-manifest.json'),
      JSON.stringify(captureMeta, null, 2) + '\n'
    );
    expect(captureMeta.provenance).toHaveLength(3);
  });
});
