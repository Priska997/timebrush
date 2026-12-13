// Deterministic xorshift32 PRNG and shared scene math helpers.
// Executed both in Node (for metadata/verification) and serialized into Chromium canvas renderer.

export const DEMO_SEED = 0x54425231; // "TBR1"

export function createRng(seed = DEMO_SEED) {
  let state = seed >>> 0;
  if (state === 0) state = 1;
  return function next() {
    state ^= (state << 13) >>> 0;
    state ^= state >>> 17;
    state ^= (state << 5) >>> 0;
    return (state >>> 0) / 4294967296;
  };
}

export function computeSampleIndices(frameCount, sampleCount = 20) {
  const out = [];
  for (let i = 0; i < sampleCount; i++) {
    out.push(Math.floor(((i + 0.5) * frameCount) / sampleCount));
  }
  return out;
}

export function streetJitterWorkPx(k) {
  const jx = Math.round(
    3 * Math.sin((2 * Math.PI * k) / 119) + Math.sin((2 * Math.PI * k) / 47)
  );
  const jy = Math.round(2 * Math.sin((2 * Math.PI * k) / 83));
  return { x: jx, y: jy };
}
