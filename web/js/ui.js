import { h } from './dom.js';

let toastTimer;

export function toast(message, { warn = false, ms = 3500 } = {}) {
  document.querySelector('.toast')?.remove();
  const el = h('div', { class: `toast${warn ? ' warn' : ''}`, role: 'status' }, message);
  document.body.append(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), ms);
}

/** Opens a modal <dialog> with `content`. Returns { close }. */
export function openSheet(title, content) {
  // The title takes the initial focus (autofocus) so no text field is focused on open,
  // which would pop the on-screen keyboard. People tap a field when they want to type.
  const dlg = h('dialog', {}, h('h2', { tabIndex: -1, autofocus: true }, title), content);
  dlg.addEventListener('close', () => {
    dlg.remove();
    if (!document.querySelector('dialog[open]')) document.body.classList.remove('modal-open');
  });
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) dlg.close(); // tap the backdrop to dismiss
  });
  document.body.append(dlg);
  document.body.classList.add('modal-open'); // freeze the page behind the dialog
  dlg.showModal();
  if (dlg.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) {
    dlg.querySelector('h2').focus({ preventScroll: true });
  }
  return { close: () => dlg.close(), el: dlg };
}

export const isDialogOpen = () => Boolean(document.querySelector('dialog[open]'));

/** Yes/No confirmation. Resolves true when confirmed. */
export function confirmDialog({ title, message, confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    let answer = false;
    const done = (v) => {
      answer = v;
      sheet.close();
    };
    const sheet = openSheet(
      title,
      h(
        'div',
        {},
        h('p', {}, message),
        h(
          'div',
          { class: 'dialog-actions' },
          h('button', { type: 'button', onClick: () => done(false) }, 'Cancel'),
          h('button', { type: 'button', class: danger ? 'btn-danger' : 'btn-primary', onClick: () => done(true) }, confirmLabel),
        ),
      ),
    );
    sheet.el.addEventListener('close', () => resolve(answer));
  });
}

/* ---------------------- Add to Home Screen helper ---------------------- */

let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
});
window.addEventListener('appinstalled', () => {
  deferredPrompt = null;
});

const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent);

/** A button (Android/Chrome) or instructions (iOS) for installing the app; null if already installed. */
export function installControl() {
  if (isStandalone()) return null;
  const box = h('div', { class: 'install' });
  const render = () => {
    box.replaceChildren();
    if (deferredPrompt) {
      box.append(
        h(
          'button',
          {
            type: 'button',
            class: 'btn-primary',
            onClick: async () => {
              deferredPrompt.prompt();
              await deferredPrompt.userChoice;
              deferredPrompt = null;
              render();
            },
          },
          'Add to Home Screen',
        ),
      );
    } else if (isIOS()) {
      box.append(h('p', { class: 'msg msg-info small' }, 'To install: tap the Share button in Safari, then "Add to Home Screen".'));
    } else {
      box.append(h('p', { class: 'msg msg-info small' }, 'To install: open your browser menu and choose "Add to Home screen" (or "Install app").'));
    }
  };
  render();
  window.addEventListener('beforeinstallprompt', render, { once: true });
  return box;
}
