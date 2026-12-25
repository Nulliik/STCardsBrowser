import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const source = await readFile(new URL('../src/services/corsProxy.js', import.meta.url), 'utf8');
const module = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const { configureCorsProxySettings, getProxyChainForService } = module;

test('Chub is requested directly before any proxy, unless direct requests are off', () => {
    configureCorsProxySettings({});
    for (const service of ['chub', 'chub_gateway', 'chub_public', 'chub_trending']) {
        assert.deepEqual(getProxyChainForService(service).slice(0, 2), ['none', 'sillytavern']);
    }
    assert.equal(getProxyChainForService('pygmalion')[0], 'sillytavern');

    configureCorsProxySettings({ none: false });
    assert.equal(getProxyChainForService('chub')[0], 'sillytavern');
});

test('POST requests through SillyTavern carry its CSRF token and no other request does', async () => {
    const { proxiedFetch, setSillyTavernHeadersProvider } = module;
    const calls = [];
    globalThis.fetch = async (url, options) => {
        calls.push([url, options.method, new Headers(options.headers).get('x-csrf-token')]);
        return new Response('no', { status: 403 });
    };
    setSillyTavernHeadersProvider(() => ({ 'Content-Type': 'application/json', 'X-CSRF-Token': 'secret' }));
    configureCorsProxySettings({});
    const request = (method) => proxiedFetch('https://api.sakura.fm/x', { service: 'sakura', fetchOptions: { method } }).catch(() => {});
    await request('POST');
    assert.ok(calls.length > 1);
    for (const [url, , token] of calls) assert.equal(token, url.startsWith('/proxy/') ? 'secret' : null);

    calls.length = 0;
    await request('GET');
    assert.ok(calls.every(([, , token]) => token === null));
});
