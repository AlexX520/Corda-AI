'use client';
import { canManageRooms } from '@/lib/roles';
import { Select } from './ui/select-menu';
import { useMemo, useState } from 'react';
import { fromZonedTime } from 'date-fns-tz';
import { Boxes, CalendarClock, CheckCircle2, Lock, Play, SlidersHorizontal, Users } from 'lucide-react';
import type { AppState } from '@/lib/types';
import { Button } from './ui/button';
import { Badge, Empty, Field, fmt, names, type Run } from './shared';
import { Dialog } from './ui/dialog';
import { SyndicateCompare } from './syndicate-compare';
import { PREFERENCE_LIMITS, preferenceLimitError, preferenceUsage } from '@/lib/preference-limits';

type AllocationDiff = {
  changes: { meetingId: string; meeting: string; add: string[]; remove: string[]; room: { from: string; to: string } | null; locked: string[]; keepsLocation: string | null }[];
  valid: number;
  skipped: { meeting: string; reason: string }[];
};

const levels = ['Must Attend', 'High Priority', 'Medium Priority', 'Low Priority', 'No Preference', 'Cannot Attend'];

/**
 * Rooms and coverage. Only the manager runs, approves and edits allocation; every banker (coordinators
 * included) sees the result and sets their preferences. Coordinators can also maintain rooms.
 */
