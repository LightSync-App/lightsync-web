import { holdToConfirm, showOriginDialog } from './ui-motion.js';

const STORAGE_KEY = 'crowdsync.controller.workspace.v2';
const LAYOUT_PRESETS_KEY = 'crowdsync.controller.workspace-presets.v1';
const THEME_KEY = 'crowdsync.controller.theme.v1';
const PERFORMANCE_KEY = 'crowdsync.controller.performance.v1';
const WORKSPACE_MODE_KEY = 'crowdsync.controller.workspace-mode.v1';
const WORKSPACE_LAYOUT_VERSION = 3;
const MIN_WINDOW_HEIGHT = 240;
const MAX_WINDOW_HEIGHT = 720;
const ICONS = {
  minimize: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 11.5h10"/></svg>',
  restore: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4h8v8H4z"/></svg>',
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m18 6-12 12M6 6l12 12"/></svg>',
};
const roots = [...document.querySelectorAll('[data-workspace-grid]')];
const prefsButton = document.querySelector('#controller-preferences');
const preferenceDialog = document.createElement('dialog');
preferenceDialog.className = 'controller-preferences-dialog';
preferenceDialog.setAttribute('aria-labelledby', 'controller-preferences-title');
  preferenceDialog.innerHTML = '<form method="dialog"><header><div><div class="eyebrow">PRODUCTION DESK</div><h2 id="controller-preferences-title">Control desk settings</h2></div><button class="square-icon" value="close" aria-label="Close preferences"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m18 6-12 12M6 6l12 12"/></svg></button></header><p class="preferences-copy">Tune your production workspace. Layout and appearance stay saved on this device.</p><section class="preference-section workspace-layout-section"><h3>Saved workspace layouts</h3><p class="small-copy">Save window positions, sizes, visibility and arrangement for reuse on another show.</p><div class="workspace-layout-save-row"><input id="workspace-layout-name" maxlength="40" placeholder="Name this layout" aria-label="Workspace layout name"><button id="save-workspace-layout" class="button button-secondary" type="button">Save current</button></div><div class="workspace-layout-load-row"><select id="workspace-layout-select" aria-label="Saved workspace layouts"><option value="">No saved layouts</option></select><button id="load-workspace-layout" class="button button-secondary" type="button" disabled>Load</button><button id="delete-workspace-layout" class="button button-quiet" type="button" disabled>Delete</button></div><p id="workspace-layout-status" class="small-copy" aria-live="polite"></p></section><section class="preference-section theme-section"><h3>Theme</h3><p class="small-copy">Pick a palette or save your own colors for this browser.</p><div class="preference-choice-row"><button type="button" data-theme-choice="dark">Dark</button><button type="button" data-theme-choice="light">Light</button><button type="button" data-theme-choice="aurora">Aurora</button><button type="button" data-theme-choice="ember">Ember</button></div><div class="theme-save-row"><input id="custom-theme-name" maxlength="32" placeholder="Name a theme" aria-label="Custom theme name"><select id="saved-theme-select" aria-label="Saved custom themes"><option value="">Saved themes</option></select><button id="load-custom-theme" class="button button-secondary" type="button" disabled>Use</button><button id="delete-custom-theme" class="button button-quiet" type="button" disabled>Delete</button></div><div class="theme-color-fields"><label>Background<input data-theme-color="bg" type="color" value="#090909"></label><label>Panel<input data-theme-color="panel" type="color" value="#111110"></label><label>Raised<input data-theme-color="raised" type="color" value="#191917"></label><label>Lines<input data-theme-color="line" type="color" value="#363632"></label><label>Text<input data-theme-color="text" type="color" value="#f2f1ec"></label><label>Accent<input data-theme-color="action" type="color" value="#b8a8ff"></label></div><button id="save-custom-theme" class="button button-secondary" type="button">Save custom theme</button><p id="theme-status" class="small-copy" aria-live="polite"></p></section><section class="preference-section"><h3>Workspace layout</h3><p class="small-copy">Choose a step-by-step flow or keep every control on one scrollable desk.</p><div class="preference-choice-row"><button type="button" data-workspace-mode="tabs">Tabbed workflow</button><button type="button" data-workspace-mode="all">Full desk</button></div></section><section class="preference-section"><label class="preference-switch"><span><strong>Performance mode</strong><small>Reduce background movement and interface transitions.</small></span><input id="performance-mode" type="checkbox"><i aria-hidden="true"></i></label></section><section class="preference-section"><h3>Workspace windows</h3><div class="workspace-window-list"></div><button class="button button-secondary restore-all" type="button">Restore all windows</button><button class="button button-quiet reset-layout" type="button">Reset layout and preferences</button></section></form>';
