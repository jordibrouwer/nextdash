/*
 * The lively greeting: one line that knows what day it is.
 *
 * pickGreeting(now, ctx) is pure. It reads the clock it is given and the
 * context (name, birthday, install time, weather, what this browser has seen)
 * and returns the text; it touches no DOM and no storage, so the same inputs
 * always give the same line. That is also what keeps the line steady: it has
 * no randomness, and every rule is a function of the date and the hour, so a
 * re-render or the next minute's tick gives the same words until a rule's
 * condition starts or ends (the day-part turns, the day turns, the snow stops).
 *
 * Rules, first match wins: birthday, install anniversary, holidays, first snow
 * of the season, weekday moments, early or late, then the plain time-of-day
 * greeting.
 *
 * The holidays are a fixed list here. The holiday look (theme-holidays.js,
 * holiday_look.go) has no date list to reuse: it is a one-off "December 2026"
 * offer, not a calendar.
 */
(function () {
    'use strict';

    // Fixed-date holidays: [month, day, key, English fallback].
    const HOLIDAYS = [
        [12, 24, 'dashboard.greetingChristmasEve', 'Merry Christmas Eve'],
        [12, 25, 'dashboard.greetingChristmas', 'Merry Christmas'],
        [12, 31, 'dashboard.greetingNewYearsEve', "Happy New Year's Eve"],
        [1, 1, 'dashboard.greetingNewYear', 'Happy New Year'],
    ];

    // Snow is a winter thing: October to April, keyed by the year the season
    // started in, so a January snowfall belongs to the season of the year before.
    function snowSeason(now) {
        const m = now.getMonth();
        if (m >= 9) return String(now.getFullYear());
        if (m <= 3) return String(now.getFullYear() - 1);
        return '';
    }

    function dayKey(now) {
        const p = (n) => String(n).padStart(2, '0');
        return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
    }

    function fill(template, values) {
        let out = template;
        Object.keys(values).forEach((k) => { out = out.replace(`{${k}}`, () => values[k]); });
        return out;
    }

    /** Whether now is that day of the year. 29 February is kept on the 28th in other years. */
    function isYearDay(now, month, date) {
        if (month === 2 && date === 29 && new Date(now.getFullYear(), 1, 29).getMonth() !== 1) date = 28;
        return now.getMonth() + 1 === month && now.getDate() === date;
    }

    function classic(h, t) {
        return h < 6 ? t('dashboard.greetingNight', 'Good night')
            : h < 12 ? t('dashboard.greetingMorning', 'Good morning')
                : h < 18 ? t('dashboard.greetingAfternoon', 'Good afternoon')
                    : t('dashboard.greetingEvening', 'Good evening');
    }

    /**
     * ctx: { t, name, birthday ('MM-DD'), firstRunAt (unix ms), snowNow (bool),
     *        snowFirstDay ('YYYY-MM-DD' this season's first snow day, if seen) }
     */
    function pickGreeting(now, ctx) {
        const c = ctx || {};
        const t = c.t || ((key, fallback) => fallback);
        const name = String(c.name || '').trim();
        const h = now.getHours();
        const month = now.getMonth() + 1;
        const date = now.getDate();
        const dow = now.getDay();
        const [birthMonth, birthDate] = String(c.birthday || '').split('-').map(Number);

        // The name joins the later rules the way formatGreeting joins it.
        const withName = (text) => (name
            ? fill(t('dashboard.greetingWithName', '{greeting}, {name}'), { greeting: text, name })
            : text);

        if (birthMonth && isYearDay(now, birthMonth, birthDate)) {
            return name
                ? fill(t('dashboard.greetingBirthdayName', 'Happy birthday, {name}!'), { name })
                : t('dashboard.greetingBirthday', 'Happy birthday!');
        }

        if (c.firstRunAt > 0) {
            const first = new Date(c.firstRunAt);
            const years = now.getFullYear() - first.getFullYear();
            if (years >= 1 && isYearDay(now, first.getMonth() + 1, first.getDate())) {
                return years === 1
                    ? t('dashboard.greetingAnniversaryOne', '1 year of nextDash today')
                    : fill(t('dashboard.greetingAnniversaryMany', '{n} years of nextDash today'), { n: String(years) });
            }
        }

        for (const [m, d, key, fallback] of HOLIDAYS) {
            if (m === month && d === date) return t(key, fallback);
        }

        // First snow: snowing now, and either nothing is recorded for this
        // season yet or the record is today (so the line stays all day instead
        // of vanishing the moment the caller writes it down).
        if (c.snowNow && snowSeason(now) && (!c.snowFirstDay || c.snowFirstDay === dayKey(now))) {
            return t('dashboard.greetingFirstSnow', 'First snow. Take care');
        }

        if (dow === 5 && h >= 16) return withName(t('dashboard.greetingFridayEvening', 'Have a good Friday evening'));
        if (dow === 5 && h >= 6) return withName(t('dashboard.greetingFriday', 'Happy Friday'));
        if (dow === 1 && h >= 6 && h < 12) return withName(t('dashboard.greetingMonday', 'Fresh week ahead'));
        if ((dow === 0 || dow === 6) && h >= 6 && h < 12) return withName(t('dashboard.greetingWeekend', 'Easy weekend morning'));

        // A question takes the name inside it: "Still up, Sam?", not "Still up?, Sam".
        if (h < 4) {
            return name
                ? fill(t('dashboard.greetingStillUpName', 'Still up, {name}?'), { name })
                : t('dashboard.greetingStillUp', 'Still up?');
        }
        if (h < 6) return withName(t('dashboard.greetingUpEarly', 'Up early'));
        if (h >= 23) return withName(t('dashboard.greetingLate', 'Late one tonight'));

        return withName(classic(h, t));
    }

    window.NextDashGreeting = { pickGreeting, snowSeason, dayKey };
})();
