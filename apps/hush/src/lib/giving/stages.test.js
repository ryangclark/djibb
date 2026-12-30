// @ts-check
import { describe, expect, it } from 'vitest';
import { nextStage, stageOf, STAGES } from './stages.js';

describe('stages (GH #226)', () => {
	it('moves on one at a time, and round from Given', () => {
		expect(STAGES.map(nextStage)).toEqual(['bought', 'arrived', 'wrapped', 'given', 'planned']);
	});

	it('reads the giver’s own stage first, else the claim’s state', () => {
		expect(stageOf(null, 'claimed')).toBe('planned');
		expect(stageOf(undefined, 'given')).toBe('given');
		expect(stageOf('bought', 'given')).toBe('bought');
		expect(stageOf('planned', 'given')).toBe('planned');
		expect(stageOf('given', 'claimed')).toBe('given');
	});
});
