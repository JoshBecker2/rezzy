/**
 * Shared behaviour for the small pop-over pickers (calendar, time).
 *
 * The panel sits in the DOM right after its trigger (so it stays inside an open <dialog>),
 * but is positioned `fixed` against the screen. That keeps it from being clipped by the
 * dialog's overflow and lets it flip above the trigger when there's no room below.
 *
 *   trigger:  the button that opens it
 *   panel:    the pop-over element (class "pop hidden")
 *   onOpen / onClose: optional hooks
 */
export function popover({ trigger, panel, minWidth = 300, onOpen, onClose }) {
  let open = false;

  function place() {
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const t = trigger.getBoundingClientRect();
    const width = Math.min(vw - 16, Math.max(t.width, minWidth));
    panel.style.width = `${width}px`;
    panel.style.left = `${Math.max(8, Math.min(t.left, vw - width - 8))}px`;
    const height = panel.offsetHeight;
    let top = t.bottom + 6;
    if (top + height > vh - 8) top = t.top - height - 6 > 8 ? t.top - height - 6 : Math.max(8, vh - height - 8);
    panel.style.top = `${top}px`;
  }

  function outside(e) {
    if (!panel.contains(e.target) && !trigger.contains(e.target)) set(false);
  }
  function onKey(e) {
    if (e.key !== 'Escape') return;
    e.preventDefault(); // don't let Escape also close the dialog this sits in
    e.stopPropagation();
    set(false);
    trigger.focus();
  }

  function set(next) {
    if (next === open) return;
    open = next;
    trigger.setAttribute('aria-expanded', String(open));
    if (open) {
      onOpen?.();
      panel.classList.remove('hidden');
      place();
      document.addEventListener('pointerdown', outside, true);
      document.addEventListener('keydown', onKey, true);
      window.addEventListener('resize', place);
      window.addEventListener('scroll', place, true);
    } else {
      panel.classList.add('hidden');
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      onClose?.();
    }
  }

  trigger.addEventListener('click', () => set(!open));

  return {
    isOpen: () => open,
    close: () => set(false),
    place: () => open && place(),
    /** Call when the view goes away so document listeners don't leak. */
    destroy: () => set(false),
  };
}
