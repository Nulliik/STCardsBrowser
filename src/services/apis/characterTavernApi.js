/**
 * Character Tavern API Service
 * Live API for searching and importing characters from character-tavern.com
 */

import { proxiedFetch } from '../corsProxy.js';

const CT_SITE_BASE = 'https://character-tavern.com';
const CT_IMAGE_BASE = 'https://ct-cards.storage.character-tavern.com';
const CT_LIBRARY_BASE = `${CT_SITE_BASE}/library`;
const CT_MAX_AUTHOR_PAGES = 10;
const CT_LAST_USED_BASE = `${CT_SITE_BASE}/api/account/get-last-used-cards`;

// API state for pagination
export const characterTavernApiState = {
    page: 1,
    hasMore: true,
    isLoading: false,
    totalHits: 0,
    totalPages: 1,
    lastSearch: '',
    lastSort: ''
};

function characterTavernFetch(url, fetchOptions = {}, optionsOrAllowPublicAuth = false) {
    const options = typeof optionsOrAllowPublicAuth === 'object' && optionsOrAllowPublicAuth !== null
        ? optionsOrAllowPublicAuth
        : { allowPublicAuth: optionsOrAllowPublicAuth };

    return proxiedFetch(url, {
        service: 'character_tavern',
        allowPublicAuth: options.allowPublicAuth === true,
        proxyChain: options.proxyChain || null,
        fetchOptions,
    });
}

function readBalancedJsLiteral(source, startIndex) {
    if (!source || startIndex < 0 || startIndex >= source.length) return '';

    const openChar = source[startIndex];
    const closeChar = openChar === '[' ? ']' : openChar === '{' ? '}' : '';
    if (!closeChar) return '';

    let depth = 0;
    let inSingle = false;
    let inDouble = false;
    let inTemplate = false;
    let escaped = false;

    for (let i = startIndex; i < source.length; i++) {
        const char = source[i];

        if (escaped) {
            escaped = false;
            continue;
        }

        if (char === '\\') {
            escaped = true;
            continue;
        }

        if (inSingle) {
            if (char === "'") inSingle = false;
            continue;
        }

        if (inDouble) {
            if (char === '"') inDouble = false;
            continue;
        }

        if (inTemplate) {
            if (char === '`') inTemplate = false;
            continue;
        }

        if (char === "'") {
            inSingle = true;
            continue;
        }

        if (char === '"') {
            inDouble = true;
            continue;
        }

        if (char === '`') {
            inTemplate = true;
            continue;
        }

        if (char === openChar) {
            depth += 1;
        } else if (char === closeChar) {
            depth -= 1;
            if (depth === 0) {
                return source.slice(startIndex, i + 1);
            }
        }
    }

    return '';
}

function extractCharacterTavernLiteral(html, fieldName) {
    const marker = `${fieldName}:`;
    const markerIndex = html.indexOf(marker);
    if (markerIndex < 0) return '';

    let literalStart = markerIndex + marker.length;
    while (literalStart < html.length && /\s/.test(html[literalStart])) {
        literalStart += 1;
    }

    return readBalancedJsLiteral(html, literalStart);
}

