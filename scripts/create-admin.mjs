/**
 * Creates the first Level 0 (manager) user after the stack is deployed; Cognito emails a temporary password.
 *   node scripts/create-admin.mjs <email> "<Display Name>" [stack-name]
 */
import { execFileSync } from 'node:child_process';

const [email, name, stack = 'rezzy'] = process.argv.slice(2);
if (!email || !name) {
  console.error('Usage: node scripts/create-admin.mjs <email> "<Display Name>" [stack-name]');
  process.exit(1);
}
const aws = (...args) => execFileSync('aws', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

const poolId = aws(
  'cloudformation', 'describe-stacks', '--stack-name', stack,
  '--query', "Stacks[0].Outputs[?OutputKey=='UserPoolId'].OutputValue", '--output', 'text',
).trim();

aws(
  'cognito-idp', 'admin-create-user', '--user-pool-id', poolId, '--username', email,
  '--desired-delivery-mediums', 'EMAIL',
  '--user-attributes', `Name=email,Value=${email}`, 'Name=email_verified,Value=true', `Name=name,Value=${name}`,
);
aws('cognito-idp', 'admin-add-user-to-group', '--user-pool-id', poolId, '--username', email, '--group-name', 'level0');
console.log(`Invited ${email} as a manager (level0). They will receive an email with a temporary password.`);
