import { describe, it, expect, beforeEach } from 'vitest';
import { loadOrInitDecisionState, persistDecisionState } from './persistence.ts';
import { createDecisionState } from './decision-state.ts';

describe('persistence', () => {
  beforeEach(async () => {
    // Clear by re-importing fresh state — use a unique sessionId per test
  });

  it('loadOrInitDecisionState returns fresh state for unknown session', async () => {
    const state = await loadOrInitDecisionState('new-session-1');
    expect(state.recommended_next_action).toBe('clarify');
    expect(state.intent_confidence).toBe(0);
  });

  it('persistDecisionState then load returns saved state', async () => {
    const state = createDecisionState();
    state.current_intent = 'food_logging';
    state.intent_confidence = 0.88;
    state.recommended_next_action = 'orchestrate';

    await persistDecisionState('session-abc', state);
    const loaded = await loadOrInitDecisionState('session-abc');

    expect(loaded.current_intent).toBe('food_logging');
    expect(loaded.intent_confidence).toBe(0.88);
    expect(loaded.recommended_next_action).toBe('orchestrate');
  });

  it('different sessions are independent', async () => {
    const s1 = createDecisionState();
    s1.current_intent = 'food_logging';
    await persistDecisionState('sess-1', s1);

    const s2 = await loadOrInitDecisionState('sess-2');
    expect(s2.current_intent).toBe('');
  });
});
