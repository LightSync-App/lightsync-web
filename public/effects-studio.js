const STORAGE_KEY = 'lightsync.effects-studio.v1';
const MAX_SLOTS = 5;
const MAX_CUES = 24;
const MAX_DURATION_SECONDS = 600;
const SUPPORTED_EFFECTS = new Set(['pulse', 'doubleBeat', 'heartbeat', 'beacon', 'siren', 'sparkle', 'twinkle', 'morse', 'march', 'stutter', 'crescendo', 'solid', 'rapidSparkle']);

export function compileEffectCues(effect, { screenColor = '#25c3e8', accentColor = '#a855f7', rate = 1.2 } = {}) {
  const durationSeconds = Number(effect?.durationSeconds);
  const cues = Array.isArray(effect?.cues) ? effect.cues : [];
  if (!Number.isFinite(durationSeconds) || durationSeconds < 1 || durationSeconds > MAX_DURATION_SECONDS) throw new Error('Score length must be between 1 second and 10 minutes.');
  if (!cues.length || cues.length > MAX_CUES) throw new Error(`A score can contain between 1 and ${MAX_CUES} cues.`);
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

function clone(value) { return JSON.parse(JSON.stringify(value)); }
function readSlots() {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    if (!Array.isArray(value)) return Array(MAX_SLOTS).fill(null);
    return Array.from({ length: MAX_SLOTS }, (_unused, index) => {
      const item = value[index];
      if (!item || typeof item.name !== 'string' || !Number.isSafeInteger(item.durationSeconds) || !Array.isArray(item.cues)) return null;
      return { name: item.name.slice(0, 32), durationSeconds: Math.min(MAX_DURATION_SECONDS, Math.max(1, item.durationSeconds)), cues: item.cues.slice(0, MAX_CUES).filter(cue => cue && Number.isSafeInteger(cue.atMs) && typeof cue.effect === 'string').map(cue => ({ atMs: cue.atMs, effect: cue.effect, group: Number.isSafeInteger(cue.group) ? cue.group : null })) };
    });
  } catch { return Array(MAX_SLOTS).fill(null); }
}

