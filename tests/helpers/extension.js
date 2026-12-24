// @ts-check
const fs = require('fs');
const os = require('os');
const path = require('path');
const { expect, chromium } = require('../fixtures');
const { WRITE_TOKEN } = require('../e2e-helpers');

const extensionPath = path.join(__dirname, '..', '..', 'extension');

/**
 * A copy of the extension with the sites granted at install. The real manifest
 * asks for the server's origin from the popup, in a browser prompt that no test
 * can answer.
 */
function grantedExtensionCopy() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nextdash-extension-src-'));
    fs.cpSync(extensionPath, dir, { recursive: true });
    const manifestPath = path.join(dir, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    manifest.host_permissions = manifest.optional_host_permissions;
    delete manifest.optional_host_permissions;
    fs.writeFileSync(manifestPath, JSON.stringify(manifest));
    return dir;
}

/**
 * Load the unpacked extension and point it at this worker's server, the way a
 * user does: the popup's settings tab, server URL and write token.
 */
async function launchConfigured(baseURL, options = {}) {
    const launched = await launchExtension(options);
    const { page } = launched;
    await page.locator('.tab-button[data-tab="settings"]').click();
    await page.locator('#server-url').fill(baseURL);
    await page.locator('#write-token').fill(WRITE_TOKEN);
    await page.locator('#settings-form button[type="submit"]').click();
    await expect(page.locator('.message.success')).toBeVisible({ timeout: 15_000 });
    return launched;
}

/**
 * The unpacked extension in a fresh profile, popup open, nothing set yet.
 * granted false loads it as it ships, with no site allowed. contextOptions go to
 * the browser as they are (a size, a recording).
 * @param {{ granted?: boolean, contextOptions?: object }} [options]
 */
async function launchExtension({ granted = true, contextOptions = {} } = {}) {
    const source = granted ? grantedExtensionCopy() : extensionPath;
    // A fresh profile per launch. The one kept in the repo held the service
    // worker of an earlier run, so the background script under test could be
    // an old copy of background.js.
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nextdash-extension-'));
    const context = await chromium.launchPersistentContext(userDataDir, {
        // Bundled Chromium (CI installs chromium only). Extensions need a headed
        // persistent context — CI runs the suite under xvfb-run.
        headless: false,
        ...contextOptions,
        args: [
            `--disable-extensions-except=${source}`,
            `--load-extension=${source}`,
        ],
    });
    let serviceWorker = context.serviceWorkers()[0];
    if (!serviceWorker) {
        serviceWorker = await context.waitForEvent('serviceworker', { timeout: 15_000 });
    }
    const extensionId = serviceWorker.url().split('/')[2];

    const page = await context.newPage();
    // The worker's own server, taken from the fixture. Guessing
    // localhost:18080 was right while the suite ran one server; with a
    // server per worker the OS hands out the port, so the popup was
    // being pointed at nothing and its page list stayed empty.
    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(page.locator('#save-tab')).toBeVisible();
    const close = async () => {
        await context.close();
        fs.rmSync(userDataDir, { recursive: true, force: true });
        if (granted) fs.rmSync(source, { recursive: true, force: true });
    };
    return { context, serviceWorker, extensionId, page, close };
}

module.exports = { launchExtension, launchConfigured };
