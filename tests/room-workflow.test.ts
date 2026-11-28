import 'dotenv/config';
import test from 'node:test';
import assert from 'node:assert/strict';
import { db } from '../src/lib/db';
import { command } from '../src/lib/service';
import { canManageRooms, canAllocate } from '../src/lib/roles';
import { now } from '../src/lib/clock';

test('room inventory permissions are separate from allocation approval', () => {
  assert.equal(canManageRooms({ role: 'BANKER', coordinator: true }), true);
  assert.equal(canManageRooms({ role: 'MANAGER' }), true);
  assert.equal(canManageRooms({ role: 'BANKER', coordinator: false }), false);
  assert.equal(canManageRooms({ role: 'SALES', coordinator: true }), false);
  assert.equal(canAllocate({ role: 'BANKER' }), false);
});

test('confirmed meetings wait for a reviewed batch allocation; coordinators can add rooms', {
  skip: process.env.RUN_INTEGRATION !== 'true', timeout: 60000,
}, async () => {
  const id = `room-workflow-${Date.now()}`;
  const start = new Date(+now() + 10 * 86400000);
  start.setUTCHours(10, 0, 0, 0);
  const end = new Date(+start + 1800000);
  const windowEnd = new Date(+start + 3 * 3600000);
  const user = await db.user.create({ data: { id, name: 'Room workflow test', email: `${id}@example.test`, role: 'BANKER', coordinator: true } });
  const manager = { ...user, role: 'MANAGER' };
  try {
    await db.conference.create({ data: { id, name: id, location: 'Test venue', timezone: 'UTC', startDate: start.toISOString().slice(0, 10), endDate: start.toISOString().slice(0, 10) } });
    await db.issuer.create({ data: { id, name: id, sector: 'Test', color: '#000000', contactEmail: `${id}@issuer.test`, ownerId: id } });
    await db.investor.create({ data: { id, name: id, contactEmail: `${id}@investor.test` } });
    await db.availability.create({ data: { conferenceId: id, issuerId: id, start, end: windowEnd, approvedBy: id } });
    await db.bankerAvailability.create({ data: { conferenceId: id, bankerId: id, start, end: windowEnd, status: 'Available' } });
    const roomInput = { conferenceId: id, name: 'Test room', capacity: 6, location: 'Test venue', windows: [{ start: start.toISOString(), end: windowEnd.toISOString(), status: 'Available' }] };
    await assert.rejects(command({ ...user, coordinator: false }, 'saveMeetingCube', roomInput), /coordinators/);
    await assert.rejects(command({ ...user, role: 'SALES' }, 'saveMeetingCube', roomInput), /coordinators/);
    const cube = await command(user, 'saveMeetingCube', roomInput) as { id: string };
    const request = await db.meetingRequest.create({ data: { conferenceId: id, issuerId: id, investorId: id, salespersonId: id, start, end, alternativeDates: [], status: 'Awaiting Banker Approval', attendees: 4 } });
    const meeting = await command(user, 'confirm', { id: request.id, consent: true }) as { id: string; location: string };
    assert.equal(meeting.location, '');
    assert.equal(await db.meetingCubeAssignment.count({ where: { meetingId: meeting.id } }), 0, 'confirmation must not assign an available room');
    await db.meetingCoverageRequirement.create({ data: { meetingId: meeting.id, requiredBankerCount: 1, requiredPrimaryCount: 1 } });
    await assert.rejects(command(user, 'optimizeConference', { conferenceId: id }), /Only the manager/);
    const run = await command(manager, 'optimizeConference', { conferenceId: id }) as { runId: string };
    const proposal = await db.allocationProposal.findFirstOrThrow({ where: { allocationRunId: run.runId, meetingId: meeting.id } });
    assert.equal(proposal.proposedCubeId, cube.id);
    assert.equal(proposal.validationStatus, 'Valid');
    assert.equal(await db.meetingCubeAssignment.count({ where: { meetingId: meeting.id } }), 0, 'generating a proposal must not apply it');
    await command(manager, 'approveAllocationRun', { id: run.runId });
    assert.equal((await db.meetingCubeAssignment.findUniqueOrThrow({ where: { meetingId: meeting.id } })).cubeId, cube.id);
    const later = await db.meetingRequest.create({ data: { conferenceId: id, issuerId: id, investorId: id, salespersonId: id, start: end, end: new Date(+end + 1800000), alternativeDates: [], status: 'Awaiting Banker Approval' } });
    const laterMeeting = await command(user, 'confirm', { id: later.id, consent: true }) as { id: string };
    assert.equal(await db.meetingCubeAssignment.count({ where: { meetingId: laterMeeting.id } }), 0, 'new meetings after allocation also wait for the next run');
    const update = { id: laterMeeting.id, date: end.toISOString().slice(0, 10), time: '10:30', duration: 30, attendees: 4, bankerIds: [], cubeId: cube.id, reason: 'Test room boundary' };
    await command(user, 'meetingUpdate', update);
    assert.equal((await db.meetingCubeAssignment.findUniqueOrThrow({ where: { meetingId: laterMeeting.id } })).cubeId, cube.id, 'adjacent meetings can share a room without a buffer');
    await db.conference.update({ where: { id }, data: { roomBufferMinutes: 5 } });
    await assert.rejects(command(user, 'meetingUpdate', { ...update, cubeId: undefined, override: true }), /already booked.*Allow 5 minutes/);
    await db.conference.update({ where: { id }, data: { roomBufferMinutes: 0 } });
    // An assignment added after proposal generation must also be checked at approval time.
    await db.meetingCoverageRequirement.create({ data: { meetingId: laterMeeting.id, requiredBankerCount: 1, requiredPrimaryCount: 1 } });
    const nextRun = await command(manager, 'optimizeConference', { conferenceId: id }) as { runId: string };
    const late = await db.meeting.create({ data: { conferenceId: id, issuerId: id, investorId: id, start, end, status: 'Confirmed', bankerIds: [], approvedRecipients: [], approvedBy: id } });
    await db.meetingCubeAssignment.create({ data: { meetingId: late.id, cubeId: cube.id, assignmentStatus: 'Approved', assignedBy: id } });
    await assert.rejects(command(manager, 'approveAllocationRun', { id: nextRun.runId }), /already booked/);
    assert.equal((await db.allocationRun.findUniqueOrThrow({ where: { id: nextRun.runId } })).runStatus, 'Proposed', 'a conflicting approval rolls back atomically');

  } finally {
    const meetings = await db.meeting.findMany({ where: { conferenceId: id }, select: { id: true } });
    const mids = meetings.map(m => m.id);
    const runs = await db.allocationRun.findMany({ where: { conferenceId: id }, select: { id: true } });
    const cubes = await db.meetingCube.findMany({ where: { conferenceId: id }, select: { id: true } });
    await db.allocationProposal.deleteMany({ where: { allocationRunId: { in: runs.map(r => r.id) } } });
    await db.allocationRun.deleteMany({ where: { conferenceId: id } });
    await db.meetingCubeAssignment.deleteMany({ where: { meetingId: { in: mids } } });
    await db.meetingCoverageAssignment.deleteMany({ where: { meetingId: { in: mids } } });
    await db.meetingCoverageRequirement.deleteMany({ where: { meetingId: { in: mids } } });
    await db.cubeAvailability.deleteMany({ where: { cubeId: { in: cubes.map(c => c.id) } } });
    await db.meetingCube.deleteMany({ where: { conferenceId: id } });
    await db.draft.deleteMany({ where: { meetingId: { in: mids } } });
    await db.notification.deleteMany({ where: { actorId: id } });
    await db.action.deleteMany({ where: { conferenceId: id } });
    await db.meeting.deleteMany({ where: { conferenceId: id } });
    await db.meetingRequest.deleteMany({ where: { conferenceId: id } });
    await db.availability.deleteMany({ where: { conferenceId: id } });
    await db.bankerAvailability.deleteMany({ where: { conferenceId: id } });
    await db.auditLog.deleteMany({ where: { actorId: id } });
    await db.conference.deleteMany({ where: { id } });
    await db.issuer.deleteMany({ where: { id } });
    await db.investor.deleteMany({ where: { id } });
    await db.user.deleteMany({ where: { id } });
  }
});
