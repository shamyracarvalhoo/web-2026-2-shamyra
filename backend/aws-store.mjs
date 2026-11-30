import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { AppError } from './domain.mjs';
export function awsStore(table = process.env.DATA_TABLE) {
  const db = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
  return {
    async get(pk) { return (await db.send(new GetCommand({ TableName: table, Key: { pk }, ConsistentRead: true }))).Item; },
    async list(kind) {
      const result = [];
      let cursor;
      do {
        const page = await db.send(new QueryCommand({ TableName: table, IndexName: 'byKind', KeyConditionExpression: '#kind = :kind', ExpressionAttributeNames: { '#kind': 'kind' }, ExpressionAttributeValues: { ':kind': kind }, ExclusiveStartKey: cursor, ScanIndexForward: false, Limit: 100 }));
        result.push(...page.Items);
        cursor = page.LastEvaluatedKey;
        if (cursor && result.length >= 1000) throw new AppError(503, 'O volume de registros excedeu o limite desta versão acadêmica. Contate a administração.');
      } while (cursor);
      return result;
    },
    async commit(changes) {
      try {
        await db.send(new TransactWriteCommand({ TransactItems: changes.map(({ value, remove, expected }) => {
          const operation = { TableName: table };
          if (expected === null) operation.ConditionExpression = 'attribute_not_exists(pk)';
          else if (typeof expected === 'number') { operation.ConditionExpression = '#version = :version'; operation.ExpressionAttributeNames = { '#version': 'version' }; operation.ExpressionAttributeValues = { ':version': expected }; }
          return remove ? { Delete: { ...operation, Key: { pk: remove } } } : { Put: { ...operation, Item: value } };
        }) }));
      } catch (error) {
        if (error.name === 'TransactionCanceledException') throw new AppError(409, 'O registro foi alterado por outra pessoa. Atualize e tente novamente.');
        throw error;
      }
    },
  };
}
