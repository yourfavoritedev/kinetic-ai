import { describe, it, expect, beforeEach } from 'vitest';
import { loadOrInitDecisionState, persistDecisionState, _resetStoreForTests } from './persistence.ts';
import { createDecisionState } from './decision-state.ts';

describe('persistence', () => {
  beforeEach(() => {
    _resetStoreForTests();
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

  it('persisted state is not affected by mutations after persist', async () => {
    const state = createDecisionState();
    state.missing_slots = ['portion_size'];
    await persistDecisionState('sess-mut', state);

    // Mutate original after persisting
    state.missing_slots.push('extra_slot');

    const loaded = await loadOrInitDecisionState('sess-mut');
    expect(loaded.missing_slots).toEqual(['portion_size']); // not affected
  });
});
