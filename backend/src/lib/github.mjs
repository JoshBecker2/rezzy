import { HttpError } from './http.mjs';

/**
 * Files bug reports as GitHub issues. The token lives in SSM Parameter Store
 * (SecureString); only its parameter NAME is in the Lambda environment.
 * Returns null when not configured, and the route answers 503.
 */
export function createGithubReporter({
  repo = process.env.GITHUB_REPO,
  tokenParam = process.env.GITHUB_TOKEN_PARAM,
  fetchImpl = fetch,
} = {}) {
  if (!repo || !tokenParam) return null;
  let token;

  async function getToken() {
    if (token) return token;
    const { SSMClient, GetParameterCommand } = await import('@aws-sdk/client-ssm');
    const out = await new SSMClient({}).send(new GetParameterCommand({ Name: tokenParam, WithDecryption: true }));
    token = out.Parameter?.Value;
    return token;
  }

  return {
    async createIssue({ title, body }) {
      const res = await fetchImpl(`https://api.github.com/repos/${repo}/issues`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${await getToken()}`,
          accept: 'application/vnd.github+json',
          'content-type': 'application/json',
          'user-agent': 'rezzy-bug-button',
        },
        body: JSON.stringify({ title, body, labels: ['bug', 'from-app'] }),
      });
      if (!res.ok) {
        console.error('GitHub issue creation failed', res.status);
        throw new HttpError(502, 'Could not file the report right now');
      }
      const data = await res.json();
      return { number: data.number };
    },
  };
}
