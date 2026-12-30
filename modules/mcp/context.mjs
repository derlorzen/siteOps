import { AsyncLocalStorage } from 'node:async_hooks';
import { toolResult } from '../../lib/capability-registry.mjs';

export const mcpContext = new AsyncLocalStorage();
export const toolText = toolResult;