export function ResourceAllocationView({ data, conferenceId, run, canAllocate = false }: { data: AppState; conferenceId: string; run: Run; canAllocate?: boolean }) {
  const [tab, setTab] = useState<'preferences' | 'allocation' | 'cubes' | 'team' | 'syndicate'>('allocation');
  const conference = data.conferences.find((c) => c.id === conferenceId)!;
  const n = names(data);
  const meetings = data.meetings.filter((m) => m.conferenceId === conferenceId && m.status === 'Confirmed');
  const conferenceDays = useMemo(() => {
    const days: string[] = [], cursor = new Date(`${conference.startDate}T12:00:00Z`), end = new Date(`${conference.endDate}T12:00:00Z`);
    while (cursor <= end) { days.push(cursor.toISOString().slice(0, 10)); cursor.setUTCDate(cursor.getUTCDate() + 1); }
    return days;
  }, [conference.startDate, conference.endDate]);
  const bankers = data.users.filter((u) => u.role === 'BANKER');
  const cubes = data.meetingCubes.filter((c) => c.conferenceId === conferenceId);
  const latestRun = data.allocationRuns.find((r) => r.conferenceId === conferenceId);
  const proposals = latestRun ? data.allocationProposals.filter((p) => p.allocationRunId === latestRun.id) : [];
  const unresolved = proposals.filter((p) => p.validationStatus !== 'Valid').length;
  const complete = proposals.length - unresolved;
  const currentPrefs = data.bankerPreferences.filter((p) => p.conferenceId === conferenceId && p.bankerId === data.user.id && !p.meetingId);
  const [prefs, setPrefs] = useState<Record<string, string>>(() => Object.fromEntries(currentPrefs.map((p) => [p.issuerId, p.preferenceLevel])));
  const currentMeetingPrefs = data.bankerPreferences.filter((p) => p.conferenceId === conferenceId && p.bankerId === data.user.id && p.meetingId);
  const [meetingPrefs, setMeetingPrefs] = useState<Record<string, string>>(() => Object.fromEntries(currentMeetingPrefs.map((p) => [p.meetingId!, p.preferenceLevel])));
  const [meetingChoice, setMeetingChoice] = useState(meetings[0]?.id || '');
  const [meetingLevel, setMeetingLevel] = useState('High Priority');
  const [cubeName, setCubeName] = useState('');
  const teamPrefs = [...new Set(data.bankerPreferences.filter((p) => p.conferenceId === conferenceId && !p.meetingId && p.preferenceLevel !== 'No Preference').map((p) => p.bankerId))]
    .map((id) => [id, data.bankerPreferences.filter((p) => p.conferenceId === conferenceId && p.bankerId === id && !p.meetingId && p.preferenceLevel !== 'No Preference')] as const);
  const [cubeCapacity, setCubeCapacity] = useState(6);

  async function savePreferences(submit: boolean) {
    await run('saveCoveragePreferences', {
      conferenceId, submit,
      items: [...Object.entries(prefs).filter(([, level]) => level !== 'No Preference').map(([issuerId, preferenceLevel]) => ({
        issuerId, preferenceLevel, preferenceWeight: levels.indexOf(preferenceLevel) === 0 ? 120 : levels.indexOf(preferenceLevel) === 1 ? 80 : 45,
        isMandatory: preferenceLevel === 'Must Attend',
      })), ...Object.entries(meetingPrefs).map(([meetingId, preferenceLevel]) => ({
        meetingId, issuerId: meetings.find((m) => m.id === meetingId)!.issuerId, preferenceLevel,
        preferenceWeight: preferenceLevel === 'Must Attend' ? 120 : preferenceLevel === 'High Priority' ? 80 : 45,
        isMandatory: preferenceLevel === 'Must Attend',
      }))],
    }, submit ? 'Coverage preferences submitted.' : 'Coverage preferences saved as draft.');
  }
  const availability = data.bankerAvailability.filter((a) => a.conferenceId === conferenceId && a.bankerId === data.user.id);
  async function saveAvailability() {
    const windows = conferenceDays.map((day) => ({
      start: fromZonedTime(`${day}T09:00:00`, conference.timezone).toISOString(), end: fromZonedTime(`${day}T17:00:00`, conference.timezone).toISOString(), status: 'Available',
    }));
    await run('saveBankerAvailability', { conferenceId, windows }, 'Conference availability saved.');
  }
  async function addCube() {
    if (!cubeName.trim()) return;
    const added = await run('saveMeetingCube', {
      conferenceId, name: cubeName, capacity: cubeCapacity, location: conference.location, status: 'Active', restrictions: '',
      windows: conferenceDays.map((day) => ({ start: fromZonedTime(`${day}T09:00:00`, conference.timezone).toISOString(), end: fromZonedTime(`${day}T17:00:00`, conference.timezone).toISOString(), status: 'Available' })),
    }, 'Room added.');
    if (added) setCubeName('');
  }
  return <>
    <div className="page-heading">
      <div><h1>Rooms and coverage</h1><p>Who covers each meeting and which room it is in · {unresolved} items need review</p></div>
      {canAllocate
        ? <Button onClick={() => run('optimizeConference', { conferenceId }, 'New allocation proposal generated.')}><Play size={16}/>Run allocation</Button>
        : <span className="v5-viewonly">Allocation is run and approved by the head of desk</span>}
    </div>
    <p className="muted-line">New meetings stay without a room unless one is chosen manually. The head of desk runs allocation for confirmed meetings when ready, typically 2–3 days before the conference. Review and approve the proposal to apply rooms and coverage to the schedule.</p>
    <div className="stats-grid resource-stats">
      <ResourceStat label="Fully allocated" value={complete} icon={<CheckCircle2 size={17}/>} />
      <ResourceStat label="Needs review" value={unresolved} icon={<SlidersHorizontal size={17}/>} />
      <ResourceStat label="Active rooms" value={cubes.filter((c) => c.status === 'Active').length} icon={<Boxes size={17}/>} />
    </div>
    <div className="panel resource-panel">
      <div className="panel-toolbar"><div className="tab-buttons">
        <button className={tab === 'allocation' ? 'active' : ''} onClick={() => setTab('allocation')}>Allocation review <span>{proposals.length}</span></button>
        <button className={tab === 'preferences' ? 'active' : ''} onClick={() => setTab('preferences')}>My preferences</button>
        <button className={tab === 'cubes' ? 'active' : ''} onClick={() => setTab('cubes')}>Rooms <span>{cubes.length}</span></button>
        <button className={tab === 'team' ? 'active' : ''} onClick={() => setTab('team')}>Team preferences <span>{teamPrefs.length}</span></button>
        <button className={tab === 'syndicate' ? 'active' : ''} onClick={() => setTab('syndicate')}>Compare with syndicate</button>
      </div>{latestRun && <Badge>{latestRun.runStatus}</Badge>}</div>
      {tab === 'syndicate' && <SyndicateCompare conferenceId={conferenceId} run={run} />}
      {tab === 'team' && <div className="v5-team-prefs">
        <p className="muted-line">What each banker asked for, from the app or by email to the conference mailbox. Allocation uses these.</p>
        {teamPrefs.length ? teamPrefs.map(([bankerId, list]) => <div key={bankerId} className="row">
          <strong>{n.user(bankerId)}</strong>
          <div className="chips">{list.map((p) => <span key={p.id} className={`lvl ${p.preferenceLevel === 'Must Attend' ? 'must' : p.preferenceLevel === 'Cannot Attend' ? 'cannot' : ''}`}>{n.issuer(p.issuerId)} · {p.preferenceLevel}</span>)}</div>
        </div>) : <Empty title="No preferences yet" description="Bankers can email the conference mailbox, e.g. “Ford must attend, prioritise Ally”." />}
      </div>}
      {tab === 'allocation' && <AllocationReview data={data} conferenceId={conferenceId} proposals={proposals} latestRun={latestRun} run={run} canAllocate={canAllocate}/>}
      {tab === 'preferences' && <div className="resource-split">
        <section><div className="resource-section-title"><div><h3>Issuer preferences</h3></div></div>
          <div className="preference-list">{data.issuers.map((issuer) => <div key={issuer.id}><span className="issuer-dot" style={{background: issuer.color}}/><strong>{issuer.name}</strong><Select value={prefs[issuer.id] || 'No Preference'} onChange={(e) => setPrefs({...prefs, [issuer.id]: e.target.value})}>{levels.map((level) => <option key={level} disabled={level !== (prefs[issuer.id] || 'No Preference') && PREFERENCE_LIMITS[level] !== undefined && Object.values(prefs).filter((x) => x === level).length >= PREFERENCE_LIMITS[level]}>{level}</option>)}</Select></div>)}</div>
          <div className="meeting-preference"><h4>Specific meeting preferences</h4><div><Select value={meetingChoice} onChange={(e) => setMeetingChoice(e.target.value)}>{meetings.map((m) => <option value={m.id} key={m.id}>{n.issuer(m.issuerId)} × {n.investor(m.investorId)} · {fmt(m.start, conference.timezone, 'MMM d · h:mm a')}</option>)}</Select><Select value={meetingLevel} onChange={(e) => setMeetingLevel(e.target.value)}>{levels.filter((x) => x !== 'No Preference').map((level) => <option key={level}>{level}</option>)}</Select><Button variant="outline" onClick={() => meetingChoice && setMeetingPrefs({...meetingPrefs, [meetingChoice]: meetingLevel})}>Add</Button></div>{Object.entries(meetingPrefs).map(([id, level]) => { const m = meetings.find((x) => x.id === id); return m ? <button key={id} onClick={() => { const next = {...meetingPrefs}; delete next[id]; setMeetingPrefs(next); }}>{n.issuer(m.issuerId)} · {level} ×</button> : null; })}</div>
          <div className="resource-actions"><span className={preferenceLimitError(Object.values(prefs)) ? 'warn' : 'muted'}>{preferenceLimitError(Object.values(prefs)) || preferenceUsage(Object.values(prefs))}</span><Button variant="outline" onClick={() => savePreferences(false)}>Save draft</Button><Button disabled={Boolean(preferenceLimitError(Object.values(prefs)))} onClick={() => savePreferences(true)}>Submit preferences</Button></div>
        </section>
        <section><div className="resource-section-title"><div><h3>My availability</h3></div></div>
          {availability.length ? <div className="availability-summary">{availability.map((a) => <div key={a.id}><CalendarClock size={15}/><span>{fmt(a.start, conference.timezone)} – {fmt(a.end, conference.timezone, 'h:mm a')}</span><Badge>{a.status}</Badge></div>)}</div> : <Empty title="No availability submitted" description="Add the standard conference-day window, then adjust exceptions as needed."/>}
          <Button variant="outline" onClick={saveAvailability}>Use 9:00 AM–5:00 PM conference days</Button>
        </section>
      </div>}
      {tab === 'cubes' && <div className="resource-split">
        <section><div className="resource-section-title"><div><h3>Rooms</h3></div></div>
          <div className="cube-grid">{cubes.map((cube) => { const used = data.cubeAssignments.filter((a) => a.cubeId === cube.id).length; return <div className="cube-card" key={cube.id}><div><Boxes size={18}/><Badge>{cube.status}</Badge></div><strong>{cube.name}</strong><span>{cube.location}</span><small>Capacity {cube.capacity} · {used} approved meetings</small></div>})}</div>
        </section>
        {canManageRooms(data.user) && <section><div className="resource-section-title"><div><h3>Add room</h3></div></div>
          <div className="form-grid"><Field label="Room name"><input value={cubeName} onChange={(e) => setCubeName(e.target.value)} placeholder="Room 6"/></Field><Field label="Capacity"><input type="number" min={1} value={cubeCapacity} onChange={(e) => setCubeCapacity(Number(e.target.value))}/></Field><Button onClick={addCube}>Add a room</Button></div>
        </section>}
      </div>}
    </div>
  </>;
}

