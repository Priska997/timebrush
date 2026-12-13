// TimeBrush entry point: wires workbench DOM, Session state machine, Stage, Inspector,
// Timeline, Drag-and-Drop local video, Export popover, and test-only Debug bridge.

import { installDebugBridge } from './debug.ts';
import { TimeBrushSession } from './session.ts';
import { InspectorController } from './ui/inspector.ts';
import { installKeyboardShortcuts } from './ui/keys.ts';
import { StageController } from './ui/stage.ts';
import { TimelineController } from './ui/timeline.ts';

function main(): void {
  const videoEl = document.getElementById('decoder-video') as HTMLVideoElement;
  const session = new TimeBrushSession(videoEl);
  const stage = new StageController(session);
  const inspector = new InspectorController(session);
  const timeline = new TimelineController(session);

  installDebugBridge(session, (x, y) => stage.imageToClient(x, y));

  // DOM references
  const appEl = document.getElementById('app')!;
  const fileInput = document.getElementById('file-input') as HTMLInputElement;
  const btnDemoStreet = document.getElementById('btn-demo-street') as HTMLButtonElement;
  const btnDemoStride = document.getElementById('btn-demo-stride') as HTMLButtonElement;
  const btnWhyWarnings = document.getElementById('btn-why-warnings') as HTMLButtonElement;
  const btnOpenVideo = document.getElementById('btn-open-video') as HTMLButtonElement;

  const btnInspect = document.getElementById('btn-tool-inspect') as HTMLButtonElement;
  const btnBrush = document.getElementById('btn-tool-brush') as HTMLButtonElement;
  const btnErase = document.getElementById('btn-tool-erase') as HTMLButtonElement;
  const btnUndo = document.getElementById('btn-undo') as HTMLButtonElement;
  const btnRedo = document.getElementById('btn-redo') as HTMLButtonElement;
  const btnClearEdits = document.getElementById('btn-clear-edits') as HTMLButtonElement;
  const btnDiscardHistory = document.getElementById('btn-discard-history') as HTMLButtonElement;

  const btnAlign = document.getElementById('btn-align') as HTMLButtonElement;
  const alignInd = document.getElementById('align-ind')!;
  const btnCoverage = document.getElementById('btn-coverage') as HTMLButtonElement;
  const coverageValueEl = document.getElementById('coverage-value')!;
  const btnTimeMap = document.getElementById('btn-time-map') as HTMLButtonElement;
  const btnCompare = document.getElementById('btn-compare') as HTMLButtonElement;

  const btnExportToggle = document.getElementById('btn-export-toggle') as HTMLButtonElement;
  const exportPopover = document.getElementById('export-popover')!;
  const expSizeHd = document.getElementById('exp-size-hd') as HTMLButtonElement;
  const expSizeWork = document.getElementById('exp-size-work') as HTMLButtonElement;
  const expHdDims = document.getElementById('exp-hd-dims')!;
  const expWorkDims = document.getElementById('exp-work-dims')!;
  const btnExportPhoto = document.getElementById('btn-export-photo') as HTMLButtonElement;
  const btnExportTimeMap = document.getElementById('btn-export-time-map') as HTMLButtonElement;
  const exportProgressEl = document.getElementById('export-progress')!;
  const exportDownloadWrap = document.getElementById('export-download-wrap')!;
  const exportDownloadLink = document.getElementById('export-download-link') as HTMLAnchorElement;

  const statusEl = document.getElementById('stage-status')!;
  const cancelBtn = document.getElementById('btn-cancel-job') as HTMLButtonElement;
  const errorEl = document.getElementById('stage-error')!;
  const toastEl = document.getElementById('stage-toast')!;
  const dropZoneEl = document.getElementById('drop-zone')!;

  let selectedExportScale: 'hd' | 'work' = 'hd';
  let toastTimer: number | null = null;

  const showToast = (msg: string) => {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    if (toastTimer !== null) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toastEl.hidden = true;
      toastTimer = null;
    }, 4000);
  };

  const confirmSwitchIfEdited = (): boolean => {
    if (!session.history.hasEdits()) return true;
    return window.confirm('Switch clip and discard your Time Brush edits?');
  };

  const closeExportPopover = (): boolean => {
    if (exportPopover.hidden) return false;
    exportPopover.hidden = true;
    btnExportToggle.setAttribute('aria-expanded', 'false');
    return true;
  };

  const openExportPopover = () => {
    const dims = session.getExportDimensionSummary();
    expWorkDims.textContent = dims.workW > 0 ? `${dims.workW}×${dims.workH}` : '—';
    expHdDims.textContent = dims.canHd ? `${dims.hdW}×${dims.hdH}` : 'Same as work';
    expSizeHd.disabled = !dims.canHd;
    if (!dims.canHd && selectedExportScale === 'hd') {
      selectedExportScale = 'work';
    }
    syncExportScaleButtons();
    exportPopover.hidden = false;
    btnExportToggle.setAttribute('aria-expanded', 'true');
  };

  const syncExportScaleButtons = () => {
    expSizeHd.classList.toggle('is-active', selectedExportScale === 'hd');
    expSizeWork.classList.toggle('is-active', selectedExportScale === 'work');
  };

  // --- Button wiring ---

  btnDemoStreet.addEventListener('click', () => {
    if (session.source?.id === 'crowd-street' && session.phase === 'ready') return;
    if (!confirmSwitchIfEdited()) return;
    session.markUserInteracted();
    const demo = session.getDemoEntry('crowd-street');
    stage.updatePosterForDemo(demo?.poster);
    void session.openDemo('crowd-street');
  });

  btnDemoStride.addEventListener('click', () => {
    if (session.source?.id === 'stride-clone' && session.phase === 'ready') return;
    if (!confirmSwitchIfEdited()) return;
    session.markUserInteracted();
    const demo = session.getDemoEntry('stride-clone');
    stage.updatePosterForDemo(demo?.poster);
    void session.openDemo('stride-clone');
  });

  btnWhyWarnings.addEventListener('click', () => {
    if (session.source?.id === 'blocked-corner' && session.phase === 'ready') {
      session.setCoverageOverlay(true);
      return;
    }
    if (!confirmSwitchIfEdited()) return;
    session.markUserInteracted();
    void session.openDemo('blocked-corner');
  });

  btnOpenVideo.addEventListener('click', () => {
    session.markUserInteracted();
    fileInput.value = '';
    fileInput.click();
  });

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    if (!confirmSwitchIfEdited()) return;
    void session.openLocalFile(file);
  });

  // Drag & drop local video onto workbench
  let dragDepth = 0;
  window.addEventListener('dragenter', (ev) => {
    if (!ev.dataTransfer?.types.includes('Files')) return;
    ev.preventDefault();
    dragDepth++;
    dropZoneEl.hidden = false;
  });
  window.addEventListener('dragover', (ev) => {
    if (!ev.dataTransfer?.types.includes('Files')) return;
    ev.preventDefault();
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropZoneEl.hidden = true;
  });
  window.addEventListener('drop', (ev) => {
    ev.preventDefault();
    dragDepth = 0;
    dropZoneEl.hidden = true;
    const file = ev.dataTransfer?.files?.[0];
    if (!file) return;
    if (!confirmSwitchIfEdited()) return;
    session.markUserInteracted();
    void session.openLocalFile(file);
  });

  // Tool & View buttons
  btnInspect.addEventListener('click', () => session.setTool('inspect'));
  btnBrush.addEventListener('click', () => session.setTool('brush'));
  btnErase.addEventListener('click', () => session.setTool('erase'));
  btnUndo.addEventListener('click', () => session.undo());
  btnRedo.addEventListener('click', () => session.redo());
  btnClearEdits.addEventListener('click', () => session.clearEdits());
  btnDiscardHistory.addEventListener('click', () => {
    if (window.confirm('Discard undo/redo history and release extra frame slots?')) {
      session.discardHistory();
    }
  });

  btnAlign.addEventListener('click', () => {
    void session.toggleAlignment(!session.alignEnabled);
  });
  btnCoverage.addEventListener('click', () => {
    session.setCoverageOverlay(!session.coverageOverlay);
  });
  btnTimeMap.addEventListener('click', () => {
    session.setViewMode(session.viewMode === 'time-map' ? 'photo' : 'time-map');
  });
  btnCompare.addEventListener('click', () => {
    session.setCompareEnabled(!session.compareEnabled);
  });
  cancelBtn.addEventListener('click', () => session.cancelActiveJob());

  // Export popover wiring
  btnExportToggle.addEventListener('click', (ev) => {
    ev.stopPropagation();
    if (exportPopover.hidden) openExportPopover();
    else closeExportPopover();
  });
  document.addEventListener('click', (ev) => {
    if (!exportPopover.hidden && !exportPopover.contains(ev.target as Node) && ev.target !== btnExportToggle) {
      closeExportPopover();
    }
  });
  expSizeHd.addEventListener('click', () => {
    selectedExportScale = 'hd';
    syncExportScaleButtons();
  });
  expSizeWork.addEventListener('click', () => {
    selectedExportScale = 'work';
    syncExportScaleButtons();
  });
  btnExportPhoto.addEventListener('click', () => {
    exportDownloadWrap.hidden = true;
    void session.runExport('photo', selectedExportScale);
  });
  btnExportTimeMap.addEventListener('click', () => {
    exportDownloadWrap.hidden = true;
    void session.runExport('time-map', selectedExportScale);
  });

  installKeyboardShortcuts(session, {
    onOpenFilePicker: () => {
      fileInput.value = '';
      fileInput.click();
    },
    onToggleExportMenu: () => {
      if (exportPopover.hidden) openExportPopover();
      else closeExportPopover();
    },
    onClosePopovers: closeExportPopover,
    onRedrawOverlay: () => stage.renderOverlay(),
  });

  // --- Reactive UI synchronization ---
  const renderToolbarAndStatus = () => {
    const busy =
      session.phase === 'opening' ||
      session.phase === 'sampling' ||
      session.phase === 'aligning' ||
      session.phase === 'solving' ||
      session.phase === 'fetchingFrame' ||
      session.phase === 'exporting';
    const ready = session.phase === 'ready';

    appEl.dataset.viewMode = session.viewMode;

    // Demo tabs active states
    btnDemoStreet.classList.toggle('is-active', session.source?.id === 'crowd-street');
    btnDemoStride.classList.toggle('is-active', session.source?.id === 'stride-clone');

    // Tool buttons
    btnInspect.classList.toggle('is-active', session.tool === 'inspect');
    btnBrush.classList.toggle('is-active', session.tool === 'brush');
    btnErase.classList.toggle('is-active', session.tool === 'erase');

    btnInspect.disabled = !ready;
    btnBrush.disabled = !ready;
    btnErase.disabled = !ready;
    btnUndo.disabled = !ready || !session.history.canUndo();
    btnRedo.disabled = !ready || !session.history.canRedo();
    btnClearEdits.disabled = !ready || !session.history.hasEdits();
    btnDiscardHistory.hidden = session.history.getLength() === 0;
    btnDiscardHistory.disabled = !ready;

    // Align / Coverage / Time map / Compare
    btnAlign.disabled = !ready;
    btnAlign.classList.toggle('is-active', session.alignEnabled);
    btnAlign.setAttribute('aria-pressed', String(session.alignEnabled));
    alignInd.textContent = session.alignEnabled ? 'On' : 'Off';

    btnCoverage.disabled = !ready;
    btnCoverage.classList.toggle('is-active', session.coverageOverlay);
    btnCoverage.setAttribute('aria-pressed', String(session.coverageOverlay));
    coverageValueEl.textContent =
      session.validPixelCount > 0 ? `${(session.stableEvidenceRatio * 100).toFixed(1)}%` : '—';

    btnTimeMap.disabled = !ready;
    btnTimeMap.classList.toggle('is-active', session.viewMode === 'time-map');
    btnTimeMap.setAttribute('aria-pressed', String(session.viewMode === 'time-map'));

    btnCompare.disabled = !ready;
    btnCompare.classList.toggle('is-active', session.compareEnabled);
    btnCompare.setAttribute('aria-pressed', String(session.compareEnabled));

    btnExportToggle.disabled = !ready && session.phase !== 'exporting';
    btnExportPhoto.disabled = !ready;
    btnExportTimeMap.disabled = !ready;

    // Export progress
    if (session.phase === 'exporting' && session.exportProgressText) {
      exportProgressEl.textContent = session.exportProgressText;
      exportProgressEl.hidden = false;
    } else {
      exportProgressEl.hidden = true;
    }

    // Stage HUD status text & cancel button
    cancelBtn.hidden = !busy;
    errorEl.hidden = !session.errorMessage;
    if (session.errorMessage) {
      errorEl.textContent = session.errorMessage;
    }

    if (busy) {
      statusEl.textContent = session.exportProgressText || session.progressText || 'Working…';
    } else if (session.phase === 'failed') {
      statusEl.textContent = 'Could not process clip';
    } else if (ready) {
      const parts: string[] = [];
      if (session.alignNotice) {
        parts.push(session.alignNotice);
      } else if (session.tool === 'brush') {
        parts.push(
          session.source?.id === 'stride-clone'
            ? 'Scrub the filmstrip (or click the amber dots) and paint the runner across multiple moments'
            : 'Scrub to any moment and paint directly onto the photo — every pixel stays 100% real'
        );
      } else if (session.tool === 'erase') {
        parts.push('Paint to restore the clean background plate');
      } else if (session.viewMode === 'time-map') {
        parts.push('Source Time Map — each pixel is colored by the exact video timestamp it came from');
      } else {
        parts.push('Click a pixel to see its source frame · Hold Space for Before');
      }
      if (session.skippedStrokePixels > 0) {
        parts.push(`(${session.skippedStrokePixels} brushed px outside aligned overlap skipped)`);
      }
      statusEl.textContent = parts.join(' · ');
    }
  };

  session.subscribe((ev) => {
    if (ev.type === 'state') {
      renderToolbarAndStatus();
      stage.renderPhoto();
      timeline.render();
      inspector.render();
    } else if (ev.type === 'photoDirty') {
      stage.renderPhoto(ev.dirty);
    } else if (ev.type === 'inspect') {
      inspector.render();
      timeline.render();
      stage.renderOverlay();
    } else if (ev.type === 'revealSweep') {
      stage.startRevealSweep();
    } else if (ev.type === 'toast' && ev.toast) {
      showToast(ev.toast);
    } else if (ev.type === 'exportReady' && ev.exportUrl && ev.exportFilename) {
      exportDownloadLink.href = ev.exportUrl;
      exportDownloadLink.download = ev.exportFilename;
      exportDownloadLink.textContent = `Download ${ev.exportFilename}`;
      exportDownloadWrap.hidden = false;
      // Also trigger direct click for desktop browsers while keeping visible link for Safari
      exportDownloadLink.click();
    }
  });

  renderToolbarAndStatus();
  void session.init();
}

main();