export function initializeEffectsStudio({ effects, getSections, getDefaults, onApply, notify }) {
  const $ = selector => document.querySelector(selector);
  const slots = $('#effects-studio-slots-list'), library = $('#effects-studio-library'), lane = $('#effects-timeline-lane'), timeline = $('#effects-studio-timeline');
  if (!slots || !library || !lane || !timeline) return;
  let saved = readSlots(), working = { name: '', durationSeconds: 60, cues: [] }, selected = -1, editingSlot = -1, draggedCue = -1;
  const tell = message => notify?.(message);
  const updateDuration = () => { let seconds = Number($('#effects-studio-duration').value); const required = Math.ceil(((working.cues.at(-1)?.atMs || 0) + 1000) / 1000); if (seconds < required) { const option = [...$('#effects-studio-duration').options].find(item => Number(item.value) >= required); if (option) { seconds = Number(option.value); $('#effects-studio-duration').value = option.value; } else { seconds = 600; $('#effects-studio-duration').value = '600'; tell('Timeline cues cannot extend past ten minutes.'); } } working.durationSeconds = seconds; [...document.querySelectorAll('.effects-timeline-ruler span')].forEach((label, index) => { label.textContent = `${Math.round(seconds * index / 4)} s`; }); $('#effects-timeline-end-label').textContent = `${working.durationSeconds} s`; renderTimeline(); };
  const updateSections = () => {
    const select = $('#effects-studio-property-section'), current = select.value;
    select.replaceChildren(new Option('Everyone', 'all'), ...getSections().map(section => new Option(section.name, String(section.index))));
    if ([...select.options].some(option => option.value === current)) select.value = current;
  };
  const renderSlots = () => {
    slots.replaceChildren();
    for (let index = 0; index < MAX_SLOTS; index++) {
      const item = saved[index], button = document.createElement('button');
      button.type = 'button'; button.className = `effects-studio-slot${editingSlot === index ? ' selected' : ''}`;
      button.textContent = item ? item.name : `+ Slot ${index + 1}`;
      button.setAttribute('aria-label', item ? `Edit ${item.name}` : `Create effect in slot ${index + 1}`);
      button.addEventListener('click', () => { if (item) loadSlot(index); else { editingSlot = index; working = { name: '', durationSeconds: 60, cues: [] }; selected = -1; $('#effects-studio-name').value = ''; $('#effects-studio-duration').value = '60'; updateDuration(); renderSlots(); renderTimeline(); renderProperties(); } });
      slots.append(button);
    }
    $('#effects-studio-slot-count').textContent = `${saved.filter(Boolean).length} / ${MAX_SLOTS}`;
  };
  const renderLibrary = () => {
    library.replaceChildren(...effects.map(([id, name, description]) => {
      const tile = document.createElement('button'); tile.type = 'button'; tile.className = 'effects-studio-library-item'; tile.draggable = true; tile.dataset.effect = id;
      const strong = document.createElement('strong'), text = document.createElement('span'); strong.textContent = name; text.textContent = description; tile.append(strong, text);
      tile.addEventListener('dragstart', event => { event.dataTransfer.setData('text/lightSync-effect', id); event.dataTransfer.effectAllowed = 'copy'; });
      tile.addEventListener('click', () => addCue(id, Math.max(0, ...working.cues.map(cue => cue.atMs + 1000))));
      return tile;
    }));
  };
  const renderTimeline = () => {
    lane.replaceChildren(); lane.style.setProperty('--timeline-seconds', String(working.durationSeconds));
    for (let second = 0; second <= working.durationSeconds; second += 15) { const mark = document.createElement('i'); mark.className = 'effects-timeline-mark'; mark.style.left = `${second / working.durationSeconds * 100}%`; lane.append(mark); }
    working.cues.forEach((cue, index) => {
      const def = effects.find(([id]) => id === cue.effect), clip = document.createElement('button'); clip.type = 'button'; clip.className = `effects-timeline-clip${selected === index ? ' selected' : ''}`; clip.draggable = true;
      const position = Math.min(100, cue.atMs / (working.durationSeconds * 1000) * 100);
      clip.style.left = `clamp(0px, ${position}%, calc(100% - 180px))`; clip.style.setProperty('--clip-color', cue.effect === 'solid' ? '#c9c7bf' : '#9278ff'); clip.textContent = `${def?.[1] || cue.effect} · ${(cue.atMs / 1000).toFixed(1)}s`; clip.setAttribute('aria-label', `${def?.[1] || cue.effect} cue at ${(cue.atMs / 1000).toFixed(1)} seconds`);
      clip.addEventListener('click', () => { selected = index; renderTimeline(); renderProperties(); });
      clip.addEventListener('dragstart', event => { draggedCue = index; event.dataTransfer.setData('text/lightSync-cue', String(index)); event.dataTransfer.effectAllowed = 'move'; });
      lane.append(clip);
    });
  };
  const renderProperties = () => {
    const fields = $('#effects-studio-property-fields'), empty = $('#effects-studio-empty'), cue = working.cues[selected];
    fields.classList.toggle('hidden', !cue); empty.classList.toggle('hidden', !!cue);
    if (!cue) return;
    const effectSelect = $('#effects-studio-property-effect'); effectSelect.replaceChildren(...effects.map(([id, name]) => new Option(name, id))); effectSelect.value = cue.effect;
    $('#effects-studio-property-time').value = (cue.atMs / 1000).toFixed(1);
    updateSections(); $('#effects-studio-property-section').value = cue.group === null ? 'all' : String(cue.group);
  };
  const addCue = (effect, atMs) => {
    if (working.cues.length >= MAX_CUES) { tell(`A score can contain up to ${MAX_CUES} cues.`); return; }
    if (!effects.some(([id]) => id === effect)) return;
    const durationMs = working.durationSeconds * 1000;
    let at = working.cues.length ? Math.max(1000, Math.round(atMs / 100) * 100) : 0;
    at = Math.min(durationMs - 1, at);
    if (working.cues.some(cue => Math.abs(cue.atMs - at) < 1000)) { tell('Leave at least one second between timeline cues.'); return; }
    working.cues.push({ atMs: at, effect, group: null }); working.cues.sort((a, b) => a.atMs - b.atMs); selected = working.cues.findIndex(cue => cue.effect === effect && cue.atMs === at); renderTimeline(); renderProperties();
  };
  const dropAt = (event, cueIndex = -1) => {
    event.preventDefault(); const rect = lane.getBoundingClientRect(), ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)), at = Math.round(ratio * working.durationSeconds * 10) * 100;
    if (cueIndex >= 0) {
      const cue = working.cues[cueIndex], nextAt = cueIndex === 0 ? 0 : Math.max(1000, Math.min(working.durationSeconds * 1000 - 1, at));
      if (working.cues.some((other, index) => index !== cueIndex && Math.abs(other.atMs - nextAt) < 1000)) { tell('Leave at least one second between timeline cues.'); return; }
      const next = { ...cue, atMs: nextAt };
      working.cues[cueIndex] = next; working.cues.sort((a, b) => a.atMs - b.atMs); selected = working.cues.indexOf(next); renderTimeline(); renderProperties();
    } else addCue(event.dataTransfer.getData('text/lightSync-effect'), at);
  };
  const loadSlot = index => { const item = saved[index]; if (!item) return; editingSlot = index; working = clone(item); selected = -1; $('#effects-studio-name').value = working.name; $('#effects-studio-duration').value = String(working.durationSeconds); renderSlots(); updateDuration(); renderProperties(); };
  $('#effects-studio-new').addEventListener('click', () => { const emptySlot = saved.findIndex(item => !item); if (emptySlot < 0) { tell('All five effect slots are in use. Select a slot to edit it.'); return; } editingSlot = emptySlot; working = { name: '', durationSeconds: 60, cues: [] }; selected = -1; $('#effects-studio-name').value = ''; $('#effects-studio-duration').value = '60'; renderSlots(); updateDuration(); renderTimeline(); renderProperties(); });
  $('#effects-studio-duration').addEventListener('change', updateDuration);
  $('#effects-studio-property-effect').addEventListener('change', event => { if (working.cues[selected]) { working.cues[selected].effect = event.target.value; renderTimeline(); } });
  $('#effects-studio-property-time').addEventListener('change', event => { const cue = working.cues[selected], seconds = Number(event.target.value); if (!cue || !Number.isFinite(seconds)) return; const at = Math.round(Math.max(0, Math.min(working.durationSeconds - .1, seconds)) * 1000); if (selected > 0 && at - working.cues[selected - 1].atMs < 1000 || selected < working.cues.length - 1 && working.cues[selected + 1].atMs - at < 1000) { tell('Leave at least one second between timeline cues.'); renderProperties(); return; } cue.atMs = selected === 0 ? 0 : at; working.cues.sort((a, b) => a.atMs - b.atMs); selected = working.cues.indexOf(cue); renderTimeline(); renderProperties(); });
  $('#effects-studio-property-section').addEventListener('change', event => { if (working.cues[selected]) working.cues[selected].group = event.target.value === 'all' ? null : Number(event.target.value); });
  $('#effects-studio-remove-cue').addEventListener('click', () => { if (selected < 0) return; const removedFirst = selected === 0; working.cues.splice(selected, 1); if (removedFirst && working.cues.length) working.cues[0].atMs = 0; selected = -1; renderTimeline(); renderProperties(); });
  $('#effects-studio-save').addEventListener('click', () => {
    const name = $('#effects-studio-name').value.trim(); if (!name) { tell('Name this effect before saving it.'); $('#effects-studio-name').focus(); return; }
    try { compileEffectCues(working, getDefaults()); } catch (error) { tell(error.message); return; }
    const index = editingSlot >= 0 ? editingSlot : saved.findIndex(item => !item); if (index < 0 || index >= MAX_SLOTS) { tell('All five effect slots are in use. Select a slot to replace one.'); return; }
    const previous = saved; saved = saved.slice(); saved[index] = { name: name.slice(0, 32), durationSeconds: working.durationSeconds, cues: clone(working.cues) };
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(saved)); working.name = saved[index].name; editingSlot = index; renderSlots(); tell(`Saved “${working.name}” to slot ${index + 1}.`); } catch { saved = previous; tell('Could not save this effect in browser storage.'); }
  });
  $('#effects-studio-apply').addEventListener('click', () => { try { const plan = compileEffectCues(working, getDefaults()); onApply(plan); } catch (error) { tell(error.message); } });
  $('#effects-studio-timeline').addEventListener('dragover', event => { if (event.dataTransfer.types.includes('text/lightSync-effect') || event.dataTransfer.types.includes('text/lightSync-cue')) { event.preventDefault(); event.dataTransfer.dropEffect = event.dataTransfer.types.includes('text/lightSync-cue') ? 'move' : 'copy'; } });
  $('#effects-studio-timeline').addEventListener('drop', event => { const raw = event.dataTransfer.getData('text/lightSync-cue'), index = raw === '' ? draggedCue : Number(raw); dropAt(event, Number.isInteger(index) && index >= 0 ? index : -1); draggedCue = -1; });
  $('#effects-studio-name').addEventListener('input', event => { if (editingSlot >= 0) { const label = slots.children[editingSlot]; if (label) label.textContent = event.target.value || `Slot ${editingSlot + 1}`; } });
  renderSlots(); renderLibrary(); updateDuration(); updateSections();
  const sectionSource = $('#effect-target');
  if (sectionSource) new MutationObserver(updateSections).observe(sectionSource, { childList: true });
}
