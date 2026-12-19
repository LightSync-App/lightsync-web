import { MAX_EFFECT_CLIPS, createTorchGovernor, maxRateForEffect, normalizeShowPlan, sampleScreen, sampleTorch, showStateAt } from './safety.js?v=effect-loop-1';

const STORAGE_KEY = 'lightsync.effects-studio.v1';
const MAX_SLOTS = 5;
const MAX_CUES = MAX_EFFECT_CLIPS;
const MAX_LEGACY_CUES = 24;
const MIN_CLIP_MS = 100;
const SNAP_MS = 100;
const SNAP_DISTANCE_PX = 8;
const LOOP_GAP_MS = 500;
const TIMELINE_AXIS_OFFSET = 120;
const MIN_CYCLE_INTERVAL_MS = 667;
const MAX_CYCLE_INTERVAL_MS = 4000;
const ENERGY_LABELS = ['', 'Ambient', 'Gentle', 'Flowing', 'Lively', 'Intense', 'Maximum'];
const DEFAULT_SCORE_MS = 60_000;
const DEFAULT_CLIP_MS = 10_000;
const SUPPORTED_EFFECTS = new Set(['pulse', 'doubleBeat', 'heartbeat', 'beacon', 'siren', 'sparkle', 'twinkle', 'morse', 'march', 'stutter', 'crescendo', 'solid', 'rapidSparkle']);

function getLoopDurationMs(clips) {
  const lastEffectEnd = clips.reduce((latest, clip) => Math.max(latest, clip.endAt), 0);
  return lastEffectEnd + LOOP_GAP_MS;
}

export function compileEffectCues(effect, { screenColor = '#25c3e8', accentColor = '#a855f7', rate = 1.2, enhancedProtection = true, loop = false } = {}) {
  if (typeof loop !== 'boolean') throw new Error('Loop must be enabled or disabled.');
  if (Array.isArray(effect?.clips)) {
    const clips = effect.clips.map(({ id: _id, ...clip }) => clip);
    const result = normalizeShowPlan({ durationMs: loop ? getLoopDurationMs(clips) : effect.durationMs, clips, ...(loop ? { loop: true } : {}) }, enhancedProtection);
    if (!result.ok) throw new Error(result.error);
    return result.plan;
  }
  if (loop) throw new Error('Only duration-based effects can loop.');
  const durationSeconds = Number(effect?.durationSeconds);
  const cues = Array.isArray(effect?.cues) ? effect.cues : [];
  if (!Number.isFinite(durationSeconds) || durationSeconds < 1 || durationSeconds > 600) throw new Error('Score length must be between 1 second and 10 minutes.');
  if (!cues.length || cues.length > MAX_LEGACY_CUES) throw new Error(`A score can contain between 1 and ${MAX_LEGACY_CUES} cues.`);
  const sorted = [...cues].sort((a, b) => a.atMs - b.atMs);
  const compiled = sorted.map((cue, index) => {
    if (!Number.isSafeInteger(cue.atMs) || cue.atMs < 0 || cue.atMs >= durationSeconds * 1000 || (index === 0 && cue.atMs !== 0) || (index > 0 && cue.atMs - sorted[index - 1].atMs < 1000)) {
      throw new Error('Cues must start at 0 seconds and remain at least 1 second apart.');
    }
    if (!SUPPORTED_EFFECTS.has(cue.effect)) throw new Error('A timeline cue has an unsupported effect.');
    if (cue.group !== null && cue.group !== undefined && (!Number.isSafeInteger(cue.group) || cue.group < 0 || cue.group >= 6)) throw new Error('A cue targets an invalid section.');
    return { at: cue.atMs, effect: cue.effect, rate, screenColor, accentColor, group: cue.group ?? null };
  });
  return { durationMs: durationSeconds * 1000, cues: compiled };
}

export function serializeEffect(effect) {
  const plan = compileEffectCues(effect, { loop: true });
  if (!Array.isArray(plan.clips)) throw new Error('Only duration-based effects can be exported.');
  const name = String(effect?.name || '').trim().slice(0, 32) || 'Custom effect';
  return JSON.stringify({
    format: 'lightsync-effect-v1',
    name,
    durationMs: plan.durationMs,
    loop: true,
    clips: plan.clips,
  }, null, 2);
}

