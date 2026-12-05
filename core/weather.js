// The Weather row: the temperature and today's forecast for a place the
// person picks, from Open-Meteo (free, no key). Only the place's
// coordinates are sent. Pure parsing, so both widgets share it; each
// fetches the data its own way.

// What the row's text shows (showTemp, showCondition, showPlace), which
// details rotate beside it (the detail keys), and how often they change.
// A rotateSeconds of 0 shows the first chosen detail and does not rotate.
export const WEATHER_DEFAULTS = {
    enabled: true, place: '', latitude: null, longitude: null, units: 'celsius',
    showTemp: true, showCondition: true, showPlace: false,
    detailRain: true, detailHigh: true, detailLow: true, detailFeels: false, detailWind: false,
    rotateSeconds: 5,
};
export const WEATHER_POLL_SECONDS = 900;
// The rotation intervals the settings offer, in seconds.
export const WEATHER_ROTATE_CHOICES = [3, 5, 10, 0];

const FORECAST = 'https://api.open-meteo.com/v1/forecast';
const GEOCODE = 'https://geocoding-api.open-meteo.com/v1/search';

// What each WMO weather code means in plain words, with the icon for it.
const CODES = [
    [[0], 'Clear', 'weather-clear'],
    [[1], 'Mostly clear', 'weather-clear'],
    [[2], 'Partly cloudy', 'weather-cloudy'],
    [[3], 'Overcast', 'weather-cloudy'],
    [[45, 48], 'Fog', 'weather-fog'],
    [[51, 53, 55], 'Drizzle', 'weather-rain'],
    [[56, 57], 'Freezing drizzle', 'weather-rain'],
    [[61], 'Light rain', 'weather-rain'],
    [[63], 'Rain', 'weather-rain'],
    [[65], 'Heavy rain', 'weather-rain'],
    [[66, 67], 'Freezing rain', 'weather-rain'],
    [[71], 'Light snow', 'weather-snow'],
    [[73], 'Snow', 'weather-snow'],
    [[75], 'Heavy snow', 'weather-snow'],
    [[77], 'Snow grains', 'weather-snow'],
    [[80, 81], 'Showers', 'weather-rain'],
    [[82], 'Heavy showers', 'weather-rain'],
    [[85], 'Snow showers', 'weather-snow'],
    [[86], 'Heavy snow showers', 'weather-snow'],
    [[95], 'Thunderstorm', 'weather-storm'],
    [[96, 99], 'Thunderstorm with hail', 'weather-storm'],
];

export function weatherWords(code) {
    const found = CODES.find(entry => entry[0].includes(code));
    return found ? {summary: found[1], icon: found[2]} : {summary: 'Unknown', icon: 'weather'};
}

// Whether a place is set: a name and coordinates that are on the map.
export function weatherPlaceSet(config) {
    return Boolean(config?.place) && Number.isFinite(config.latitude) && Number.isFinite(config.longitude) &&
        Math.abs(config.latitude) <= 90 && Math.abs(config.longitude) <= 180;
}

// The forecast request for the saved place, or '' when none is set.
export function weatherUrl(config) {
    if (!weatherPlaceSet(config))
        return '';
    const params = [
        `latitude=${config.latitude}`, `longitude=${config.longitude}`,
        'current=temperature_2m,apparent_temperature,wind_speed_10m,weather_code,is_day',
        'daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code',
        'timezone=auto', 'forecast_days=2',
    ];
    if (config.units === 'fahrenheit')
        params.push('temperature_unit=fahrenheit', 'wind_speed_unit=mph');
    return `${FORECAST}?${params.join('&')}`;
}

// The place search request.
export function geocodeUrl(name) {
    return `${GEOCODE}?name=${encodeURIComponent(String(name ?? '').trim())}&count=5&language=en&format=json`;
}

function whole(value) {
    return Number.isFinite(value) ? Math.round(value) : null;
}

