import test from 'node:test';
import assert from 'node:assert/strict';
import { optimizeConference, validateApprovedAllocations, type AllocationMeeting, type AllocationBanker, type AllocationCube } from '../src/lib/allocation';

const meeting = (id = 'm1', issuerId = 'issuer', start = '2026-10-19T14:00:00Z'): AllocationMeeting => ({ id, issuerId, start, end: new Date(+new Date(start) + 30 * 60000), expectedAttendees: 4, requiresCube: true, requiredBankerCount: 2, requiredPrimaryCount: 1 });
const banker = (id: string, primary = false): AllocationBanker => ({ id, authorizedIssuerIds: ['issuer'], primaryIssuerIds: primary ? ['issuer'] : [], availability: [{ start: '2026-10-19T13:00:00Z', end: '2026-10-19T22:00:00Z', status: 'Available' }] });
const cube = (id = 'c1', capacity = 6): AllocationCube => ({ id, capacity, status: 'Active', availability: [{ start: '2026-10-19T13:00:00Z', end: '2026-10-19T22:00:00Z', status: 'Available' }] });
const optimize = (override: Partial<Parameters<typeof optimizeConference>[0]> = {}) => optimizeConference({ meetings: [meeting()], bankers: [banker('primary', true), banker('support')], preferences: [], coverageAssignments: [], cubes: [cube()], cubeAssignments: [], roomBufferMinutes: 0, weights: { preference: 1, workload: 10, backToBack: 5 }, ...override });

test('assigns required primary and support coverage', () => { const a = optimize().allocations[0]; assert.equal(a.coverageComplete, true); assert.equal(a.bankerIds.length, 2); assert.equal(Object.values(a.coverageRoles).filter((r) => r === 'Primary').length, 1); });
test('never assigns an unauthorized banker', () => { const bad = banker('bad', true); bad.authorizedIssuerIds = []; assert.deepEqual(optimize({ bankers: [bad, banker('support')] }).allocations[0].bankerIds, ['support']); });
test('honors unavailable blocks', () => { const b = banker('blocked', true); b.availability.push({ start: '2026-10-19T14:00:00Z', end: '2026-10-19T14:30:00Z', status: 'Unavailable' }); assert(!optimize({ bankers: [b, banker('support')] }).allocations[0].bankerIds.includes('blocked')); });
test('cannot-attend is a hard constraint', () => { const result = optimize({ preferences: [{ bankerId: 'primary', issuerId: 'issuer', preferenceLevel: 'Cannot Attend', preferenceWeight: 0, isMandatory: false }] }); assert(!result.allocations[0].bankerIds.includes('primary')); });
test('must-attend is selected when eligible', () => { const result = optimize({ bankers: [banker('primary', true), banker('support'), banker('must')], preferences: [{ bankerId: 'must', issuerId: 'issuer', meetingId: 'm1', preferenceLevel: 'Must Attend', preferenceWeight: 120, isMandatory: true }] }); assert(result.allocations[0].bankerIds.includes('must')); });
test('conflicting must-attend meetings surface an exception', () => { const meetings = [meeting('m1'), meeting('m2')]; const preferences = meetings.map((m) => ({ bankerId: 'primary', issuerId: 'issuer', meetingId: m.id, preferenceLevel: 'Must Attend', preferenceWeight: 120, isMandatory: true })); const result = optimize({ meetings, preferences, bankers: [banker('primary', true), banker('support'), banker('other', true)] }); assert(result.allocations.some((a) => a.explanations.some((e) => e.includes('Must-attend')))); });
test('room capacity is enforced', () => { const m = meeting(); m.expectedAttendees = 8; const result = optimize({ meetings: [m], cubes: [cube('small', 6)] }); assert.equal(result.allocations[0].roomComplete, false); });
test('room overlap and buffer are enforced', () => { const meetings = [meeting('m1'), meeting('m2', 'issuer', '2026-10-19T14:30:00Z')]; const result = optimize({ meetings, cubes: [cube()], roomBufferMinutes: 5 }); assert.equal(result.summary.missingRooms, 1); });
test('locked assignments are retained', () => { const result = optimize({ coverageAssignments: [{ meetingId: 'm1', bankerId: 'support', coverageRole: 'Support', isLocked: true }], cubeAssignments: [{ meetingId: 'm1', cubeId: 'c1', isLocked: true }] }); assert(result.allocations[0].bankerIds.includes('support')); assert.equal(result.allocations[0].cubeId, 'c1'); });
test('validation rejects overlaps, insufficient primary coverage and invalid rooms', () => { const meetings = [meeting('m1'), meeting('m2')]; const errors = validateApprovedAllocations({ meetings, bankers: [banker('support')], cubes: [cube('small', 2)], coverage: meetings.map((m) => ({ meetingId: m.id, bankerId: 'support', coverageRole: 'Support', isLocked: false })), rooms: meetings.map((m) => ({ meetingId: m.id, cubeId: 'small', isLocked: false })), bufferMinutes: 0 }); assert(errors.some((e) => e.includes('overlapping'))); assert(errors.some((e) => e.includes('primary'))); assert(errors.some((e) => e.includes('capacity'))); });

test('must-attend conflicts name the clashing meeting, not a generic reason', () => {
  const meetings = [meeting('m1'), meeting('m2')];
  const preferences = meetings.map((m) => ({ bankerId: 'primary', issuerId: 'issuer', meetingId: m.id, preferenceLevel: 'Must Attend', preferenceWeight: 120, isMandatory: true }));
  const result = optimize({ meetings, preferences, bankers: [banker('primary', true), banker('support'), banker('other', true)] });
  assert(result.allocations.some((a) => a.explanations.some((e) => /Must-attend banker primary is already in m[12]\./.test(e))));
});

test('shortened availability excludes a banker even with must-attend preference', () => {
  const b = banker('primary', true);
  b.availability[0].end = '2026-10-19T14:15:00Z';
  const result = optimize({ bankers: [b, banker('support')], preferences: [{ bankerId: b.id, issuerId: 'issuer', preferenceLevel: 'Must Attend', preferenceWeight: 120, isMandatory: true }] });
  assert(!result.allocations[0].bankerIds.includes(b.id));
});

test('approval rejects a proposal after banker submits a new conflict', () => {
  const b = banker('primary', true);
  b.availability.push({ start: '2026-10-19T14:15:00Z', end: '2026-10-19T14:45:00Z', status: 'Unavailable' });
  const errors = validateApprovedAllocations({ meetings: [meeting()], bankers: [b, banker('support')], cubes: [cube()], coverage: [{ meetingId: 'm1', bankerId: b.id, coverageRole: 'Primary', isLocked: true }, { meetingId: 'm1', bankerId: 'support', coverageRole: 'Support', isLocked: false }], rooms: [{ meetingId: 'm1', cubeId: 'c1', isLocked: false }], bufferMinutes: 0 });
  assert(errors.some(e => e.includes('primary is unavailable')));
});
