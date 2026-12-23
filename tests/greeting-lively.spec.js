// @ts-check
const { test, expect } = require('./fixtures');
const { markWhatsNewSeen, dismissOnboardingIfPresent, dismissBlockingOverlays, WRITE_TOKEN } = require('./e2e-helpers');

/**
 * The lively greeting, through the way a person turns it on: Config →
 * Appearance → Date & time. The clock is installed before the page loads, so
 * the dashboard reads the moment we choose.
 */
async function openAt(context, when) {
    const page = await context.newPage();
    await page.setViewportSize({ width: 1500, height: 900 });
    await markWhatsNewSeen(page);
    await page.clock.install({ time: when });
    await page.goto('/');
    await page.waitForSelector('.bookmark-link', { timeout: 20_000 });
    await dismissOnboardingIfPresent(page);
    await dismissBlockingOverlays(page);
    return page;
}

async function configure(page, { mode, birthday, name }) {
    await page.evaluate(() => { location.hash = '#config/appearance/datetime'; });
    const modeField = page.locator('[data-behavior-field="greetingMode"]');
    await expect(modeField).toBeVisible({ timeout: 10_000 });
    const nameField = page.locator('[data-behavior-field="greetingName"]');
    await nameField.fill(name);
    await nameField.blur();
    await modeField.selectOption(mode);
    const birthdayField = page.locator('[data-behavior-field="greetingBirthday"]');
    await birthdayField.fill(birthday);
    await birthdayField.blur();
    await expect.poll(() => page.evaluate(() => {
        const s = window.dashboardInstance.settings;
        return [s.greetingMode, s.greetingBirthday, s.greetingName].join('|');
    })).toBe([mode, birthday, name].join('|'));
    await page.evaluate(() => { location.hash = '#1'; });
}

// Both UI tests write the same settings, so they take turns.
test.describe.configure({ mode: 'serial' });

const greeting = (page) => page.locator('.date-greeting');

test('lively: the birthday wins over Friday evening, and a plain Friday evening has its own line', async ({ context }) => {
    // Friday 6 November 2026, 17:00. The birthday is set in Config, not written to the settings.
    const first = await openAt(context, new Date(2026, 10, 6, 17, 0));
    await configure(first, { mode: 'lively', birthday: '11-06', name: 'Sam' });
    await expect(greeting(first)).toHaveText('Happy birthday, Sam!');
    await first.reload();
    await expect(greeting(first)).toHaveText('Happy birthday, Sam!');

    // The next Friday, same hour: no birthday, so the Friday line carries the name.
    const next = await openAt(context, new Date(2026, 10, 13, 17, 0));
    await expect(greeting(next)).toHaveText('Have a good Friday evening, Sam');
});

test('classic keeps the old text whatever the day', async ({ context }) => {
    const page = await openAt(context, new Date(2026, 10, 6, 17, 0));
    await configure(page, { mode: 'classic', birthday: '11-06', name: 'Sam' });
    await expect(greeting(page)).toHaveText('Good afternoon, Sam');
});

test('pickGreeting follows its rule order', async ({ page }) => {
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForSelector('.bookmark-link', { timeout: 20_000 });
    const pick = (y, m, d, h, ctx) => page.evaluate(([yy, mm, dd, hh, c]) =>
        window.NextDashGreeting.pickGreeting(new Date(yy, mm, dd, hh, 0), c), [y, m, d, h, ctx || {}]);

    // Anniversary (a Monday morning in 2026 that is also 3 years since install) beats the weekday line.
    const installed = new Date(2023, 5, 15, 9, 0).getTime();
    expect(await pick(2026, 5, 15, 9, { firstRunAt: installed })).toBe('3 years of nextDash today');
    expect(await pick(2024, 5, 15, 9, { firstRunAt: installed })).toBe('1 year of nextDash today');
    expect(await pick(2023, 5, 15, 9, { firstRunAt: installed })).not.toContain('nextDash today');
    // Birthday beats the anniversary.
    expect(await pick(2026, 5, 15, 9, { firstRunAt: installed, birthday: '06-15' })).toBe('Happy birthday!');
    // Christmas beats a Friday evening (25 Dec 2026 is a Friday), and New Year's Day is covered.
    expect(await pick(2026, 11, 25, 17, { name: 'Sam' })).toBe('Merry Christmas');
    expect(await pick(2027, 0, 1, 10)).toBe('Happy New Year');
    // First snow beats a Monday morning, but not once another day recorded the first snow.
    expect(await pick(2026, 10, 2, 9, { snowNow: true })).toBe('First snow. Take care');
    expect(await pick(2026, 10, 2, 9, { snowNow: true, snowFirstDay: '2026-11-01' })).toBe('Fresh week ahead');
    expect(await pick(2026, 6, 6, 9, { snowNow: true })).not.toContain('snow');
    // Monday morning, with and without a name; weekend morning.
    expect(await pick(2026, 10, 2, 9)).toBe('Fresh week ahead');
    expect(await pick(2026, 10, 2, 9, { name: 'Sam' })).toBe('Fresh week ahead, Sam');
    expect(await pick(2026, 10, 7, 9)).toBe('Easy weekend morning');
    // Early or late, then the classic greeting.
    expect(await pick(2026, 10, 4, 3)).toBe('Still up?');
    expect(await pick(2026, 10, 4, 5)).toBe('Up early');
    expect(await pick(2026, 10, 4, 23)).toBe('Late one tonight');
    expect(await pick(2026, 10, 4, 14, { name: 'Sam' })).toBe('Good afternoon, Sam');
    // A Monday at 3 in the morning is still the night, not "Fresh week ahead".
    expect(await pick(2026, 10, 2, 3)).toBe('Still up?');
    // Same inputs, same words: no randomness.
    expect(await pick(2026, 10, 4, 14)).toBe(await pick(2026, 10, 4, 14));
});

