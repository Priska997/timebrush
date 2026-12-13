// Keyboard shortcuts contract (PLAN.md §6).
// Ignores editable inputs, IME composition, and key-repeat mode toggles.

import type { TimeBrushSession } from '../session.ts';

export interface KeyHandlers {
  onOpenFilePicker: () => void;
  onToggleExportMenu: () => void;
  onClosePopovers: () => boolean;
  onRedrawOverlay: () => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

export function installKeyboardShortcuts(
  session: TimeBrushSession,
  handlers: KeyHandlers
): () => void {
  const onKeyDown = (ev: KeyboardEvent) => {
    if (ev.isComposing) return;
    if (isEditableTarget(ev.target)) return;

    const mod = ev.metaKey || ev.ctrlKey;
    const key = ev.key.toLowerCase();

    // Spacebar hold -> temporary Before preview
    if (ev.code === 'Space' && !mod && !ev.altKey) {
      ev.preventDefault();
      if (!ev.repeat && session.phase === 'ready') {
        session.spaceHoldBefore = true;
        handlers.onRedrawOverlay();
      }
      return;
    }

    // Escape cascade: active stroke -> close popovers -> unlock inspect -> cancel active job
    if (ev.key === 'Escape') {
      ev.preventDefault();
      if (session.cancelDraftStroke()) {
        handlers.onRedrawOverlay();
        return;
      }
      if (handlers.onClosePopovers()) return;
      if (session.inspectLocked) {
        session.unlockInspect();
        handlers.onRedrawOverlay();
        return;
      }
      session.cancelActiveJob();
      return;
    }

    // Cmd/Ctrl+O -> open local video
    if (mod && key === 'o') {
      ev.preventDefault();
      handlers.onOpenFilePicker();
      return;
    }

    // Cmd/Ctrl+S -> open export menu
    if (mod && key === 's') {
      ev.preventDefault();
      handlers.onToggleExportMenu();
      return;
    }

    // Cmd/Ctrl+Z & Cmd/Ctrl+Shift+Z -> Undo / Redo
    if (mod && key === 'z') {
      ev.preventDefault();
      if (ev.shiftKey) session.redo();
      else session.undo();
      return;
    }

    if (mod || ev.altKey) return;

    // Brush size [ and ] (allow repeat!)
    if (ev.key === '[') {
      ev.preventDefault();
      session.setBrushDiameter(session.brushDiameter - 12);
      return;
    }
    if (ev.key === ']') {
      ev.preventDefault();
      session.setBrushDiameter(session.brushDiameter + 12);
      return;
    }

    // ArrowLeft / ArrowRight step between base samples (when slider isn't focused)
    if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
      const target = ev.target as HTMLElement | null;
      if (target?.getAttribute('role') === 'slider') return;
      ev.preventDefault();
      const baseSlots = session.slots.filter((s) => s.isBase);
      if (baseSlots.length === 0) return;
      const curIdx = Math.max(0, baseSlots.findIndex((s) => s.id === session.brushFrameId));
      const nextIdx =
        ev.key === 'ArrowLeft'
          ? Math.max(0, curIdx - 1)
          : Math.min(baseSlots.length - 1, curIdx + 1);
      session.selectBrushFrameById(baseSlots[nextIdx].id);
      return;
    }

    // Non-repeating single-key mode toggles
    if (ev.repeat) return;

    if (key === 'i') {
      session.setTool('inspect');
    } else if (key === 'b') {
      session.setTool('brush');
    } else if (key === 'e') {
      session.setTool('erase');
    } else if (key === 'g') {
      session.setGhostEnabled(!session.ghostEnabled);
    } else if (key === 'a') {
      void session.toggleAlignment(!session.alignEnabled);
    } else if (key === 'c') {
      session.setCoverageOverlay(!session.coverageOverlay);
    } else if (key === 't') {
      session.setViewMode(session.viewMode === 'time-map' ? 'photo' : 'time-map');
    } else if (key === 'v') {
      session.setCompareEnabled(!session.compareEnabled);
    }
  };

  const onKeyUp = (ev: KeyboardEvent) => {
    if (ev.code === 'Space' && session.spaceHoldBefore) {
      session.spaceHoldBefore = false;
      handlers.onRedrawOverlay();
    }
  };

  const onBlur = () => {
    if (session.spaceHoldBefore) {
      session.spaceHoldBefore = false;
      handlers.onRedrawOverlay();
    }
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);

  return () => {
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onBlur);
  };
}
