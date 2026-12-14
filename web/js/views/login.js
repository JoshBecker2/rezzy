import { AuthError, isDev, setNewPassword, signIn } from '../auth.js';
import { h } from '../dom.js';
import { installControl } from '../ui.js';

/** Login screen from the sketch: Rezzy / username / password / Go!  (username = work email). */
export function loginView({ onSignedIn, notice }) {
  const email = h('input', { type: 'email', autocomplete: 'username', inputMode: 'email', required: true, placeholder: 'Email', 'aria-label': 'Email' });
  const password = h('input', { type: 'password', autocomplete: 'current-password', required: true, placeholder: 'Password', 'aria-label': 'Password' });
  const error = h('p', { class: `msg msg-error${notice ? '' : ' hidden'}`, role: 'alert' }, notice ?? '');
  const go = h('button', { type: 'submit', class: 'btn-primary' }, 'Go!');

  const showError = (m) => {
    error.textContent = m;
    error.classList.remove('hidden');
  };

  const form = h(
    'form',
    { class: 'form' },
    h('label', { class: 'field' }, 'Email', email),
    h('label', { class: 'field' }, 'Password', password),
    error,
    go,
  );

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    error.classList.add('hidden');
    go.disabled = true;
    try {
      const res = await signIn(email.value, password.value);
      if (res.status === 'newPassword') return newPasswordStep(res);
      onSignedIn();
    } catch (err) {
      showError(err instanceof AuthError ? err.message : 'Could not sign in. Try again.');
    } finally {
      go.disabled = false;
    }
  });

  const card = h('div', { class: 'card' }, form);

  function newPasswordStep({ session, email: addr }) {
    const pw1 = h('input', { type: 'password', autocomplete: 'new-password', required: true, minLength: 12, placeholder: 'New password' });
    const pw2 = h('input', { type: 'password', autocomplete: 'new-password', required: true, minLength: 12, placeholder: 'Repeat new password' });
    const err = h('p', { class: 'msg msg-error hidden', role: 'alert' });
    const save = h('button', { type: 'submit', class: 'btn-primary' }, 'Set password');
    const f = h(
      'form',
      { class: 'form' },
      h('p', { class: 'msg msg-info' }, 'Welcome! Choose your own password (at least 12 characters, with upper & lower case, a number and a symbol).'),
      h('label', { class: 'field' }, 'New password', pw1),
      h('label', { class: 'field' }, 'Repeat password', pw2),
      err,
      save,
    );
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.classList.add('hidden');
      if (pw1.value !== pw2.value) {
        err.textContent = "Passwords don't match.";
        err.classList.remove('hidden');
        return;
      }
      save.disabled = true;
      try {
        await setNewPassword({ email: addr, session, newPassword: pw1.value });
        onSignedIn();
      } catch (ex) {
        err.textContent = ex instanceof AuthError ? ex.message : 'Could not set the password.';
        err.classList.remove('hidden');
      } finally {
        save.disabled = false;
      }
    });
    card.replaceChildren(f);
    pw1.focus();
  }

  const install = installControl();
  return h(
    'main',
    { class: 'login' },
    h('h1', {}, 'Rezzy'),
    h('p', { class: 'muted tagline' }, 'Reservation book'),
    card,
    isDev() ? h('p', { class: 'msg msg-info small' }, 'Dev mode: sign in as manager@rezzy.test (Level 0) or staff@rezzy.test (Level 1) with any password.') : null,
    install,
  );
}
