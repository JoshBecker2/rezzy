import { ApiError, api } from '../api.js';
import { signOut } from '../auth.js';
import { h } from '../dom.js';
import { confirmDialog, installControl, openSheet, toast } from '../ui.js';
import { APP_VERSION } from '../version.js';

const roleOption = (r, selected) => h('option', { value: r.key, selected: r.key === selected }, r.label);

/**
 * Settings tab. Everyone sees their account, install help and the bug button.
 * The employee list and invite form are only built when the server says this
 * role may use them (the API enforces it again regardless).
 */
export function settingsView(ctx, { onSignOut }) {
  const root = h('main', { class: 'view' });
  const me = ctx.me.user;

  /* ------------------------------ account ------------------------------ */
  const install = installControl();
  root.append(
    h(
      'section',
      { class: 'card' },
      h('h2', {}, 'Account'),
      h('p', {}, h('strong', {}, me.name), h('br'), h('span', { class: 'muted' }, `${me.email ?? ''}  ·  ${me.role?.label ?? 'No role assigned'}`)),
      h(
        'div',
        { class: 'form' },
        install,
        h(
          'button',
          {
            type: 'button',
            onClick: async () => {
              await signOut();
              onSignOut();
            },
          },
          'Log out',
        ),
      ),
    ),
  );

  /* ------------------------------ employees ---------------------------- */
  if (ctx.can('user:list')) {
    const body = h('div', { class: 'scroll', tabIndex: 0, 'aria-label': 'Employees' });
    const roleSelect = h('select', { 'aria-label': 'Role' });
    let roles = [];

    const paintEmployees = (users) => {
      body.replaceChildren(
        h('div', { class: 'emp-head' }, h('span', {}, 'Name'), h('span', {}, 'Role'), h('span', {}, 'Edit user')),
        ...users.map((u) => {
          const isSelf = u.sub === me.sub || u.id === me.sub;
          const roleLabel = roles.find((r) => r.key === u.role)?.label ?? '—';
          return h(
            'div',
            { class: 'emp' },
            h('span', { class: 'emp-name' }, u.name ?? u.email, u.status === 'invited' ? h('span', { class: 'pill invited' }, ' invited') : null),
            h('span', {}, roleLabel),
            !isSelf && (ctx.can('user:update') || ctx.can('user:delete'))
              ? h('button', { type: 'button', class: 'btn-small', onClick: () => editUser(u) }, 'Edit')
              : h('span', { class: 'muted small' }, isSelf ? 'you' : ''),
          );
        }),
      );
    };

    async function loadEmployees() {
      try {
        const out = await api('GET', '/api/users');
        roles = out.roles;
        roleSelect.replaceChildren(...roles.map((r) => roleOption(r, 'level1')));
        paintEmployees(out.users);
      } catch (err) {
        body.replaceChildren(h('p', { class: 'msg msg-error', role: 'alert' }, err instanceof ApiError ? err.message : 'Could not load employees'));
      }
    }

    function editUser(u) {
      const name = h('input', { type: 'text', value: u.name ?? '', maxLength: 60, required: true });
      const role = h('select', {}, roles.map((r) => roleOption(r, u.role)));
      const error = h('p', { class: 'msg msg-error hidden', role: 'alert' });
      const fail = (err) => {
        error.textContent = err instanceof ApiError ? err.message : 'Something went wrong';
        error.classList.remove('hidden');
      };
      const form = h(
        'form',
        { class: 'form' },
        h('p', { class: 'muted small' }, u.email),
        h('label', { class: 'field' }, 'Name', name),
        h('label', { class: 'field' }, 'Role', role),
        error,
        h(
          'div',
          { class: 'dialog-actions' },
          h('button', { type: 'button', onClick: () => sheet.close() }, 'Cancel'),
          ctx.can('user:update') ? h('button', { type: 'submit', class: 'btn-primary' }, 'Save') : null,
        ),
        ctx.can('user:delete')
          ? h(
              'button',
              {
                type: 'button',
                class: 'btn-danger',
                onClick: async () => {
                  const ok = await confirmDialog({ title: 'Remove employee?', message: `${u.name} will lose access immediately.`, confirmLabel: 'Remove', danger: true });
                  if (!ok) return;
                  try {
                    await api('DELETE', `/api/users/${encodeURIComponent(u.id)}`);
                    sheet.close();
                    toast('Employee removed');
                    loadEmployees();
                  } catch (err) {
                    fail(err);
                  }
                },
              },
              'Remove employee',
            )
          : null,
      );
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const patch = {};
        if (name.value.trim() !== (u.name ?? '')) patch.name = name.value;
        if (role.value !== u.role) patch.role = role.value;
        if (!Object.keys(patch).length) return sheet.close();
        try {
          await api('PATCH', `/api/users/${encodeURIComponent(u.id)}`, patch);
          sheet.close();
          toast('Employee updated');
          loadEmployees();
        } catch (err) {
          fail(err);
        }
      });
      const sheet = openSheet('Edit employee', form);
    }

    root.append(h('section', { class: 'card' }, h('h2', {}, 'Employees'), body));
    loadEmployees();

    /* ------------------------------ invite ------------------------------- */
    if (ctx.can('user:invite')) {
      const inviteName = h('input', { type: 'text', maxLength: 60, required: true, placeholder: 'Name', autocomplete: 'off' });
      const email = h('input', { type: 'email', required: true, placeholder: 'email address', inputMode: 'email', autocomplete: 'off' });
      const error = h('p', { class: 'msg msg-error hidden', role: 'alert' });
      const go = h('button', { type: 'submit', class: 'btn-primary' }, 'Invite');
      const form = h(
        'form',
        { class: 'form' },
        h('label', { class: 'field' }, 'Name', inviteName),
        h('div', { class: 'row' }, h('label', { class: 'field' }, 'Email address', email), h('label', { class: 'field' }, 'as role', roleSelect)),
        error,
        go,
      );
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        error.classList.add('hidden');
        go.disabled = true;
        try {
          const out = await api('POST', '/api/users', { name: inviteName.value, email: email.value, role: roleSelect.value });
          toast(`Invite sent to ${out.user.email}`);
          form.reset();
          loadEmployees();
        } catch (err) {
          error.textContent = err instanceof ApiError ? err.message : 'Could not send the invite';
          error.classList.remove('hidden');
        } finally {
          go.disabled = false;
        }
      });
      root.append(
        h(
          'section',
          { class: 'card' },
          h('h2', {}, 'Invite user'),
          h('p', { class: 'muted small' }, 'They get an email with a temporary password and choose their own on first sign-in.'),
          form,
        ),
      );
    }
  }

  /* ------------------------------ bug report --------------------------- */
  if (ctx.can('bug:report')) {
    root.append(
      h(
        'section',
        { class: 'card' },
        h('h2', {}, 'Something wrong?'),
        h('button', { type: 'button', onClick: reportBug }, 'Report a bug'),
      ),
    );
  }

  function reportBug() {
    const message = h('textarea', { maxLength: 1500, required: true, placeholder: 'What happened? What did you expect?' });
    const error = h('p', { class: 'msg msg-error hidden', role: 'alert' });
    const send = h('button', { type: 'submit', class: 'btn-primary' }, 'Send report');
    const form = h(
      'form',
      { class: 'form' },
      h('p', { class: 'msg msg-info small' }, "Don't include customer names, phone numbers or card numbers. Reports are visible to the development team."),
      h('label', { class: 'field' }, 'Describe the problem', message),
      error,
      h('div', { class: 'dialog-actions' }, h('button', { type: 'button', onClick: () => sheet.close() }, 'Cancel'), send),
    );
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      send.disabled = true;
      error.classList.add('hidden');
      try {
        await api('POST', '/api/bug-report', {
          message: message.value,
          screen: location.hash.replace(/^#\/?/, '').split('?')[0] || 'home',
          appVersion: APP_VERSION,
          userAgent: navigator.userAgent.slice(0, 200),
        });
        sheet.close();
        toast('Thanks, your report was sent');
      } catch (err) {
        error.textContent = err instanceof ApiError ? err.message : 'Could not send the report';
        error.classList.remove('hidden');
      } finally {
        send.disabled = false;
      }
    });
    const sheet = openSheet('Report a bug', form);
  }

  root.append(h('p', { class: 'muted small' }, `Rezzy v${APP_VERSION}`));
  return { el: root, destroy() {} };
}
