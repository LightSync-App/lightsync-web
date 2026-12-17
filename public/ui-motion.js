const progressTimers = new WeakMap();
const originDialogs = new WeakSet();

export function setButtonProgress(button, active, success = false) {
  if (!(button instanceof HTMLElement)) return;
  clearTimeout(progressTimers.get(button));
  button.classList.remove('is-progress', 'is-progress-complete');
  if (active) {
    button.classList.add('is-progress');
    button.setAttribute('aria-busy', 'true');
    return;
  }
  button.removeAttribute('aria-busy');
  if (success) {
    button.classList.add('is-progress-complete');
    progressTimers.set(button, setTimeout(() => button.classList.remove('is-progress-complete'), 260));
  }
}

export function showOriginDialog(dialog, trigger) {
  if (!(dialog instanceof HTMLDialogElement) || dialog.open) return;
  const anchor = trigger?.getBoundingClientRect?.();
  dialog.showModal();
  if (anchor) {
    const rect = dialog.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, anchor.left + anchor.width / 2 - rect.left));
    const y = Math.max(0, Math.min(rect.height, anchor.top + anchor.height / 2 - rect.top));
    dialog.style.setProperty('--origin-x', `${x}px`);
    dialog.style.setProperty('--origin-y', `${y}px`);
  }
  if (!originDialogs.has(dialog)) {
    dialog.addEventListener('close', () => dialog.classList.remove('origin-opening'));
    originDialogs.add(dialog);
  }
  dialog.classList.remove('origin-opening');
  requestAnimationFrame(() => {
    if (dialog.open) dialog.classList.add('origin-opening');
  });
}

export function holdToConfirm({
  trigger,
  title = 'Confirm action',
  message = 'Hold the button to confirm this action.',
  actionLabel = 'Hold to confirm',
  holdMs = 900,
} = {}) {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'hold-confirm-dialog';
    dialog.setAttribute('aria-labelledby', 'hold-confirm-title');
    const heading = document.createElement('h2');
    heading.id = 'hold-confirm-title';
    heading.textContent = title;
    const description = document.createElement('p');
    description.textContent = message;
    const actions = document.createElement('div');
    actions.className = 'hold-confirm-actions';
    const cancelButton = document.createElement('button');
    cancelButton.type = 'button';
    cancelButton.className = 'button button-secondary';
    cancelButton.textContent = 'Cancel';
    const confirmButton = document.createElement('button');
    confirmButton.type = 'button';
    confirmButton.className = 'button button-quiet hold-confirm-action';
    confirmButton.textContent = actionLabel;
    confirmButton.setAttribute('aria-label', `${actionLabel}. Hold for ${Math.ceil(holdMs / 100) / 10} seconds.`);
    actions.append(cancelButton, confirmButton);
    dialog.append(heading, description, actions);
    document.body.append(dialog);

    let settled = false;
    let holding = false;
    let animationFrame = 0;
    let startedAt = 0;
    const stopHolding = () => {
      holding = false;
      cancelAnimationFrame(animationFrame);
      confirmButton.classList.remove('is-holding');
      confirmButton.style.setProperty('--hold-progress', '0');
      confirmButton.textContent = actionLabel;
    };
    const settle = (confirmed) => {
      if (settled) return;
      settled = true;
      stopHolding();
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(confirmed);
    };
    const tick = (now) => {
      if (!holding) return;
      const progress = Math.min(1, (now - startedAt) / holdMs);
      confirmButton.style.setProperty('--hold-progress', String(progress));
      if (progress >= 1) {
        settle(true);
        return;
      }
      animationFrame = requestAnimationFrame(tick);
    };
    const startHolding = () => {
      if (holding || settled) return;
      holding = true;
      startedAt = performance.now();
      confirmButton.classList.add('is-holding');
      confirmButton.textContent = 'Keep holding…';
      animationFrame = requestAnimationFrame(tick);
    };

    confirmButton.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      startHolding();
    });
    confirmButton.addEventListener('pointerup', stopHolding);
    confirmButton.addEventListener('pointercancel', stopHolding);
    confirmButton.addEventListener('pointerleave', stopHolding);
    confirmButton.addEventListener('keydown', (event) => {
      if (event.key !== ' ' && event.key !== 'Enter') return;
      event.preventDefault();
      if (!event.repeat) startHolding();
    });
    confirmButton.addEventListener('keyup', (event) => {
      if (event.key === ' ' || event.key === 'Enter') stopHolding();
    });
    confirmButton.addEventListener('click', (event) => event.preventDefault());
    cancelButton.addEventListener('click', () => settle(false));
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      settle(false);
    });
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) settle(false);
    });
    dialog.addEventListener('close', () => settle(false));

    showOriginDialog(dialog, trigger);
    confirmButton.focus();
  });
}

export function initTabPill(container, activeSelector) {
  if (!(container instanceof HTMLElement)) return () => {};
  const pill = document.createElement('span');
  pill.className = 'ui-tab-pill';
  pill.setAttribute('aria-hidden', 'true');
  container.classList.add('has-tab-pill');
  container.prepend(pill);
  let initialized = false;
  let previousWidth = 0;
  let pillAnimation = null;

  const update = (animate = true) => {
    const active = container.querySelector(activeSelector);
    if (!active || !container.getClientRects().length) return;
    const containerRect = container.getBoundingClientRect();
    const activeRect = active.getBoundingClientRect();
    const transform = getComputedStyle(pill).transform;
    const currentScale = transform === 'none' ? 1 : Number.parseFloat(transform.slice(7));
    const displayedWidth = previousWidth * (Number.isFinite(currentScale) ? currentScale : 1);
    if (!animate) pillAnimation?.cancel();
    container.style.setProperty('--pill-x', `${activeRect.left - containerRect.left}px`);
    container.style.setProperty('--pill-y', `${activeRect.top - containerRect.top}px`);
    container.style.setProperty('--pill-width', `${activeRect.width}px`);
    container.style.setProperty('--pill-height', `${activeRect.height}px`);
    if (!initialized) {
      pill.classList.add('is-initializing');
      requestAnimationFrame(() => {
        pill.classList.remove('is-initializing');
        initialized = true;
      });
    } else if (animate && displayedWidth > 0 && activeRect.width > 0
      && !matchMedia('(prefers-reduced-motion: reduce)').matches
      && document.body.dataset.performance !== 'reduced') {
      pillAnimation?.cancel();
      pillAnimation = pill.animate([
        { transform: `scaleX(${displayedWidth / activeRect.width})` },
        { transform: 'scaleX(1)' },
      ], {
        duration: 340,
        delay: 35,
        easing: 'cubic-bezier(.16,1,.3,1)',
      });
    }
    previousWidth = activeRect.width;
  };
  const scheduleResize = () => requestAnimationFrame(() => update(false));
  if (typeof ResizeObserver === 'function') {
    const sizes = new ResizeObserver(scheduleResize);
    sizes.observe(container);
    for (const child of container.children) sizes.observe(child);
  }
  window.addEventListener('resize', scheduleResize, { passive: true });
  update(false);
  return () => update();
}

document.addEventListener('change', (event) => {
  const input = event.target;
  if (!(input instanceof HTMLInputElement) || input.type !== 'checkbox') return;
  const control = input.closest('.toggle-row, .preference-switch');
  if (!control) return;
  control.dataset.toggleDirection = input.checked ? 'on' : 'off';
  control.classList.remove('is-squashing');
  void control.offsetWidth;
  control.classList.add('is-squashing');
  setTimeout(() => control.classList.remove('is-squashing'), 360);
});
