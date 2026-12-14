import { randomUUID } from 'node:crypto';
import { HttpError } from './http.mjs';

/**
 * Single-table design (table "rezzy"):
 *   Reservation  PK=RES#<id>  SK=META   GSI1PK=ACTIVE  GSI1SK=<date>#<HH:mm>#<id>
 *   Audit        PK=AUDIT#<yyyy-mm>  SK=<iso>#<uuid>
 * GSI1 is sparse: a soft-deleted reservation drops its GSI keys, so it
 * vanishes from range queries but the record (and its audit trail) remains.
 *
 * Every reservation write is committed together with its audit entry in one
 * transaction, so a reservation can never exist without a log of who did it.
 */

const resKey = (id) => ({ PK: `RES#${id}`, SK: 'META' });

export function reservationItem(r) {
  // Drop any index keys carried over from a previously stored copy; they are re-derived below.
  const { GSI1PK, GSI1SK, ...clean } = r;
  const item = { ...resKey(r.id), ...clean };
  if (r.status === 'active') {
    item.GSI1PK = 'ACTIVE';
    item.GSI1SK = `${r.date}#${r.start}#${r.id}`;
  }
  return item;
}

export function auditItem(entry) {
  const at = entry.at ?? new Date().toISOString();
  return { PK: `AUDIT#${at.slice(0, 7)}`, SK: `${at}#${randomUUID()}`, ...entry, at };
}

export const rangeBounds = (from, to) => ({ lo: from, hi: `${to}~` });

/* ------------------------------ in-memory ------------------------------ */

export function createMemoryStore() {
  const items = new Map(); // `${PK}|${SK}` -> item
  const k = (i) => `${i.PK}|${i.SK}`;
  return {
    kind: 'memory',
    async create(res, audit) {
      const item = reservationItem(res);
      if (items.has(k(item))) throw new HttpError(409, 'Reservation already exists');
      items.set(k(item), structuredClone(item));
      const a = auditItem(audit);
      items.set(k(a), structuredClone(a));
    },
    async replace(res, prevUpdatedAt, audit) {
      const key = k(resKey(res.id));
      const cur = items.get(key);
      if (!cur || cur.updatedAt !== prevUpdatedAt) {
        throw new HttpError(409, 'This reservation was changed by someone else. Reload and try again.');
      }
      const item = reservationItem(res);
      items.set(key, structuredClone(item));
      const a = auditItem(audit);
      items.set(k(a), structuredClone(a));
    },
    async get(id) {
      const it = items.get(k(resKey(id)));
      return it ? structuredClone(it) : null;
    },
    async listRange(from, to) {
      const { lo, hi } = rangeBounds(from, to);
      return [...items.values()]
        .filter((i) => i.GSI1PK === 'ACTIVE' && i.GSI1SK >= lo && i.GSI1SK <= hi)
        .sort((a, b) => (a.GSI1SK < b.GSI1SK ? -1 : 1))
        .map((i) => structuredClone(i));
    },
    async listAudit(month) {
      return [...items.values()]
        .filter((i) => i.PK === `AUDIT#${month}`)
        .sort((a, b) => (a.SK < b.SK ? -1 : 1))
        .map((i) => structuredClone(i));
    },
  };
}

/* ------------------------------- DynamoDB ------------------------------ */

