'use client';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import type { AppState } from '@/lib/types';
import { resolveTimeline, type TimelineKind } from '@/lib/scheduling';
import { calendarDayItems, calendarLanes } from '@/lib/issuer-calendar';
import { fmt, names } from './shared';

type Props = {
  data: AppState;
  conferenceId: string;
  issuerId: string;
  dates: string[];
  onOpenMeeting: (id: string) => void;
};

/** Conference-local days share one vertical time scale; meeting cards open the existing detail view. */
export function IssuerCalendar({ data, conferenceId, issuerId, dates, onOpenMeeting }: Props) {
  const c = data.conferences.find(x => x.id === conferenceId)!;
  const n = names(data);
  const av = data.availability.filter(a => a.conferenceId === conferenceId && a.issuerId === issuerId);
  const meetings = data.meetings.filter(m => m.conferenceId === conferenceId && m.issuerId === issuerId && m.status !== 'Cancelled');
  const slots = data.slots.find(s => s.conferenceId === conferenceId && s.issuerId === issuerId)?.slots || [];
  const days = dates.map(date => {
    const windows = calendarDayItems(av, date, c.timezone);
    const booked = calendarDayItems(meetings, date, c.timezone);
    const segments = resolveTimeline([
      ...windows.map(a => ({ start: a.start, end: a.end, kind: (a.kind === 'Available' ? 'available' : a.kind === 'Hold' ? 'hold' : 'blocked') as TimelineKind })),
      ...booked.map(m => ({ start: m.start, end: m.end, kind: 'meeting' as const, ref: m.id })),
    ]);
    return { date, windows, booked: calendarLanes(booked), segments };
  });
  const minute = (iso: string | Date, date: string) => {
    if (fmt(new Date(iso).toISOString(), c.timezone, 'yyyy-MM-dd') > date) return 1440;
    return Number(fmt(new Date(iso).toISOString(), c.timezone, 'H')) * 60 + Number(fmt(new Date(iso).toISOString(), c.timezone, 'm'));
  };
  const all = days.flatMap(d => [...d.windows, ...d.booked].map(x => ({ ...x, date: d.date })));
  const from = Math.min(8 * 60, ...all.map(x => Math.floor(minute(x.start, x.date) / 60) * 60));
  const to = Math.max(18 * 60, ...all.map(x => Math.ceil(minute(x.end, x.date) / 60) * 60));
  const hourHeight = 80;
  const height = (to - from) / 60 * hourHeight;
  const hours = Array.from({ length: (to - from) / 60 }, (_, i) => from + i * 60);
  const position = (start: string | Date, end: string | Date, date: string) => ({ top: (minute(start, date) - from) / 60 * hourHeight, height: Math.max(2, (minute(end, date) - minute(start, date)) / 60 * hourHeight - 2) });
  const today = fmt(data.now, c.timezone, 'yyyy-MM-dd');
  const nowMinute = minute(data.now, today);
  const time = (start: string | Date, end: string | Date) => `${fmt(new Date(start).toISOString(), c.timezone, 'h:mm')}–${fmt(new Date(end).toISOString(), c.timezone, 'h:mm a')}`;
  return <div className="issuer-cal" aria-label="Issuer availability calendar">
    <div className="issuer-cal-scroll" tabIndex={0} role="region" aria-label="Conference calendar, scroll for more times and days">
      <div className="issuer-cal-grid" style={{ gridTemplateColumns: `72px repeat(${dates.length}, minmax(220px, 1fr))`, minWidth: 72 + dates.length * 220 }}>
        <div className="issuer-cal-corner"><span>{formatInTimeZone(fromZonedTime(`${dates[0]}T12:00:00`, c.timezone), c.timezone, 'zzz')}</span></div>
        {days.map(d => <div className={`issuer-cal-date ${d.date === today ? 'is-today' : ''}`} key={d.date}>
          <span>{fmt(`${d.date}T12:00:00Z`, 'UTC', 'EEE')}</span><strong>{fmt(`${d.date}T12:00:00Z`, 'UTC', 'd')}</strong>
          <small>{slots.filter(s => fmt(s.start, c.timezone, 'yyyy-MM-dd') === d.date).length} open slots</small>
        </div>)}
        <div className="issuer-cal-hours" style={{ height }} aria-hidden="true">{hours.map(h => <span key={h} style={{ top: (h - from) / 60 * hourHeight }}>{h === 0 ? '12 AM' : h < 720 ? `${h / 60} AM` : h === 720 ? '12 PM' : `${h / 60 - 12} PM`}</span>)}</div>
        {days.map(d => <div className="issuer-cal-day" key={d.date} style={{ height }} aria-label={fmt(`${d.date}T12:00:00Z`, 'UTC', 'EEEE, MMMM d')}>
          {!d.windows.length && !d.booked.length && <div className="issuer-cal-empty">No availability recorded</div>}
          {d.segments.filter(s => s.kind !== 'meeting').map((s, i) => <div key={i} className={`issuer-cal-window ${s.kind}`} style={position(s.start, s.end, d.date)} title={`${s.kind === 'available' ? 'Available' : s.kind === 'hold' ? 'On hold' : 'Blocked'} · ${time(s.start, s.end)}`}>
            <span>{s.kind === 'available' ? 'Available' : s.kind === 'hold' ? 'On hold' : 'Blocked'}</span>
            {minute(s.end, d.date) - minute(s.start, d.date) >= 60 && <small>{time(s.start, s.end)}</small>}
          </div>)}
          {d.booked.map(m => {
            const assignment = data.cubeAssignments.find(a => a.meetingId === m.id);
            const room = data.meetingCubes.find(r => r.id === assignment?.cubeId)?.name || m.location || 'Room to follow';
            const label = `${n.investor(m.investorId)} · ${time(m.start, m.end)} · ${room}${m.status === 'Tentative' ? ' · Tentative' : ''}`;
            return <button type="button" key={m.id} className={`issuer-cal-meeting ${m.status === 'Tentative' ? 'tentative' : ''}`} style={{ ...position(m.start, m.end, d.date), left: `calc(${m.lane / m.lanes * 100}% + 5px)`, width: `calc(${100 / m.lanes}% - 10px)` }} onClick={() => onOpenMeeting(m.id)} title={label} aria-label={`Open meeting: ${label}`}>
              <strong>{n.investor(m.investorId)}{m.status === 'Tentative' ? ' · Tentative' : ''}</strong>
              <span>{time(m.start, m.end)}</span>
              {minute(m.end, d.date) - minute(m.start, d.date) >= 45 && <small>{room}</small>}
            </button>;
          })}
          {d.date === today && nowMinute >= from && nowMinute < to && <div className="issuer-cal-now" style={{ top: (nowMinute - from) / 60 * hourHeight }} aria-label="Current time" />}
        </div>)}
      </div>
    </div>
  </div>;
}
