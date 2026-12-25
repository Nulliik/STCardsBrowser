const SNOWFLAKES = 26;

// 20 December to 10 January inclusive, by the user's own clock
export function isNewYearSeason(date = new Date()) {
    const day = date.getDate();
    return date.getMonth() === 11 ? day >= 20 : date.getMonth() === 0 && day <= 10;
}

// Add or remove the garland and snow behind the browser's content
export function updateNewYearDecorations(menu, enabled) {
    if (!menu) return;
    const existing = menu.querySelector('.bot-browser-new-year');
    if (!enabled || !isNewYearSeason()) {
        existing?.remove();
        return;
    }
    if (existing) return;

    const random = (min, max) => min + Math.random() * (max - min);
    const snow = Array.from({ length: SNOWFLAKES }, () => {
        const duration = random(11, 24);
        // A negative delay starts the flake partway down, so the snow is there from the first frame.
        return `<i style="left:${random(0, 100).toFixed(1)}%;--size:${random(3, 8).toFixed(1)}px;--drift:${random(-50, 50).toFixed(0)}px;opacity:${random(0.35, 0.85).toFixed(2)};animation-duration:${duration.toFixed(1)}s;animation-delay:-${random(0, duration).toFixed(1)}s"></i>`;
    }).join('');

    const decorations = document.createElement('div');
    decorations.className = 'bot-browser-new-year';
    decorations.setAttribute('aria-hidden', 'true');
    decorations.innerHTML = `
        <div class="bot-browser-snow">${snow}</div>
        <div class="bot-browser-garland"><b></b><b></b><b></b><b></b></div>`;
    menu.prepend(decorations);
}
