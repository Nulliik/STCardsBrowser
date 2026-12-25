import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

// Load an adapter with its proxied fetch replaced by globalThis.sourcesTestFetch.
let moduleId = 0;
async function loadAdapter(file) {
    const source = (await readFile(new URL(`../src/services/apis/${file}`, import.meta.url), 'utf8'))
        .replace(/import \{[^}]*\} from '\.\.\/corsProxy\.js';/, `
            const PROXY_TYPES = {};
            const CORS_PROXY = '';
            const getAuthHeadersForService = () => ({});
            const proxiedFetch = (...args) => globalThis.sourcesTestFetch(...args);`)
        .replace("import { assertFreshPygmalionToken } from '../authManager.js';", 'const assertFreshPygmalionToken = () => null;');
    return import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}#${moduleId++}`);
}
const response = (body) => new Response(typeof body === 'string' ? body : JSON.stringify(body));

const detailPage = [
    { type: 'data', nodes: [
        { type: 'data', data: [{ user: 1 }, null] },
        null,
        { type: 'data', data: [
            { character: 1, tags: 7, authorUsername: 9, alternativeGreetings: 10, lorebook: 12 },
            { name: 2, path: 3, createdAt: 4, definition_first_message: 5, definition_system_prompt: 6, missing: -1 },
            'Hero', 'maker/hero', ['Date', '2026-01-02T03:04:05.000Z'], 'Hello', 'System',
            [8], 'fantasy', 'maker', ['Promise', 11], 1, ['Promise', 13], 2,
        ] },
    ] },
    { type: 'chunk', id: 2, data: [{ name: 1, scanDepth: 2, entries: 3 }, 'Book', 4, [4],
        { name: 5, content: 6, keys: 7, insertionOrder: 9, enabled: 10, constant: 10 }, 'Town', 'A town', [8], 'town', 50, false] },
    { type: 'chunk', id: 1, data: [[1, 2], 'Hi', 'Hey'] },
].map((line) => JSON.stringify(line)).join('\n');

test('Character Tavern details include streamed greetings and a V2 lorebook', async () => {
    let requested = '';
    globalThis.sourcesTestFetch = async (url) => { requested = url; return response(detailPage); };
    const api = await loadAdapter('characterTavernApi.js');
    const card = await api.hydrateCharacterTavernCard({ id: 'x', path: 'maker/hero', sourceService: 'character_tavern_trending' });

    assert.equal(requested, 'https://character-tavern.com/character/maker/hero/__data.json');
    assert.equal(card.first_mes, 'Hello');
    assert.equal(card.system_prompt, 'System');
    assert.equal(card.post_history_instructions, '');
    assert.equal(card.creator, 'maker');
    assert.equal(card.created_at, '2026-01-02T03:04:05.000Z');
    assert.equal(card.sourceService, 'character_tavern_trending');
    assert.deepEqual(card.tags, ['fantasy']);
    assert.deepEqual(card.alternate_greetings, ['Hi', 'Hey']);
    const [entry] = card.character_book.entries;
    assert.deepEqual(entry.keys, ['town']);
    assert.equal(entry.insertion_order, 50);
    assert.equal(entry.enabled, false);
});

test('Character Tavern search reads results and paging, and reports site errors', async () => {
    let requested;
    globalThis.sourcesTestFetch = async (url) => {
        requested = new URL(url);
        return response({ type: 'data', nodes: [{ type: 'data', data: [
            { searchResults: 1 }, { hits: 2, page: 5, totalPages: 6, totalHits: 7 }, [3], { name: 4, path: 8 }, 'Hero', 1, 3, 70, 'maker/hero',
        ] }] });
    };
    const api = await loadAdapter('characterTavernApi.js');
    const cards = await api.searchCharacterTavern({ tags: ['a', 'b'] });
    assert.equal(cards[0].creator, 'maker');
    assert.equal(api.characterTavernApiState.hasMore, true);
    assert.equal(api.characterTavernApiState.totalHits, 70);
    assert.equal(requested.searchParams.get('sort'), 'popular');
    assert.equal(requested.searchParams.get('tags'), 'a,b');

    globalThis.sourcesTestFetch = async () => response({ type: 'data', nodes: [{ type: 'error', error: { message: 'gone' } }] });
    await assert.rejects(api.searchCharacterTavern({}), /gone/);
});

