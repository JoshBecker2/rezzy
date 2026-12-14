/**
 * Publishes web/ to the stack's S3 bucket and refreshes CloudFront.
 *   node scripts/deploy-web.mjs [stack-name]      (default stack: rezzy)
 * Requires the AWS CLI with credentials. Writes web/config.json (public IDs only, no secrets).
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const stack = process.argv[2] ?? 'rezzy';
const WEB = fileURLToPath(new URL('../web', import.meta.url));
const aws = (...args) => execFileSync('aws', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

const outputs = Object.fromEntries(
  JSON.parse(aws('cloudformation', 'describe-stacks', '--stack-name', stack, '--query', 'Stacks[0].Outputs', '--output', 'json')).map((o) => [o.OutputKey, o.OutputValue]),
);
const region = aws('configure', 'get', 'region').trim() || process.env.AWS_REGION;
if (!region) throw new Error('Set a default AWS region (aws configure) or AWS_REGION');

const tmp = mkdtempSync(join(tmpdir(), 'rezzy-config-'));
const configFile = join(tmp, 'config.json');
writeFileSync(configFile, JSON.stringify({ region, clientId: outputs.UserPoolClientId }, null, 2));

const bucket = `s3://${outputs.BucketName}`;
console.log(`Uploading web/ to ${bucket} ...`);
aws('s3', 'sync', WEB, bucket, '--delete', '--exclude', 'config.json', '--exclude', 'sw.js', '--cache-control', 'public, max-age=300');
// The service worker and config must never be served stale.
aws('s3', 'cp', join(WEB, 'sw.js'), `${bucket}/sw.js`, '--cache-control', 'no-cache', '--content-type', 'text/javascript');
aws('s3', 'cp', configFile, `${bucket}/config.json`, '--cache-control', 'no-store', '--content-type', 'application/json');
aws('cloudfront', 'create-invalidation', '--distribution-id', outputs.DistributionId, '--paths', '/*');
console.log(`\nDone. Open ${outputs.SiteUrl}`);
