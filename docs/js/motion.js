// Small interaction effects. All of them switch off under prefers-reduced-motion.
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

/** Magnetic buttons: the button leans a few pixels toward the pointer or finger. */
export function magnetic(root = document) {
  const PULL = 0.22;
  const MAX = 7;
  const clamp = (v) => Math.max(-MAX, Math.min(MAX, v));
  root.addEventListener('pointermove', (e) => {
    const el = e.target.closest?.('[data-magnetic]');
    if (!el || reduced.matches) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${clamp((e.clientX - r.left - r.width / 2) * PULL)}px`);
    el.style.setProperty('--my', `${clamp((e.clientY - r.top - r.height / 2) * PULL)}px`);
  });
  const reset = (e) => {
    const el = e.target.closest?.('[data-magnetic]');
    if (el && !el.contains(e.relatedTarget)) { el.style.removeProperty('--mx'); el.style.removeProperty('--my'); }
  };
  root.addEventListener('pointerout', reset);
  root.addEventListener('pointercancel', reset);
  root.addEventListener('pointerup', (e) => e.pointerType !== 'mouse' && reset(e));
}

/**
 * Pill segmented control with a sliding highlight ("tap pill glide").
 * @param {HTMLElement} pill Element with role=tablist, buttons with role=tab and a .pill-glide child.
 * @param {(value: string) => void} onChange Called with the button's data value.
 * @returns {(value: string) => void} Select a value programmatically (no onChange call).
 */
export function pill(pill, onChange) {
  const glide = pill.querySelector('.pill-glide');
  const tabs = [...pill.querySelectorAll('[role=tab]')];
  const key = Object.keys(tabs[0].dataset)[0];
  const place = () => {
    const on = tabs.find((t) => t.getAttribute('aria-selected') === 'true');
    glide.style.opacity = on ? '1' : '0';
    if (!on || !on.offsetWidth) return;
    glide.style.width = `${on.offsetWidth}px`;
    glide.style.transform = `translateX(${on.offsetLeft}px)`;
  };
  const select = (value) => {
    tabs.forEach((t) => {
      const yes = t.dataset[key] === value;
      t.setAttribute('aria-selected', String(yes));
      t.tabIndex = yes || (value == null && t === tabs[0]) ? 0 : -1;
    });
    place();
  };
  pill.addEventListener('click', (e) => {
    const t = e.target.closest('[role=tab]');
    if (t) { select(t.dataset[key]); onChange(t.dataset[key]); }
  });
  pill.addEventListener('keydown', (e) => {
    const i = tabs.indexOf(document.activeElement);
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (i < 0 || !step) return;
    const next = tabs[(i + step + tabs.length) % tabs.length];
    next.focus();
    next.click();
  });
  new ResizeObserver(place).observe(pill);
  requestAnimationFrame(place);
  return select;
}

/**
 * Skeleton handoff: swap a .swap container from its skeleton to real content.
 * @param {HTMLElement} box Container with .skeleton and .content children.
 * @param {'loading'|'ready'} state
 */
export function swap(box, state) {
  box.dataset.state = state;
  box.setAttribute('aria-busy', String(state === 'loading'));
}
