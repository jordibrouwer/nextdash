// @ts-check
/**
 * The accessibility check: axe-core over whatever is on screen right now.
 *
 * A spec brings the page to a state and calls checkA11y(page, 'name of the
 * state'). Serious and critical violations fail. What was already there when
 * the check arrived is in a11y-allow-list.js, one entry per rule and element,
 * so anything new still fails.
 *
 * axe is handed to the page through evaluate rather than a <script> tag, which
 * the app's CSP would refuse.
 */

const axe = require('axe-core');
const { expect } = require('@playwright/test');
const ALLOWED = require('./a11y-allow-list');

const FAILING_IMPACTS = ['serious', 'critical'];

/** Wait out fades and unfolds: contrast measured halfway through one is noise. */
async function settle(page) {
    await page.evaluate(async () => {
        await document.fonts.ready;
        const finite = document.getAnimations()
            .filter((a) => a.effect?.getTiming?.().iterations !== Infinity);
        await Promise.race([
            Promise.all(finite.map((a) => a.finished.catch(() => {}))),
            new Promise((resolve) => setTimeout(resolve, 3000)),
        ]);
    });
}

/**
 * Every serious or critical violation on the page that the allow-list does not
 * cover, as readable lines.
 *
 * @param {import('@playwright/test').Page} page
 * @param {{ include?: string }} [options] a selector to scan instead of the page
 */
async function findA11yViolations(page, options = {}) {
    await settle(page);
    if (!(await page.evaluate(() => Boolean(window.axe)))) {
        await page.evaluate(axe.source);
    }
    return page.evaluate(async ({ include, impacts, allowed }) => {
        const results = await window.axe.run(include ? { include: [include] } : document, {
            resultTypes: ['violations'],
        });
        const found = [];
        for (const violation of results.violations) {
            if (!impacts.includes(violation.impact)) continue;
            for (const node of violation.nodes) {
                // The app has no frames or shadow roots of its own, so the
                // first part of the target is the element.
                const target = String(node.target[0]);
                const element = document.querySelector(target);
                const covered = element && allowed.some((entry) => entry.rule === violation.id
                    && element.matches(entry.selector));
                if (covered) continue;
                const why = (node.any.concat(node.all, node.none)[0] || {}).message || violation.help;
                found.push(`${violation.impact} ${violation.id}: ${target} :: ${node.html.slice(0, 160)} :: ${why}`);
            }
        }
        return found;
    }, {
        include: options.include || null,
        impacts: FAILING_IMPACTS,
        allowed: ALLOWED.map(({ rule, selector }) => ({ rule, selector })),
    });
}

/**
 * @param {import('@playwright/test').Page} page
 * @param {string} state what is on screen, for the failure message
 * @param {{ include?: string }} [options]
 */
async function checkA11y(page, state, options = {}) {
    const found = await findA11yViolations(page, options);
    if (process.env.A11Y_DUMP) {
        require('fs').appendFileSync(process.env.A11Y_DUMP,
            found.map((line) => `${state} | ${line}\n`).join(''));
    }
    // Soft, so one run reports every state rather than stopping at the first.
    expect.soft(found, `accessibility violations on ${state}`).toEqual([]);
}

module.exports = { checkA11y, findA11yViolations };
