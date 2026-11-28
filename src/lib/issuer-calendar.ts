import { fromZonedTime } from 'date-fns-tz';

/** Clip intervals to the selected local day, including overnight windows and DST boundaries. */
export function calendarDayItems<T extends { start: string; end: string }>(items: T[], date: string, zone: string): T[] {
  const next = new Date(`${date}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const from = +fromZonedTime(`${date}T00:00:00`, zone);
  const until = +fromZonedTime(`${next.toISOString().slice(0, 10)}T00:00:00`, zone);
  return items.filter(x => +new Date(x.start) < until && +new Date(x.end) > from).map(x => ({ ...x, start: new Date(Math.max(from, +new Date(x.start))).toISOString(), end: new Date(Math.min(until, +new Date(x.end))).toISOString() }));
}

/** Overlapping meetings remain visible side by side; adjacent meetings reuse the full column. */
export function calendarLanes<T extends { start: string; end: string }>(items: T[]): (T & { lane: number; lanes: number })[] {
  const result: (T & { lane: number; lanes: number })[] = [];
  let group: (T & { lane: number; lanes: number })[] = [], ends: number[] = [], groupEnd = 0;
  const flush = () => { group.forEach(x => { x.lanes = ends.length; }); result.push(...group); group = []; ends = []; };
  for (const item of [...items].sort((a, b) => a.start.localeCompare(b.start))) {
    const start = +new Date(item.start), end = +new Date(item.end);
    if (group.length && start >= groupEnd) flush();
    let lane = ends.findIndex(e => e <= start);
    if (lane < 0) lane = ends.length;
    ends[lane] = end;
    groupEnd = group.length ? Math.max(groupEnd, end) : end;
    group.push({ ...item, lane, lanes: 1 });
  }
  flush();
  return result;
}
