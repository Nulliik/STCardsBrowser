import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const source = await readFile(new URL('../src/services/antiSlop.js', import.meta.url), 'utf8');
const { annotateAntiSlop, antiSlopDefaults, rememberLoadedCard, scoreAntiSlop } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);

const preview = { id: 'maker/hero', name: 'Hero', creator: 'maker', service: 'character_tavern', tagline: 'Short line' };

test('Anti-Slop does not count data missing from a preview', () => {
    const result = scoreAntiSlop(preview, antiSlopDefaults);
    assert.equal(result.preview, true);
    assert.equal(result.score, 0);
    assert.deepEqual(result.warningReasons, []);
});

test('Anti-Slop still flags an empty card once it is loaded, and a preview by known data', () => {
    const loaded = scoreAntiSlop({ ...preview, definitionLoaded: true }, antiSlopDefaults);
    assert.equal(loaded.flagged, true);
    assert.ok(loaded.warningReasons.includes('Missing first message'));
    assert.ok(scoreAntiSlop({ ...preview, nTokens: 50 }, antiSlopDefaults).warningReasons.includes('Low token count'));
});

test('Anti-Slop never blames a card for a definition its site hides', () => {
    const result = scoreAntiSlop({ ...preview, service: 'saucepan', definitionLoaded: true }, antiSlopDefaults);
    assert.deepEqual(result.warningReasons, []);
});

test('Anti-Slop scores the grid preview by the opened card', () => {
    assert.equal(annotateAntiSlop(preview, antiSlopDefaults).antiSlopFlagged, false);
    rememberLoadedCard(preview, { ...preview, definitionLoaded: true });
    const labeled = annotateAntiSlop(preview, antiSlopDefaults);
    assert.equal(labeled.antiSlopFlagged, true);
    assert.equal(labeled.definitionLoaded, undefined);
});

test('Anti-Slop lists signals that lower the risk as positive', () => {
    const result = scoreAntiSlop({ id: 'a/b', name: 'B', service: 'chub', ratingCount: 9, rating: 5 }, {
        ...antiSlopDefaults, antiSlopTagRules: '-2 | Good name | name:b',
    });
    assert.deepEqual(result.positiveSignals, ['Chub strong ratings', 'Good name']);
    assert.deepEqual(result.warningReasons, []);
});

test('Anti-Slop asks for the full card once, and never for sites that hide it', async () => {
    const { markCardUnavailable, needsFullCard } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}#check`);
    assert.equal(needsFullCard(preview), true);
    markCardUnavailable(preview);
    assert.equal(needsFullCard(preview), false);
    assert.equal(needsFullCard({ ...preview, id: 'x', service: 'saucepan' }), false);
    assert.equal(needsFullCard({ ...preview, id: 'x', service: 'mlpchag' }), false);
});
