/**
 * Inline SVG brand mark for TSIPTV headers and Welcome screen.
 */
export function renderBrandLogo(size = 42) {
    return `
        <svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64" style="flex-shrink:0;">
            <defs>
                <linearGradient id="ts-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stop-color="#f5b922" />
                    <stop offset="100%" stop-color="#d97706" />
                </linearGradient>
            </defs>
            <rect x="2" y="2" width="60" height="60" rx="14" fill="#141821" stroke="url(#ts-grad)" stroke-width="3" />
            <polygon points="24,19 48,32 24,45" fill="url(#ts-grad)" />
            <rect x="14" y="19" width="6" height="26" rx="3" fill="#f3f5f9" />
        </svg>
    `;
}
