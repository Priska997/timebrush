// Stroke history stack with deterministic undo/redo, clear-edits action, and memory budget enforcement.

import type { BrushStroke } from './brush.ts';
import type { DirtyRect } from '../engine/maps.ts';

export type HistoryEntry =
  | { kind: 'stroke'; stroke: BrushStroke }
  | { kind: 'clear'; id: number };

export class EditHistory {
  private entries: HistoryEntry[] = [];
  private cursor = 0;
  private nextId = 1;
  private budgetBytes: number;

  constructor(budgetBytes = 8 * 1024 * 1024) {
    this.budgetBytes = budgetBytes;
  }

  setBudgetBytes(bytes: number): void {
    this.budgetBytes = bytes;
  }

  getCursor(): number {
    return this.cursor;
  }

  getLength(): number {
    return this.entries.length;
  }

  canUndo(): boolean {
    return this.cursor > 0;
  }

  canRedo(): boolean {
    return this.cursor < this.entries.length;
  }

  hasEdits(): boolean {
    return this.getActiveStrokes().length > 0;
  }

  estimateBytes(): number {
    let total = 64;
    for (const e of this.entries) {
      if (e.kind === 'clear') {
        total += 48;
      } else {
        // ~16 bytes per point + 128 bytes object overhead
        total += 128 + e.stroke.points.length * 16;
      }
    }
    return total;
  }

  allocateStrokeId(): number {
    return this.nextId++;
  }

  pushStroke(stroke: BrushStroke): { ok: true } | { ok: false; message: string } {
    const incomingBytes = 128 + stroke.points.length * 16;
    // Truncate redo tail before checking budget
    const kept = this.entries.slice(0, this.cursor);
    let keptBytes = 64;
    for (const e of kept) {
      keptBytes += e.kind === 'clear' ? 48 : 128 + e.stroke.points.length * 16;
    }
    if (keptBytes + incomingBytes > this.budgetBytes) {
      return {
        ok: false,
        message: 'Edit history memory limit reached. Export your photo or discard history to continue painting.',
      };
    }
    this.entries = kept;
    this.entries.push({ kind: 'stroke', stroke });
    this.cursor = this.entries.length;
    return { ok: true };
  }

  pushClearEdits(): boolean {
    if (!this.hasEdits()) return false;
    this.entries = this.entries.slice(0, this.cursor);
    this.entries.push({ kind: 'clear', id: this.nextId++ });
    this.cursor = this.entries.length;
    return true;
  }

  undo(): { changed: boolean; affectedRect: DirtyRect | null } {
    if (!this.canUndo()) return { changed: false, affectedRect: null };
    const undone = this.entries[this.cursor - 1];
    this.cursor--;
    if (undone.kind === 'stroke') {
      return { changed: true, affectedRect: { ...undone.stroke.bbox } };
    }
    return { changed: true, affectedRect: null }; // full crop replay
  }

  redo(): { changed: boolean; affectedRect: DirtyRect | null } {
    if (!this.canRedo()) return { changed: false, affectedRect: null };
    const redone = this.entries[this.cursor];
    this.cursor++;
    if (redone.kind === 'stroke') {
      return { changed: true, affectedRect: { ...redone.stroke.bbox } };
    }
    return { changed: true, affectedRect: null };
  }

  discardAll(): void {
    this.entries = [];
    this.cursor = 0;
  }

  /**
   * Returns strokes active after the last 'clear' entry at or before cursor.
   */
  getActiveStrokes(): BrushStroke[] {
    let start = 0;
    for (let i = this.cursor - 1; i >= 0; i--) {
      if (this.entries[i].kind === 'clear') {
        start = i + 1;
        break;
      }
    }
    const out: BrushStroke[] = [];
    for (let i = start; i < this.cursor; i++) {
      const e = this.entries[i];
      if (e.kind === 'stroke') out.push(e.stroke);
    }
    return out;
  }

  /**
   * All frameIds referenced anywhere in undo OR redo stack (so extra-frame slots
   * referenced by redo are never silently evicted).
   */
  getReferencedFrameIds(): Set<number> {
    const ids = new Set<number>();
    for (const e of this.entries) {
      if (e.kind === 'stroke' && e.stroke.mode === 'paint') {
        ids.add(e.stroke.frameId);
      }
    }
    return ids;
  }
}
