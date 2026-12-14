/**
 * Sign-in against Amazon Cognito using its plain HTTPS API (no SDK, no build step).
 *  - The ID token lives only in memory; the refresh token is kept in localStorage.
 *  - In local dev (config.devAuth) a fake sign-in served by scripts/dev-server.mjs is used instead.
 */

const REFRESH_KEY = 'rezzy.refresh';
const DEV_KEY = 'rezzy.dev';

let config = { devAuth: false };
let idToken = null;
let idExpiry = 0; // ms epoch

export class AuthError extends Error {}

export async function loadConfig() {
  const res = await fetch('/config.json', { cache: 'no-store' });
  if (!res.ok) throw new Error('Missing /config.json');
  config = await res.json();
  return config;
}

export const isDev = () => Boolean(config.devAuth);

const FRIENDLY = {
  NotAuthorizedException: 'Incorrect email or password.',
  UserNotFoundException: 'Incorrect email or password.',
  PasswordResetRequiredException: 'Your password must be reset. Ask a manager to re-invite you.',
  UserNotConfirmedException: 'This account is not active yet. Ask a manager.',
  LimitExceededException: 'Too many attempts. Wait a few minutes and try again.',
  TooManyRequestsException: 'Too many attempts. Wait a few minutes and try again.',
  InvalidPasswordException: null, // Cognito's own message explains the policy
};

async function cognito(target, payload) {
  let res;
  try {
    res = await fetch(`https://cognito-idp.${config.region}.amazonaws.com/`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': `AWSCognitoIdentityProviderService.${target}` },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new AuthError("Can't reach the sign-in service. Check your connection.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const type = (data.__type ?? '').split('#').pop();
    const friendly = type in FRIENDLY ? FRIENDLY[type] : null;
    throw new AuthError(friendly ?? data.message ?? 'Sign-in failed. Try again.');
  }
  return data;
}

function jwtExpiry(token) {
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return payload.exp * 1000;
  } catch {
    return 0;
  }
}

function accept(result) {
  idToken = result.IdToken;
  idExpiry = jwtExpiry(idToken);
  if (result.RefreshToken) localStorage.setItem(REFRESH_KEY, result.RefreshToken);
}

/** Returns { status: 'ok' } or { status: 'newPassword', session, email }. */
export async function signIn(email, password) {
  email = email.trim().toLowerCase();

  if (config.devAuth) {
    const res = await fetch('/dev/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) });
    const data = await res.json();
    if (!res.ok) throw new AuthError(data.error);
    idToken = data.token;
    idExpiry = Date.now() + 12 * 3600 * 1000;
    localStorage.setItem(DEV_KEY, data.token);
    return { status: 'ok' };
  }

  const data = await cognito('InitiateAuth', {
    AuthFlow: 'USER_PASSWORD_AUTH',
    ClientId: config.clientId,
    AuthParameters: { USERNAME: email, PASSWORD: password },
  });
  if (data.ChallengeName === 'NEW_PASSWORD_REQUIRED') return { status: 'newPassword', session: data.Session, email };
  if (data.AuthenticationResult) {
    accept(data.AuthenticationResult);
    return { status: 'ok' };
  }
  throw new AuthError('Unexpected sign-in response.');
}

/** First login with the emailed temporary password: choose a real one. */
export async function setNewPassword({ email, session, newPassword }) {
  const data = await cognito('RespondToAuthChallenge', {
    ChallengeName: 'NEW_PASSWORD_REQUIRED',
    ClientId: config.clientId,
    Session: session,
    ChallengeResponses: { USERNAME: email, NEW_PASSWORD: newPassword },
  });
  if (!data.AuthenticationResult) throw new AuthError('Could not set the password. Try again.');
  accept(data.AuthenticationResult);
}

/** Restore a session on page load. Returns true if signed in. */
export async function restore() {
  if (config.devAuth) {
    const t = localStorage.getItem(DEV_KEY);
    if (!t) return false;
    idToken = t;
    idExpiry = Date.now() + 12 * 3600 * 1000;
    return true;
  }
  return refresh();
}

async function refresh() {
  const token = localStorage.getItem(REFRESH_KEY);
  if (!token) return false;
  try {
    const data = await cognito('InitiateAuth', {
      AuthFlow: 'REFRESH_TOKEN_AUTH',
      ClientId: config.clientId,
      AuthParameters: { REFRESH_TOKEN: token },
    });
    accept(data.AuthenticationResult);
    return true;
  } catch (err) {
    // Only drop the session when Cognito rejects the token; keep it across brief network blips.
    if (!(err instanceof AuthError) || /connection/.test(err.message)) throw err;
    signOutLocal();
    return false;
  }
}

/** A valid ID token for API calls, refreshing a minute before expiry. */
export async function getIdToken() {
  if (!idToken) throw new AuthError('Not signed in');
  if (!config.devAuth && Date.now() > idExpiry - 60_000) {
    if (!(await refresh())) throw new AuthError('Session expired. Please sign in again.');
  }
  return idToken;
}

function signOutLocal() {
  idToken = null;
  idExpiry = 0;
  localStorage.removeItem(REFRESH_KEY);
  localStorage.removeItem(DEV_KEY);
}

export async function signOut() {
  const refreshToken = localStorage.getItem(REFRESH_KEY);
  signOutLocal();
  if (!config.devAuth && refreshToken) {
    // Best effort: invalidate the refresh token server-side too.
    await cognito('RevokeToken', { ClientId: config.clientId, Token: refreshToken }).catch(() => {});
  }
}