function clone(value) { return JSON.parse(JSON.stringify(value)); }
function snap(value) { return Math.max(0, Math.round(value / SNAP_MS) * SNAP_MS); }
export function snapClipStart({ time, durationMs, clipId, clips, playheadMs, pxPerMs, bypassSnapping = false }) {
  const maxStart = Number.MAX_SAFE_INTEGER - durationMs;
  const boundedTime = Math.max(0, Math.min(maxStart, time));
  if (bypassSnapping) return boundedTime;

  const anchors = [playheadMs];
  for (const clip of clips) {
    if (clip.id !== clipId) anchors.push(clip.at, clip.endAt);
  }
  let nearest = null, nearestDistance = SNAP_DISTANCE_PX;
  for (const anchor of anchors) {
    for (const candidate of [anchor, anchor - durationMs]) {
      if (!Number.isFinite(candidate) || candidate < 0 || candidate > maxStart) continue;
      const distance = Math.abs(candidate - boundedTime) * pxPerMs;
      if (distance <= SNAP_DISTANCE_PX && distance < nearestDistance) {
        nearest = candidate;
        nearestDistance = distance;
      }
    }
  }
  return nearest ?? snap(boundedTime);
}
function formatTimecode(ms) {
  const total = Math.max(0, ms) / 1000, whole = Math.floor(total);
  const hours = Math.floor(whole / 3600), minutes = Math.floor(whole / 60) % 60, seconds = whole % 60, fraction = Math.round((total - whole) * 10);
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}${fraction ? `.${fraction}` : ''}`;
}
function parseTimecode(value) {
  const parts = String(value).trim().split(':');
  if (parts.some((part) => part === '' || !Number.isFinite(Number(part)))) return NaN;
  if (parts.length === 1) return Number(parts[0]) * 1000;
  if (parts.length === 2) return (Number(parts[0]) * 60 + Number(parts[1])) * 1000;
  if (parts.length === 3) return (Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2])) * 1000;
  return NaN;
}
function createClip(effect, at, duration, group, defaults) {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    at,
    endAt: at + duration,
    effect,
    rate: defaults.rate,
    screenColor: defaults.screenColor,
    accentColor: defaults.accentColor,
    output: 'screen',
    group,
  };
}
function cleanClips(clips, durationMs) {
  if (!Array.isArray(clips)) return [];
  return clips.slice(0, MAX_CUES).filter((clip) => clip && Number.isSafeInteger(clip.at) && Number.isSafeInteger(clip.endAt) && clip.at >= 0 && clip.endAt > clip.at && clip.endAt <= durationMs && SUPPORTED_EFFECTS.has(clip.effect))
    .map((clip) => ({ id: clip.id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, at: clip.at, endAt: clip.endAt, effect: clip.effect, rate: Number.isFinite(clip.rate) ? clip.rate : 1.2, screenColor: /^#[\da-f]{6}$/i.test(clip.screenColor) ? clip.screenColor.toLowerCase() : '#25c3e8', accentColor: /^#[\da-f]{6}$/i.test(clip.accentColor) ? clip.accentColor.toLowerCase() : '#a855f7', ...(clip.output === 'screen' || clip.output === 'torch' ? { output: clip.output } : {}), group: Number.isSafeInteger(clip.group) ? clip.group : null }));
}
function readSlots() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    if (!Array.isArray(value)) return Array(MAX_SLOTS).fill(null);
    return Array.from({ length: MAX_SLOTS }, (_unused, index) => {
      const item = value[index];
      if (!item || typeof item.name !== 'string') return null;
      if (Array.isArray(item.clips) && Number.isSafeInteger(item.durationMs) && item.durationMs >= 1000) {
        return { name: item.name.slice(0, 32), durationMs: item.durationMs, clips: cleanClips(item.clips, item.durationMs) };
      }
      if (!Number.isSafeInteger(item.durationSeconds) || !Array.isArray(item.cues)) return null;
      const durationMs = Math.max(1000, Math.min(Number.MAX_SAFE_INTEGER, item.durationSeconds * 1000));
      const cues = item.cues.slice(0, MAX_CUES).filter((cue) => cue && Number.isSafeInteger(cue.atMs) && SUPPORTED_EFFECTS.has(cue.effect)).sort((a, b) => a.atMs - b.atMs);
      const clips = cues.map((cue, cueIndex) => ({
        id: `${Date.now()}-${index}-${cueIndex}`,
        at: Math.max(0, cue.atMs),
        endAt: Math.min(durationMs, cues[cueIndex + 1]?.atMs ?? durationMs),
        effect: cue.effect,
        rate: 1.2,
        screenColor: '#25c3e8',
        accentColor: '#a855f7',
        group: Number.isSafeInteger(cue.group) ? cue.group : null,
      })).filter((clip) => clip.endAt > clip.at);
      return { name: item.name.slice(0, 32), durationMs, clips };
    });
  } catch { return Array(MAX_SLOTS).fill(null); }
}

export function initializeEffectsStudio({ effects, getSections, getAudienceCount = () => 0, getDefaults, getPalettes = () => [], onApply, notify }) {
  const $ = (selector) => document.querySelector(selector);
  const slots = $('#effects-studio-slots-list'), homeSlots = $('#effects-studio-home-slots-list');
  const emptyLibrary = $('#effects-studio-empty-library'), homeEmptyLibrary = $('#effects-studio-home-empty-library');
  const library = $('#effects'), libraryHome = $('#effects-light-design-home'), libraryDock = $('#effects-studio-library');
  const timeline = $('#effects-studio-timeline'), ruler = $('#effects-studio-ruler'), tracks = $('#effects-studio-tracks');
  const playhead = $('#effects-studio-playhead'), previewToggle = $('#effects-studio-preview-toggle');
  const followButton = $('#effects-studio-follow-playhead');
  const clipMenu = $('#effects-studio-clip-menu'), crowd = $('#effects-studio-crowd');
  if (!slots || !homeSlots || !emptyLibrary || !homeEmptyLibrary || !library || !libraryHome || !libraryDock || !timeline || !ruler || !tracks || !playhead || !previewToggle || !followButton || !clipMenu || !crowd) return;

  const dragPreview = document.createElement('div');
  dragPreview.className = 'effects-studio-drag-preview';
  dragPreview.hidden = true;
  dragPreview.setAttribute('aria-hidden', 'true');
  const dragPreviewSwatch = document.createElement('span'), dragPreviewCopy = document.createElement('span');
  const dragPreviewLabel = document.createElement('strong'), dragPreviewTarget = document.createElement('small');
  dragPreviewSwatch.className = 'effects-studio-drag-preview-swatch';
  dragPreviewCopy.className = 'effects-studio-drag-preview-copy';
  dragPreviewLabel.className = 'effects-studio-drag-preview-label';
  dragPreviewTarget.className = 'effects-studio-drag-preview-target';
  dragPreviewCopy.append(dragPreviewLabel, dragPreviewTarget);
  dragPreview.append(dragPreviewSwatch, dragPreviewCopy);
  document.body.append(dragPreview);

  let saved = readSlots();
  let working = { name: '', durationMs: DEFAULT_SCORE_MS, clips: [] };
  let selectedId = null, editingSlot = -1, pointerDrag = null, clipboardClip = null, selectedGroup = null, hasSelectedGroup = false, zoom = 1;
  let crowdSignature = '', crowdDevices = [];
  let propertyPreviewTimer = 0, propertyPreviewClipId = null, propertyPreviewGovernor = createTorchGovernor();
  let previewTimeMs = 0, previewPlaying = false, previewStartedAt = 0, previewFrame = null, followPlayheadEnabled = true;
  const tell = (message) => notify?.(message);
  const clipById = (id) => working.clips.find((clip) => clip.id === id);
  const scrollToPlayhead = () => {
    const x = previewTimeMs * scoreGeometry().pxPerMs + TIMELINE_AXIS_OFFSET;
    timeline.scrollLeft = Math.max(0, Math.round(x - timeline.clientWidth * 0.45));
  };
  const defaults = () => {
    const value = getDefaults() || {};
    return {
      screenColor: /^#[\da-f]{6}$/i.test(value.screenColor) ? value.screenColor.toLowerCase() : '#25c3e8',
      accentColor: /^#[\da-f]{6}$/i.test(value.accentColor) ? value.accentColor.toLowerCase() : '#a855f7',
      rate: Number.isFinite(value.rate) ? value.rate : 1.2,
      enhancedProtection: value.enhancedProtection !== false,
    };
  };
  const downloadEffect = (item) => {
    try {
      const json = serializeEffect(item);
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      const slug = String(item.name || 'custom-effect').trim().replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '') || 'custom-effect';
      const link = document.createElement('a');
      link.href = url; link.download = `lightsync-${slug}.json`; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      tell(`Exported “${item.name || 'Custom effect'}” as JSON.`);
    } catch (error) { tell(error.message); }
  };
  const playSavedEffect = (item) => {
    try {
      const plan = compileEffectCues(item, { ...defaults(), loop: true });
      onApply(plan);
    } catch (error) { tell(error.message); }
  };
  const setWorking = (item, slot) => {
    working = { name: item?.name || '', durationMs: item?.durationMs || DEFAULT_SCORE_MS, clips: cleanClips(item?.clips || [], item?.durationMs || DEFAULT_SCORE_MS) };
    selectedId = null; selectedGroup = null; hasSelectedGroup = false;
    editingSlot = slot;
    stopPreview();
    previewTimeMs = 0;
    $('#effects-studio-name').value = working.name;
    renderSlots();
    renderTimeline();
    renderProperties();
  };
  const updateSections = () => {
    const select = $('#effects-studio-property-section'), current = select.value;
    select.replaceChildren(new Option('Everyone', 'all'), ...getSections().map((section) => new Option(section.name, String(section.index))));
    if ([...select.options].some((option) => option.value === current)) select.value = current;
  };
  const renderPlayhead = () => {
    const geometry = scoreGeometry();
    const x = previewTimeMs * geometry.pxPerMs;
    tracks.style.setProperty('--playhead-x', `${x}px`);
    const marker = $('#effects-studio-playhead-marker');
    if (marker) marker.style.left = `${x}px`;
    playhead.max = String(working.durationMs);
    playhead.value = String(Math.min(working.durationMs, previewTimeMs));
    playhead.style.setProperty('--playhead-progress', `${Math.min(100, previewTimeMs / working.durationMs * 100)}%`);
    playhead.setAttribute('aria-valuetext', `${formatTimecode(previewTimeMs)} of ${formatTimecode(working.durationMs)}`);
    $('#effects-studio-playhead-time').textContent = formatTimecode(previewTimeMs);
    $('#effects-studio-clock').textContent = formatTimecode(previewTimeMs);
    if (previewPlaying && followPlayheadEnabled) scrollToPlayhead();
  };
  const renderCrowd = (plan) => {
    const sections = getSections().map((section) => ({
      index: section.index,
      name: section.name,
      joined: Number.isSafeInteger(section.joined) ? section.joined : 0,
    }));
    const clipGroups = [...new Set(working.clips.filter((clip) => clip.group !== null).map((clip) => clip.group))]
      .map((index) => ({ index, name: `Section ${index + 1}`, joined: 0 }));
    const groups = sections.length ? sections : clipGroups.length ? clipGroups : [{ index: null, name: 'Everyone', joined: getAudienceCount() }];
    const grouped = groups[0].index !== null;
    const signature = JSON.stringify(groups.map(({ index, name, joined }) => [index, name, joined]));
    crowd.classList.toggle('section-crowd-previews', grouped);
    crowd.classList.toggle('crowd-preview', !grouped);
    crowd.setAttribute('role', grouped ? 'group' : 'img');
    if (signature !== crowdSignature) {
      crowdSignature = signature;
      crowd.replaceChildren();
      crowdDevices = [];
      if (!grouped) {
        crowd.setAttribute('aria-label', 'Everyone simulated audience lights');
        for (let index = 0; index < 96; index++) {
          const device = document.createElement('span');
          device.className = 'crowd-cell';
          device.setAttribute('aria-hidden', 'true');
          crowd.append(device);
          crowdDevices.push({ group: null, index, total: 96, node: device, governor: createTorchGovernor() });
        }
      } else {
        crowd.setAttribute('aria-label', 'Simulated audience sections');
        for (const group of groups) {
          const row = document.createElement('section'), heading = document.createElement('div'), label = document.createElement('strong'), count = document.createElement('span'), devices = document.createElement('div');
          row.className = 'section-crowd-card';
          heading.className = 'section-crowd-heading';
          label.textContent = group.name;
          count.textContent = `${group.joined} joined`;
          heading.append(label, count);
          devices.className = 'crowd-preview section-crowd-grid';
          devices.setAttribute('role', 'img');
          devices.setAttribute('aria-label', `${group.name} simulated audience lights`);
          for (let index = 0; index < 36; index++) {
            const device = document.createElement('span');
            device.className = 'crowd-cell';
            device.setAttribute('aria-hidden', 'true');
            devices.append(device);
            crowdDevices.push({ group: group.index, index, total: 36, node: device, governor: createTorchGovernor() });
          }
          row.append(heading, devices);
          crowd.append(row);
        }
      }
    }
    const now = performance.now(), enhancedProtection = defaults().enhancedProtection;
    for (const device of crowdDevices) {
      const state = showStateAt({ status: 'running', startedAt: 0, torchEnabled: true, enhancedProtection, screenMode: false, showPlan: plan }, previewTimeMs, device.group);
      const active = state.activeCues || [];
      const hasScreen = active.some((clip) => clip.output !== 'torch');
      const hasTorch = active.some((clip) => clip.output !== 'screen');
      const seed = ((device.group ?? 0) + 1) * 7919 + device.index * 104729;
      const screenWanted = hasScreen && sampleScreen(state, previewTimeMs, seed, device.index, device.total);
      const torchWanted = hasTorch && sampleTorch(state, previewTimeMs, seed, device.index, device.total);
      const wanted = screenWanted || torchWanted;
      const safe = device.governor(wanted, now, enhancedProtection);
      device.node.classList.toggle('lit', safe);
      device.node.classList.toggle('group-lit', active.some((clip) => clip.group !== null && clip.group === device.group));
      device.node.style.setProperty('--cell-color', screenWanted && safe ? state.screenColor : '#fff');
    }
  };
  const renderPreview = () => {
    const effectName = $('#effects-studio-preview-effect');
    const colorLabel = $('#effects-studio-preview-color'), torch = $('#effects-studio-preview-torch');
    $('#effects-studio-preview-clock').textContent = `PLAYHEAD · ${formatTimecode(previewTimeMs)}`;
    const hasClips = working.clips.length > 0;
    previewToggle.disabled = !hasClips;
    $('#effects-studio-save').disabled = !hasClips;
    $('#effects-studio-apply').disabled = !hasClips;
    $('#effects-studio-export').disabled = !hasClips;
    if (!working.clips.length) {
      effectName.textContent = 'No effect at playhead';
      colorLabel.textContent = 'Screen output · —';
      torch.classList.remove('is-on');
      torch.textContent = 'Flashlight off';
      renderCrowd({ durationMs: working.durationMs, clips: [] });
      return;
    }
    const plan = compileEffectCues(working, { ...defaults(), loop: true });
    const baseState = { status: 'running', startedAt: 0, torchEnabled: true, screenMode: true, showPlan: plan };
    const state = showStateAt(baseState, previewTimeMs, hasSelectedGroup ? selectedGroup : null);
    const activeCues = state.activeCues || [];
    if (!activeCues.length) {
      effectName.textContent = 'No effect at playhead';
      colorLabel.textContent = 'Screen output · —';
      torch.classList.remove('is-on');
      torch.textContent = 'Flashlight off';
    } else {
      const names = activeCues.map((clip) => effects.find(([id]) => id === clip.effect)?.[1] || clip.effect);
      const intervalMs = Math.round(1000 / Math.max(0.25, state.rate || 0.25));
      const intervalLabel = activeCues.every((clip) => clip.effect === 'solid') ? 'STEADY' : `${intervalMs} ms · ${(intervalMs / 1000).toFixed(2)} s`;
      effectName.textContent = `${names.join(' + ')} · ${intervalLabel}`;
      const outputs = [...new Set(activeCues.map((clip) => clip.output || 'screen'))];
      colorLabel.textContent = outputs.includes('screen') ? `Screen output · ${state.screenColor.toUpperCase()}` : 'Screen output · off';
      const torchOn = activeCues.some((clip) => clip.output === 'torch') && sampleTorch({ ...state, activeCues: activeCues.filter((clip) => clip.output === 'torch') }, previewTimeMs);
      torch.classList.toggle('is-on', torchOn);
      torch.textContent = torchOn ? 'Flashlight pulse' : 'Flashlight off';
    }
    renderCrowd(plan);
  };
  const updatePreviewTime = (timeMs, snapToGrid = false) => {
    const bounded = Math.max(0, Math.min(working.durationMs, timeMs));
    previewTimeMs = Math.max(0, Math.min(working.durationMs, snapToGrid ? snap(bounded) : bounded));
    renderPlayhead();
    renderPreview();
  };
  const pausePreview = () => {
    previewPlaying = false;
    if (previewFrame !== null) cancelAnimationFrame(previewFrame);
    previewFrame = null;
    previewToggle.textContent = 'Play preview';
    previewToggle.setAttribute('aria-pressed', 'false');
  };
  const stopPreview = () => {
    pausePreview();
    updatePreviewTime(0);
  };
  const tickPreview = () => {
    if (!previewPlaying) return;
    const elapsed = (performance.now() - previewStartedAt) % getLoopDurationMs(working.clips);
    updatePreviewTime(elapsed);
    previewFrame = requestAnimationFrame(tickPreview);
  };
  const startPreview = () => {
    if (previewTimeMs >= getLoopDurationMs(working.clips)) updatePreviewTime(0);
    previewPlaying = true;
    previewStartedAt = performance.now() - previewTimeMs;
    previewToggle.textContent = 'Pause preview';
    previewToggle.setAttribute('aria-pressed', 'true');
    previewFrame = requestAnimationFrame(tickPreview);
  };
  const renderSlots = () => {
    const renderList = (container) => {
      container.replaceChildren();
      for (let index = 0; index < MAX_SLOTS; index++) {
        const item = saved[index];
        if (!item) {
          const button = document.createElement('button');
          button.type = 'button'; button.className = 'effects-studio-slot';
          button.textContent = `+ Slot ${index + 1}`;
          button.setAttribute('aria-label', `Create effect in slot ${index + 1}`);
          button.addEventListener('click', () => {
            setWorking({ name: '', durationMs: DEFAULT_SCORE_MS, clips: [] }, index);
            $('[data-step="effects"]').click();
          });
          container.append(button);
          continue;
        }
        const card = document.createElement('div'), title = document.createElement('strong'), actions = document.createElement('div');
        card.className = `effects-studio-slot-card${editingSlot === index ? ' selected' : ''}`;
        title.className = 'effects-studio-slot-name'; title.textContent = item.name;
        actions.className = 'effects-studio-slot-actions';
        const addAction = (text, label, action) => {
          const button = document.createElement('button');
          button.type = 'button'; button.className = 'effects-studio-slot-action';
          button.textContent = text; button.setAttribute('aria-label', label);
          button.addEventListener('click', action);
          actions.append(button);
        };
        addAction('Loop', `Loop ${item.name}`, () => playSavedEffect(item));
        addAction('Edit', `Edit ${item.name}`, () => { setWorking(item, index); $('[data-step="effects"]').click(); });
        addAction('JSON', `Export ${item.name} as JSON`, () => downloadEffect(item));
        addAction('Delete', `Delete ${item.name}`, async (event) => {
          const { holdToConfirm } = await import('./ui-motion.js');
          const confirmed = await holdToConfirm({ trigger: event.currentTarget, title: 'Delete custom effect?', message: `Delete “${item.name}” from this browser?`, actionLabel: 'Hold to delete' });
          if (!confirmed) return;
          const next = saved.slice();
          next[index] = null;
          try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); }
          catch { tell('Could not delete this effect from browser storage.'); return; }
          saved = next;
          if (editingSlot === index) editingSlot = -1;
          renderSlots();
          tell(`Deleted “${item.name}”.`);
        });
        card.append(title, actions); container.append(card);
      }
    };
    renderList(slots);
    renderList(homeSlots);
    const count = `${saved.filter(Boolean).length} / ${MAX_SLOTS}`;
    $('#effects-studio-slot-count').textContent = count;
    $('#effects-studio-window-slot-count').textContent = count;
    emptyLibrary.classList.toggle('hidden', saved.some(Boolean));
    homeEmptyLibrary.classList.toggle('hidden', saved.some(Boolean));
  };
  const closeClipMenu = () => clipMenu.classList.add('hidden');
  const showClipMenu = (event, clip) => {
    selectedId = clip.id;
    selectedGroup = clip.group;
    renderProperties();
    clipMenu.replaceChildren();
    const addMenuAction = (label, action, disabled = false) => {
      const button = document.createElement('button');
      button.type = 'button'; button.setAttribute('role', 'menuitem'); button.dataset.action = action;
      button.textContent = label; button.disabled = disabled;
      clipMenu.append(button);
    };
    addMenuAction('Cut', 'cut');
    addMenuAction('Copy', 'copy');
    addMenuAction('Paste at playhead', 'paste', !clipboardClip);
    addMenuAction('Delete clip', 'delete');
    const divider = document.createElement('span');
    divider.className = 'effects-clip-menu-divider';
    clipMenu.append(divider);
    for (const [effectId, effectName] of effects) {
      const button = document.createElement('button');
      button.type = 'button'; button.setAttribute('role', 'menuitem'); button.dataset.effect = effectId;
      button.className = 'effects-clip-menu-replace'; button.textContent = `Replace with ${effectName}`;
      clipMenu.append(button);
    }
    clipMenu.classList.remove('hidden');
    const rect = clipMenu.getBoundingClientRect();
    const left = Math.max(8, Math.min(event.clientX, innerWidth - rect.width - 8));
    const top = Math.max(8, Math.min(event.clientY, innerHeight - rect.height - 8));
    clipMenu.style.left = `${left}px`; clipMenu.style.top = `${top}px`;
    clipMenu.style.setProperty('--menu-origin-x', `${Math.max(0, Math.min(rect.width, event.clientX - left))}px`);
    clipMenu.style.setProperty('--menu-origin-y', `${Math.max(0, Math.min(rect.height, event.clientY - top))}px`);
  };
  const deleteClip = (clip) => {
    if (!clip) return;
    working.clips = working.clips.filter((item) => item.id !== clip.id);
    selectedId = null;
    renderTimeline(); renderProperties();
  };
  const pasteClip = () => {
    if (!clipboardClip || working.clips.length >= MAX_CUES) return;
    const at = Math.min(Number.MAX_SAFE_INTEGER - MIN_CLIP_MS, snap(previewTimeMs));
    const duration = Math.max(MIN_CLIP_MS, clipboardClip.endAt - clipboardClip.at);
    const group = hasSelectedGroup ? selectedGroup : clipboardClip.group;
    const clip = { ...clone(clipboardClip), id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, at, endAt: at + duration, group };
    working.durationMs = Math.max(working.durationMs, clip.endAt);
    working.clips.push(clip);
    selectedId = clip.id; selectedGroup = group; hasSelectedGroup = true;
    renderTimeline(); renderProperties();
  };
  clipMenu.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    const clip = clipById(selectedId);
    if (button.dataset.effect && clip) {
      clip.effect = button.dataset.effect;
      clip.rate = Math.min(clip.rate, maxRateForEffect(clip.effect, defaults().enhancedProtection));
      renderTimeline(); renderProperties();
    } else if (button.dataset.action === 'copy' && clip) clipboardClip = clone(clip);
    else if (button.dataset.action === 'cut' && clip) { clipboardClip = clone(clip); deleteClip(clip); }
    else if (button.dataset.action === 'delete' && clip) deleteClip(clip);
    else if (button.dataset.action === 'paste') pasteClip();
    closeClipMenu();
    timeline.focus({ preventScroll: true });
  });
  document.addEventListener('pointerdown', (event) => { if (!clipMenu.contains(event.target)) closeClipMenu(); });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeClipMenu(); });
  const mountEffectLibrary = (step) => {
    const docked = step === 'effects';
    const target = docked ? libraryDock : libraryHome;
    if (library.parentElement !== target) target.append(library);
    library.querySelectorAll('[data-effect]').forEach((button) => { button.draggable = docked; });
  };
  const scoreGeometry = () => {
    const durationMs = Math.max(1000, working.durationMs);
    const width = Math.min(800_000, Math.max(540, durationMs / 1000 * 24 * zoom));
    return { width, pxPerMs: width / durationMs };
  };
  const renderTimeline = () => {
    previewTimeMs = Math.min(previewTimeMs, working.durationMs);
    const geometry = scoreGeometry();
    timeline.style.setProperty('--score-width', `${geometry.width}px`);
    timeline.style.setProperty('--grid-step', `${Math.max(1, geometry.pxPerMs * SNAP_MS)}px`);
    $('#effects-studio-zoom-value').textContent = `${zoom.toFixed(zoom < 1 ? 1 : 0)}×`;
    $('#effects-timeline-end-label').textContent = formatTimecode(working.durationMs);

    ruler.replaceChildren();
    const gutter = document.createElement('span'), rulerTrack = document.createElement('div');
    gutter.className = 'effects-ruler-gutter'; rulerTrack.className = 'effects-ruler-track';
    const playheadMarker = document.createElement('span');
    playheadMarker.id = 'effects-studio-playhead-marker'; playheadMarker.className = 'effects-playhead-marker'; playheadMarker.dataset.dragKind = 'playhead';
    playheadMarker.setAttribute('aria-hidden', 'true');
    const endHandle = document.createElement('button');
    endHandle.type = 'button'; endHandle.className = 'effects-score-end-handle'; endHandle.dataset.dragKind = 'score-end';
    endHandle.setAttribute('aria-label', `Drag score end, currently ${formatTimecode(working.durationMs)}`);
    const interval = working.durationMs <= 15_000 ? 1_000 : working.durationMs <= 60_000 ? 5_000 : working.durationMs <= 300_000 ? 15_000 : 60_000;
    for (let at = 0; at <= working.durationMs; at += interval) {
      const tick = document.createElement('span'); tick.className = 'effects-ruler-tick';
      tick.style.left = `${at * geometry.pxPerMs}px`;
      tick.textContent = formatTimecode(at);
      rulerTrack.append(tick);
    }
    rulerTrack.append(playheadMarker, endHandle); ruler.append(gutter, rulerTrack);

    tracks.replaceChildren();
    const sections = getSections();
    const lanes = [{ index: null, name: 'Everyone' }, ...sections.map((section) => ({ index: section.index, name: section.name }))];
    for (const laneInfo of lanes) {
      const row = document.createElement('div'), label = document.createElement('div'), lane = document.createElement('div');
      row.className = 'effects-track';
      label.className = 'effects-track-label';
      const labelText = document.createElement('span');
      labelText.textContent = laneInfo.name;
      label.append(labelText);
      lane.className = 'effects-track-lane'; lane.dataset.group = laneInfo.index === null ? 'all' : String(laneInfo.index);
      for (const clip of working.clips.filter((item) => item.group === laneInfo.index)) {
        const definition = effects.find(([id]) => id === clip.effect);
        const button = document.createElement('button');
        button.type = 'button'; button.className = `effects-timeline-clip${clip.id === selectedId ? ' selected' : ''}${pointerDrag?.kind === 'move' && pointerDrag.moved && pointerDrag.clipId === clip.id ? ' dragging-source' : ''}`;
        button.dataset.clipId = clip.id;
        button.style.left = `${clip.at * geometry.pxPerMs}px`;
        button.style.width = `${Math.max(8, (clip.endAt - clip.at) * geometry.pxPerMs)}px`;
        button.style.setProperty('--clip-color', clip.screenColor);
        button.setAttribute('aria-label', `${definition?.[1] || clip.effect}, ${formatTimecode(clip.at)} to ${formatTimecode(clip.endAt)}, ${laneInfo.name}`);
        const start = document.createElement('span'), title = document.createElement('span'), end = document.createElement('span');
        start.className = 'effects-clip-edge effects-clip-edge-start'; start.dataset.dragKind = 'trim-start';
        title.className = 'effects-timeline-clip-label'; title.textContent = definition?.[1] || clip.effect;
        end.className = 'effects-clip-edge effects-clip-edge-end'; end.dataset.dragKind = 'trim-end';
        button.append(start, title, end);
        lane.append(button);
      }
      if (pointerDrag?.kind === 'move' && pointerDrag.moved && pointerDrag.targetLane && pointerDrag.targetGroup === laneInfo.index) {
        const clip = clipById(pointerDrag.clipId);
        if (clip) {
          lane.classList.add('drop-target');
          const indicator = document.createElement('span');
          indicator.className = 'effects-drop-indicator';
          indicator.style.left = `${clip.at * geometry.pxPerMs}px`;
          indicator.dataset.time = formatTimecode(clip.at);
          indicator.setAttribute('aria-hidden', 'true');
          lane.append(indicator);
        }
      }
      row.append(label, lane); tracks.append(row);
    }
    const trackHeight = Number.parseFloat(getComputedStyle(tracks.querySelector('.effects-track-lane')).height) || 60;
    endHandle.style.setProperty('--effects-score-line-tail', `${-(lanes.length * trackHeight + 1)}px`);
    renderPlayhead();
    renderPreview();
  };
  const updatePropertyPreview = () => {
    const clip = clipById(selectedId);
    if (!clip) {
      clearInterval(propertyPreviewTimer);
      propertyPreviewTimer = 0;
      propertyPreviewClipId = null;
      $('#effects-studio-property-swatch').style.backgroundColor = 'transparent';
      $('#effects-studio-property-preview-meta').textContent = 'Select a clip to edit its properties.';
      return;
    }
    if (propertyPreviewClipId !== clip.id) {
      propertyPreviewClipId = clip.id;
      propertyPreviewGovernor = createTorchGovernor();
    }
    const durationMs = Math.max(1000, clip.endAt - clip.at);
    const time = performance.now() % durationMs;
    const plan = { durationMs, loop: true, clips: [{ at: 0, endAt: durationMs, effect: clip.effect, rate: clip.rate, screenColor: clip.screenColor, accentColor: clip.accentColor, group: null, output: clip.output || 'screen' }] };
    const state = showStateAt({ status: 'running', startedAt: 0, torchEnabled: true, enhancedProtection: defaults().enhancedProtection, screenMode: false, showPlan: plan }, time);
    const screenOn = clip.output !== 'torch' && sampleScreen(state, time, 1237);
    const torchOn = clip.output === 'torch' && propertyPreviewGovernor(sampleTorch(state, time, 1237), performance.now(), defaults().enhancedProtection);
    const swatch = $('#effects-studio-property-swatch');
    swatch.style.backgroundColor = screenOn ? state.screenColor : torchOn ? '#fff' : 'transparent';
    $('#effects-studio-property-preview-meta').textContent = `${clip.output === 'torch' ? 'Flashlight' : 'Screen'} · looping preview`;
  };
  const renderProperties = () => {
    const fields = $('#effects-studio-property-fields'), empty = $('#effects-studio-empty'), clip = clipById(selectedId);
    fields.classList.toggle('hidden', !clip); empty.classList.toggle('hidden', !!clip);
    if (!clip) {
      $('#effects-studio-property-preview-name').textContent = 'No clip selected';
      $('#effects-studio-property-preview-meta').textContent = 'Select a clip to edit its properties.';
      $('#effects-studio-property-swatch').style.backgroundColor = 'transparent';
      updatePropertyPreview();
      return;
    }
    const effectSelect = $('#effects-studio-property-effect');
    effectSelect.replaceChildren(...effects.map(([id, name]) => new Option(name, id)));
    effectSelect.value = clip.effect;
    const effectName = effects.find(([id]) => id === clip.effect)?.[1] || clip.effect;
    $('#effects-studio-property-preview-name').textContent = effectName;
    $('#effects-studio-property-preview-meta').textContent = `${formatTimecode(clip.at)}–${formatTimecode(clip.endAt)} · ${clip.output === 'torch' ? 'Flashlight' : 'Screen'}`;
    $('#effects-studio-property-swatch').style.backgroundColor = clip.screenColor;
    $('#effects-studio-property-output').value = clip.output || 'screen';
    $('#effects-studio-property-color').value = clip.screenColor;
    const paletteSelect = $('#effects-studio-property-palette');
    const palettes = Array.isArray(getPalettes()) ? getPalettes() : [];
    paletteSelect.replaceChildren(new Option('Custom color', 'custom'), ...palettes.map((palette) => new Option(palette.name, palette.id)));
    const matchingPalette = palettes.find((palette) => palette.colors?.[0]?.toLowerCase() === clip.screenColor && (palette.colors?.[1] || palette.colors?.[0])?.toLowerCase() === clip.accentColor);
    paletteSelect.value = matchingPalette?.id || 'custom';
    $('#effects-studio-property-time').value = formatTimecode(clip.at);
    $('#effects-studio-property-end-time').value = formatTimecode(clip.endAt);
    const cycleInterval = clip.rate > 0 ? Math.round(1000 / clip.rate) : 0;
    const energyLevel = cycleInterval
      ? Math.max(1, Math.min(6, Math.round(1 + (MAX_CYCLE_INTERVAL_MS - cycleInterval) / (MAX_CYCLE_INTERVAL_MS - MIN_CYCLE_INTERVAL_MS) * 5)))
      : 0;
    document.querySelectorAll('input[name="effects-studio-energy"]').forEach((input) => { input.checked = Number(input.value) === energyLevel; });
    $('#effects-studio-property-energy-value').textContent = energyLevel ? `${energyLevel} · ${ENERGY_LABELS[energyLevel]}` : 'Steady';
    $('#effects-studio-property-rate-value').textContent = cycleInterval ? `${cycleInterval} ms · ${(cycleInterval / 1000).toFixed(2)} s` : 'Steady';
    $('#effects-studio-property-steady').setAttribute('aria-pressed', String(cycleInterval === 0));
    updateSections();
    $('#effects-studio-property-section').value = clip.group === null ? 'all' : String(clip.group);
    updatePropertyPreview();
    if (!propertyPreviewTimer) propertyPreviewTimer = setInterval(updatePropertyPreview, 80);
  };
  const addClip = (effect, atMs, group) => {
    if (working.clips.length >= MAX_CUES) { tell(`A score can contain up to ${MAX_CUES} clips.`); return; }
    if (!SUPPORTED_EFFECTS.has(effect)) return;
    const at = Math.min(Number.MAX_SAFE_INTEGER - DEFAULT_CLIP_MS, snap(Math.max(0, atMs))), endAt = at + DEFAULT_CLIP_MS;
    const clip = createClip(effect, at, DEFAULT_CLIP_MS, group, defaults());
    working.durationMs = Math.max(working.durationMs, endAt);
    working.clips.push(clip);
    selectedId = clip.id; selectedGroup = group; hasSelectedGroup = true;
    renderTimeline(); renderProperties();
  };
  const nextClipStart = () => working.clips.reduce((end, clip) => Math.max(end, clip.endAt), 0);
  document.addEventListener('lightsync:add-effect-clip', (event) => addClip(event.detail?.effect, nextClipStart(), hasSelectedGroup ? selectedGroup : null));
  const dropAt = (event) => {
    event.preventDefault();
    const lane = event.target.closest('.effects-track-lane');
    if (!lane) return;
    const geometry = scoreGeometry(), rect = lane.getBoundingClientRect();
    const at = snap(Math.max(0, (event.clientX - rect.left) / geometry.pxPerMs));
    const group = lane.dataset.group === 'all' ? null : Number(lane.dataset.group);
    selectedGroup = group; hasSelectedGroup = true;
    addClip(event.dataTransfer.getData('text/lightsync-effect'), at, group);
  };
  const beginPointerDrag = (event) => {
    if (event.button !== 0) return;
    const handle = event.target.closest('[data-drag-kind]');
    const clipNode = event.target.closest('[data-clip-id]');
    const rulerTrackNode = event.target.closest('.effects-ruler-track');
    const laneNode = event.target.closest('.effects-track-lane');
    if (!handle && !clipNode && !rulerTrackNode && !laneNode) return;
    event.preventDefault();
    if (!handle && !clipNode && (rulerTrackNode || laneNode)) {
      const rect = (rulerTrackNode || laneNode).getBoundingClientRect();
      if (laneNode) { selectedGroup = laneNode.dataset.group === 'all' ? null : Number(laneNode.dataset.group); hasSelectedGroup = true; }
      updatePreviewTime((event.clientX - rect.left) / scoreGeometry().pxPerMs, true);
    }
    if (clipNode) {
      selectedId = clipNode.dataset.clipId;
      selectedGroup = clipById(selectedId)?.group ?? null;
      hasSelectedGroup = true;
      renderProperties();
    }
    const clip = clipNode ? clipById(clipNode.dataset.clipId) : null;
    pointerDrag = {
      kind: handle?.dataset.dragKind || (rulerTrackNode ? 'playhead' : 'move'),
      clipId: clip?.id || null,
      startX: event.clientX,
      startY: event.clientY,
      startPlayhead: previewTimeMs,
      startAt: clip?.at ?? 0,
      startEndAt: clip?.endAt ?? working.durationMs,
      startDuration: working.durationMs,
      startGroup: clip?.group ?? null,
      moved: false,
      targetLane: false,
      targetGroup: clip?.group ?? null,
      pxPerMs: scoreGeometry().pxPerMs,
    };
  };
  const updateDragPreview = (event, clip, lane) => {
    const effectName = effects.find(([id]) => id === clip.effect)?.[1] || clip.effect;
    const laneName = lane?.closest('.effects-track')?.querySelector('.effects-track-label')?.textContent.trim();
    dragPreview.hidden = false;
    dragPreview.classList.toggle('is-drop-ready', Boolean(lane));
    dragPreviewSwatch.style.backgroundColor = clip.screenColor;
    dragPreviewLabel.textContent = effectName;
    dragPreviewTarget.textContent = `${laneName ? `Drop in ${laneName}` : 'Drop on a section lane'} · ${formatTimecode(clip.at)}`;
    const { width, height } = dragPreview.getBoundingClientRect();
    const left = event.clientX + 16 + width > innerWidth ? event.clientX - width - 16 : event.clientX + 16;
    const top = event.clientY + 16 + height > innerHeight ? event.clientY - height - 16 : event.clientY + 16;
    dragPreview.style.left = `${Math.max(8, Math.min(innerWidth - width - 8, left))}px`;
    dragPreview.style.top = `${Math.max(8, Math.min(innerHeight - height - 8, top))}px`;
  };
  const movePointerDrag = (event) => {
    if (!pointerDrag) return;
    const delta = Math.round((event.clientX - pointerDrag.startX) / pointerDrag.pxPerMs / SNAP_MS) * SNAP_MS;
    if (pointerDrag.kind === 'playhead') {
      updatePreviewTime(pointerDrag.startPlayhead + delta, true);
      return;
    }
    if (pointerDrag.kind === 'score-end') {
      const minimum = working.clips.reduce((end, clip) => Math.max(end, clip.endAt), 1000);
      working.durationMs = Math.min(Number.MAX_SAFE_INTEGER, Math.max(minimum, snap(pointerDrag.startDuration + delta)));
    } else {
      const clip = clipById(pointerDrag.clipId);
      if (!clip) return;
      if (pointerDrag.kind === 'trim-start') clip.at = Math.max(0, Math.min(clip.endAt - MIN_CLIP_MS, snap(pointerDrag.startAt + delta)));
      else if (pointerDrag.kind === 'trim-end') clip.endAt = Math.min(Number.MAX_SAFE_INTEGER, Math.max(clip.at + MIN_CLIP_MS, snap(pointerDrag.startEndAt + delta)));
      else {
        const durationMs = pointerDrag.startEndAt - pointerDrag.startAt;
        const time = pointerDrag.startAt + (event.clientX - pointerDrag.startX) / pointerDrag.pxPerMs;
        clip.at = snapClipStart({ time, durationMs, clipId: clip.id, clips: working.clips, playheadMs: previewTimeMs, pxPerMs: pointerDrag.pxPerMs, bypassSnapping: event.shiftKey });
        clip.endAt = clip.at + durationMs;
      }
      working.durationMs = Math.max(working.durationMs, clip.endAt);
      if (pointerDrag.kind === 'move') {
        clip.at = Math.min(clip.at, working.durationMs - MIN_CLIP_MS);
        clip.endAt = clip.at + pointerDrag.startEndAt - pointerDrag.startAt;
        if (Math.hypot(event.clientX - pointerDrag.startX, event.clientY - pointerDrag.startY) >= 4) {
          pointerDrag.moved = true;
          const lane = document.elementFromPoint(event.clientX, event.clientY)?.closest('.effects-track-lane') || null;
          pointerDrag.targetLane = Boolean(lane);
          pointerDrag.targetGroup = lane ? (lane.dataset.group === 'all' ? null : Number(lane.dataset.group)) : null;
          updateDragPreview(event, clip, lane);
        }
      }
    }
    renderTimeline();
  };
  const finishPointerDrag = (event) => {
    if (!pointerDrag) return;
    if (pointerDrag.kind === 'move' && pointerDrag.clipId) {
      const lane = document.elementFromPoint(event.clientX, event.clientY)?.closest('.effects-track-lane');
      const clip = clipById(pointerDrag.clipId);
      if (lane && clip) {
        clip.group = lane.dataset.group === 'all' ? null : Number(lane.dataset.group);
        selectedGroup = clip.group;
        hasSelectedGroup = true;
      }
    }
    pointerDrag = null;
    dragPreview.hidden = true;
    dragPreview.classList.remove('is-drop-ready');
    renderTimeline(); renderProperties();
  };
  const changeClipTime = (field, input) => {
    const clip = clipById(selectedId), parsed = parseTimecode(input.value);
    if (!clip || !Number.isFinite(parsed) || parsed < 0 || parsed > Number.MAX_SAFE_INTEGER) { tell('Enter a valid score time such as 00:00:12.5.'); renderProperties(); return; }
    const value = Math.min(Number.MAX_SAFE_INTEGER, snap(parsed));
    if (field === 'start') clip.at = Math.min(value, clip.endAt - MIN_CLIP_MS);
    else clip.endAt = Math.max(value, clip.at + MIN_CLIP_MS);
    working.durationMs = Math.max(working.durationMs, clip.endAt);
    renderTimeline(); renderProperties();
  };
  const saveSlot = () => {
    const name = $('#effects-studio-name').value.trim();
    if (!name) { tell('Name this effect before saving it.'); $('#effects-studio-name').focus(); return; }
    try { compileEffectCues(working, defaults()); } catch (error) { tell(error.message); return; }
    const index = editingSlot >= 0 ? editingSlot : saved.findIndex((item) => !item);
    if (index < 0 || index >= MAX_SLOTS) { tell('All five effect slots are in use. Select a slot to replace one.'); return; }
    const previous = saved, next = saved.slice();
    next[index] = { name: name.slice(0, 32), durationMs: working.durationMs, clips: working.clips.map(({ id, ...clip }) => clip) };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      saved = next; working.name = next[index].name; editingSlot = index;
      renderSlots(); tell(`Saved “${working.name}” to Light Design.`);
    } catch { saved = previous; tell('Could not save this effect in browser storage.'); }
  };

  $('#effects-studio-new').addEventListener('click', () => {
    const emptySlot = saved.findIndex((item) => !item);
    if (emptySlot < 0) { tell('All five Light Design slots are in use. Select a saved effect to replace it.'); return; }
    setWorking({ name: '', durationMs: DEFAULT_SCORE_MS, clips: [] }, emptySlot);
  });
  $('#effects-studio-name').addEventListener('input', (event) => {
    working.name = event.target.value.slice(0, 32);
    if (editingSlot >= 0) for (const list of [slots, homeSlots]) {
      const label = list.children[editingSlot]?.querySelector('.effects-studio-slot-name');
      if (label) label.textContent = event.target.value || `Slot ${editingSlot + 1}`;
    }
  });
  $('#effects-studio-property-effect').addEventListener('change', (event) => {
    const clip = clipById(selectedId);
    if (clip) { clip.effect = event.target.value; renderTimeline(); renderProperties(); }
  });
  $('#effects-studio-property-output').addEventListener('change', (event) => {
    const clip = clipById(selectedId);
    if (clip) { clip.output = event.target.value; renderTimeline(); renderProperties(); }
  });
  $('#effects-studio-property-palette').addEventListener('change', (event) => {
    const clip = clipById(selectedId), palette = getPalettes().find((item) => item.id === event.target.value);
    if (!clip || !palette || !Array.isArray(palette.colors) || !palette.colors.length) return;
    clip.screenColor = palette.colors[0].toLowerCase();
    clip.accentColor = (palette.colors[1] || palette.colors[0]).toLowerCase();
    renderTimeline(); renderProperties();
  });
  $('#effects-studio-property-color').addEventListener('input', (event) => {
    const clip = clipById(selectedId);
    if (clip && /^#[\da-f]{6}$/i.test(event.target.value)) {
      clip.screenColor = event.target.value.toLowerCase();
      $('#effects-studio-property-palette').value = 'custom';
      renderTimeline(); renderPreview(); renderProperties();
    }
  });
  $('#effects-studio-property-time').addEventListener('change', (event) => changeClipTime('start', event.target));
  $('#effects-studio-property-end-time').addEventListener('change', (event) => changeClipTime('end', event.target));
  $('#effects-studio-property-energy-levels').addEventListener('change', (event) => {
    const input = event.target.closest('input[name="effects-studio-energy"]');
    const clip = clipById(selectedId), level = Number(input?.value);
    if (!clip || !Number.isSafeInteger(level) || level < 1 || level > 6) return;
    const interval = Math.round(MAX_CYCLE_INTERVAL_MS - (MAX_CYCLE_INTERVAL_MS - MIN_CYCLE_INTERVAL_MS) * (level - 1) / 5);
    clip.rate = Math.min(1000 / interval, maxRateForEffect(clip.effect, defaults().enhancedProtection));
    renderTimeline();
    renderProperties();
  });
  $('#effects-studio-property-steady').addEventListener('click', () => {
    const clip = clipById(selectedId);
    if (!clip) return;
    clip.rate = 0;
    renderTimeline();
    renderProperties();
  });
  $('#effects-studio-property-section').addEventListener('change', (event) => {
    const clip = clipById(selectedId);
    if (clip) { clip.group = event.target.value === 'all' ? null : Number(event.target.value); selectedGroup = clip.group; hasSelectedGroup = true; renderTimeline(); renderProperties(); }
  });
  $('#effects-studio-remove-cue').addEventListener('click', () => {
    const index = working.clips.findIndex((clip) => clip.id === selectedId);
    if (index < 0) return;
    working.clips.splice(index, 1); selectedId = null;
    renderTimeline(); renderProperties();
  });
  $('#effects-studio-save').addEventListener('click', saveSlot);
  $('#effects-studio-export').addEventListener('click', () => downloadEffect({ ...working, name: $('#effects-studio-name').value.trim() }));
  playhead.addEventListener('input', () => {
    updatePreviewTime(Number(playhead.value), true);
    if (previewPlaying) previewStartedAt = performance.now() - previewTimeMs;
  });
  previewToggle.addEventListener('click', () => {
    if (previewPlaying) pausePreview();
    else startPreview();
  });
  $('#effects-studio-apply').addEventListener('click', () => {
    try { onApply(compileEffectCues(working, { ...defaults(), loop: true })); } catch (error) { tell(error.message); }
  });
  $('#open-effects-studio-from-library').addEventListener('click', () => $('[data-step="effects"]').click());
  const clearDropTargets = () => tracks.querySelectorAll('.drop-target').forEach((lane) => lane.classList.remove('drop-target'));
  timeline.addEventListener('dragover', (event) => {
    if (!event.dataTransfer.types.includes('text/lightsync-effect')) return;
    const lane = event.target.closest('.effects-track-lane');
    if (!lane) return;
    event.preventDefault(); event.dataTransfer.dropEffect = 'copy';
    clearDropTargets(); lane.classList.add('drop-target');
  });
  timeline.addEventListener('dragleave', (event) => {
    const lane = event.target.closest('.effects-track-lane');
    if (lane && !lane.contains(event.relatedTarget)) lane.classList.remove('drop-target');
  });
  timeline.addEventListener('drop', (event) => {
    if (event.dataTransfer.types.includes('text/lightsync-effect')) dropAt(event);
    clearDropTargets();
  });
  tracks.addEventListener('pointerdown', beginPointerDrag);
  ruler.addEventListener('pointerdown', beginPointerDrag);
  window.addEventListener('pointermove', movePointerDrag);
  window.addEventListener('pointerup', finishPointerDrag);
  window.addEventListener('pointercancel', finishPointerDrag);
  const setZoom = (next, anchorX = timeline.clientWidth / 2) => {
    const oldGeometry = scoreGeometry(), contentX = timeline.scrollLeft + anchorX - TIMELINE_AXIS_OFFSET;
    const timeAtAnchor = contentX / oldGeometry.pxPerMs;
    zoom = Math.max(.25, Math.min(8, next));
    renderTimeline();
    timeline.scrollLeft = Math.max(0, timeAtAnchor * scoreGeometry().pxPerMs + TIMELINE_AXIS_OFFSET - anchorX);
  };
  $('#effects-studio-zoom-in').addEventListener('click', () => setZoom(zoom * 1.25));
  $('#effects-studio-zoom-out').addEventListener('click', () => setZoom(zoom / 1.25));
  $('#effects-studio-zoom-fit').addEventListener('click', () => setZoom(Math.max(.25, Math.min(8, (timeline.clientWidth - TIMELINE_AXIS_OFFSET - 30) / (working.durationMs / 1000 * 24))), TIMELINE_AXIS_OFFSET));
  followButton.addEventListener('click', () => {
    followPlayheadEnabled = !followPlayheadEnabled;
    followButton.setAttribute('aria-pressed', String(followPlayheadEnabled));
    if (followPlayheadEnabled) scrollToPlayhead();
  });
  timeline.addEventListener('wheel', (event) => {
    if (event.shiftKey) { event.preventDefault(); timeline.scrollLeft += event.deltaY || event.deltaX; }
    else if (event.altKey) { event.preventDefault(); timeline.scrollTop += event.deltaY || event.deltaX; }
    else if (event.ctrlKey || event.metaKey) { event.preventDefault(); setZoom(zoom * (event.deltaY < 0 ? 1.1 : 1 / 1.1), event.clientX - timeline.getBoundingClientRect().left); }
  }, { passive: false });
  timeline.addEventListener('contextmenu', (event) => {
    const clipNode = event.target.closest('[data-clip-id]');
    const clip = clipNode && clipById(clipNode.dataset.clipId);
    if (!clip) return;
    event.preventDefault();
    showClipMenu(event, clip);
  });
  timeline.addEventListener('keydown', (event) => {
    const clipNode = event.target.closest('[data-clip-id]');
    if (clipNode) { selectedId = clipNode.dataset.clipId; selectedGroup = clipById(selectedId)?.group ?? null; hasSelectedGroup = true; }
    const clip = clipById(selectedId), key = event.key.toLowerCase(), modifier = event.ctrlKey || event.metaKey;
    if (!modifier && key === 'r' && clip) {
      event.preventDefault();
      const rect = timeline.querySelector(`[data-clip-id="${CSS.escape(clip.id)}"]`)?.getBoundingClientRect();
      if (rect) showClipMenu({ clientX: rect.left, clientY: rect.bottom }, clip);
      return;
    }
    if (modifier && ['c', 'x', 'v', 'd'].includes(key)) {
      event.preventDefault();
      if (key === 'c' && clip) clipboardClip = clone(clip);
      else if (key === 'x' && clip) { clipboardClip = clone(clip); deleteClip(clip); }
      else if (key === 'v') pasteClip();
      else if (key === 'd' && clip) {
        clipboardClip = clone(clip); updatePreviewTime(clip.endAt, true); pasteClip();
      }
      timeline.focus({ preventScroll: true });
      return;
    }
    if (!clip || !['ArrowLeft', 'ArrowRight', 'Delete', 'Backspace'].includes(event.key)) return;
    event.preventDefault();
    if (event.key === 'Delete' || event.key === 'Backspace') deleteClip(clip);
    else {
      const delta = event.key === 'ArrowLeft' ? -SNAP_MS * (event.shiftKey ? 10 : 1) : SNAP_MS * (event.shiftKey ? 10 : 1);
      const duration = clip.endAt - clip.at;
      clip.at = Math.max(0, snap(clip.at + delta)); clip.endAt = clip.at + duration;
      working.durationMs = Math.max(working.durationMs, clip.endAt);
      renderTimeline(); renderProperties();
    }
  });
  renderSlots(); mountEffectLibrary(document.querySelector('[data-step].selected')?.dataset.step || 'show'); updateSections(); renderTimeline(); renderProperties();
  const sectionSource = $('#effect-target');
  if (sectionSource) new MutationObserver(updateSections).observe(sectionSource, { childList: true });
}
