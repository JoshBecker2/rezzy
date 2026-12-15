# Rezzy

A mobile-first reservation book for restaurant staff. Serverless on AWS (static site on S3 + CloudFront, Lambda behind an HTTP API, DynamoDB, Cognito, KMS), built to sit in the AWS free tier or under about $5/month.

- **Shared book**: Home (next reservation(s), conflict alerts, New Party; a warning appears when a phone number is already booked), Tables (find / sort / edit / remove), Settings (employees, invites).
- **Invite-only staff accounts** with roles. Cognito emails a temporary password; the person picks their own on first sign-in.
- **Permissions are data**: `backend/config/permissions.json`. Change who can do what without touching code.
- **Conflict check** while the caller is still on the phone. It is advisory: staff see a one-line reason, can still save ("Add anyway"), and a conflict alert stays up until someone resolves it.
- **PII encrypted** (name, phone, notes) with KMS. No card numbers: notes containing a Luhn-valid card number are rejected.
- **Audit log**: every create / edit / remove is written in the same transaction as the change, with who did it.
- **Installable** on a phone (Add to Home Screen).

## Roles (`backend/config/permissions.json`)

| Role | Group | Can |
|---|---|---|
| Manager (Level 0) | `level0` | Everything: create, edit, remove reservations; invite, edit, remove employees |
| Staff (Level 1) | `level1` | View and **add** reservations, run the conflict check, report bugs, and **edit only the reservations they took** (`reservation:update:own`). Cannot edit others' reservations, remove any, see employees, or invite anyone |

Each API route requires an action string (`reservation:update`, `user:invite`, ...); a route may accept any one of several, e.g. editing takes `reservation:update` (anyone's) or `reservation:update:own` (only reservations the caller took). A role lists the actions it allows (`"*"` and `"user:*"` wildcards work). Add a role by adding it to the JSON **and** creating a Cognito group with the same name. A role can only hand out permissions its holder already has.

## Conflict rules (`backend/config/restaurant.json`)

- Minimum party size 10 (`minPartySize`).
- A party holds its table(s) for a window set by size band (`durationBands`, default 10-14 = 60 min, 15+ = 90 min). The window is soft; it is only used to detect overlap.
- A reservation can hold several tables (T7+T8 joined). It conflicts if **any** of them overlaps another booking. Back-to-back is fine.
- Party size vs table capacity is not enforced; staff decide.
- **Edit the `tables` list to match the real floor plan** (it ships with placeholder T7-T10).

## Local development (no AWS needed)

Needs **Node 22 or newer** and Docker. Node 22 is required because the code uses JSON import attributes (`import x from './x.json' with { type: 'json' }`) and the Lambda runs `nodejs22.x`. On an older Node, `npm install` and `npm test` stop with a message saying so; `npm run dev` has no such check and would fail with `Unexpected token 'with'`.

### Set up Node 22

Check what you have first:

```bash
node --version       # needs v22.x or higher
```

If it is older, install Node 22 (LTS) using one of these, then **open a new terminal** and run `node --version` again:

- **Windows**: `winget install OpenJS.NodeJS.LTS`, or the installer from [nodejs.org](https://nodejs.org). Or use [nvm-windows](https://github.com/coreybutler/nvm-windows): `nvm install 22` then `nvm use 22`.
- **macOS / Linux**: with [nvm](https://github.com/nvm-sh/nvm), run `nvm install` then `nvm use` in the project folder. The repo's `.nvmrc` selects Node 22.
- **Anywhere**: download the Node 22 installer from [nodejs.org](https://nodejs.org).

The repo sets `engine-strict=true` in `.npmrc`, so `npm install` refuses to run on a Node older than 22 instead of only warning.

### Run it

```bash
npm install
npm run db:up        # DynamoDB Local in Docker
npm test             # unit + integration tests (integration skips if Docker DB is down)
npm run dev          # http://localhost:8787
```

Sign in as `manager@rezzy.test` (Level 0) or `staff@rezzy.test` (Level 1), any password. Demo reservations, including one deliberate conflict, are seeded. To try it on a phone on the same Wi-Fi: `HOST=0.0.0.0 npm run dev` (the fake sign-in is for local use only; never expose it beyond a network you trust).

`npm run db:down` stops the database.

## Deploy to AWS

Prerequisites: an AWS account, the [AWS CLI](https://aws.amazon.com/cli/) configured, the [SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html), and esbuild (`npm install -g esbuild`).

```bash
sam build
sam deploy --guided --stack-name rezzy      # asks for BudgetEmail (and optional GitHub settings)
node scripts/deploy-web.mjs rezzy           # uploads web/, writes config.json, refreshes CloudFront
node scripts/create-admin.mjs you@example.com "Your Name" rezzy   # first manager; check your email
```

The deploy prints the site URL. Open it on a phone and use **Add to Home Screen**.

Notes:
- A `$5/month` AWS Budget alert emails `BudgetEmail` at 80%.
- The Cognito default email sender allows 50 emails/day, plenty for invites. Switch to SES if you need more.
- The DynamoDB table and user pool are retained if you delete the stack (they hold your data).

### Bug button -> GitHub issues (optional)

1. Create a fine-grained GitHub token limited to one repo with **Issues: read/write**.
2. Store it: `aws ssm put-parameter --name rezzy-github-token --type SecureString --value <token>`
3. Redeploy with `GitHubRepo=owner/repo` and `GitHubTokenParam=rezzy-github-token`.

Issues contain the user's message plus role, screen, app version and device. No names or emails. Use a **private** repo if staff might describe customer situations.

## Layout

```
backend/            Lambda API (src/api.mjs = router; handlers/, lib/), config/*.json
web/                static PWA: index.html, css/, js/ (no build step), sw.js, manifest, icons/
scripts/            dev-server.mjs, deploy-web.mjs, create-admin.mjs, make-icons.mjs
tests/              node:test (unit/ with in-memory store, integration/ with DynamoDB Local)
template.yaml       the whole AWS stack (SAM)
```

## Security notes

- No self sign-up; every account is invited by a manager. 12+ character passwords.
- The API Gateway JWT authorizer rejects unsigned requests; the Lambda then checks the role on every route. Hiding a button in the UI is only cosmetic.
- "Taken by" always comes from the verified token, never from the request body.
- The site is served with a strict Content-Security-Policy (no inline scripts or styles), HSTS, and the bucket is private behind CloudFront.
- Deleting a reservation removes the customer's encrypted details; the who/when record stays in the audit log.
