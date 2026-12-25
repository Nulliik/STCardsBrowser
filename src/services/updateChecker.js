// Extension Update Checker
// Compares the installed version with the published manifest and shows a notice

const MANIFEST_URL = 'https://raw.githubusercontent.com/Nulliik/STCardsBrowser/main/manifest.json';
const RELEASES_URL = 'https://github.com/Nulliik/STCardsBrowser/releases/latest';

// One request per page load; a failed check is retried when the menu opens again
let pendingCheck = null;
let dismissed = false;

/**
 * @returns {boolean} true if `latest` is a newer version than `current`
 */
export function isNewerVersion(current, latest) {
    const currentParts = current.split('.').map(Number);
    const latestParts = latest.split('.').map(Number);

    for (let i = 0; i < Math.max(currentParts.length, latestParts.length); i++) {
        const difference = (latestParts[i] || 0) - (currentParts[i] || 0);
        if (difference !== 0) return difference > 0;
    }
    return false;
}

async function fetchLatestVersion() {
    const response = await fetch(MANIFEST_URL, { credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { version } = await response.json();
    // The version goes into the page, so accept nothing but numbers and dots
    if (!/^\d+(\.\d+)*$/.test(version)) throw new Error('Unexpected version format');
    return version;
}

/**
 * @param {string} currentVersion - Installed version
 * @returns {Promise<string|null>} The newer version, or null if there is none or the check failed
 */
export async function getAvailableUpdate(currentVersion) {
    pendingCheck ||= fetchLatestVersion();
    try {
        const latestVersion = await pendingCheck;
        return isNewerVersion(currentVersion, latestVersion) ? latestVersion : null;
    } catch (error) {
        pendingCheck = null;
        console.debug('[CleanBotBrowser] Update check failed:', error);
        return null;
    }
}

/**
 * Show the update notice on the source selection screen, unless it was dismissed
 * @param {HTMLElement} menu - The STCardsBrowser menu
 * @param {string} currentVersion - Installed version
 */
export async function initUpdateChecker(menu, currentVersion) {
    if (dismissed) return;
    const latestVersion = await getAvailableUpdate(currentVersion);

    // The user may have opened a source or closed the menu while the check was running
    const header = menu.querySelector('.bot-browser-content > .bot-browser-header');
    if (!latestVersion || dismissed || !header?.querySelector('.bot-browser-tabs') || menu.querySelector('.bot-browser-update-banner')) return;

    const banner = document.createElement('div');
    banner.className = 'bot-browser-update-banner';
    banner.innerHTML = `
        <span class="update-icon">↑</span>
        <span class="update-text">Version ${latestVersion} is available (you have ${currentVersion}). Update in SillyTavern: Extensions → Manage extensions.</span>
        <a href="${RELEASES_URL}" target="_blank" rel="noopener noreferrer" class="update-link">What's new</a>
        <button class="update-dismiss" title="Dismiss" aria-label="Dismiss">×</button>
    `;
    banner.querySelector('.update-dismiss').addEventListener('click', (e) => {
        e.stopPropagation();
        dismissed = true;
        banner.remove();
    });
    header.after(banner);
}