document.body.append(preferenceDialog);
const accountControls = document.querySelector('#account-controls');
if (accountControls) {
  const accountSection = document.createElement('section');
  accountSection.className = 'preference-section account-settings-section';
  accountSection.innerHTML = '<h3>Account</h3>';
  accountSection.append(accountControls);
  preferenceDialog.querySelector('.preferences-copy').insertAdjacentElement('afterend', accountSection);
}
preferenceDialog.querySelectorAll('[data-theme-choice="aurora"],[data-theme-choice="ember"],.theme-save-row,.theme-color-fields,#save-custom-theme,#theme-status').forEach((element) => element.remove());
preferenceDialog.querySelector('.theme-section>.small-copy').textContent = 'Choose a dark or light control desk.';
preferenceDialog.querySelector('form').insertAdjacentHTML('beforeend', '<section class="preference-section experimental-tools-section" aria-labelledby="experimental-tools-title"><h3 id="experimental-tools-title">Experimental Beta Tools</h3><p class="small-copy">Optional live DJ input. Audio is analyzed in this browser; raw audio is never uploaded, broadcast, or saved.</p><label class="preference-switch"><span><strong>Enable live audio reactions</strong><small>Off by default. Enabling does not start the microphone; start it below when the show is running.</small></span><input id="live-audio-opt-in" type="checkbox"><i aria-hidden="true"></i></label><div class="live-audio-controls"><label for="live-audio-device">USB mixer / audio input<select id="live-audio-device"><option value="">Default input</option></select></label><div><button id="live-audio-refresh" class="button button-secondary" type="button">Refresh inputs</button><button id="live-audio-start" class="button button-primary" type="button" disabled>Start live reactions</button><button id="live-audio-stop" class="button button-quiet" type="button" disabled>Stop</button></div><p id="live-audio-status" class="small-copy" role="status" aria-live="polite">Off. Select an input and opt in to use this experimental feature.</p></div></section>');
const liveAudioControls = preferenceDialog.querySelector('.live-audio-controls');
preferenceDialog.querySelector('#live-audio-opt-in').previousElementSibling.querySelector('small').textContent = 'Off by default. Enabling does not start capture; start explicitly while the show is running.';
liveAudioControls.insertAdjacentHTML('afterbegin', '<label for="live-audio-source">Audio source<select id="live-audio-source"><option value="device">USB / microphone input</option><option value="display">Browser tab, window, or system audio</option></select></label>');
liveAudioControls.insertAdjacentHTML('beforeend', '<p id="live-audio-display-hint" class="small-copy" hidden>The browser will ask what to capture. LightSync immediately discards the required video track; display pixels are never shown, sent, or saved. The browser or operating system may not provide audio for every choice.</p>');
const contextMenu = document.createElement('div');
contextMenu.className = 'workspace-context-menu hidden';
contextMenu.setAttribute('role', 'menu');
contextMenu.innerHTML = '<button type="button" role="menuitem" data-action="hide">Hide this window</button><button type="button" role="menuitem" data-action="restore">Restore all windows</button>';
document.body.append(contextMenu);
const addWindowButton = document.createElement('button');
addWindowButton.className = 'workspace-add-button';
addWindowButton.type = 'button';
addWindowButton.setAttribute('aria-label', 'Open a workspace panel');
addWindowButton.title = 'Open panel';
addWindowButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
const addWindowDialog = document.createElement('dialog');
addWindowDialog.className = 'add-window-dialog';
addWindowDialog.setAttribute('aria-labelledby', 'add-window-title');
addWindowDialog.innerHTML = '<header><div><div class="eyebrow">WORKSPACE</div><h2 id="add-window-title">Open a panel</h2></div><button class="square-icon" value="close" formmethod="dialog" aria-label="Close panel picker"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m18 6-12 12M6 6l12 12"/></svg></button></header><p>Drag a title bar to reorder panels; windows snap to the grid. Resize within each panel’s size limits. Right-click a panel to hide it.</p><div class="add-window-options"><button type="button" data-add-window="sync-check"><strong>Sync check</strong><small>Manage the audience timing test.</small></button><button type="button" data-add-window="join-code"><strong>Room code &amp; QR</strong><small>Share the room with guests.</small></button><button type="button" data-add-window="effect-library"><strong>Effects library</strong><small>Choose and preview built-in looks.</small></button><button type="button" data-add-window="effects-library"><strong>Effect Library</strong><small>Browse patterns for a custom score.</small></button><button type="button" data-add-window="effects-timeline"><strong>Effects Timeline</strong><small>Arrange clips across Everyone and sections.</small></button><button type="button" data-add-window="effects-properties"><strong>Effect Properties</strong><small>Edit a selected clip and its output.</small></button><button type="button" data-add-window="effects-custom"><strong>Custom Effects</strong><small>Save, edit, delete, or export custom scores.</small></button><button type="button" data-add-window="effects-preview"><strong>Effects Preview</strong><small>Follow the score across simulated sections.</small></button><button type="button" data-add-window="color-palette"><strong>Color palette</strong><small>Choose colors for live lighting and cue designs.</small></button><button type="button" data-add-window="cue-sheet"><strong>Songs &amp; beat cues</strong><small>Upload audio, analyze rhythm, and create a light score.</small></button><button type="button" data-add-window="keyframe-timeline"><strong>Keyframe timeline</strong><small>Arrange light changes along detected beats.</small></button><button type="button" data-add-window="crowd-preview"><strong>Audience preview</strong><small>Preview the selected show output.</small></button><button type="button" data-add-window="show-controls"><strong>Live controls</strong><small>Transport, output and audience messaging.</small></button><button type="button" data-add-window="show-activity"><strong>Show activity</strong><small>Recent room events and connection status.</small></button></div>';
document.body.append(addWindowDialog);
const consoleView = document.querySelector('#console');
const consoleActions = consoleView?.querySelector('.console-heading-actions');
(consoleActions || document.body).append(addWindowButton);
function updateAddButtonVisibility() { addWindowButton.classList.toggle('hidden', !!consoleView?.classList.contains('hidden')); }
updateAddButtonVisibility();
if (consoleView) new MutationObserver(updateAddButtonVisibility).observe(consoleView, { attributes: true, attributeFilter: ['class'] });

let draggedWindow = null;
let activeMenuWindow = null;
let pointerOrigin = null;
let movingWindow = null;
let dragSlot = null;
let snapTarget = null;
let resizeState = null;
const defaultOrders = new Map();
const defaultHidden = new Map();
let workspaceState = readWorkspace();

