import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarDayItems, calendarLanes } from '../src/lib/issuer-calendar';

test('calendar clips overnight availability into each conference-local day', () => {
  const rows = [{ id: 'overnight', start: '2026-12-17T04:00:00Z', end: '2026-12-17T07:00:00Z' }];
  const first = calendarDayItems(rows, '2026-12-16', 'America/New_York');
  const second = calendarDayItems(rows, '2026-12-17', 'America/New_York');
  assert.equal(first[0].end, '2026-12-17T05:00:00.000Z');
  assert.equal(second[0].start, first[0].end);
  assert.equal(calendarDayItems(rows, '2026-12-18', 'America/New_York').length, 0);
});

test('calendar boundaries follow daylight saving time', () => {
  const rows = [{ start: '2026-03-08T00:00:00Z', end: '2026-03-10T00:00:00Z' }];
  const day = calendarDayItems(rows, '2026-03-08', 'America/New_York')[0];
  assert.equal((+new Date(day.end) - +new Date(day.start)) / 3600000, 23);
});

test('overlapping meetings get separate lanes, adjacent ones regain full width', () => {
  const item = (id: string, start: string, end: string) => ({ id, start: `2026-12-16T${start}:00Z`, end: `2026-12-16T${end}:00Z` });
  const rows = calendarLanes([item('a', '10:00', '11:00'), item('b', '10:30', '11:30'), item('c', '11:00', '11:30'), item('d', '11:30', '12:00')]);
  assert.deepEqual(rows.map(x => [x.id, x.lane, x.lanes]), [['a', 0, 2], ['b', 1, 2], ['c', 0, 2], ['d', 0, 1]]);
});
