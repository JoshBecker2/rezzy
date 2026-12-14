import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * Field-level encryption for PII (name, phone, notes), stored as one blob.
 *  - In AWS: KMS Encrypt/Decrypt (env KMS_KEY_ID).
 *  - Locally / in tests: AES-256-GCM with a key from env LOCAL_ENC_KEY (base64, 32 bytes).
 * With neither configured we throw rather than ever storing plaintext, and a
 * provider refuses blobs written by the other kind.
 */

const CONTEXT = { app: 'rezzy' };

function localProvider(key) {
  if (key.length !== 32) throw new Error('LOCAL_ENC_KEY must decode to 32 bytes');
  const prefix = 'v1:local:';
  return {
    prefix,
    async encrypt(buf) {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', key, iv);
      const ct = Buffer.concat([c.update(buf), c.final()]);
      return prefix + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
    },
    async decrypt(str) {
      const raw = Buffer.from(str.slice(prefix.length), 'base64');
      const d = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
      d.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([d.update(raw.subarray(28)), d.final()]);
    },
  };
}

function kmsProvider(keyId) {
  const prefix = 'v1:kms:';
  let client;
  let mod;
  const load = async () => {
    if (!client) {
      mod = await import('@aws-sdk/client-kms');
      client = new mod.KMSClient({});
    }
  };
  return {
    prefix,
    async encrypt(buf) {
      await load();
      const out = await client.send(
        new mod.EncryptCommand({ KeyId: keyId, Plaintext: buf, EncryptionContext: CONTEXT }),
      );
      return prefix + Buffer.from(out.CiphertextBlob).toString('base64');
    },
    async decrypt(str) {
      await load();
      const out = await client.send(
        new mod.DecryptCommand({
          CiphertextBlob: Buffer.from(str.slice(prefix.length), 'base64'),
          EncryptionContext: CONTEXT,
        }),
      );
      return Buffer.from(out.Plaintext);
    },
  };
}

let current = null;

function resolve() {
  if (current) return current;
  if (process.env.KMS_KEY_ID) current = kmsProvider(process.env.KMS_KEY_ID);
  else if (process.env.LOCAL_ENC_KEY) current = localProvider(Buffer.from(process.env.LOCAL_ENC_KEY, 'base64'));
  else throw new Error('No encryption configured: set KMS_KEY_ID (AWS) or LOCAL_ENC_KEY (local)');
  return current;
}

/** Tests and the dev server call this to pick a key explicitly. */
export function useLocalKey(key32 = randomBytes(32)) {
  current = localProvider(key32);
  return key32;
}

export async function encryptJson(obj) {
  return resolve().encrypt(Buffer.from(JSON.stringify(obj), 'utf8'));
}

export async function decryptJson(str) {
  const p = resolve();
  if (typeof str !== 'string' || !str.startsWith(p.prefix)) {
    throw new Error('Encrypted value does not match the active encryption provider');
  }
  return JSON.parse((await p.decrypt(str)).toString('utf8'));
}