// Turns the forecast reply into what the row shows, or null when it has no
// current temperature. Today is the first day of the daily lists.
export function parseWeather(json) {
    const current = json?.current;
    if (!current || !Number.isFinite(current.temperature_2m))
        return null;
    const daily = json.daily ?? {};
    const code = Number.isFinite(current.weather_code) ? current.weather_code : -1;
    const rain = whole(daily.precipitation_probability_max?.[0]);
    const words = weatherWords(code);
    return {
        temp: whole(current.temperature_2m), code, isDay: current.is_day !== 0,
        high: whole(daily.temperature_2m_max?.[0]), low: whole(daily.temperature_2m_min?.[0]), rain,
        feels: whole(current.apparent_temperature), wind: whole(current.wind_speed_10m),
        summary: words.summary, icon: words.icon,
    };
}

// The row's text, such as "12° Partly cloudy" or "12° · London", from the
// parts the config asks for. With none chosen it is the temperature.
export function weatherText(weather, config) {
    const options = {...WEATHER_DEFAULTS, ...config};
    const words = [];
    if (options.showTemp)
        words.push(`${weather.temp}°`);
    if (options.showCondition)
        words.push(weather.summary);
    const place = String(options.place ?? '').split(',')[0].trim();
    const head = words.join(' ');
    if (options.showPlace && place)
        return head ? `${head} · ${place}` : place;
    return head || `${weather.temp}°`;
}

// The details that rotate beside the row's text, as [{icon, text}] in a fixed
// order: chance of rain, high, low, feels like, wind. Only the ones the
// config turns on and the reading has are listed.
export function weatherDetails(config, weather) {
    const options = {...WEATHER_DEFAULTS, ...config};
    const speed = options.units === 'fahrenheit' ? 'mph' : 'km/h';
    const all = [
        [options.detailRain, weather.rain, 'weather-rain-chance', `${weather.rain}%`],
        [options.detailHigh, weather.high, 'weather-high', `${weather.high}°`],
        [options.detailLow, weather.low, 'weather-low', `${weather.low}°`],
        [options.detailFeels, weather.feels, 'weather-feels', `${weather.feels}°`],
        [options.detailWind, weather.wind, 'weather-wind', `${weather.wind} ${speed}`],
    ];
    return all.filter(([on, value]) => on === true && value !== null && value !== undefined).map(([, , icon, text]) => ({icon, text}));
}

// How many seconds each detail stays: one of the choices, else 5. 0 means
// the first detail stays.
export function weatherRotateSeconds(config) {
    const seconds = config?.rotateSeconds;
    return WEATHER_ROTATE_CHOICES.includes(seconds) ? seconds : WEATHER_DEFAULTS.rotateSeconds;
}

// Which of count details shows at a time, so every part of the widget agrees.
export function weatherDetailIndex(count, seconds, nowMs) {
    if (count <= 1 || seconds <= 0)
        return 0;
    return Math.floor(nowMs / (seconds * 1000)) % count;
}

// The second line, such as "High 15° · Low 8° · Rain 40%".
export function weatherDetail(weather) {
    const parts = [];
    if (weather.high !== null)
        parts.push(`High ${weather.high}°`);
    if (weather.low !== null)
        parts.push(`Low ${weather.low}°`);
    if (weather.rain !== null)
        parts.push(`Rain ${weather.rain}%`);
    return parts.join(' · ');
}

// A page with the forecast for a place, for a click on the row.
export function weatherPageUrl(place) {
    return `https://www.google.com/search?q=${encodeURIComponent(`weather ${place}`)}`;
}

// Turns the place search reply into a list of matches.
export function parseGeocode(json) {
    const results = Array.isArray(json?.results) ? json.results : [];
    return results.filter(r => typeof r?.name === 'string' && Number.isFinite(r.latitude) && Number.isFinite(r.longitude)).slice(0, 5).map(r => ({
        name: r.name, admin1: typeof r.admin1 === 'string' ? r.admin1 : '', country: typeof r.country === 'string' ? r.country : '',
        latitude: r.latitude, longitude: r.longitude,
    }));
}

// A match as one line, such as "London, England, United Kingdom".
export function placeLabel(match) {
    return [match.name, match.admin1, match.country].filter(Boolean).join(', ');
}
