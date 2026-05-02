// In-memory store for Plan 1. Plan 2 (Chat UI) replaces this with Dexie.
import { createDecisionState } from './decision-state.ts';
import type { DecisionState } from './types.ts';

const store = new Map<string, DecisionState>();

export async function loadOrInitDecisionState(sessionId: string): Promise<DecisionState> {
  return store.get(sessionId) ?? createDecisionState();
}

export async function persistDecisionState(
  sessionId: string,
  state: DecisionState,
): Promise<void> {
  store.set(sessionId, { ...state, missing_slots: [...state.missing_slots] });
}

export function _resetStoreForTests(): void {
  store.clear();
}
