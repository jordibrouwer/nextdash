// @ts-check
/**
 * The `test` object every spec imports.
 *
 * Playwright runs the whole suite against one `go run .` and one data
 * directory (see prepareE2EDataDir in playwright-data-env.js and the webServer
 * block in playwright.config.js). That is deliberate — the specs are written
 * against a real server, not a mock — but it means the store carries whatever
 * the previous spec file left in it, and a test that reads "the third
 * category" or "the first bookmark row" quietly starts describing a different
 * thing depending on what ran before it.
 *
 * It showed up as tests that pass on their own and fail in a full run:
 * dashboard-category-spacing fails once when run alone and four times when run
 * after a handful of other files, and the CI run that reported 25 failures in
 * dashboard-inbox.spec.js passes 26 of 27 when that file is run by itself.
 *
 * So: the store goes back to a fresh install at the start of every spec file.
 * Not before every *test* — specs routinely build state across the tests in a
 * file, and their own beforeEach hooks own that. The boundary that was never
 * anybody's responsibility is the one between files.
 *
 * Import this instead of '@playwright/test' and nothing else changes; `test`
 * and `expect` behave exactly as before.
 */

const base = require('@playwright/test');
const { WRITE_TOKEN, E2E_WEB_SERVER_ENV } = require('./e2e-helpers');
const { startWorkerServer } = require('./worker-server');

/**
 * More than one worker means one server per worker (see worker-server.js).
 * Without it nothing changes: the config's webServer block starts the single
 * server it always did, and this file behaves exactly as before.
 */
const workersRequested = Number(process.env.PW_WORKERS || 4);
const perWorkerServer = workersRequested > 1;

/** Last spec file each worker ran, so the reset fires once per file. */
const lastFileByWorker = new Map();

/**
 * Put the server's store back to a fresh install.
 * @param {import('@playwright/test').APIRequestContext} request
 */
async function resetStore(request) {
    const response = await request.post('/api/reset', {
        data: { confirm: true },
        headers: { 'X-NextDash-Token': WRITE_TOKEN },
    });
    if (!response.ok()) {
        throw new Error(
            `resetting the store between spec files failed: HTTP ${response.status()} `
            + `— ${(await response.text()).slice(0, 200)}`,
        );
    }
    /*
     * A fresh install opens on the first-start card, in the page above main's
     * blocks. Every spec would start with the grid pushed down by it, so the
     * card is answered here the way Keep these links does. The checklist after
     * it still comes, as before; first-start-templates.spec.js clears this to
     * test the card itself.
     */
    const answered = await request.post('/api/settings', {
        // The apps card, the template card's stand-in when containers have
        // web apps, is answered the same way; app-discovery.spec.js clears it.
        data: {
            quickStart: { baselineBookmarks: -1, baselineTagged: -1, templatePicked: 'keep' },
            discoveryCardDone: true,
            // The docked bar slides off screen 2 s after load. A loaded CI runner
            // spends that on the page's own start-up, and the spec then reaches for a
            // button that has gone. Specs about the slide set it themselves.
            actionBarAutoHideSeconds: 0,
        },
        headers: { 'X-NextDash-Token': WRITE_TOKEN },
    });
    if (!answered.ok()) {
        throw new Error(`answering the first-start card failed: HTTP ${answered.status()}`);
    }
}

/**
 * E2E_FLAT=1: the pages draw without blur, shadows, animations and
 * transitions. Those are much of the CPU a page costs on a runner. CI sets it
 * on every shard (ci.yml); locally it is off. Specs whose file name says they are about the
 * look or about movement keep the real thing; any other spec that needs it asks
 * with test.use({ realEffects: true }).
 */
const flatRun = process.env.E2E_FLAT === '1';
const NEEDS_EFFECTS = /(a11y|action-bar|anim|appearance|backdrop|contrast|entrance|glass|glow|header|legib|look|material|motion|overlay|start-guide|surface|theme)[^/\\]*\.spec\.js$/;
const FLAT_CSS = '*,*::before,*::after{backdrop-filter:none!important;-webkit-backdrop-filter:none!important;'
    + 'box-shadow:none!important;animation-duration:1ms!important;animation-delay:0s!important;'
    + 'animation-iteration-count:1!important;transition-duration:0s!important;transition-delay:0s!important}';

