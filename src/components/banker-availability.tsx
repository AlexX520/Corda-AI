'use client';
import { useState } from 'react';
import { fromZonedTime } from 'date-fns-tz';
import type { AppState } from '@/lib/types';
import { isResourceAvailable } from '@/lib/allocation';
import { Button } from './ui/button';
import { fmt, names, type Run } from './shared';

type Slot = { start: string; end: string; status: 'Available' | 'Unavailable' | 'Blocked' };
export function BankerAvailability({ data, conferenceId, run }: { data: AppState; conferenceId: string; run: Run }) {
  const c = data.conferences.find(c => c.id === conferenceId)!;
  const local = (value: string) => fmt(value, c.timezone, "yyyy-MM-dd'T'HH:mm");
  const [slots, setSlots] = useState<Slot[]>(() => data.bankerAvailability.filter(w => w.conferenceId === conferenceId && w.bankerId === data.user.id).map(w => ({ start: local(w.start), end: local(w.end), status: w.status as Slot['status'] })));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const days: string[] = [];
  for (let d = new Date(`${c.startDate}T12:00:00Z`); d <= new Date(`${c.endDate}T12:00:00Z`); d = new Date(+d + 86400000)) days.push(d.toISOString().slice(0, 10));
  const update = (next: Slot[]) => { setSlots(next); setDirty(true); };
  const invalid = slots.some(s => !s.start || !s.end || s.start >= s.end || s.start.slice(0, 10) < c.startDate || s.end.slice(0, 10) > c.endDate);
  const windows = invalid ? [] : slots.map(s => ({ ...s, start: fromZonedTime(s.start, c.timezone).toISOString(), end: fromZonedTime(s.end, c.timezone).toISOString() }));
  const assigned = new Set(data.coverageAssignments.filter(a => a.bankerId === data.user.id).map(a => a.meetingId));
  const conflicts = invalid ? [] : data.meetings.filter(m => m.conferenceId === conferenceId && m.status !== 'Cancelled' && (m.bankerIds.includes(data.user.id) || assigned.has(m.id)) && !isResourceAvailable(m, windows));
  const n = names(data);
  return <section className="v5-card banker-availability">
    <div className="v5-section-head"><div><h2>My availability</h2><p className="muted">All times in {c.timezone}. Allocation only uses your available hours; conflicts always take priority.</p></div></div>
    <p className="v5-hint">Add the hours you can attend, then block any conflicts. Days without available hours are unavailable.</p>
    <Button variant="outline" disabled={busy} onClick={() => update([...slots.filter(s => s.status !== 'Available'), ...days.map(day => ({ start: `${day}T09:00`, end: `${day}T17:00`, status: 'Available' as const }))])}>Set available hours to 9–5 every day</Button>
    {days.map(day => <div className="availability-day" key={day}>
      <div className="v5-section-head"><strong>{fmt(`${day}T12:00:00Z`, 'UTC', 'EEE, MMM d')}</strong><div className="availability-actions">
        <Button variant="outline" disabled={busy} onClick={() => update([...slots, { start: `${day}T09:00`, end: `${day}T17:00`, status: 'Available' }])}>+ Available hours</Button>
        <Button variant="outline" disabled={busy} onClick={() => update([...slots, { start: `${day}T12:00`, end: `${day}T13:00`, status: 'Unavailable' }])}>+ Conflict</Button>
        <Button variant="outline" disabled={busy} onClick={() => update([...slots, { start: `${day}T00:00`, end: `${day}T23:59`, status: 'Unavailable' }])}>Block whole day</Button>
      </div></div>
      {!slots.some(s => s.start.slice(0, 10) === day) && <p className="muted">No available hours set.</p>}
      {slots.map((s, index) => s.start.slice(0, 10) === day && <div className="availability-slot" key={index}>
        <strong className={s.status === 'Available' ? 'available-label' : 'warn'}>{s.status === 'Available' ? 'Available' : 'Unavailable / conflict'}</strong>
        <label>From <input type="datetime-local" aria-label={`Start ${day} slot ${index + 1}`} value={s.start} min={`${c.startDate}T00:00`} max={`${c.endDate}T23:59`} disabled={busy} onChange={e => update(slots.map((w, i) => i === index ? { ...w, start: e.target.value || w.start } : w))} /></label>
        <label>To <input type="datetime-local" aria-label={`End ${day} slot ${index + 1}`} value={s.end} min={`${c.startDate}T00:00`} max={`${c.endDate}T23:59`} disabled={busy} onChange={e => update(slots.map((w, i) => i === index ? { ...w, end: e.target.value } : w))} /></label>
        <Button variant="outline" disabled={busy} onClick={() => update(slots.filter((_, i) => i !== index))}>Remove</Button>
      </div>)}
    </div>)}
    {invalid && <p role="alert" className="warn">Choose an end time after the start, within the conference dates.</p>}
    {conflicts.length > 0 && <div className="availability-conflicts"><strong>{conflicts.length} assigned meeting(s) conflict with these hours</strong><ul>{conflicts.map(m => <li key={m.id}>{n.issuer(m.issuerId)} · {fmt(m.start, c.timezone, 'MMM d, h:mm a')}</li>)}</ul><p>Submitting will not remove existing assignments. Ask your coordinator to arrange replacement coverage.</p></div>}
    <div className="availability-actions"><span className="muted" role="status">{dirty ? 'Unsaved changes' : 'Saved availability'} · Submit availability separately from issuer preferences.</span><Button disabled={busy || invalid || !dirty} onClick={async () => { setBusy(true); try { if (await run('saveBankerAvailability', { conferenceId, windows }, 'Availability submitted. Future allocation will use these hours.')) setDirty(false); } finally { setBusy(false); } }}>{busy ? 'Submitting…' : 'Submit availability'}</Button></div>
  </section>;
}
