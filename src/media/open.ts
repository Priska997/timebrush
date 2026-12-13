// Manifest loader and local/built-in video source opening (PLAN.md §3).

export interface DemoInspectPoint {
  id: string;
  label: string;
  x: number;
  y: number;
}

export interface DemoRecommendedStroke {
  sampleIndex: number;
  frame: number;
  time: number;
  brushDiameter: number;
  bbox: { x: number; y: number; width: number; height: number };
  points: { x: number; y: number }[];
}

export interface DemoEntry {
  id: string;
  title: string;
  subtitle: string;
  hiddenFromTopBar?: boolean;
  fps: number;
  frameCount: number;
  duration: number;
  width: number;
  height: number;
  workWidth: number;
  workHeight: number;
  mp4: string;
  webm: string;
  poster?: string;
  sampleIndices: number[];
  posterSampleIndex: number;
  posterFrame: number;
  inspectPoints?: DemoInspectPoint[];
  recommendedStrokes?: DemoRecommendedStroke[];
}

export interface DemoManifest {
  version: number;
  seed: string;
  demos: DemoEntry[];
}

export interface OpenedSource {
  id: string;
  title: string;
  kind: 'demo' | 'local';
  codec: 'mp4' | 'webm' | 'local';
  blobUrl: string;
  demoEntry?: DemoEntry;
  fileSizeBytes?: number;
  fileName?: string;
}

export function resolvePublicUrl(relPath: string): string {
  const base = import.meta.env.BASE_URL || './';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const cleanRel = relPath.replace(/^\/+/, '');
  return new URL(`${normalizedBase}${cleanRel}`, document.baseURI).toString();
}

let manifestCache: DemoManifest | null = null;

export async function loadDemoManifest(): Promise<DemoManifest> {
  if (manifestCache) return manifestCache;
  const url = resolvePublicUrl('demos/manifest.json');
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to load demo manifest (${res.status})`);
  }
  manifestCache = (await res.json()) as DemoManifest;
  return manifestCache;
}

export function pickPreferredDemoCodecs(video: HTMLVideoElement): ('mp4' | 'webm')[] {
  const canMp4 = video.canPlayType('video/mp4; codecs="avc1.640028"');
  const canWebm = video.canPlayType('video/webm; codecs="vp9"');
  const order: ('mp4' | 'webm')[] = [];
  if (canMp4 === 'probably') order.push('mp4');
  if (canWebm === 'probably') order.push('webm');
  if (!order.includes('mp4') && canMp4 === 'maybe') order.push('mp4');
  if (!order.includes('webm') && canWebm === 'maybe') order.push('webm');
  if (!order.includes('mp4')) order.push('mp4');
  if (!order.includes('webm')) order.push('webm');
  return order;
}

/**
 * Fetches a same-origin built-in demo as a single Blob to avoid 20 Range round-trips while seeking.
 */
export async function fetchDemoBlobSource(
  demo: DemoEntry,
  codec: 'mp4' | 'webm',
  signal?: AbortSignal
): Promise<OpenedSource> {
  const rel = codec === 'mp4' ? demo.mp4 : demo.webm;
  const url = resolvePublicUrl(rel);
  const res = await fetch(url, { signal });
  if (!res.ok) {
    throw new Error(`Could not fetch demo clip ${demo.id} (${codec}): HTTP ${res.status}`);
  }
  const blob = await res.blob();
  const blobUrl = URL.createObjectURL(blob);
  return {
    id: demo.id,
    title: demo.title,
    kind: 'demo',
    codec,
    blobUrl,
    demoEntry: demo,
    fileSizeBytes: blob.size,
  };
}

export function openLocalFileSource(file: File): OpenedSource {
  const blobUrl = URL.createObjectURL(file);
  return {
    id: `local:${file.name}`,
    title: file.name,
    kind: 'local',
    codec: 'local',
    blobUrl,
    fileSizeBytes: file.size,
    fileName: file.name,
  };
}
