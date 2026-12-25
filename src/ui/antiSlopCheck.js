import { annotateAntiSlop, markCardUnavailable, needsFullCard, rememberLoadedCard, shouldScoreAntiSlop } from '../services/antiSlop.js';
import { labelAntiSlop } from '../services/cards.js';
import { createAntiSlopBadgeHTML } from './templates/templates.js';

const PARALLEL_CHECKS = 4;
const MAX_FAILURES_IN_A_ROW = 12;

let stopCurrentCheck = () => {};

// Replace a card's label in the grid with its current score
export function updateGridAntiSlopLabel(card, settings) {
    if (!card.id) return;
    const labeled = labelAntiSlop(card, settings);
    document.querySelectorAll(`.bot-browser-card-thumbnail[data-card-id="${CSS.escape(String(card.id))}"]`).forEach(tile => {
        tile.querySelector('.bot-browser-anti-slop-badge')?.remove();
        tile.querySelector('.bot-browser-card-image')?.insertAdjacentHTML('beforebegin', createAntiSlopBadgeHTML(labeled));
        tile.classList.toggle('anti-slop-flagged', !!labeled.antiSlopFlagged);
        tile.classList.toggle('anti-slop-dimmed', !!labeled.antiSlopFlagged);
    });
}

// Load the full definition of cards as they scroll into view and score them.
// Starting a check for a new page stops the previous one.
export function checkVisibleCards({ gridContainer, cards, settings, loadFullCard, onHidden }) {
    stopCurrentCheck();
    if (!shouldScoreAntiSlop(settings)) return;

    const pending = new Map(cards.filter(needsFullCard).map(card => [String(card.id), card]));
    if (pending.size === 0) return;

    const queue = [];
    let active = 0;
    let failures = 0;
    let stopped = false;

    const check = async (tile, card) => {
        let fullCard = card;
        try {
            fullCard = await loadFullCard(card);
        } catch (error) {
            console.warn(`[CleanBotBrowser] Anti-Slop could not load "${card.name}":`, error);
        }
        // A failed load returns the preview itself.
        if (fullCard === card) {
            failures += 1;
            markCardUnavailable(card);
        } else {
            failures = 0;
            rememberLoadedCard(card, { ...fullCard, definitionLoaded: true });
        }
        if (stopped || !tile.isConnected) return;

        updateGridAntiSlopLabel(card, settings);
        if (settings.antiSlopMode === 'hide' && annotateAntiSlop(card, settings).antiSlopFlagged) {
            tile.remove();
            onHidden();
        }
    };

    const runNext = () => {
        while (!stopped && active < PARALLEL_CHECKS && queue.length > 0) {
            const { tile, card } = queue.shift();
            if (!tile.isConnected) continue;
            if (failures >= MAX_FAILURES_IN_A_ROW) {
                // The source is down or limits requests, so stop asking it.
                markCardUnavailable(card);
                updateGridAntiSlopLabel(card, settings);
                continue;
            }
            active += 1;
            void check(tile, card).finally(() => {
                active -= 1;
                runNext();
            });
        }
    };

    const observer = new IntersectionObserver(entries => {
        for (const { isIntersecting, target } of entries) {
            if (!isIntersecting) continue;
            observer.unobserve(target);
            queue.push({ tile: target, card: pending.get(target.dataset.cardId) });
        }
        runNext();
    }, { root: gridContainer.closest('.bot-browser-card-grid-wrapper'), rootMargin: '300px 0px' });

    gridContainer.querySelectorAll('.bot-browser-card-thumbnail').forEach(tile => {
        if (pending.has(tile.dataset.cardId)) observer.observe(tile);
    });

    stopCurrentCheck = () => {
        stopped = true;
        observer.disconnect();
    };
}