function readWorkspace() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return value && typeof value === 'object' ? value : {};
  } catch { return {}; }
}
function readWorkspacePresets() {
  try {
    const value = JSON.parse(localStorage.getItem(LAYOUT_PRESETS_KEY) || '[]');
    if (!Array.isArray(value)) return [];
    return value.filter((item) => item && typeof item.id === 'string' && typeof item.name === 'string' && item.name.trim() && item.name.length <= 40 && item.state && typeof item.state === 'object').slice(0, 20);
  } catch { return []; }
}
let workspacePresets = readWorkspacePresets();
function saveWorkspace() {
  workspaceState = Object.fromEntries(roots.map((root) => [root.dataset.workspaceGrid, {
    version: WORKSPACE_LAYOUT_VERSION,
    order: [...root.querySelectorAll(':scope > .workspace-window')].map((node) => node.dataset.windowId),
    hidden: [...root.querySelectorAll(':scope > .workspace-window.is-hidden-window')].map((node) => node.dataset.windowId),
    minimized: [...root.querySelectorAll(':scope > .workspace-window.is-minimized-window')].map((node) => node.dataset.windowId),
    sizes: Object.fromEntries([...root.querySelectorAll(':scope > .workspace-window[data-window-columns], :scope > .workspace-window[data-window-height]')].map((node) => [node.dataset.windowId, {
      columns: Number(node.dataset.windowColumns) || null, height: Number(node.dataset.windowHeight) || null,
    }])),
  }]));
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(workspaceState)); } catch {}
  renderWindowSettings();
}
function applyWorkspaceSnapshot(snapshot) {
  for (const root of roots) {
    const saved = snapshot?.[root.dataset.workspaceGrid] || {};
    const cards = [...root.querySelectorAll(':scope > .workspace-window')];
    const byId = new Map(cards.map((card) => [card.dataset.windowId, card]));
    const ordered = [], seen = new Set();
    for (const id of Array.isArray(saved.order) ? saved.order : []) if (byId.has(id) && !seen.has(id)) { ordered.push(byId.get(id)); seen.add(id); }
    for (const card of cards) if (!seen.has(card.dataset.windowId)) ordered.push(card);
    ordered.forEach((card) => root.append(card));
    for (const card of cards) {
      card.classList.remove('is-hidden-window', 'is-minimized-window', 'is-resized-window');
      updateMinimizeControl(card, false);
      card.removeAttribute('data-window-columns'); card.removeAttribute('data-window-width'); card.removeAttribute('data-window-height');
      card.style.removeProperty('--window-columns'); card.style.removeProperty('--window-width'); card.style.removeProperty('--window-height');
      clearFreePosition(card);
    }
    for (const id of saved.hidden || []) byId.get(id)?.classList.add('is-hidden-window');
    for (const id of saved.minimized || []) { const card = byId.get(id); if (card) { card.classList.add('is-minimized-window'); updateMinimizeControl(card, true); } }
    for (const [id, size] of Object.entries(saved.sizes || {})) {
      const card = byId.get(id); if (!card) continue;
      if (Number.isInteger(size.columns) && size.columns >= 2 && size.columns <= 12) setWindowColumns(card, size.columns);
      if (Number.isInteger(size.height) && size.height >= 192 && size.height <= 1024) setWindowHeight(card, size.height);
    }
    for (const card of cards) if (!card.hasAttribute('data-window-columns')) setWindowColumns(card, defaultColumns(card));
  }
  contextMenu.classList.add('hidden'); saveWorkspace();
}
function labelFor(card) {
  if (card.dataset.windowLabel) return card.dataset.windowLabel;
  const labels = [
    ['audience-setup-card', 'AUDIENCE SYNC'], ['join-card', 'JOIN CODE'],
    ['crowd-preview-card', 'CROWD MONITOR'], ['effects-card', 'LIGHT DESIGN'], ['color-palette-card', 'COLOR PALETTE'],
    ['cue-builder-card', 'BEAT SEQUENCER'], ['keyframe-timeline-card', 'KEYFRAME TIMELINE'],
    ['live-controls-card', 'LIVE CONSOLE'], ['activity-card', 'ROOM ACTIVITY'],
  ];
  return labels.find(([className]) => card.classList.contains(className))?.[1]
    || card.querySelector('h2,h3')?.textContent?.trim() || 'Workspace window';
}
function addWindowBar(card) {
  // Rebuild chrome on cards that have not been initialized by this version.
  // This repairs markup left behind by older workspace bootstraps and keeps
  // their stale titlebar handlers from stacking with the current controls.
  card.querySelectorAll(':scope > .workspace-windowbar, :scope > .workspace-resize-handle, :scope > .workspace-size-readout').forEach((element) => element.remove());
  const label = labelFor(card);
  const bar = document.createElement('div');
  bar.className = 'workspace-windowbar';
  bar.title = 'Drag to reorder · snap-to-grid';
  bar.innerHTML = `<span class="workspace-window-title"></span><div class="workspace-window-controls"><button class="workspace-minimize" type="button" aria-label="Minimize ${label}" aria-expanded="true" title="Minimize">${ICONS.minimize}</button><button class="workspace-hide" type="button" aria-label="Close ${label}" title="Close window">${ICONS.close}</button></div>`;
  bar.querySelector('.workspace-window-title').textContent = label;
  const cardPadding = getComputedStyle(card);
  bar.style.setProperty('--workspace-bar-overhang-top', cardPadding.paddingTop);
  bar.style.setProperty('--workspace-bar-overhang-left', cardPadding.paddingLeft);
  bar.style.setProperty('--workspace-bar-overhang-right', cardPadding.paddingRight);
  bar.addEventListener('pointerdown', startDrag, { passive: false });
  bar.addEventListener('dragstart', (event) => event.preventDefault());
  bar.querySelector('.workspace-minimize').addEventListener('click', () => toggleMinimize(card));
  bar.querySelector('.workspace-hide').addEventListener('click', () => hideWindow(card));
  card.prepend(bar);
  for (const [edge, description] of [['n','top edge'],['ne','top-right corner'],['e','right edge'],['se','bottom-right corner'],['s','bottom edge'],['sw','bottom-left corner'],['w','left edge'],['nw','top-left corner']]) {
    const resizeHandle = document.createElement('button');
    resizeHandle.className = 'workspace-resize-handle'; resizeHandle.type = 'button'; resizeHandle.dataset.resizeEdge = edge;
    resizeHandle.setAttribute('aria-label', `Resize ${label} from the ${description}`);
    if (edge === 'se') resizeHandle.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 15 15 5M9 15l6-6M13 15l2-2"/></svg>';
    resizeHandle.addEventListener('pointerdown', startResize, { passive: false });
    resizeHandle.addEventListener('keydown', resizeByKeyboard);
    card.append(resizeHandle);
  }
  const sizeReadout = document.createElement('output');
  sizeReadout.className = 'workspace-size-readout'; sizeReadout.setAttribute('aria-live', 'polite'); sizeReadout.setAttribute('aria-hidden', 'true');
  card.append(sizeReadout);
  card.classList.add('workspace-window');
  card.dataset.windowLabel = label;
}
function setupRoots() {
  for (const root of roots) {
    const children = root.dataset.workspaceGrid === 'show'
      ? [...root.querySelectorAll('.show-editor-grid > .card'), ...root.querySelectorAll(':scope > .card')]
      : [...root.querySelectorAll(':scope > .card')];
    for (const card of children) {
      // A stale or repeated workspace bootstrap can leave duplicate chrome on
      // an existing card. Normalize it before the ready guard so reloads repair
      // old DOM instead of preserving stacked title bars indefinitely.
      const bars = [...card.querySelectorAll(':scope > .workspace-windowbar')];
      if (bars.length) {
        const keep = bars.find((bar) => bar.querySelector('.workspace-window-title')?.textContent.trim()) || bars[0];
        for (const bar of bars) if (bar !== keep) bar.remove();
        const title = keep.querySelector('.workspace-window-title');
        if (title) title.textContent = labelFor(card);
      }
      for (const selector of ['.workspace-resize-handle', '.workspace-size-readout']) {
        const duplicates = [...card.querySelectorAll(`:scope > ${selector}`)];
        for (const element of duplicates.slice(1)) element.remove();
      }
      if (card.dataset.workspaceReady) {
        if (card.querySelectorAll(':scope > .workspace-resize-handle').length !== 8) addWindowBar(card);
        continue;
      }
      const id = card.dataset.windowId || (card.classList.contains('audience-setup-card') ? 'sync-check'
        : card.classList.contains('join-card') ? 'join-code'
          : card.classList.contains('crowd-preview-card') ? 'crowd-preview'
              : card.classList.contains('effects-card') ? 'effect-library'
                : card.classList.contains('color-palette-card') ? 'color-palette'
                  : card.classList.contains('keyframe-timeline-card') ? 'keyframe-timeline'
              : card.classList.contains('cue-builder-card') ? 'cue-sheet'
                : card.classList.contains('live-controls-card') ? 'show-controls'
                  : card.classList.contains('activity-card') ? 'show-activity' : `window-${children.indexOf(card)}`);
      card.dataset.windowId = id;
      card.dataset.workspaceReady = 'true';
      addWindowBar(card);
      if (root.dataset.workspaceGrid === 'show' && card.parentElement !== root) root.append(card);
      card.addEventListener('contextmenu', (event) => {
        if (event.target.closest('input,textarea,select,button,a,[contenteditable="true"]')) return;
        event.preventDefault(); activeMenuWindow = card;
        const left = Math.max(8, Math.min(event.clientX, innerWidth - 190));
        const top = Math.max(8, Math.min(event.clientY, innerHeight - 94));
        contextMenu.style.left = `${left}px`;
        contextMenu.style.top = `${top}px`;
        contextMenu.style.setProperty('--menu-origin-x', `${Math.max(0, Math.min(190, event.clientX - left))}px`);
        contextMenu.style.setProperty('--menu-origin-y', `${Math.max(0, Math.min(94, event.clientY - top))}px`);
        contextMenu.classList.remove('hidden');
      });
    }
    if (root.dataset.workspaceGrid === 'show') children.forEach((card) => root.append(card));
    root.classList.add('workspace-grid');
    defaultOrders.set(root.dataset.workspaceGrid, [...root.querySelectorAll(':scope > .workspace-window')].map((node) => node.dataset.windowId));
    defaultHidden.set(root.dataset.workspaceGrid, [...root.querySelectorAll(':scope > .workspace-window.is-hidden-window')].map((node) => node.dataset.windowId));
    const saved = workspaceState[root.dataset.workspaceGrid];
    if (saved?.order?.length) {
      const byId = new Map([...root.querySelectorAll(':scope > .workspace-window')].map((node) => [node.dataset.windowId, node]));
      const ordered = [], seen = new Set();
      for (const id of Array.isArray(saved.order) ? saved.order : []) if (byId.has(id) && !seen.has(id)) { ordered.push(byId.get(id)); seen.add(id); }
      for (const [id, card] of byId) if (!seen.has(id)) ordered.push(card);
      ordered.forEach((card) => root.append(card));
    }
    for (const id of saved?.hidden || []) root.querySelector(`:scope > [data-window-id="${CSS.escape(id)}"]`)?.classList.add('is-hidden-window');
    for (const id of saved?.minimized || []) {
      const card = root.querySelector(`:scope > [data-window-id="${CSS.escape(id)}"]`);
      if (card) { card.classList.add('is-minimized-window'); updateMinimizeControl(card, true); }
    }
    if (saved?.version === WORKSPACE_LAYOUT_VERSION) {
      for (const [id, size] of Object.entries(saved.sizes || {})) {
        const card = root.querySelector(`:scope > [data-window-id="${CSS.escape(id)}"]`);
        if (!card) continue;
        if (Number.isInteger(size.columns) && size.columns >= 2 && size.columns <= 12) setWindowColumns(card, size.columns);
        if (Number.isInteger(size.height) && size.height >= 192 && size.height <= 1024) setWindowHeight(card, size.height);
      }
    }
    for (const card of root.querySelectorAll(':scope > .workspace-window')) if (!card.hasAttribute('data-window-columns')) setWindowColumns(card, defaultColumns(card));
  }
  saveWorkspace();
}
function updateDragField(event) {
  const bounds = event.currentTarget.getBoundingClientRect();
  event.currentTarget.style.setProperty('--pointer-x', `${event.clientX - bounds.left}px`);
  event.currentTarget.style.setProperty('--pointer-y', `${event.clientY - bounds.top}px`);
}
function defaultColumns(card) {
  if (card.classList.contains('effects-timeline-window') || card.classList.contains('effects-preview-window')) return 12;
  if (card.classList.contains('effects-library-window') || card.classList.contains('effects-custom-window') || card.classList.contains('effects-properties-window')) return 4;
  if (card.classList.contains('cue-builder-card') || card.classList.contains('keyframe-timeline-card')) return 12;
  if (card.classList.contains('color-palette-card')) return 12;
  if (card.classList.contains('audience-setup-card') || card.classList.contains('live-controls-card')) return 8;
  if (card.classList.contains('join-card') || card.classList.contains('activity-card')) return 4;
  if (card.classList.contains('crowd-preview-card') || card.classList.contains('effects-card')) return 6;
  return 6;
}
function columnBounds(card) {
  if (card.classList.contains('effects-timeline-window') || card.classList.contains('effects-preview-window')) return { min: 8, max: 12 };
  if (card.classList.contains('effects-library-window') || card.classList.contains('effects-custom-window') || card.classList.contains('effects-properties-window')) return { min: 4, max: 8 };
  if (card.classList.contains('cue-builder-card') || card.classList.contains('keyframe-timeline-card')) return { min: 8, max: 12 };
  if (card.classList.contains('audience-setup-card') || card.classList.contains('live-controls-card')) return { min: 6, max: 12 };
  if (card.classList.contains('join-card') || card.classList.contains('activity-card')) return { min: 4, max: 6 };
  if (card.classList.contains('crowd-preview-card') || card.classList.contains('effects-card')) return { min: 5, max: 8 };
  if (card.classList.contains('color-palette-card')) return { min: 10, max: 12 };
  return { min: 4, max: 8 };
}
function setWindowColumns(card, columns) {
  const bounds = columnBounds(card);
  const boundedColumns = Math.max(bounds.min, Math.min(bounds.max, Math.round(columns)));
  card.dataset.windowColumns = String(boundedColumns);
  card.style.setProperty('--window-columns', String(boundedColumns));
  card.removeAttribute('data-window-width'); card.style.removeProperty('--window-width');
}
function setWindowHeight(card, height) {
  const boundedHeight = Math.max(MIN_WINDOW_HEIGHT, Math.min(MAX_WINDOW_HEIGHT, Math.round(height)));
  card.dataset.windowHeight = String(boundedHeight);
  card.style.setProperty('--window-height', `${boundedHeight}px`);
}
function snapToGrid(value, step, min, max) {
  const minSnap = Math.ceil(min / step) * step;
  const maxSnap = Math.floor(max / step) * step;
  if (minSnap > maxSnap) return Math.max(min, Math.min(max, value));
  return Math.max(minSnap, Math.min(maxSnap, Math.round(value / step) * step));
}
function updateResizeReadout(state = resizeState) {
  if (!state?.card || !state.readout) return;
  const rect = state.card.getBoundingClientRect();
  const width = Math.round(rect.width), height = Math.round(rect.height);
  const columns = Number(state.card.dataset.windowColumns) || state.gridColumns;
  state.readout.textContent = `${columns} COL · ${width} × ${height} px`;
}
function clearFreePosition(card) {
  card.classList.remove('is-free-window');
  for (const key of ['freeX','freeY','freeWidth']) delete card.dataset[key];
  for (const property of ['--free-left','--free-top','--free-width']) card.style.removeProperty(property);
}
function captureLayout(root) {
  return new Map([...root.querySelectorAll(':scope > .workspace-window:not(.is-hidden-window)')].map((node) => [node, node.getBoundingClientRect()]));
}
function animateReflow(root, before) {
  requestAnimationFrame(() => {
    const changes = [];
    for (const [node, oldRect] of before) {
      if (!node.isConnected || node.parentElement !== root) continue;
      const next = node.getBoundingClientRect(), dx = oldRect.left - next.left, dy = oldRect.top - next.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      node.style.transition = 'none'; node.style.transform = `translate(${dx}px,${dy}px)`; node.style.filter = 'blur(.8px)'; changes.push(node);
    }
    if (!changes.length) return;
    root.getBoundingClientRect();
    requestAnimationFrame(() => changes.forEach((node) => {
      node.style.transition = 'transform 260ms cubic-bezier(.16,1,.3,1), filter 190ms ease-out';
      node.style.transform = ''; node.style.filter = '';
      setTimeout(() => { node.style.transition = ''; }, 280);
    }));
  });
}
function startDrag(event) {
  if (event.button !== 0 || event.isPrimary === false || event.target.closest('button') || resizeState || movingWindow || draggedWindow) return;
  const card = event.currentTarget.closest('.workspace-window');
  const root = card?.closest('.workspace-grid');
  if (!card || !root) return;
  event.preventDefault(); event.stopPropagation();
  document.body.classList.add('workspace-gesture-active');
  movingWindow = card; card.classList.add('is-window-held');
  const rect = card.getBoundingClientRect();
  pointerOrigin = { x: event.clientX, y: event.clientY, lastX: event.clientX, lastY: event.clientY, id: event.pointerId, grabX: event.clientX - rect.left, grabY: event.clientY - rect.top, rect, captureTarget: root };
  card.style.setProperty('--glass-x', `${Math.round((event.clientX - rect.left) / Math.max(1, rect.width) * 100)}%`);
  card.style.setProperty('--glass-y', `${Math.round((event.clientY - rect.top) / Math.max(1, rect.height) * 100)}%`);
  try {
    // The dragged card is temporarily reparented to <body>. Capture on the
    // stable grid root so that reparenting the titlebar cannot cancel capture
    // and prematurely end the drag.
    root.setPointerCapture(event.pointerId);
    root.addEventListener('lostpointercapture', endDrag, { once: true });
  } catch {}
  window.addEventListener('pointermove', dragMove, true);
  window.addEventListener('pointerup', endDrag, { once: true, capture: true });
  window.addEventListener('pointercancel', endDrag, { once: true, capture: true });
}
function startResize(event) {
  if (event.button !== 0 || event.isPrimary === false || resizeState || movingWindow || draggedWindow) return;
  const card = event.currentTarget.closest('.workspace-window'), root = card?.closest('.workspace-grid');
  if (!card || !root) return;
  event.preventDefault(); event.stopPropagation();
  document.body.classList.add('workspace-gesture-active');
  const rect = card.getBoundingClientRect(), columns = Number(card.dataset.windowColumns) || defaultColumns(card);
  const gap = Number.parseFloat(getComputedStyle(root).columnGap) || 0;
  const gridColumns = getComputedStyle(root).gridTemplateColumns.split(' ').length || 12;
  resizeState = {
    card, root, readout: card.querySelector('.workspace-size-readout'), id: event.pointerId,
    x: event.clientX, y: event.clientY, width: rect.width, height: rect.height,
    columns, gridColumns,
    columnWidth: (root.clientWidth - gap * (gridColumns - 1)) / gridColumns + gap,
    edge: event.currentTarget.dataset.resizeEdge,
    captureTarget: root,
  };
  card.classList.add('is-resizing-window', 'is-window-held'); resizeState.readout?.setAttribute('aria-hidden', 'false');
  root.classList.add('is-resizing'); updateResizeReadout();
  try {
    root.setPointerCapture(event.pointerId);
    root.addEventListener('lostpointercapture', endResize, { once: true });
  } catch {}
  window.addEventListener('pointermove', resizeMove, true);
  window.addEventListener('pointerup', endResize, { once: true, capture: true });
  window.addEventListener('pointercancel', endResize, { once: true, capture: true });
}
function resizeMove(event) {
  if (!resizeState || event.pointerId !== resizeState.id) return;
  event.preventDefault();
  const { card, root, x, y, width, height, columns, gridColumns, columnWidth, edge } = resizeState;
  const deltaX = (event.clientX - x) * (edge.includes('w') ? -1 : 1);
  const deltaY = (event.clientY - y) * (edge.includes('n') ? -1 : 1);
  if (edge.includes('e') || edge.includes('w')) {
    const bounds = columnBounds(card);
    const nextColumns = Math.max(bounds.min, Math.min(Math.min(bounds.max, gridColumns), columns + Math.round(deltaX / Math.max(1, columnWidth))));
    setWindowColumns(card, nextColumns);
  }
  if (edge.includes('n') || edge.includes('s')) {
    const nextHeight = snapToGrid(height + deltaY, 32, MIN_WINDOW_HEIGHT, MAX_WINDOW_HEIGHT);
    setWindowHeight(card, nextHeight);
  }
  root.classList.add('is-resizing'); updateResizeReadout();
}
function endResize(event) {
  if (event && resizeState && event.pointerId !== resizeState.id) return;
  window.removeEventListener('pointermove', resizeMove, true);
  window.removeEventListener('pointerup', endResize, true); window.removeEventListener('pointercancel', endResize, true);
  if (resizeState) {
    const { card, root, readout, captureTarget } = resizeState;
    captureTarget?.removeEventListener('lostpointercapture', endResize);
    card.classList.remove('is-resizing-window', 'is-window-held'); card.classList.add('is-window-releasing');
    root.classList.remove('is-resizing'); readout?.setAttribute('aria-hidden', 'true');
    setTimeout(() => card.classList.remove('is-window-releasing'), 380); saveWorkspace();
  }
  resizeState = null;
  if (!movingWindow) document.body.classList.remove('workspace-gesture-active');
}
function targetAtPoint(root, x, y) {
  const hovered = document.elementFromPoint(x, y)?.closest('.workspace-window');
  if (hovered && hovered.parentElement === root && !hovered.classList.contains('is-hidden-window')) return hovered;
  let best = null, distance = Infinity;
  for (const node of root.querySelectorAll(':scope > .workspace-window:not(.is-hidden-window)')) {
    const rect = node.getBoundingClientRect(), dx = Math.max(rect.left - x, 0, x - rect.right), dy = Math.max(rect.top - y, 0, y - rect.bottom), d = Math.hypot(dx, dy);
    if (d < distance) { distance = d; best = node; }
  }
  return distance <= 96 ? best : null;
}
function dragMove(event) {
  if (!movingWindow || !pointerOrigin || event.pointerId !== pointerOrigin.id) return;
  event.preventDefault();
  if (!draggedWindow && Math.hypot(event.clientX - pointerOrigin.x, event.clientY - pointerOrigin.y) > 7) {
    draggedWindow = movingWindow;
    const root = draggedWindow.parentElement, before = captureLayout(root), rect = pointerOrigin.rect;
    dragSlot = document.createElement('div'); dragSlot.className = 'workspace-snap-slot';
    dragSlot.style.gridColumn = getComputedStyle(draggedWindow).gridColumn; dragSlot.style.height = `${rect.height}px`;
    root.insertBefore(dragSlot, draggedWindow);
    document.body.append(draggedWindow);
    Object.assign(draggedWindow.style, { position: 'fixed', zIndex: '1000', left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`, margin: '0', pointerEvents: 'none', overflow: 'hidden' });
    root.classList.add('is-dragging');
    draggedWindow.classList.add('is-dragging-window');
    animateReflow(root, before);
  }
  if (!draggedWindow) return;
  const root = dragSlot?.parentElement;
  if (!root) return;
  const stepX = event.clientX - pointerOrigin.lastX, stepY = event.clientY - pointerOrigin.lastY;
  pointerOrigin.lastX = event.clientX; pointerOrigin.lastY = event.clientY;
  const tiltX = Math.max(-1.8, Math.min(1.8, -stepY * .12));
  const tiltY = Math.max(-1.8, Math.min(1.8, stepX * .12));
  draggedWindow.style.setProperty('--drag-tilt-x', `${tiltX.toFixed(2)}deg`);
  draggedWindow.style.setProperty('--drag-tilt-y', `${tiltY.toFixed(2)}deg`);
  draggedWindow.style.left = `${event.clientX - pointerOrigin.grabX}px`;
  draggedWindow.style.top = `${event.clientY - pointerOrigin.grabY}px`;
  updateDragField({ currentTarget: root, clientX: event.clientX, clientY: event.clientY });
  const candidate = targetAtPoint(root, event.clientX, event.clientY);
  if (candidate !== snapTarget) { snapTarget?.classList.remove('workspace-snap-preview'); snapTarget = candidate; snapTarget?.classList.add('workspace-snap-preview'); }
  if (!candidate) return;
  const rect = candidate.getBoundingClientRect(), horizontal = Math.abs(event.clientX - (rect.left + rect.width / 2)) > Math.abs(event.clientY - (rect.top + rect.height / 2));
  const before = horizontal ? event.clientX < rect.left + rect.width / 2 : event.clientY < rect.top + rect.height / 2;
  const anchor = before ? candidate : candidate.nextElementSibling;
  if (anchor !== dragSlot && anchor !== dragSlot?.nextElementSibling) {
    const old = captureLayout(root);
    if (anchor) root.insertBefore(dragSlot, anchor); else root.append(dragSlot);
    animateReflow(root, old);
  }
}
function endDrag(event) {
  if (event && pointerOrigin && event.pointerId !== pointerOrigin.id) return;
  window.removeEventListener('pointermove', dragMove, true);
  window.removeEventListener('pointerup', endDrag, true); window.removeEventListener('pointercancel', endDrag, true);
  pointerOrigin?.captureTarget?.removeEventListener('lostpointercapture', endDrag);
  if (draggedWindow) {
    const root = dragSlot?.parentElement, before = root ? captureLayout(root) : new Map();
    snapTarget?.classList.remove('workspace-snap-preview'); snapTarget = null;
    for (const prop of ['position','zIndex','left','top','width','height','margin','pointerEvents','overflow']) draggedWindow.style.removeProperty(prop.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`));
    draggedWindow.classList.remove('is-dragging-window');
    draggedWindow.style.removeProperty('--drag-tilt-x'); draggedWindow.style.removeProperty('--drag-tilt-y');
    draggedWindow.style.removeProperty('--glass-x'); draggedWindow.style.removeProperty('--glass-y');
    clearFreePosition(draggedWindow);
    if (dragSlot?.parentElement) dragSlot.replaceWith(draggedWindow);
    const droppedWindow = draggedWindow; droppedWindow.classList.remove('is-window-held'); droppedWindow.classList.add('is-dropping-window', 'is-window-releasing'); setTimeout(() => droppedWindow.classList.remove('is-dropping-window', 'is-window-releasing'), 380);
    root?.classList.remove('is-dragging');
    if (root) animateReflow(root, before);
    saveWorkspace();
  }
  if (movingWindow) {
    movingWindow.style.removeProperty('--glass-x'); movingWindow.style.removeProperty('--glass-y');
    const releasedWindow = movingWindow;
    releasedWindow.classList.remove('is-window-held'); releasedWindow.classList.add('is-window-releasing');
    setTimeout(() => releasedWindow.classList.remove('is-window-releasing'), 380);
  }
  draggedWindow = null; movingWindow = null; pointerOrigin = null; dragSlot = null;
  if (!resizeState) document.body.classList.remove('workspace-gesture-active');
}
function resizeByKeyboard(event) {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
  const card = event.currentTarget.closest('.workspace-window'), root = card?.closest('.workspace-grid');
  if (!card || !root) return;
  const edge = event.currentTarget.dataset.resizeEdge;
  const horizontal = event.key === 'ArrowLeft' ? -32 : event.key === 'ArrowRight' ? 32 : 0;
  const vertical = event.key === 'ArrowUp' ? -32 : event.key === 'ArrowDown' ? 32 : 0;
  if ((horizontal && !/[ew]/.test(edge)) || (vertical && !/[ns]/.test(edge)) || (!horizontal && !vertical)) return;
  event.preventDefault();
  const rect = card.getBoundingClientRect(), columns = Number(card.dataset.windowColumns) || defaultColumns(card);
  const gap = Number.parseFloat(getComputedStyle(root).columnGap) || 0;
  const gridColumns = getComputedStyle(root).gridTemplateColumns.split(' ').length || 12;
  resizeState = {
    card, root, readout: card.querySelector('.workspace-size-readout'), edge, id: -1,
    x: 0, y: 0, width: rect.width, height: rect.height, columns, gridColumns,
    columnWidth: (root.clientWidth - gap * (gridColumns - 1)) / gridColumns + gap,
  };
  card.classList.add('is-resizing-window'); resizeState.readout?.setAttribute('aria-hidden', 'false');
  root.classList.add('is-resizing');
  resizeMove({ pointerId: -1, clientX: horizontal, clientY: vertical, shiftKey: event.shiftKey });
  endResize();
}
function cancelWorkspaceGesture() {
  if (movingWindow || draggedWindow) endDrag();
  if (resizeState) endResize();
}
function hideWindow(card) {
  card.classList.remove('is-minimized-window'); updateMinimizeControl(card, false); card.classList.add('is-hidden-window'); contextMenu.classList.add('hidden');
  saveWorkspace();
}
function updateMinimizeControl(card, minimized) {
  const button = card.querySelector('.workspace-minimize');
  if (!button) return;
  const label = card.dataset.windowLabel;
  button.setAttribute('aria-label', `${minimized ? 'Restore' : 'Minimize'} ${label}`);
  button.setAttribute('aria-expanded', String(!minimized));
  button.title = minimized ? 'Restore window' : 'Minimize';
  button.innerHTML = minimized ? ICONS.restore : ICONS.minimize;
}
function toggleMinimize(card) {
  const minimized = card.classList.toggle('is-minimized-window');
  updateMinimizeControl(card, minimized);
  saveWorkspace();
}
function restoreWindows() {
  document.querySelectorAll('.is-hidden-window,.is-minimized-window').forEach((node) => {
    node.classList.remove('is-hidden-window', 'is-minimized-window'); updateMinimizeControl(node, false);
  });
  contextMenu.classList.add('hidden'); saveWorkspace();
}
function renderWindowSettings() {
  const list = preferenceDialog.querySelector('.workspace-window-list');
  if (!list) return;
  list.replaceChildren();
  for (const root of roots) {
    const group = document.createElement('div'); group.className = 'workspace-preference-group';
    const heading = document.createElement('h4'); heading.textContent = root.dataset.workspaceGrid; group.append(heading);
    for (const card of root.querySelectorAll(':scope > .workspace-window')) {
      const label = document.createElement('label'); label.className = 'workspace-preference-item';
      const name = document.createElement('span'); name.textContent = card.dataset.windowLabel;
      const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.checked = !card.classList.contains('is-hidden-window');
      checkbox.setAttribute('aria-label', `Show ${card.dataset.windowLabel}`);
      checkbox.addEventListener('change', () => { card.classList.toggle('is-hidden-window', !checkbox.checked); saveWorkspace(); });
      label.append(name, checkbox); group.append(label);
    }
    list.append(group);
  }
}
function renderWorkspacePresets(selectedId = '') {
  const select = preferenceDialog.querySelector('#workspace-layout-select');
  if (!select) return;
  select.replaceChildren(new Option(workspacePresets.length ? 'Choose a saved layout' : 'No saved layouts', ''));
  for (const preset of workspacePresets) select.add(new Option(preset.name, preset.id));
  if (workspacePresets.some((preset) => preset.id === selectedId)) select.value = selectedId;
  preferenceDialog.querySelector('#load-workspace-layout').disabled = !select.value;
  preferenceDialog.querySelector('#delete-workspace-layout').disabled = !select.value;
}
function saveWorkspacePreset() {
  const input = preferenceDialog.querySelector('#workspace-layout-name'), name = input.value.trim();
  const status = preferenceDialog.querySelector('#workspace-layout-status');
  if (!name) { status.textContent = 'Enter a name for this layout.'; input.focus(); return; }
  saveWorkspace();
  const preset = { id: crypto.randomUUID(), name: name.slice(0, 40), state: JSON.parse(JSON.stringify(workspaceState)) };
  workspacePresets = [preset, ...workspacePresets.filter((item) => item.name.toLocaleLowerCase() !== preset.name.toLocaleLowerCase())].slice(0, 20);
  try { localStorage.setItem(LAYOUT_PRESETS_KEY, JSON.stringify(workspacePresets)); renderWorkspacePresets(preset.id); status.textContent = `“${preset.name}” saved for this browser.`; input.value = ''; }
  catch { status.textContent = 'This browser could not save the layout.'; }
}
function loadWorkspacePreset() {
  const id = preferenceDialog.querySelector('#workspace-layout-select').value, preset = workspacePresets.find((item) => item.id === id);
  if (!preset) return;
  applyWorkspaceSnapshot(preset.state);
  preferenceDialog.querySelector('#workspace-layout-status').textContent = `“${preset.name}” applied.`;
}
async function deleteWorkspacePreset() {
  const id = preferenceDialog.querySelector('#workspace-layout-select').value;
  if (!id) return;
  const preset = workspacePresets.find((item) => item.id === id);
  if (!preset || !await holdToConfirm({
    trigger: preferenceDialog.querySelector('#delete-workspace-layout'),
    title: 'Delete saved layout?',
    message: `Delete “${preset?.name || 'this layout'}” from this browser?`,
    actionLabel: 'Hold to delete',
  })) return;
  workspacePresets = workspacePresets.filter((item) => item.id !== id);
  try { localStorage.setItem(LAYOUT_PRESETS_KEY, JSON.stringify(workspacePresets)); } catch {}
  renderWorkspacePresets(); preferenceDialog.querySelector('#workspace-layout-status').textContent = 'Saved layout deleted.';
}
function setTheme(theme) {
  const body = document.body;
  const preset = ['dark', 'light'].includes(theme) ? theme : 'dark';
  body.dataset.theme = preset;
  try { localStorage.setItem(THEME_KEY, preset); } catch {}
  preferenceDialog.querySelectorAll('[data-theme-choice]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.themeChoice === preset)));
  const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.content = preset === 'light' ? '#f2f1ec' : '#090909';
  window.dispatchEvent(new Event('crowdsync:theme'));
}
function setWorkspaceMode(mode){if(!['tabs','all'].includes(mode))return;document.body.dataset.workspaceMode=mode;try{localStorage.setItem(WORKSPACE_MODE_KEY,mode)}catch{}preferenceDialog.querySelectorAll('[data-workspace-mode]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.workspaceMode===mode)));document.dispatchEvent(new Event('crowdsync:workspace-mode'))}
function setPerformanceMode(enabled) {
  document.body.dataset.performance = enabled ? 'reduced' : 'full';
  preferenceDialog.querySelector('#performance-mode').checked = enabled;
  try { localStorage.setItem(PERFORMANCE_KEY, enabled ? 'reduced' : 'full'); } catch {}
}

setupRoots();
try { setTheme(localStorage.getItem(THEME_KEY) || 'dark'); setPerformanceMode(localStorage.getItem(PERFORMANCE_KEY) === 'reduced'); setWorkspaceMode(localStorage.getItem(WORKSPACE_MODE_KEY) || 'tabs'); } catch { setTheme('dark'); setPerformanceMode(false); setWorkspaceMode('tabs'); }
prefsButton?.addEventListener('click', () => { renderWindowSettings(); showOriginDialog(preferenceDialog, prefsButton); document.dispatchEvent(new CustomEvent('lightsync:preferences-open')); });
renderWorkspacePresets();
preferenceDialog.querySelector('#save-workspace-layout').addEventListener('click', saveWorkspacePreset);
preferenceDialog.querySelector('#load-workspace-layout').addEventListener('click', loadWorkspacePreset);
preferenceDialog.querySelector('#delete-workspace-layout').addEventListener('click', deleteWorkspacePreset);
preferenceDialog.querySelector('#workspace-layout-select').addEventListener('change', () => renderWorkspacePresets(preferenceDialog.querySelector('#workspace-layout-select').value));
preferenceDialog.querySelectorAll('[data-workspace-mode]').forEach((button) => button.addEventListener('click', () => setWorkspaceMode(button.dataset.workspaceMode)));
preferenceDialog.querySelectorAll('[data-theme-choice]').forEach((button) => button.addEventListener('click', () => setTheme(button.dataset.themeChoice)));
preferenceDialog.querySelector('#performance-mode').addEventListener('change', (event) => setPerformanceMode(event.target.checked));
preferenceDialog.querySelector('.restore-all').addEventListener('click', restoreWindows);
preferenceDialog.querySelector('.reset-layout').addEventListener('click', async (event) => {
  if (!await holdToConfirm({
    trigger: event.currentTarget,
    title: 'Reset workspace?',
    message: 'Restore the default window layout and clear saved appearance and performance preferences on this device.',
    actionLabel: 'Hold to reset',
  })) return;
  for (const root of roots) {
    const byId = new Map([...root.querySelectorAll(':scope > .workspace-window')].map((node) => [node.dataset.windowId, node]));
    for (const id of defaultOrders.get(root.dataset.workspaceGrid) || []) if (byId.has(id)) root.append(byId.get(id));
    for (const node of byId.values()) {
      node.classList.toggle('is-hidden-window', (defaultHidden.get(root.dataset.workspaceGrid) || []).includes(node.dataset.windowId));
      node.classList.remove('is-minimized-window');
      updateMinimizeControl(node, false);
      node.classList.remove('is-resized-window'); node.removeAttribute('data-window-columns'); node.removeAttribute('data-window-width'); node.removeAttribute('data-window-height');
      node.style.removeProperty('--window-columns'); node.style.removeProperty('--window-width'); node.style.removeProperty('--window-height');
      clearFreePosition(node);
    }
  }
  try { localStorage.removeItem(STORAGE_KEY); localStorage.removeItem(THEME_KEY); localStorage.removeItem(PERFORMANCE_KEY); } catch {}
  setTheme('dark'); setPerformanceMode(false); setWorkspaceMode('tabs'); saveWorkspace(); renderWindowSettings();
});
contextMenu.addEventListener('click', (event) => {
  const action = event.target.closest('[data-action]')?.dataset.action;
  if (action === 'hide' && activeMenuWindow) hideWindow(activeMenuWindow);
  if (action === 'restore') restoreWindows();
});
document.addEventListener('pointerdown', (event) => { if (!contextMenu.contains(event.target)) contextMenu.classList.add('hidden'); });
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') contextMenu.classList.add('hidden'); });
window.addEventListener('blur', cancelWorkspaceGesture);
document.addEventListener('visibilitychange', () => { if (document.hidden) cancelWorkspaceGesture(); });

function openWorkspaceWindow(id) {
  const card = document.querySelector(`.workspace-window[data-window-id="${CSS.escape(id)}"]`);
  if (!card) return;
  card.classList.remove('is-hidden-window', 'is-minimized-window');
  const root = card.closest('[data-workspace-grid]');
  const step = root?.dataset.workspaceGrid;
  if (step && document.body.dataset.workspaceMode !== 'all') document.querySelector(`[data-step="${CSS.escape(step)}"]`)?.click();
  addWindowDialog.close(); saveWorkspace();
  requestAnimationFrame(() => { card.scrollIntoView({ behavior: 'smooth', block: 'center' }); card.classList.add('workspace-window-opened'); setTimeout(() => card.classList.remove('workspace-window-opened'), 900); });
}
addWindowButton.addEventListener('click', () => showOriginDialog(addWindowDialog, addWindowButton));
addWindowDialog.querySelector('.square-icon').addEventListener('click', (event) => { event.preventDefault(); addWindowDialog.close(); });
addWindowDialog.querySelectorAll('[data-add-window]').forEach((button) => button.addEventListener('click', () => openWorkspaceWindow(button.dataset.addWindow)));
