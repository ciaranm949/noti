import assert from 'node:assert/strict';
import test from 'node:test';

import {
    WEATHER_DEFAULTS, geocodeUrl, parseGeocode, parseWeather, placeLabel, weatherDetail, weatherPageUrl, weatherText, weatherUrl, weatherWords,
} from '../weather.js';

const reply = (code, rain, dailyCode = code) => ({
    current: {temperature_2m: 11.6, weather_code: code, is_day: 1},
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
    assert.equal(w.attention, false);
    assert.equal(weatherText(w), '12° Partly cloudy');
    assert.equal(weatherDetail(w), 'High 15° · Low 8° · Rain 40%');
});

test('only severe weather or a likely rain raises attention', () => {
    assert.equal(parseWeather(reply(63, 69)).attention, false);
    assert.equal(parseWeather(reply(63, 70)).attention, true);
    assert.equal(parseWeather(reply(0, 0)).attention, false);
    for (const code of [95, 96, 99, 75, 86, 66, 67])
        assert.equal(parseWeather(reply(code, 0)).attention, true, `code ${code}`);
    assert.equal(parseWeather(reply(3, 0, 95)).attention, true);
    assert.equal(parseWeather(reply(71, 20)).attention, false);
});

test('missing or odd data is handled', () => {
    assert.equal(parseWeather(null), null);
    assert.equal(parseWeather({current: {}}), null);
    const w = parseWeather({current: {temperature_2m: -3, weather_code: 999, is_day: 0}});
    assert.deepEqual([w.temp, w.summary, w.high, w.rain, w.isDay, w.attention], [-3, 'Unknown', null, null, false, false]);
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
