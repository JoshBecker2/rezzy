import { containsCardNumber } from '../lib/cardGuard.mjs';
import { HttpError } from '../lib/http.mjs';

const clip = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

export function bugRoutes({ reporter }) {
  return [
    {
      route: 'POST /api/bug-report',
      action: 'bug:report',
      async run({ user, body }) {
        const message = clip(body.message, 1500);
        if (message.length < 5) throw new HttpError(400, 'Describe what went wrong', { field: 'message' });
        if (containsCardNumber(message)) throw new HttpError(400, 'Please remove any card numbers from the report');
        if (!reporter) throw new HttpError(503, 'Bug reporting is not set up yet');

        const title = `Bug report: ${message.split('\n')[0].slice(0, 70)}`;
        // Reporter's role only - no names, emails or customer details.
        const details = [
          message,
          '',
          '---',
          `Role: ${user.role?.label ?? 'unknown'}`,
          `Screen: ${clip(body.screen, 40) || 'unknown'}`,
          `App version: ${clip(body.appVersion, 20) || 'unknown'}`,
          `Device: ${clip(body.userAgent, 200) || 'unknown'}`,
        ].join('\n');

        const { number } = await reporter.createIssue({ title, body: details });
        return { status: 201, body: { ok: true, issue: number } };
      },
    },
  ];
}
