/*
 * The twinkling stars of the "new" mark, as markup.
 *
 * Config's New features panel, a highlighted sub-tab and the small celebrations
 * toast all wear the same eight stars; one place builds them so the three cannot
 * drift apart. The CSS (.config-new-features-panel-stars and its keyframes) lives
 * in config-view.css, and reduced motion is zeroed globally in reduced-motion.css.
 */
(function (global) {
    'use strict';

    function markup() {
        return `<span class="config-new-features-panel-stars" aria-hidden="true">${'<span class="config-new-features-panel-star"></span>'.repeat(8)}</span>`;
    }

    global.TwinkleStars = { markup };
}(typeof window !== 'undefined' ? window : globalThis));
