import type { Prisma } from '@prisma/client';
import { formatInTimeZone } from 'date-fns-tz';

/** True when the meeting's room is booked by another meeting at (or within the buffer of) its time. */
export async function roomClash(tx: Prisma.TransactionClient, meetingId: string) {
  try {
    await assertRoomBooking(tx, meetingId);
    return false;
  } catch {
    return true;
  }
}

/** Call inside the shared scheduling transaction, after its final assignments are written. */
export async function assertRoomBooking(tx: Prisma.TransactionClient, meetingId: string) {
  const assignment = await tx.meetingCubeAssignment.findUnique({ where: { meetingId } });
  if (!assignment) return;
  const meeting = await tx.meeting.findUniqueOrThrow({ where: { id: meetingId } });
  if (meeting.status === 'Cancelled') return;
  const conference = await tx.conference.findUniqueOrThrow({ where: { id: meeting.conferenceId } });
  const cube = await tx.meetingCube.findUniqueOrThrow({ where: { id: assignment.cubeId } });
  if (cube.conferenceId !== meeting.conferenceId) throw new Error('The room belongs to a different conference.');
  const links = await tx.meetingCubeAssignment.findMany({ where: { cubeId: cube.id, meetingId: { not: meetingId } } });
  const buffer = conference.roomBufferMinutes * 60000;
  const clash = await tx.meeting.findFirst({ where: {
    id: { in: links.map(a => a.meetingId) }, status: { not: 'Cancelled' },
    start: { lt: new Date(+meeting.end + buffer) }, end: { gt: new Date(+meeting.start - buffer) },
  } });
  if (!clash) return;
  const issuer = await tx.issuer.findUnique({ where: { id: clash.issuerId } });
  const investor = await tx.investor.findUnique({ where: { id: clash.investorId } });
  throw new Error(`${cube.name} is already booked for ${issuer?.name || 'another issuer'} × ${investor?.name || 'another investor'} (${formatInTimeZone(clash.start, conference.timezone, 'MMM d, h:mm a')}–${formatInTimeZone(clash.end, conference.timezone, 'h:mm a')}).${buffer ? ` Allow ${conference.roomBufferMinutes} minutes between meetings.` : ''} Choose another room or leave this meeting unassigned.`);
}