test('Saucepan guest search uses tags and never shows unrelated cards as matches', async () => {
    let body;
    globalThis.sourcesTestFetch = async (url, options) => {
        assert.equal(url, 'https://saucepan.ai/api/v1/search');
        body = JSON.parse(options.fetchOptions.body);
        return response({ companions: [{ id: '1', tags: ['fantasy', 'slow_burn'] }], total_count: 9 });
    };
    const api = await loadAdapter('saucepanApi.js');
    const found = await api.searchSaucepanCompanions({ search: 'Slow Burn', tags: ['Fantasy'], sort: 'created' });
    assert.deepEqual(body.cnf_tags, [['fantasy'], ['slow_burn']]);
    assert.equal(body.text_search, null);
    assert.equal(body.order_by, 'popularity');
    assert.equal(found.characters.length, 1);
    assert.equal((await api.searchSaucepanCompanions({ search: 'unknown tag' })).characters.length, 0);
});

test('Pygmalion requests the selected page', async () => {
    let body;
    globalThis.sourcesTestFetch = async (url, options) => {
        body = `${decodeURIComponent(url)} ${options?.fetchOptions?.body || ''}`;
        return response({ characters: [] });
    };
    const source = await loadAdapter('pygmalionApi.js');
    await source.searchPygmalionCharacters({ page: 2 });
    assert.match(body, /"page":1\b/);
});

test('4chan feed reads quoted links as links, not as card names', async () => {
    const source = (await readFile(new URL('../src/services/apis/anchorholdLiveApi.js', import.meta.url), 'utf8'))
        .replace(/^import .*$/gm, '')
        .replace(/^/, 'const PROXY_TYPES = {}; const proxiedFetch = null; const extractCharacterDataFromPngArrayBuffer = null;\n')
        + '\nexport { splitPostIntoEntries, parseEntryContent, parseProviderUrl, buildAnchorholdCanonicalKey };';
    const api = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
    const url = 'https://chub.ai/characters/biguswigus/noelle-holiday-deltarune-b3024faffd5e';

    const [only, ...rest] = api.splitPostIntoEntries([`>${url}`, 'Reindeer girl']).entries;
    assert.equal(rest.length, 0);
    assert.equal(only.title, '');
    assert.deepEqual(api.parseEntryContent(only).nonImageLinks, [url]);
    assert.equal(api.parseProviderUrl(url).name, 'Noelle Holiday Deltarune');
    assert.equal(api.parseProviderUrl(url).creator, 'biguswigus');

    const named = api.splitPostIntoEntries(['>Noelle', `>${url}`, '>https://files.catbox.moe/a.png', '>Kris', 'text']).entries;
    assert.deepEqual(named.map(entry => [entry.title, entry.lines.length]), [['Noelle', 2], ['Kris', 1]]);

    const later = api.splitPostIntoEntries(['Horny nun', `Char: ${url}`, '>Next Time', 'Dorothy']).entries;
    assert.deepEqual(later.map(entry => entry.title), ['', 'Next Time']);
    assert.deepEqual(api.parseEntryContent(later[0]).nonImageLinks, [url]);

    // The same file in two posts is one card; posts without a file stay apart.
    const key = (post, download) => api.buildAnchorholdCanonicalKey({ service: 'anchorhold_live', _anchorholdPostId: post, _anchorholdPostUrl: `https://8chan.moe/ais/res/${post}.html`, download_url: download });
    assert.equal(key('1', 'https://files.catbox.moe/a.png'), key('2', 'https://files.catbox.moe/a.png'));
    assert.notEqual(key('1', 'https://8chan.moe/ais/res/1.html'), key('2', 'https://8chan.moe/ais/res/2.html'));

    const old = api.parseProviderUrl('https://www.characterhub.org/characters/maker/hero-3761f57beedd/main');
    assert.equal(old.fullPath, 'maker/hero-3761f57beedd');
});

test('an empty Chub grid tells loading, failure and no results apart', async () => {
    const source = (await readFile(new URL('../src/ui/templates/templates.js', import.meta.url), 'utf8')).replace(/^import .*$/gm, '') + '\nconst escapeHTML = String;';
    const { createChubEmptyHTML, createSourceErrorHTML } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}#chub`);
    assert.match(createChubEmptyHTML({ loading: true, error: new Error('old') }), /Loading from Chub/);
    const failed = createChubEmptyHTML({ loading: false, error: new Error('Forbidden by SillyTavern CORS Proxy (403)') });
    assert.match(failed, /error 403/);
    assert.match(failed, /bot-browser-retry/);
    assert.match(createChubEmptyHTML({ loading: false, error: null }), /No cards found/);
    assert.match(createSourceErrorHTML('CrushOn.AI', new Error('Forbidden (403, human check)')), /CrushOn\.AI \(error 403\).*cannot do/);
});
