import assert from 'node:assert/strict';
import test from 'node:test';

import {
    WEATHER_DEFAULTS, geocodeUrl, parseGeocode, parseWeather, placeLabel, weatherDetail, weatherDetailIndex, weatherDetails, weatherPageUrl,
    weatherRotateSeconds, weatherText, weatherUrl, weatherWords,
} from '../weather.js';

const reply = (code, rain, dailyCode = code) => ({
    current: {temperature_2m: 11.6, apparent_temperature: 9.4, wind_speed_10m: 17.8, weather_code: code, is_day: 1},
    daily: {temperature_2m_max: [15.2], temperature_2m_min: [7.8], precipitation_probability_max: [rain], weather_code: [dailyCode]},
});

test('the forecast url holds only the coordinates and the units', () => {
    assert.equal(weatherUrl(WEATHER_DEFAULTS), '');
    const url = weatherUrl({...WEATHER_DEFAULTS, place: 'London', latitude: 51.5, longitude: -0.12});
    assert.ok(url.startsWith('https://api.open-meteo.com/v1/forecast?latitude=51.5&longitude=-0.12&current='));
    assert.ok(url.includes('forecast_days=2') && url.includes('timezone=auto'));
    assert.ok(!url.includes('fahrenheit') && !url.includes('London'));
    assert.ok(weatherUrl({place: 'Austin', latitude: 30, longitude: -97, units: 'fahrenheit'}).includes('temperature_unit=fahrenheit'));
});

test('the search url is encoded', () => {
    assert.equal(geocodeUrl(' New York '), 'https://geocoding-api.open-meteo.com/v1/search?name=New%20York&count=5&language=en&format=json');
});

test('a forecast becomes a row', () => {
    const w = parseWeather(reply(2, 40));
    assert.deepEqual([w.temp, w.high, w.low, w.rain, w.summary, w.icon, w.isDay], [12, 15, 8, 40, 'Partly cloudy', 'weather-cloudy', true]);
    assert.deepEqual([w.feels, w.wind], [9, 18]);
    assert.equal(weatherText(w), '12° Partly cloudy');
    assert.equal(weatherDetail(w), 'High 15° · Low 8° · Rain 40%');
});

test('weather never raises attention or a badge', () => {
    for (const code of [0, 63, 95, 96, 99, 75, 86, 66, 67]) {
        const w = parseWeather(reply(code, 90));
        assert.equal(w.attention, undefined, `code ${code}`);
        assert.equal(w.severe, undefined, `code ${code}`);
    }
});

test('the row text follows the options', () => {
    const w = parseWeather(reply(2, 40));
    const config = {...WEATHER_DEFAULTS, place: 'London, England, United Kingdom'};
    assert.equal(weatherText(w, config), '12° Partly cloudy');
    assert.equal(weatherText(w, {...config, showCondition: false}), '12°');
    assert.equal(weatherText(w, {...config, showTemp: false}), 'Partly cloudy');
    assert.equal(weatherText(w, {...config, showPlace: true}), '12° Partly cloudy · London');
    assert.equal(weatherText(w, {...config, showTemp: false, showCondition: false, showPlace: true}), 'London');
    assert.equal(weatherText(w, {...config, showTemp: false, showCondition: false}), '12°');
});

test('the details are built from the options and the reading', () => {
    const w = parseWeather(reply(2, 40));
    assert.deepEqual(weatherDetails(WEATHER_DEFAULTS, w), [
        {icon: 'weather-rain-chance', text: '40%'}, {icon: 'weather-high', text: '15°'}, {icon: 'weather-low', text: '8°'},
    ]);
    const all = {...WEATHER_DEFAULTS, detailFeels: true, detailWind: true};
    assert.deepEqual(weatherDetails(all, w).slice(3), [{icon: 'weather-feels', text: '9°'}, {icon: 'weather-wind', text: '18 km/h'}]);
    assert.equal(weatherDetails({...all, units: 'fahrenheit'}, w)[4].text, '18 mph');
    assert.deepEqual(weatherDetails({...WEATHER_DEFAULTS, detailRain: false, detailLow: false}, w), [{icon: 'weather-high', text: '15°'}]);
    const none = {...WEATHER_DEFAULTS, detailRain: false, detailHigh: false, detailLow: false};
    assert.deepEqual(weatherDetails(none, w), []);
    // A reading without a value leaves that detail out.
    const sparse = parseWeather({current: {temperature_2m: 3, weather_code: 0}});
    assert.deepEqual(weatherDetails(all, sparse), []);
});

test('the rotation picks a detail from the clock', () => {
    assert.equal(weatherRotateSeconds(WEATHER_DEFAULTS), 5);
    assert.equal(weatherRotateSeconds({rotateSeconds: 0}), 0);
    assert.equal(weatherRotateSeconds({rotateSeconds: 7}), 5);
    assert.equal(weatherDetailIndex(3, 5, 0), 0);
    assert.equal(weatherDetailIndex(3, 5, 5000), 1);
    assert.equal(weatherDetailIndex(3, 5, 14999), 2);
    assert.equal(weatherDetailIndex(3, 5, 15000), 0);
    assert.equal(weatherDetailIndex(3, 0, 99999), 0);
    assert.equal(weatherDetailIndex(1, 5, 99999), 0);
    assert.equal(weatherDetailIndex(0, 5, 99999), 0);
});

test('missing or odd data is handled', () => {
    assert.equal(parseWeather(null), null);
    assert.equal(parseWeather({current: {}}), null);
    const w = parseWeather({current: {temperature_2m: -3, weather_code: 999, is_day: 0}});
    assert.deepEqual([w.temp, w.summary, w.high, w.rain, w.isDay, w.feels], [-3, 'Unknown', null, null, false, null]);
    assert.equal(weatherDetail(w), '');
    assert.equal(weatherWords(45).summary, 'Fog');
});

test('places are parsed and labelled', () => {
    const matches = parseGeocode({results: [
        {name: 'London', admin1: 'England', country: 'United Kingdom', latitude: 51.50853, longitude: -0.12574, id: 1},
        {name: 'London', admin1: 'Ontario', country: 'Canada', latitude: 42.98, longitude: -81.23},
        {name: 'Bad'},
    ]});
    assert.equal(matches.length, 2);
    assert.deepEqual(matches[0], {name: 'London', admin1: 'England', country: 'United Kingdom', latitude: 51.50853, longitude: -0.12574});
    assert.equal(placeLabel(matches[1]), 'London, Ontario, Canada');
    assert.deepEqual(parseGeocode({}), []);
});

test('the forecast page is a plain https link', () => {
    assert.equal(weatherPageUrl('London, England'), 'https://www.google.com/search?q=weather%20London%2C%20England');
});
