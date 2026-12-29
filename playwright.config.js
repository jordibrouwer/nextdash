// @ts-check
const { defineConfig, devices } = require('@playwright/test');
const { prepareE2EDataDir } = require('./tests/playwright-data-env');

const skipServer = Boolean(process.env.PLAYWRIGHT_SKIP_SERVER);
const reuseExistingServer = process.env.PLAYWRIGHT_REUSE_SERVER === 'true';

if (!skipServer && !reuseExistingServer) {
    prepareE2EDataDir();
}

const { E2E_WEB_SERVER_ENV } = require('./tests/e2e-helpers');

// Default to 18080 so local Docker on :8080 does not shadow the test server.
const e2ePort = process.env.PORT || '18080';
const baseURL = process.env.PLAYWRIGHT_BASE_URL || `http://localhost:${e2ePort}`;
const isCI = Boolean(process.env.CI);

/*
 * The phone specs on a phone's own engines: `npm run test:mobile` (PW_MOBILE=1).
 *
 * Android Chrome is Chromium with Pixel 7's user agent and screen; iOS Safari is
 * WebKit with iPhone 15's. They only exist on request -- without PW_MOBILE the
 * config has no projects and every run is what it always was -- and only the
 * specs that are about the phone run in them. A spec's own test.use() (the
 * phone viewport, hasTouch, isMobile) still wins over the device, and a spec that
 * means a desktop says so the same way.
 */
const mobileSpecs = /(mobile-tabbar|mobile-quiet-settings|dashboard-grid-filter-mobile|block-visible-on)\.spec\.js$/;
const mobileProjects = process.env.PW_MOBILE
    ? [
        { name: 'android-chrome', use: { ...devices['Pixel 7'] }, testMatch: mobileSpecs },
        { name: 'ios-safari', use: { ...devices['iPhone 15'] }, testMatch: mobileSpecs },
    ]
    : undefined;

module.exports = defineConfig({
    testDir: 'tests',
    // A flat run (CI) draws no effects, so it does not run the tests about them.
    ...(process.env.E2E_FLAT === '1' ? { grepInvert: /@effects/ } : {}),
    ...(mobileProjects ? { projects: mobileProjects } : {}),
    /*
     * No platform in the snapshot path.
     *
     * The one snapshot this suite keeps is a JSON tally of the mark shapes the
     * grid draws -- structure, not pixels, and identical on every OS. The
     * default template puts the platform in the filename, so the file written
     * on a Mac was `row-marks-darwin.json` and the runners looked for
     * `row-marks-linux.json`, found nothing, and failed with "A snapshot
     * doesn't exist ... writing actual". The actual they wrote matches the
     * committed one byte for byte; only the name ever differed.
     */
    snapshotPathTemplate: '{snapshotDir}/{testFileDir}/{testFileName}-snapshots/{arg}{ext}',
    // Playwright's default testMatch takes `*.test.cjs` as well, and `tests/`
    // holds node unit tests by that name — plain scripts that assert at their
    // top level. Collected here they *run* while specs are being gathered, so
    // one failing assertion ends the whole e2e run before a spec starts, and a
    // process.exit() in one ends it reporting success. news-stream-model went
    // stale on 2026-08-29 and took every shard of CI down with it for a day,
    // which is the sort of thing a red suite is supposed to tell you.
    // Run them with `npm run test:news-stream` and friends.
    testMatch: /.*\.spec\.js$/,
    // A CI runner is several times slower than a laptop: the same tests take 10 to 30 seconds
    // there that take 3 here, so the ones that were close to the limit timed out and, as a
    // timed-out test cannot clean up, took the next ones in its worker with them.
    timeout: isCI ? 60_000 : 30_000,
    // A page has taken 20 seconds to show the Containers view on the slowest runner seen.
    expect: { timeout: isCI ? 25_000 : 5_000 },
    // Deliberately false, and it is not about parallelism -- `workers: 1` below
    // already rules that out. It decides how `--shard` divides the suite: with
    // fullyParallel Playwright shards by individual test, so one spec file can
    // be split across several shards. tests/fixtures.js resets the store at
    // every *file* boundary, and specs build state across the tests within a
    // file, so a split file would reset in the middle of itself and throw away
    // what its earlier tests set up. False shards by file, which is the same
    // boundary the reset uses. It costs a little balance -- measured over the
    // 254 spec files, the heaviest of six shards runs about 8% over the mean --
    // and buys shards that cannot cut a file in half.
    fullyParallel: false,
    forbidOnly: isCI,
    retries: isCI ? 2 : 1,
    // One worker unless PW_WORKERS says otherwise. Above one, tests/fixtures.js
    // gives each worker its own server and data directory, which is what makes
    // more than one safe -- see worker-server.js.
    workers: Number(process.env.PW_WORKERS || 4),
    /*
     * The HTML reporter is what the workflow's "Upload report" step uploads,
     * and without it in this list nothing was ever written: every failing run
     * logged "No files were found with the provided path: playwright-report/"
     * and uploaded an empty artifact. The one time a trace would have settled
     * a question -- a test that fails only on the runners -- there was nothing
     * to download. `open: 'never'` keeps it from trying to launch a browser on
     * a machine with no display.
     */
    // The JSON reporter writes to PLAYWRIGHT_JSON_OUTPUT_NAME, which the e2e job
    // sets per shard; without it the report goes to stdout, so it is only
    // listed when the workflow has said where it belongs.
    reporter: isCI
        ? [['github'], ['line'], ['html', { open: 'never' }],
            ...(process.env.PLAYWRIGHT_JSON_OUTPUT_NAME ? [['json']] : [])]
        : 'line',
    globalSetup: require.resolve('./tests/playwright-global-setup.js'),
    globalTeardown: require.resolve('./tests/playwright-global-teardown.js'),
    use: {
        baseURL,
        headless: true,
        trace: 'on-first-retry',
        /*
         * Wide enough that the header shows its destinations.
         *
         * The header folds them behind an overflow control below about 1500px,
         * and Playwright's default is 1280x720 -- so `#page-nav-inbox-btn` and
         * the health link are in the DOM and 0x0, and every click on them waits
         * the full thirty seconds before failing. One CI shard spent 27 minutes
         * on 114 of those timeouts across two dozen spec files, which also made
         * the health and inbox families look inherently slow when they were
         * merely waiting.
         *
         * A spec that means to test a narrow window still calls
         * setViewportSize() itself, which wins over this.
         */
        viewport: { width: 1500, height: 950 },
    },
    webServer: (skipServer || Number(process.env.PW_WORKERS || 4) > 1)
        ? undefined
        : {
            command: 'go run .',
            url: `${baseURL.replace(/\/$/, '')}/api/pages`,
            reuseExistingServer,
            timeout: 120_000,
            stdout: 'pipe',
            stderr: 'pipe',
            env: {
                ...process.env,
                ...E2E_WEB_SERVER_ENV,
                PORT: e2ePort,
            },
        },
});
