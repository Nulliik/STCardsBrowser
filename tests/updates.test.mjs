import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getAvailableUpdate, isNewerVersion } from '../src/services/updateChecker.js';

test('versions are compared by number, not as text', () => {
    assert.equal(isNewerVersion('1.0.9', '1.0.10'), true);
    assert.equal(isNewerVersion('1.0.5', '1.1'), true);
    assert.equal(isNewerVersion('1.0.5', '1.0.5'), false);
    assert.equal(isNewerVersion('1.1.0', '1.0.9'), false);
});

test('update check reports only a newer, well-formed version and retries after a failure', async () => {
    const realFetch = globalThis.fetch;
    let calls = 0;
    const answer = (version, ok = true) => { globalThis.fetch = async () => { calls++; return { ok, status: ok ? 200 : 500, json: async () => ({ version }) }; }; };
    try {
        answer('9.9.9', false);
        assert.equal(await getAvailableUpdate('1.0.5'), null);
        answer('<img src=x>');
        assert.equal(await getAvailableUpdate('1.0.5'), null);
        answer('1.0.6');
        assert.equal(await getAvailableUpdate('1.0.5'), '1.0.6');
        assert.equal(await getAvailableUpdate('1.0.6'), null);
        assert.equal(calls, 3);
    } finally {
        globalThis.fetch = realFetch;
    }
});