function ResourceStat({label, value, icon}: {label: string; value: number; icon: React.ReactNode}) { return <div className="stat-card resource-stat"><div><span>{label}</span>{icon}</div><strong>{value}</strong></div> }

function AllocationReview({data, conferenceId, proposals, latestRun, run, canAllocate}: {data: AppState; conferenceId: string; proposals: AppState['allocationProposals']; latestRun: AppState['allocationRuns'][number] | undefined; run: Run; canAllocate: boolean}) {
  const n = names(data); const c = data.conferences.find((x) => x.id === conferenceId)!;
  const meetings = useMemo(() => new Map(data.meetings.map((m) => [m.id, m])), [data.meetings]);
  const [diff, setDiff] = useState<AllocationDiff | null>(null);
  const [diffError, setDiffError] = useState('');
  async function openDiff() {
    if (!latestRun) return;
    setDiffError('');
    try {
      const r = await fetch('/api/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'allocationDiff', data: { id: latestRun.id } }) });
      const out = await r.json();
      if (!r.ok) throw new Error(out.error || 'Could not load the changes.');
      setDiff(out.result);
    } catch (err) { setDiffError(err instanceof Error ? err.message : 'Could not load the changes.'); }
  }
  async function approve() {
    if (!latestRun) return;
    if (await run('approveAllocationRun', {id: latestRun.id}, 'Valid allocations approved; unresolved meetings remain in the action queue.')) setDiff(null);
  }
  if (!latestRun) return <Empty title="No allocation yet" description={canAllocate ? 'Run allocation to match confirmed meetings with authorized bankers and available rooms.' : 'The manager runs allocation 2–3 days before the event, using everyone’s preferences.'}/>;
  return <>
    <div className="allocation-banner"><div><strong>Proposal · {fmt(latestRun.runTimestamp, c.timezone)}</strong></div>{canAllocate && latestRun.runStatus === 'Proposed' && <Button onClick={openDiff}>Approve valid…</Button>}</div>
    {diffError && <p className="error">{diffError}</p>}
    <Dialog open={Boolean(diff)} onOpenChange={(o) => { if (!o) setDiff(null); }} title="Approve valid allocations" description="These changes will be written to the master schedule. Locked assignments and manually set locations are kept.">
      {diff && <div className="alloc-diff">
        {diff.changes.length ? <ul>{diff.changes.map((c) => <li key={c.meetingId}><strong>{c.meeting}</strong>
          {c.add.length > 0 && <span className="diff-add">+ {c.add.join(', ')}</span>}
          {c.remove.length > 0 && <span className="diff-remove">− {c.remove.join(', ')}</span>}
          {c.room && <span>Room: {c.room.from} → {c.room.to}</span>}
          {c.keepsLocation && <span className="muted">Location stays “{c.keepsLocation}” (set manually)</span>}
          {c.locked.length > 0 && <span className="muted"><Lock size={11}/> Locked, unchanged: {c.locked.join(', ')}</span>}
        </li>)}</ul> : <p>No assignments change: the {diff.valid} valid proposals match the current schedule.</p>}
        {diff.skipped.length > 0 && <><h4>Not approved ({diff.skipped.length})</h4><ul>{diff.skipped.map((x, i) => <li key={i}><strong>{x.meeting}</strong><span className="muted">{x.reason}</span></li>)}</ul></>}
        <div className="resource-actions"><Button variant="outline" onClick={() => setDiff(null)}>Cancel</Button><Button onClick={approve}>Approve {diff.changes.length} change{diff.changes.length === 1 ? '' : 's'}</Button></div>
      </div>}
    </Dialog>
    <div className="table-scroll"><table><thead><tr><th>Meeting</th><th>Time</th><th>Coverage</th><th>Room</th><th>Validation</th></tr></thead><tbody>{proposals.map((proposal) => { const meeting = meetings.get(proposal.meetingId); if (!meeting) return null; return <ProposalRow key={proposal.id} proposal={proposal} meeting={meeting} data={data} conferenceId={conferenceId} run={run} canAllocate={canAllocate}/>; })}</tbody></table></div>
    <div className="table-footer"><span><Lock size={12}/> {canAllocate ? 'Approval writes the reviewed proposal to the master schedule.' : 'The manager approves allocation; approved rooms and coverage show on Schedule.'}</span><span>Algorithm: deterministic constraints + weighted preferences</span></div>
  </>;
}

function ProposalRow({proposal, meeting, data, conferenceId, run, canAllocate}: {proposal: AppState['allocationProposals'][number]; meeting: AppState['meetings'][number]; data: AppState; conferenceId: string; run: Run; canAllocate: boolean}) {
  const n = names(data), c = data.conferences.find((x) => x.id === conferenceId)!;
  const [editing, setEditing] = useState(false), [bankerIds, setBankerIds] = useState<string[]>(proposal.proposedBankerIds), [cubeId, setCubeId] = useState(proposal.proposedCubeId || '');
  const authorized = data.coverageAuthorizations.filter((a) => a.conferenceId === conferenceId && a.issuerId === meeting.issuerId && a.isActive).map((a) => a.bankerId);
  const bankers = data.users.filter((u) => u.role === 'BANKER' && (authorized.includes(u.id) || data.issuers.find((i) => i.id === meeting.issuerId)?.ownerId === u.id));
  const cube = data.meetingCubes.find((x) => x.id === proposal.proposedCubeId);
  async function save() { if (await run('updateAllocationProposal', {id: proposal.id, bankerIds, cubeId: cubeId || null}, 'Allocation proposal updated.')) setEditing(false); }
  return <tr><td><strong>{n.issuer(meeting.issuerId)}</strong><small>{n.investor(meeting.investorId)}</small></td><td>{fmt(meeting.start, c.timezone)}<small>to {fmt(meeting.end, c.timezone, 'h:mm a')}</small></td><td>{editing ? <div className="allocation-multi" role="group" aria-label="Coverage bankers">{bankers.map((b) => <button type="button" key={b.id} aria-pressed={bankerIds.includes(b.id)} className={bankerIds.includes(b.id) ? 'on' : ''} onClick={() => setBankerIds(bankerIds.includes(b.id) ? bankerIds.filter((x) => x !== b.id) : [...bankerIds, b.id])}>{b.name}</button>)}</div> : <><strong>{proposal.proposedBankerIds.slice(0,2).map(n.user).join(' · ') || 'Unassigned'}</strong><small>{proposal.proposedBankerIds.length > 2 ? `+${proposal.proposedBankerIds.length - 2} additional` : proposal.manualOverride ? 'Manual override' : 'Optimized proposal'}</small></>}</td><td>{editing ? <Select className="compact-select" value={cubeId} onChange={(e) => setCubeId(e.target.value)}><option value="">Unassigned</option>{data.meetingCubes.filter((x) => x.conferenceId === conferenceId).map((x) => <option key={x.id} value={x.id}>{x.name} · {x.capacity}</option>)}</Select> : <>{cube?.name || 'Unassigned'}<small>{cube?.capacity ? `Capacity ${cube.capacity}` : 'Needs resolution'}</small></>}</td><td>{proposal.stale ? <><Badge tone="amber">Stale</Badge><small className="allocation-explanation">The meeting changed after this run. Run allocation again.</small></> : <><Badge>{proposal.validationStatus}</Badge>{proposal.validationStatus !== 'Valid' && <small className="allocation-explanation">{proposal.explanation}</small>}</>}{canAllocate && (proposal.validationStatus !== 'Valid' || editing) ? <button className="text-button allocation-edit" onClick={editing ? save : () => setEditing(true)}>{editing ? 'Save assignment' : 'Edit manually'}</button> : null}</td></tr>;
}
