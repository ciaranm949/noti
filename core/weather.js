// The Weather row: the temperature and today's forecast for a place the
// person picks, from Open-Meteo (free, no key). Only the place's
// coordinates are sent. Pure parsing, so both widgets share it; each
// fetches the data its own way.

export const WEATHER_DEFAULTS = {enabled: true, place: '', latitude: null, longitude: null, units: 'celsius'};
export const WEATHER_POLL_SECONDS = 900;
// A chance of rain at or above this percent today puts a badge on the row.
export const WEATHER_RAIN_ALERT = 70;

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

// Codes that always put a badge on the row: thunderstorms, heavy snow and
// freezing rain.
const SEVERE_CODES = [66, 67, 75, 86, 95, 96, 99];

export function weatherWords(code) {
    const found = CODES.find(entry => entry[0].includes(code));
    return found ? {summary: found[1], icon: found[2]} : {summary: 'Unknown', icon: 'weather'};
}

export function weatherIsSevere(code) {
    return SEVERE_CODES.includes(code);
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
        'current=temperature_2m,weather_code,is_day',
        'daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code',
        'timezone=auto', 'forecast_days=2',
    ];
    if (config.units === 'fahrenheit')
        params.push('temperature_unit=fahrenheit');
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
    const todayCode = Number.isFinite(daily.weather_code?.[0]) ? daily.weather_code[0] : code;
    const rain = whole(daily.precipitation_probability_max?.[0]);
    const words = weatherWords(code);
    const severe = weatherIsSevere(code) || weatherIsSevere(todayCode);
    return {
        temp: whole(current.temperature_2m), code, isDay: current.is_day !== 0,
        high: whole(daily.temperature_2m_max?.[0]), low: whole(daily.temperature_2m_min?.[0]), rain,
        summary: words.summary, icon: words.icon, severe,
        attention: severe || (rain ?? 0) >= WEATHER_RAIN_ALERT,
    };
}

// The row's text, such as "12° Partly cloudy".
export function weatherText(weather) {
    return `${weather.temp}° ${weather.summary}`;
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