const test = base.test.extend({
    /** True keeps blur, shadows and movement in a flat run. */
    realEffects: [false, { option: true }],

    /**
     * The live channel (GET /api/live) is one stream that never ends. Playwright
     * counts it as a request in flight, so a spec that waits for 'networkidle'
     * after a reload would wait for ever. Every page therefore gets a stream that
     * says nothing and ends, unless the spec is about the live channel itself:
     * test.use({ realLiveChannel: true }).
     */
    realLiveChannel: [false, { option: true }],

    /**
     * The server this worker talks to. Worker-scoped: started once when the
     * worker begins and stopped when it ends, not per test.
     */
    workerServer: [async ({}, use, workerInfo) => {
        if (!perWorkerServer) {
            await use(null);
            return;
        }
        const server = await startWorkerServer(workerInfo.workerIndex, E2E_WEB_SERVER_ENV);
        await use(server);
        await server.stop();
    }, { scope: 'worker' }],

    /**
     * Point every relative page.goto() and request at this worker's own server.
     * Falls through to whatever the config set when running single-worker.
     */
    baseURL: async ({ workerServer }, use, testInfo) => {
        if (workerServer) {
            await use(workerServer.baseURL);
            return;
        }
        // Single-worker: whatever the config's webServer block is serving.
        await use(testInfo.project.use.baseURL
            || process.env.PLAYWRIGHT_BASE_URL
            || `http://localhost:${process.env.PORT || '18080'}`);
    },

    /**
     * On a failure, name whatever was covering the page.
     *
     * A modal that arrives mid-test intercepts every click and hover, and the
     * test then dies of a timeout thirty seconds later. Playwright names the
     * element in the way but elides its content, which is the one thing needed
     * to tell which modal it was:
     *
     *   <div id="app-modal" ... class="modal-overlay show">…</div>
     *   intercepts pointer events
     *
     * Four flaky tests in one CI run shared that line and nothing else -- two
     * views, four unrelated specs -- and by the time the run is read the page
     * is gone. So ask while it is still there.
     *
     * Written as an override of `page` rather than an auto fixture on purpose:
     * a fixture is only built when a test asks for it, so a spec that never
     * opens a page does not get one just to be watched.
     */
    page: async ({ page, realLiveChannel, realEffects }, use, testInfo) => {
        if (flatRun && !realEffects && !NEEDS_EFFECTS.test(testInfo.file)) {
            await page.addInitScript((css) => {
                const add = () => {
                    const style = document.createElement('style');
                    style.textContent = css;
                    (document.head || document.documentElement).appendChild(style);
                };
                if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', add);
                else add();
            }, FLAT_CSS);
        }
        if (!realLiveChannel) {
            await page.route('**/api/live', (route) => route.fulfill({
                status: 200,
                headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
                body: 'retry: 3600000\n\n',
            }));
        }
        // Tours and the block coach are kept seen: unseen ones put a dot on Tour
        // buttons, the keyboard tour adds a row to the empty search panel and the
        // block intro stands over the grid. Specs also re-init the tips outright
        // ({ seenTips: [...] }), so every init() keeps them seen, unless the
        // page asks for one in window.__e2eWantTours first.
        // The start guide opens by itself three seconds after its bar is up; a spec
        // that is not about that would find a modal over what it is clicking.
        await page.addInitScript(() => { window.__e2eStartGuideAutoOpenMs = -1; });
        // The one-time coach notes (the bell, the action bar, the mode strip) stand
        // over the header and the bar, where many specs click; the bell's caught
        // clicks in CI on specs that never call markWhatsNewSeen. Seen on the first
        // load only: a spec that clears one and reloads to test it keeps it cleared.
        await page.addInitScript(() => {
            try {
                if (sessionStorage.getItem('e2e-coach-notes-seeded') === '1') return;
                sessionStorage.setItem('e2e-coach-notes-seeded', '1');
                // The window that says the keys moved, too: it holds the page for an
                // install the server counts as existing, and the coach notes wait behind it.
                ['nextdash:bell-intro-seen', 'nextdash:action-bar-intro-seen', 'nextdash:mode-strip-intro-seen', 'nextdash:quick-launch-intro-seen', 'nextdash:shortcuts-changed-seen']
                    .forEach((key) => localStorage.setItem(key, '1'));
            } catch { /* storage refused: the specs that care set it themselves */ }
        });
        await page.addInitScript(() => {
            let state;
            Object.defineProperty(window, 'DiscoverabilityState', {
                configurable: true,
                get() { return state; },
                set(value) {
                    if (value && typeof value.init === 'function') {
                        const init = value.init;
                        value.init = function seededInit(saved, ...rest) {
                            const wanted = window.__e2eWantTours || [];
                            const tours = ['bookmarksTutorialV1', 'containersTutorialV3', 'glancesTutorialV1', 'monitoringTutorialV1', 'unraidTutorialV1', 'assistantTutorialV1', 'keyboardTutorialV1', 'dashboardTutorialV3', 'blockMoveCoach', 'blockMoveIntro']
                                .filter((id) => !wanted.includes(id));
                            const seeded = { ...(saved || {}) };
                            // A spec can also start with a tip already seen, such as an
                            // older version of a tour.
                            const alsoSeen = window.__e2eSeenTips || [];
                            // A tour a spec asks for starts unseen, whatever an
                            // earlier test in the file left in the store.
                            seeded.seenTips = [...new Set([...(seeded.seenTips || []), ...tours, ...alsoSeen])]
                                .filter((id) => !wanted.includes(id));
                            return init.call(this, seeded, ...rest);
                        };
                    }
                    state = value;
                },
            });
        });
        // The server asks GitHub for the newest release. A run on a commit
        // older than that release (a rerun after the next one shipped) then
        // gets the "is available" toast, which takes #app-notification from
        // the message a spec waits for. So no update is offered, unless a spec
        // routes /api/update-status itself (its route wins, being later).
        await page.route('**/api/update-status*', async (route) => {
            // A test that ends while the check is in flight closes the page
            // under it; that is not the test's failure, so it is let go.
            try {
                const response = await route.fetch();
                const body = await response.json().catch(() => ({}));
                await route.fulfill({ response, json: { ...body, updateAvailable: false, latest: body.current } });
            } catch { /* page closed */ }
        });
        await use(page);
        if (testInfo.status === testInfo.expectedStatus) return;
        try {
            if (page.isClosed()) return;
            const covering = await page.evaluate(() => {
                const describe = (el) => (el ? {
                    tag: el.tagName,
                    id: el.id || '',
                    class: typeof el.className === 'string' ? el.className : '',
                    text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 140),
                } : null);
                // What is actually on top in the middle of the viewport, which
                // is what an intercepted click ran into.
                const centre = document.elementFromPoint(
                    Math.round(window.innerWidth / 2),
                    Math.round(window.innerHeight / 2),
                );
                const modal = document.getElementById('app-modal');
                return {
                    topmostAtCentre: describe(centre),
                    appModal: modal && modal.classList.contains('show') ? describe(modal) : null,
                    notification: describe(document.querySelector('#app-notification.show')),
                };
            });
            if (!covering?.appModal && !covering?.notification) return;
            const report = JSON.stringify(covering, null, 2);
            // Both: the log is what a CI annotation is read next to, the
            // attachment is what survives into the uploaded report.
            // eslint-disable-next-line no-console
            console.log('[overlay-at-failure]', report);
            await testInfo.attach('overlay-at-failure', {
                body: report,
                contentType: 'application/json',
            });
        } catch {
            // Diagnostics must never turn a failure into a different failure.
        }
    },

    /**
     * Auto fixture: resets the store when the worker moves to a new spec file.
     *
     * Test-scoped rather than worker-scoped because a worker runs several
     * files, and file boundaries are what we care about. It runs after a
     * file's beforeAll hooks, which is safe here: the two specs that use
     * beforeAll do not seed the server from it.
     */
    freshStorePerSpecFile: [async ({ request }, use, testInfo) => {
        if (lastFileByWorker.get(testInfo.workerIndex) !== testInfo.file) {
            lastFileByWorker.set(testInfo.workerIndex, testInfo.file);
            await resetStore(request);
        }
        await use(undefined);
    }, { auto: true }],
});

module.exports = { ...base, test, expect: base.expect };
