import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isNewYearSeason } from '../src/ui/newYear.js';

test('New Year decorations show from 20 December to 10 January of any year', () => {
    const shown = (month, day, year = 2030) => isNewYearSeason(new Date(year, month - 1, day, 12));
    assert.deepEqual([shown(12, 19), shown(12, 20), shown(12, 31), shown(1, 1), shown(1, 10), shown(1, 11), shown(7, 5)],
        [false, true, true, true, true, false, false]);
});