/**
 * First snow, through the real weather path: the settings say where, the
 * (stubbed) forecast says snow, and the dashboard writes the day it first saw
 * snow this season into localStorage. WMO code 71 is "slight snow fall".
 */
test('first snow: the line shows on the first snowy day of the season and not on a later one', async ({ context }) => {
    // The Open-Meteo hosts are stubbed on the whole context, so both pages see snow.
    await context.route('**/geocoding-api.open-meteo.com/**', (route) => route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ results: [{ latitude: 59.9, longitude: 10.7, name: 'Oslo' }] }),
    }));
    await context.route('**/api.open-meteo.com/**', (route) => route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ current: { temperature_2m: -2, weather_code: 71 } }),
    }));
    const res = await context.request.post('/api/settings', {
        headers: { 'X-NextDash-Token': WRITE_TOKEN },
        data: { greetingMode: 'lively', greetingName: '', greetingBirthday: '', showDate: true, showWeatherWithDate: true, weatherSource: 'manual', weatherLocation: 'Oslo' },
    });
    expect(res.ok()).toBe(true);

    // Monday 2 November 2026, 09:00: without snow this would be "Fresh week ahead".
    const first = await openAt(context, new Date(2026, 10, 2, 9, 0));
    await expect(greeting(first)).toHaveText('First snow. Take care', { timeout: 15_000 });
    // The day is remembered under the season it started in.
    expect(await first.evaluate(() => localStorage.getItem('nextdash:firstSnow:2026'))).toBe('2026-11-02');
    // It is still the first-snow day on a later render the same day.
    await first.reload();
    await expect(greeting(first)).toHaveText('First snow. Take care', { timeout: 15_000 });

    // Thursday 5 November, still snowing: another day, so the ordinary greeting.
    const later = await openAt(context, new Date(2026, 10, 5, 9, 0));
    await expect(later.locator('#date-element')).toContainText('-2', { timeout: 15_000 });
    await expect(greeting(later)).toHaveText('Good morning');
    expect(await later.evaluate(() => localStorage.getItem('nextdash:firstSnow:2026'))).toBe('2026-11-02');
});

test('a 29 February date is kept on the 28th in other years', async ({ page }) => {
    await markWhatsNewSeen(page);
    await page.goto('/');
    await page.waitForSelector('.bookmark-link', { timeout: 20_000 });
    const pick = (y, m, d, ctx) => page.evaluate(([yy, mm, dd, c]) =>
        window.NextDashGreeting.pickGreeting(new Date(yy, mm, dd, 14, 0), c), [y, m, d, ctx]);
    const born = { birthday: '02-29' };
    expect(await pick(2027, 1, 28, born)).toBe('Happy birthday!');
    expect(await pick(2028, 1, 28, born)).not.toBe('Happy birthday!');
    expect(await pick(2028, 1, 29, born)).toBe('Happy birthday!');
    expect(await pick(2027, 2, 1, born)).not.toBe('Happy birthday!');
    const firstRunAt = new Date(2028, 1, 29, 12).getTime();
    expect(await pick(2029, 1, 28, { firstRunAt })).toBe('1 year of nextDash today');
});