function normalizeCharacterTavernLiteral(literal) {
    if (!literal) return '';

    return literal
        .replace(/new Date\((\d+)\)/g, (_, value) => {
            const date = new Date(Number(value));
            return Number.isNaN(date.getTime()) ? 'null' : JSON.stringify(date.toISOString());
        })
        .replace(/\bundefined\b/g, 'null')
        .replace(/([{,]\s*)([A-Za-z_$][\w$]*)(\s*:)/g, '$1"$2"$3');
}

function parseCharacterTavernLiteral(literal, fallback) {
    if (!literal) return fallback;

    try {
        return JSON.parse(normalizeCharacterTavernLiteral(literal));
    } catch (error) {
        console.warn('[CleanBotBrowser] Character Tavern literal parse failed:', error);
        return fallback;
    }
}

function parseCharacterTavernLibraryHtml(html) {
    return {
        libraryCards: parseCharacterTavernLiteral(extractCharacterTavernLiteral(html, 'libraryCards'), []),
        createdCards: parseCharacterTavernLiteral(extractCharacterTavernLiteral(html, 'createdCards'), []),
        featuredCardIds: parseCharacterTavernLiteral(extractCharacterTavernLiteral(html, 'featuredCardIds'), []),
        stats: parseCharacterTavernLiteral(extractCharacterTavernLiteral(html, 'stats'), {}),
    };
}

function normalizeCtDate(value) {
    if (value == null || value === '') return '';

    if (typeof value === 'number' && Number.isFinite(value)) {
        const normalized = value > 1e12 ? value : (value > 1e9 ? value * 1000 : value);
        const date = new Date(normalized);
        return Number.isNaN(date.getTime()) ? '' : date.toISOString();
    }

    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}

function getCharacterTavernCreator(node = {}) {
    if (typeof node.creator === 'string' && node.creator.trim()) return node.creator.trim();
    if (typeof node.path === 'string' && node.path.includes('/')) {
        const [username] = node.path.split('/');
        if (username) return username;
    }
    if (typeof node.authorName === 'string' && node.authorName.trim()) return node.authorName.trim();
    if (node.author != null && node.author !== '') return String(node.author);
    return 'Unknown';
}

function getCharacterTavernPath(node = {}) {
    if (typeof node.path === 'string' && node.path.trim()) return node.path.trim();
    if (typeof node.fullPath === 'string' && node.fullPath.trim()) return node.fullPath.trim();
    return '';
}

function getCharacterTavernDefinition(node = {}) {
    return node.definition_character_description
        || node.characterDefinition
        || node.character_definition
        || node.pageDescription
        || node.tagline
        || '';
}

function getCharacterTavernCreatorNotes(node = {}) {
    return node.description
        || node.pageDescription
        || node.tagline
        || node.creatorNotes
        || '';
}

function getCharacterTavernImageUrl(path) {
    return path ? `${CT_IMAGE_BASE}/${path}.png` : '';
}

// The site is a SvelteKit app. Each page also serves its data as <page>/__data.json: one JSON object
// per line, where the first line holds the page nodes and later lines resolve streamed promises.
// Values are flattened (devalue format): objects and arrays contain indexes into one shared array.
function unflattenCharacterTavernData(entries, chunks = new Map()) {
    if (!Array.isArray(entries)) return null;
    const cache = new Map();

    const resolve = (index) => {
        // Negative indexes encode undefined, NaN and similar constants
        if (!Number.isInteger(index) || index < 0 || index >= entries.length) return null;
        if (cache.has(index)) return cache.get(index);

        const value = entries[index];
        if (value === null || typeof value !== 'object') return value;

        if (Array.isArray(value)) {
            // A string in the first position marks a special type instead of a list
            if (typeof value[0] === 'string') {
                if (value[0] === 'Date') return value[1];
                if (value[0] === 'Promise') {
                    const chunk = chunks.get(resolve(value[1]));
                    return chunk ? unflattenCharacterTavernData(chunk, chunks) : null;
                }
                return null;
            }
            const list = [];
            cache.set(index, list);
            for (const item of value) list.push(resolve(item));
            return list;
        }

        const object = {};
        cache.set(index, object);
        for (const [key, item] of Object.entries(value)) object[key] = resolve(item);
        return object;
    };

    return resolve(0);
}

/**
 * Parse a Character Tavern __data.json response into one object with the page's fields
 */
export function parseCharacterTavernPageData(text) {
    const lines = String(text || '').split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));
    const page = lines.find((line) => Array.isArray(line?.nodes));
    if (!page) throw new Error('Character Tavern returned an unexpected response');

    const failed = page.nodes.find((node) => node?.type === 'error');
    if (failed) {
        throw new Error(`Character Tavern error: ${failed.error?.message || failed.status || 'unknown'}`);
    }

    const chunks = new Map(lines
        .filter((line) => line?.type === 'chunk' && Array.isArray(line.data))
        .map((line) => [line.id, line.data]));

    return Object.assign({}, ...page.nodes
        .filter((node) => Array.isArray(node?.data))
        .map((node) => unflattenCharacterTavernData(node.data, chunks)));
}

