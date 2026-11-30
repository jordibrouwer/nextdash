// The highlights of v1.35.1: the home bar and the holiday look. See
// tests/whats-new-media.spec.js.
module.exports = {
    shots: [
        {
            slug: 'home-bar',
            kind: 'image',
            alt: 'The header with the home bar left of the clock',
            async setup(page, { openDashboard }) {
                await openDashboard(page);
            },
            // The bar stands outside the header's own box, so it is cropped with it.
            target: (page) => [page.locator('#home-bar-btn'), page.locator('.dashboard-section.section-controls .header-top')],
        },
        {
            slug: 'holiday-look',
            kind: 'image',
            alt: 'A dashboard in Christmas Classic with the holiday card in the bottom left',
            async setup(page) {
                // The state the server's December switch leaves, posted so the picture does not depend on the date.
                const settings = await (await page.request.get('/api/settings')).json();
                const from = settings.theme;
                await page.request.post('/api/settings', {
                    data: { ...settings, theme: 'holiday-christmas-dark', holidayLookDone: true, holidayLook: { pending: true, from, previous: { theme: from } }, onboardingCompleted: true, discoveryCardDone: true },
                });
                // Not openDashboard(): that closes every corner card before a shot, this one too.
                await page.goto('/');
                await page.locator('.holiday-look-card').waitFor({ timeout: 30_000 });
                // Pacing for the capture, not a condition: the card and the widgets finish arriving.
                await page.waitForTimeout(2_500);
            },
        },
    ],
};