export async function createDynamoStore({
  tableName = process.env.TABLE_NAME ?? 'rezzy',
  endpoint = process.env.DYNAMO_ENDPOINT,
  region = process.env.AWS_REGION ?? 'us-east-1',
} = {}) {
  const { DynamoDBClient } = await import('@aws-sdk/client-dynamodb');
  const lib = await import('@aws-sdk/lib-dynamodb');
  const raw = new DynamoDBClient({
    region,
    ...(endpoint ? { endpoint, credentials: { accessKeyId: 'local', secretAccessKey: 'local' } } : {}),
  });
  const doc = lib.DynamoDBDocumentClient.from(raw, { marshallOptions: { removeUndefinedValues: true } });

  const conflictMessage = 'This reservation was changed by someone else. Reload and try again.';
  const translate = (err) => {
    if (err?.name === 'TransactionCanceledException' || err?.name === 'ConditionalCheckFailedException') {
      return new HttpError(409, conflictMessage);
    }
    return err;
  };

  return {
    kind: 'dynamodb',
    tableName,
    raw,
    doc,
    async create(res, audit) {
      const item = reservationItem(res);
      try {
        await doc.send(
          new lib.TransactWriteCommand({
            TransactItems: [
              { Put: { TableName: tableName, Item: item, ConditionExpression: 'attribute_not_exists(PK)' } },
              { Put: { TableName: tableName, Item: auditItem(audit) } },
            ],
          }),
        );
      } catch (err) {
        throw translate(err);
      }
    },
    async replace(res, prevUpdatedAt, audit) {
      try {
        await doc.send(
          new lib.TransactWriteCommand({
            TransactItems: [
              {
                Put: {
                  TableName: tableName,
                  Item: reservationItem(res),
                  ConditionExpression: 'updatedAt = :prev',
                  ExpressionAttributeValues: { ':prev': prevUpdatedAt },
                },
              },
              { Put: { TableName: tableName, Item: auditItem(audit) } },
            ],
          }),
        );
      } catch (err) {
        throw translate(err);
      }
    },
    async get(id) {
      const out = await doc.send(new lib.GetCommand({ TableName: tableName, Key: resKey(id) }));
      return out.Item ?? null;
    },
    async listRange(from, to) {
      const { lo, hi } = rangeBounds(from, to);
      const results = [];
      let key;
      do {
        const out = await doc.send(
          new lib.QueryCommand({
            TableName: tableName,
            IndexName: 'GSI1',
            KeyConditionExpression: 'GSI1PK = :a AND GSI1SK BETWEEN :lo AND :hi',
            ExpressionAttributeValues: { ':a': 'ACTIVE', ':lo': lo, ':hi': hi },
            ExclusiveStartKey: key,
          }),
        );
        results.push(...(out.Items ?? []));
        key = out.LastEvaluatedKey;
      } while (key);
      return results;
    },
    async listAudit(month) {
      const out = await doc.send(
        new lib.QueryCommand({
          TableName: tableName,
          KeyConditionExpression: 'PK = :p',
          ExpressionAttributeValues: { ':p': `AUDIT#${month}` },
        }),
      );
      return out.Items ?? [];
    },
  };
}

/** Local/test helper: create the table and GSI if missing (DynamoDB Local only). */
export async function ensureLocalTable(store) {
  const { CreateTableCommand, DescribeTableCommand } = await import('@aws-sdk/client-dynamodb');
  try {
    await store.raw.send(new DescribeTableCommand({ TableName: store.tableName }));
    return;
  } catch (err) {
    if (err?.name !== 'ResourceNotFoundException') throw err;
  }
  await store.raw.send(
    new CreateTableCommand({
      TableName: store.tableName,
      BillingMode: 'PAY_PER_REQUEST',
      AttributeDefinitions: [
        { AttributeName: 'PK', AttributeType: 'S' },
        { AttributeName: 'SK', AttributeType: 'S' },
        { AttributeName: 'GSI1PK', AttributeType: 'S' },
        { AttributeName: 'GSI1SK', AttributeType: 'S' },
      ],
      KeySchema: [
        { AttributeName: 'PK', KeyType: 'HASH' },
        { AttributeName: 'SK', KeyType: 'RANGE' },
      ],
      GlobalSecondaryIndexes: [
        {
          IndexName: 'GSI1',
          KeySchema: [
            { AttributeName: 'GSI1PK', KeyType: 'HASH' },
            { AttributeName: 'GSI1SK', KeyType: 'RANGE' },
          ],
          Projection: { ProjectionType: 'ALL' },
        },
      ],
    }),
  );
}
