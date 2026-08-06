import { query, type Spec } from '@wasp.sh/spec';

import { getAICallLogs, getCostStats } from './operations' with { type: 'ref' };

export const aiCostControlSpec: Spec = [
  query(getAICallLogs, { entities: ['AICallLog'] }),
  query(getCostStats, { entities: ['AICallLog'] }),
];
