import { getIdToken } from './auth.js';

export class ApiError extends Error {
  constructor(status, message, data = {}) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => {
  onUnauthorized = fn;
};

/** Calls the Rezzy API. Resolves with parsed JSON; rejects with ApiError (status + server message). */
export async function api(method, path, body) {
  let token;
  try {
    token = await getIdToken();
  } catch (err) {
    onUnauthorized();
    throw new ApiError(401, err.message);
  }

  let res;
  try {
    res = await fetch(path, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
  }

  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    onUnauthorized();
    throw new ApiError(401, 'Please sign in again.');
  }
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'Something went wrong', data);
  return data;
}