async function fetchCharacterTavernPage(pagePath, params = null) {
    const query = params ? `?${params}` : '';
    const response = await characterTavernFetch(`${CT_SITE_BASE}${pagePath}/__data.json${query}`, {
        headers: { Accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`Character Tavern error: ${response.status}`);
    return parseCharacterTavernPageData(await response.text());
}

function encodeCharacterTavernPath(path) {
    return String(path).split('/').map((part) => encodeURIComponent(part)).join('/');
}

// Without a query the site's default "best" sort only returns a short editorial list
function getCharacterTavernSort(sort, query) {
    if (sort === 'date_desc' || sort === 'newest') return 'newest';
    if (sort === 'popular') return 'popular';
    return query ? 'best' : 'popular';
}

/**
 * Search Character Tavern for cards
 * The site always returns 30 cards per page
 * @param {Object} options - Search options
 * @returns {Promise<Array>} Array of transformed cards
 */
export async function searchCharacterTavern(options = {}) {
    const {
        query = '',
        page = 1,
        hasLorebook,
        isOC,
        minTokens,
        maxTokens,
        excludeTags = [],
        tags = [],
        sort
    } = options;

    characterTavernApiState.isLoading = true;

    try {
        const params = new URLSearchParams();

        params.set('query', query);
        params.set('page', page.toString());
        params.set('sort', getCharacterTavernSort(sort, query));
        if (hasLorebook === true) params.set('hasLorebook', 'true');
        if (isOC === true) params.set('isOC', 'true');
        if (minTokens) params.set('minimum_tokens', minTokens.toString());
        if (maxTokens) params.set('maximum_tokens', maxTokens.toString());
        if (tags.length > 0) params.set('tags', tags.join(','));
        if (excludeTags.length > 0) params.set('exclude_tags', excludeTags.join(','));

        const { searchResults: data } = await fetchCharacterTavernPage('/search/cards', params);
        if (!data) throw new Error('Character Tavern search returned no results object');

        // Update pagination state
        characterTavernApiState.page = data.page || 1;
        characterTavernApiState.totalPages = data.totalPages || 1;
        characterTavernApiState.hasMore = (data.page || 1) < (data.totalPages || 1);
        characterTavernApiState.totalHits = data.totalHits || 0;
        characterTavernApiState.lastSearch = query;

        console.log('[CleanBotBrowser] Character Tavern API response:', {
            hits: data.hits?.length || 0,
            totalHits: data.totalHits,
            page: data.page,
            totalPages: data.totalPages
        });

        return (data.hits || []).map(transformCharacterTavernCard);
    } catch (error) {
        console.error('[CleanBotBrowser] Character Tavern API error:', error);
        throw error;
    } finally {
        characterTavernApiState.isLoading = false;
    }
}

/**
 * Get the site's current trending cards
 * @returns {Promise<Array>} Array of transformed cards
 */
export async function getCharacterTavernTrending() {
    const data = await fetchCharacterTavernPage('');
    return (data.TrendingCharacters || []).map(transformCharacterTavernCard);
}

/**
 * Get a full character, with alternate greetings and lorebook, in CleanBotBrowser format
 */
export async function getCharacterTavernCharacter(path) {
    if (!path) throw new Error('Character Tavern path is required');

    const data = await fetchCharacterTavernPage(`/character/${encodeCharacterTavernPath(path)}`);
    if (!data.character) throw new Error('Character Tavern returned no character');

    const greetings = Array.isArray(data.alternativeGreetings) ? data.alternativeGreetings : [];
    return {
        ...transformCharacterTavernCard({
            ...data.character,
            creator: data.authorUsername || '',
            tags: data.tags || [],
            contentWarnings: data.contentWarnings || [],
            alternativeFirstMessage: greetings.filter((greeting) => typeof greeting === 'string' && greeting.trim()),
            hasLorebook: !!data.lorebook,
        }),
        character_book: transformCharacterTavernLorebookToCharacterBook(data.lorebook) || undefined,
        isFullCharacterTavernCard: true,
    };
}

/**
 * Load the full definition for a card that came from search, trending or a bookmark
 */
export async function hydrateCharacterTavernCard(card) {
    if (card.isFullCharacterTavernCard) return card;
    const imagePath = String(card.avatar_url || '').match(/character-tavern\.com\/([^/?#]+\/[^/?#]+)\.png/i)?.[1];
    const fullCard = await getCharacterTavernCharacter(getCharacterTavernPath(card) || imagePath);
    return {
        ...card,
        ...fullCard,
        sourceService: card.sourceService || fullCard.sourceService,
    };
}

function transformCharacterTavernLorebookToCharacterBook(lorebook) {
    if (!lorebook || typeof lorebook !== 'object') return null;

    const rawEntries = Array.isArray(lorebook.entries) ? lorebook.entries : [];
    if (rawEntries.length === 0) return null;

    // Character Card V2 lorebook format
    return {
        name: lorebook.name || 'Imported Lorebook',
        description: lorebook.description || '',
        scan_depth: Number(lorebook.scanDepth ?? 4),
        extensions: {},
        entries: rawEntries.map((entry, index) => ({
            id: index,
            keys: Array.isArray(entry?.keys) ? entry.keys : [],
            secondary_keys: Array.isArray(entry?.secondaryKeys) ? entry.secondaryKeys : [],
            comment: entry?.name || `Entry ${index + 1}`,
            name: entry?.name || `Entry ${index + 1}`,
            content: entry?.content || '',
            constant: !!entry?.constant,
            selective: Array.isArray(entry?.secondaryKeys) && entry.secondaryKeys.length > 0,
            insertion_order: Number(entry?.insertionOrder ?? 100),
            enabled: entry?.enabled !== false,
            position: 'before_char',
            extensions: {},
        })),
    };
}

export async function getCharacterTavernAuthorProfile(username) {
    if (!username) throw new Error('Character Tavern username is required');

    const trimmedUsername = String(username).trim();

    const pagePath = `/author/${encodeURIComponent(trimmedUsername)}`;
    const data = await fetchCharacterTavernPage(pagePath);
    const profile = data.profile || {};

    // Further pages are optional: show what loaded if one of them fails
    const pageCount = Math.min(Number(data.pages) || 1, CT_MAX_AUTHOR_PAGES);
    const morePages = await Promise.allSettled(Array.from({ length: pageCount - 1 }, (_, index) => (
        fetchCharacterTavernPage(pagePath, new URLSearchParams({ page: String(index + 2) }))
    )));
    const rawCards = [data, ...morePages.map((result) => result.value)].flatMap((page) => page?.cards || []);
    const cards = new Map(rawCards.map((node) => {
        const card = transformCharacterTavernCard(node);
        return [card.path || card.id, { ...card, sourceService: 'character_tavern_author_page' }];
    }));

    return {
        profile: {
            username: profile.username || trimmedUsername,
            displayName: profile.displayName || profile.username || trimmedUsername,
            avatarURL: profile.avatarURL || '',
            bannerURL: profile.bannerURL || '',
            cardsCount: Number(data.stats?.cards) || cards.size,
            followersCount: String(data.stats?.followers ?? ''),
            messages: String(data.stats?.messages ?? ''),
            bio: profile.bioExcerpt || '',
        },
        cards: [...cards.values()],
    };
}

export async function getCharacterTavernLastUsedCards() {
    const response = await characterTavernFetch(CT_LAST_USED_BASE, {
        headers: {
            Accept: 'application/json',
        },
    });

    if (!response.ok) {
        throw new Error(`Character Tavern last-used cards error: ${response.status}`);
    }

    const data = await response.json();
    return Array.isArray(data) ? data : (Array.isArray(data?.cards) ? data.cards : []);
}

export async function getCharacterTavernLibraryData(section = 'imported') {
    const safeSection = String(section || 'imported').trim().toLowerCase() === 'created' ? 'created' : 'imported';
    const response = await characterTavernFetch(`${CT_LIBRARY_BASE}?section=${encodeURIComponent(safeSection)}`, {
        headers: {
            Accept: 'text/html',
        },
    });

    if (!response.ok) {
        throw new Error(`Character Tavern library error: ${response.status}`);
    }

    const html = await response.text();
    const data = parseCharacterTavernLibraryHtml(html);
    const libraryCards = Array.isArray(data.libraryCards) ? data.libraryCards : [];
    const createdCards = Array.isArray(data.createdCards) ? data.createdCards : [];

    return {
        libraryCards,
        createdCards,
        favoriteCards: [...libraryCards, ...createdCards].filter((card) => !!card?.isFavorite),
        featuredCardIds: Array.isArray(data.featuredCardIds) ? data.featuredCardIds : [],
        stats: data.stats && typeof data.stats === 'object' ? data.stats : {},
    };
}

/**
 * Transform a Character Tavern card to CleanBotBrowser format
 * @param {Object} node - Raw card data from API
 * @returns {Object} Transformed card
 */
export function transformCharacterTavernCard(node) {
    const path = getCharacterTavernPath(node);
    const imageUrl = getCharacterTavernImageUrl(path);
    const creator = getCharacterTavernCreator(node);
    const description = getCharacterTavernDefinition(node);
    const descPreview = description ? description.substring(0, 300) : '';
    const creatorNotes = getCharacterTavernCreatorNotes(node);

    return {
        id: node.originalCardsId || node.id,
        name: node.name || node.inChatName || 'Unknown',
        creator,
        avatar_url: imageUrl,
        image_url: imageUrl,
        gallery_images: imageUrl ? [imageUrl] : [],
        tags: node.tags || [],
        description: description,
        desc_preview: descPreview,
        desc_search: description,
        personality: node.definition_personality || node.characterPersonality || '',
        scenario: node.definition_scenario || node.characterScenario || '',
        first_mes: node.definition_first_message || node.characterFirstMessage || '',
        first_message: node.definition_first_message || node.characterFirstMessage || '',
        mes_example: node.definition_example_messages || node.characterExampleMessages || '',
        alternate_greetings: node.alternativeFirstMessage || [],
        post_history_instructions: node.definition_post_history_prompt || node.characterPostHistoryPrompt || '',
        system_prompt: node.definition_system_prompt || node.characterSystemPrompt || '',
        creator_notes: creatorNotes,
        created_at: normalizeCtDate(node.createdAt),
        updated_at: normalizeCtDate(node.lastUpdatedAt || node.lastUpdateAt),
        nTokens: node.totalTokens || node.tokenTotal || node.permanentTokens || 0,
        possibleNsfw: !!node.isNSFW || (node.contentWarnings || node.warnings || []).length > 0,
        service: 'character_tavern',
        sourceService: 'character_tavern_live',
        isCharacterTavern: true,
        hasLorebook: node.hasLorebook || false,
        isOC: node.isOC || false,
        views: node.views || node.analytics_views || 0,
        analytics_views: node.views || node.analytics_views || 0,
        downloads: node.downloads || node.analytics_downloads || 0,
        analytics_downloads: node.downloads || node.analytics_downloads || 0,
        likes: node.likes || 0,
        dislikes: node.dislikes || 0,
        messages: node.messages || node.analytics_messages || 0,
        analytics_messages: node.messages || node.analytics_messages || 0,
        fullPath: path,
        path,
        visibility: node.visibility || '',
        versionId: node.versionId || '',
        ownerCTId: node.ownerCTId || '',
        lorebookId: node.lorebookId || '',
        userCardId: typeof node.id === 'number' ? node.id : 0,
        isFavorite: !!node.isFavorite,
        lastUsedAt: normalizeCtDate(node.lastUsedAt),
        // Store full data for import
        _rawData: {
            characterDefinition: description,
            characterPersonality: node.definition_personality || node.characterPersonality || '',
            characterScenario: node.definition_scenario || node.characterScenario || '',
            characterFirstMessage: node.definition_first_message || node.characterFirstMessage || '',
            characterExampleMessages: node.definition_example_messages || node.characterExampleMessages || '',
            characterSystemPrompt: node.definition_system_prompt || node.characterSystemPrompt || '',
            characterPostHistoryPrompt: node.definition_post_history_prompt || node.characterPostHistoryPrompt || '',
            alternativeFirstMessage: node.alternativeFirstMessage || [],
            inChatName: node.inChatName || node.name || '',
            creatorNotes,
            userCardId: typeof node.id === 'number' ? node.id : 0,
            originalCardsId: node.originalCardsId || '',
        }
    };
}

/**
 * Transform Character Tavern card to SillyTavern import format
 * @param {Object} card - CleanBotBrowser card format
 * @returns {Object} SillyTavern character format
 */
export function transformFullCharacterTavernCard(card) {
    const raw = card._rawData || {};
    const creator = getCharacterTavernCreator(card);
    const imageUrl = card.avatar_url || card.image_url || getCharacterTavernImageUrl(card.path || card.fullPath);
    const characterBook = card.character_book || card.characterBook || null;
    const alternateGreetings = Array.isArray(card.alternate_greetings)
        ? card.alternate_greetings
        : Array.isArray(card.alternativeFirstMessage)
        ? card.alternativeFirstMessage
        : (Array.isArray(raw.alternativeFirstMessage) ? raw.alternativeFirstMessage : []);
    const creatorNotes = card.creator_notes
        || card.pageDescription
        || card.website_description
        || raw.creatorNotes
        || card.tagline
        || '';

    return {
        id: card.id || '',
        name: card.name,
        creator,
        avatar_url: imageUrl,
        image_url: imageUrl,
        gallery_images: imageUrl ? [imageUrl] : [],
        description: card.definition_character_description || card.description || raw.characterDefinition || '',
        personality: card.definition_personality || card.personality || raw.characterPersonality || '',
        scenario: card.definition_scenario || card.scenario || raw.characterScenario || '',
        first_mes: card.definition_first_message || card.first_mes || card.first_message || raw.characterFirstMessage || '',
        first_message: card.definition_first_message || card.first_mes || card.first_message || raw.characterFirstMessage || '',
        mes_example: card.definition_example_messages || card.mes_example || raw.characterExampleMessages || '',
        system_prompt: card.definition_system_prompt || card.system_prompt || raw.characterSystemPrompt || '',
        post_history_instructions: card.definition_post_history_prompt || card.post_history_instructions || raw.characterPostHistoryPrompt || '',
        alternate_greetings: alternateGreetings,
        creator_notes: creatorNotes,
        tags: card.tags || [],
        created_at: normalizeCtDate(card.createdAt),
        updated_at: normalizeCtDate(card.lastUpdatedAt || card.lastUpdateAt),
        visibility: card.visibility || '',
        versionId: card.versionId || '',
        ownerCTId: card.ownerCTId || '',
        analytics_views: card.analytics_views || card.views || 0,
        analytics_downloads: card.analytics_downloads || card.downloads || 0,
        analytics_messages: card.analytics_messages || card.messages || 0,
        tokenTotal: card.tokenTotal || card.totalTokens || 0,
        tokenDescription: card.tokenDescription || 0,
        tokenPersonality: card.tokenPersonality || 0,
        tokenScenario: card.tokenScenario || 0,
        tokenMesExample: card.tokenMesExample || 0,
        tokenFirstMes: card.tokenFirstMes || 0,
        tokenSystemPrompt: card.tokenSystemPrompt || 0,
        tokenPostHistoryInstructions: card.tokenPostHistoryInstructions || 0,
        character_version: '',
        extensions: {
            talkativeness: '0.5',
            fav: false,
            world: '',
            depth_prompt: {
                prompt: '',
                depth: 4
            }
        },
        // Additional metadata
        lorebook: card.lorebook || undefined,
        character_book: characterBook || undefined
    };
}

/**
 * Reset pagination state
 */
export function resetCharacterTavernState() {
    characterTavernApiState.page = 1;
    characterTavernApiState.hasMore = true;
    characterTavernApiState.isLoading = false;
    characterTavernApiState.totalHits = 0;
    characterTavernApiState.totalPages = 1;
    characterTavernApiState.lastSearch = '';
    characterTavernApiState.lastSort = '';
}
