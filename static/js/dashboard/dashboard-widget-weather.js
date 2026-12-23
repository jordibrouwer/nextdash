/**
 * The weather widget: current conditions beside a forecast.
 *
 * Reuses the location/source/unit already set for the header's own weather
 * line (WeatherSource, WeatherLocation, WeatherUnit) rather than asking for
 * a second location -- one place to point at where the reader lives.
 *
 * Up to two more places (WeatherMorePlaces, "Amsterdam; Berlin") add a row of
 * buttons to switch between them; the header keeps showing the first. Which
 * button is pressed is this browser's, per widget: a view choice, not data.
 * Without more places the widget is what it always was.
 */
(function () {
    'use strict';

    function label(dash, key, fallback) {
        const value = dash?.language?.t?.(key);
        return value && value !== key ? value : fallback;
    }

    function say(body, className, text) {
        body.replaceChildren();
        const line = document.createElement('p');
        line.className = className;
        line.textContent = text;
        body.appendChild(line);
    }

    function localeOf(dash) {
        return dash?.settings?.language || document.documentElement.getAttribute('data-lang') || 'en';
    }

    /**
     * Today at the place, in the forecast's YYYY-MM-DD: the forecast names its
     * days by the place's own clock. The reader's clock when the place's is not
     * known (a forecast cached before it was kept).
     */
    function localDate(utcOffset, now = new Date()) {
        if (typeof utcOffset === 'number' && Number.isFinite(utcOffset)) {
            return new Date(now.getTime() + utcOffset * 1000).toISOString().slice(0, 10);
        }
        return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    }

    // "Today" goes by the date, not the first row: a forecast cached before
    // midnight starts with yesterday.
    function dayLabel(dash, dateStr, today) {
        if (dateStr === today) return label(dash, 'dashboard.widgetWeatherToday', 'Today');
        try {
            const date = new Date(`${dateStr}T00:00:00`);
            return new Intl.DateTimeFormat(localeOf(dash), { weekday: 'short' }).format(date);
        } catch (error) {
            return dateStr;
        }
    }

    /**
     * The hours from now on, on the clock of the place: a forecast kept from
     * earlier still starts at the hour it was fetched. Each covers three hours.
     */
    function hoursFrom(hours, utcOffset, now = Date.now()) {
        const known = typeof utcOffset === 'number' && Number.isFinite(utcOffset);
        const from = known ? now + utcOffset * 1000 : now;
        return hours.filter((hour) => {
            const at = Date.parse(known ? `${hour.time}Z` : hour.time);
            return Number.isNaN(at) || at + 3 * 3600 * 1000 > from;
        });
    }

    function hourLabel(dash, timeStr) {
        try {
            return new Intl.DateTimeFormat(localeOf(dash), { hour: 'numeric' }).format(new Date(timeStr));
        } catch (error) {
            return timeStr;
        }
    }

    function weatherIcon(dash, code) {
        const span = document.createElement('span');
        span.className = 'dashboard-widget-weather-icon';
        span.setAttribute('aria-hidden', 'true');
        span.innerHTML = dash?.dateWeather?.getWeatherIconMarkup?.(code) || '';
        return span;
    }

    const MAX_PLACES = 3;
    /** How long the last forecast stands in for one that could not be read. */
    const HELD_MS = 6 * 60 * 60 * 1000;

    /** The places to switch between: the header's own first, then the extras. */
    function placesOf(dash, settings) {
        const first = settings.weatherSource === 'browser'
            ? { label: label(dash, 'dashboard.widgetWeatherHere', 'Here'), settings }
            : { label: String(settings.weatherLocation || '').trim(), settings };
        const extra = String(settings.weatherMorePlaces || '')
            .split(';')
            .map((p) => p.trim())
            .filter(Boolean)
            .filter((p, i, all) => all.findIndex((q) => q.toLowerCase() === p.toLowerCase()) === i)
            .filter((p) => p.toLowerCase() !== first.label.toLowerCase())
            .slice(0, MAX_PLACES - 1)
            .map((p) => ({ label: p, settings: { ...settings, weatherSource: 'manual', weatherLocation: p } }));
        return first.label ? [first, ...extra] : extra;
    }

    function placeKey(widget) {
        return `nextdash:weather-place:${widget?.id || 'default'}`;
    }

    function chosenPlace(widget, count) {
        try {
            const n = Number(localStorage.getItem(placeKey(widget)));
            return Number.isInteger(n) && n >= 0 && n < count ? n : 0;
        } catch (error) {
            return 0;
        }
    }

    function choosePlace(widget, index) {
        try { localStorage.setItem(placeKey(widget), String(index)); } catch (error) { /* private window */ }
    }

    /** Short button text: "Paris, TX" reads as "Paris". */
    function shortPlace(name) {
        return String(name || '').split(',')[0].trim() || name;
    }

    function placeButtons(body, widget, dash, places, current) {
        const row = document.createElement('div');
        row.className = 'dashboard-widget-weather-places';
        row.setAttribute('role', 'group');
        row.setAttribute('aria-label', label(dash, 'dashboard.widgetWeatherPlaces', 'Places'));
        places.forEach((place, i) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'dashboard-widget-weather-place';
            btn.dataset.weatherPlace = String(i);
            btn.setAttribute('aria-pressed', i === current ? 'true' : 'false');
            btn.title = place.label;
            btn.textContent = shortPlace(place.label);
            btn.addEventListener('click', (event) => {
                event.stopPropagation();
                if (i === current) return;
                choosePlace(widget, i);
                void render(body, widget, dash);
            });
            row.appendChild(btn);
        });
        return row;
    }

    function forecastRangeOf(widget) {
        const mode = widget?.config?.forecastRange;
        return ['3day', '5day', '24h'].includes(mode) ? mode : '3day';
    }

    async function render(body, widget, dash) {
        const all = dash?.settings || {};
        const places = placesOf(dash, all);
        const placeIndex = places.length > 1 ? chosenPlace(widget, places.length) : 0;
        const settings = places[placeIndex]?.settings || all;
        const buttons = () => (places.length > 1 ? placeButtons(body, widget, dash, places, placeIndex) : null);
        if (!dash?.weatherService) {
            say(body, 'dashboard-widget-empty', label(dash, 'dashboard.widgetWeatherUnavailable', 'Weather unavailable'));
            return;
        }
        if (settings.weatherSource !== 'browser' && !String(settings.weatherLocation || '').trim()) {
            say(body, 'dashboard-widget-empty', dash.dateWeather?.getWeatherErrorMessage?.('manual_location_missing')
                || label(dash, 'dashboard.widgetWeatherSetLocation', 'Set a weather location in Config'));
            return;
        }

        say(body, 'dashboard-widget-waiting', label(dash, 'dashboard.widgetWeatherWaiting', 'Checking…'));

        let result = null;
        let heldAt = 0;
        try {
            // The tile's beat equals the forecast cache's age limit, and the
            // cache was written a moment after the timer started, so every
            // other beat got the cached answer: hourly instead of half-hourly.
            // A beat (the last fetch a minute or more ago) asks afresh; a
            // redraw in between keeps using the cache.
            const lastAt = Number(dash._weatherTileFetchedAt) || 0;
            const isBeat = lastAt > 0 && Date.now() - lastAt >= 60_000;
            result = await dash.weatherService.fetchForecast(settings, forecastRangeOf(widget), { useCache: !isBeat });
            dash._weatherTileFetchedAt = Date.now();
        } catch (error) {
            result = null;
        }
        // One failed refresh does not make the last forecast wrong: it stays,
        // with its time, for a few hours.
        if (!result && dash.weatherService.lastFetchError !== 'offline_mode') {
            const held = dash.weatherService.getCachedForecast?.(settings, forecastRangeOf(widget));
            if (held && Date.now() - Number(held.timestamp) < HELD_MS) {
                result = held.data;
                heldAt = Number(held.timestamp);
            }
        }
        if (!result) {
            say(body, 'dashboard-widget-empty',
                dash.dateWeather?.getWeatherErrorMessage?.(dash.weatherService.lastFetchError)
                || label(dash, 'dashboard.widgetWeatherUnavailable', 'Weather unavailable'));
            // A place that cannot be found must not trap the tile on it.
            const row = buttons();
            if (row) body.prepend(row);
            return;
        }

        const utils = window.DashboardWidgetUtils;
        const wrap = utils?.panel ? utils.panel(body) : (body.replaceChildren(), body);

        const row = buttons();
        if (row) wrap.appendChild(row);

        const grid = document.createElement('div');
        grid.className = 'dashboard-widget-weather';

        const current = document.createElement('div');
        current.className = 'dashboard-widget-weather-current';
        current.appendChild(weatherIcon(dash, result.current.weatherCode));
        const temp = document.createElement('span');
        temp.className = 'dashboard-widget-weather-temp';
        temp.textContent = `${Math.round(result.current.temperature)}°${result.current.unitSymbol}`;
        current.appendChild(temp);
        const condition = document.createElement('span');
        condition.className = 'dashboard-widget-weather-condition';
        condition.textContent = dash.dateWeather?.getWeatherConditionLabel?.(result.current.weatherCode) || '';
        current.appendChild(condition);
        if (result.locationName) {
            const location = document.createElement('span');
            location.className = 'dashboard-widget-weather-location';
            location.textContent = result.locationName;
            current.appendChild(location);
        }

        const forecast = document.createElement('div');
        forecast.className = 'dashboard-widget-weather-forecast';

        if (Array.isArray(result.days)) {
            const today = localDate(result.utcOffset);
            // A day already past is left out rather than shown as today.
            result.days.filter((day) => !day?.date || day.date >= today).forEach((day) => {
                const row = document.createElement('div');
                row.className = 'dashboard-widget-weather-row';
                const dayText = document.createElement('span');
                dayText.className = 'dashboard-widget-weather-row-label';
                dayText.textContent = dayLabel(dash, day.date, today);
                const range = document.createElement('span');
                range.className = 'dashboard-widget-weather-row-range';
                range.textContent = `${Math.round(day.tempMax)}° / ${Math.round(day.tempMin)}°`;
                row.append(dayText, weatherIcon(dash, day.weatherCode), range);
                forecast.appendChild(row);
            });
        } else if (Array.isArray(result.hours)) {
            hoursFrom(result.hours, result.utcOffset).forEach((hour) => {
                const row = document.createElement('div');
                row.className = 'dashboard-widget-weather-row';
                const hourText = document.createElement('span');
                hourText.className = 'dashboard-widget-weather-row-label';
                hourText.textContent = hourLabel(dash, hour.time);
                const value = document.createElement('span');
                value.className = 'dashboard-widget-weather-row-range';
                value.textContent = `${Math.round(hour.temperature)}°`;
                row.append(hourText, weatherIcon(dash, hour.weatherCode), value);
                forecast.appendChild(row);
            });
        }

        grid.append(current, forecast);
        wrap.appendChild(grid);

        /*
         * What the sky is doing beyond its temperature, for a tile drawn wide.
         *
         * A number and an icon answer "how warm is it"; these answer what
         * anyone actually asks next -- whether to take a coat, whether the
         * wind will make it feel colder than it reads, and whether it is going
         * to rain. They arrive in the same request as the forecast, and a
         * reading that was not there is left out rather than printed as nought.
         */
        const extras = [];
        const value = (n, suffix) => `${Math.round(n)}${suffix}`;
        if (Number.isFinite(result.current.apparentTemperature)) {
            extras.push({
                value: value(result.current.apparentTemperature, `°${result.current.unitSymbol}`),
                label: label(dash, 'dashboard.widgetWeatherFeelsLike', 'feels like'),
            });
        }
        if (Number.isFinite(result.current.windSpeed)) {
            extras.push({
                value: value(result.current.windSpeed, ''),
                label: result.current.windUnit || 'km/h',
            });
        }
        if (Number.isFinite(result.current.humidity)) {
            extras.push({
                value: value(result.current.humidity, '%'),
                label: label(dash, 'dashboard.widgetWeatherHumidity', 'humidity'),
            });
        }
        if (Number.isFinite(result.current.precipitationChance)) {
            extras.push({
                value: value(result.current.precipitationChance, '%'),
                label: label(dash, 'dashboard.widgetWeatherRainChance', 'chance of rain'),
            });
        }
        if (extras.length && utils?.statGrid) {
            const stats = utils.statGrid(extras);
            stats.classList.add('dashboard-widget-wide-only');
            wrap.appendChild(stats);
        }
        const age = heldAt ? utils?.asOf?.(dash, heldAt, { intervalMs: 1 }) : null;
        if (age) wrap.appendChild(age);
    }

    window.DashboardWidgets = window.DashboardWidgets || {};
    window.DashboardWidgets.weather = render;
})();
