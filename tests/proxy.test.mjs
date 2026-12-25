import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const source = await readFile(new URL('../src/services/corsProxy.js', import.meta.url), 'utf8');
const { configureCorsProxySettings, getProxyChainForService } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);

test('Chub is requested directly before any proxy, unless direct requests are off', () => {
    configureCorsProxySettings({});
    for (const service of ['chub', 'chub_gateway', 'chub_public', 'chub_trending']) {
        assert.deepEqual(getProxyChainForService(service).slice(0, 2), ['none', 'sillytavern']);
    }
    assert.equal(getProxyChainForService('pygmalion')[0], 'sillytavern');

    configureCorsProxySettings({ none: false });
    assert.equal(getProxyChainForService('chub')[0], 'sillytavern');
});
