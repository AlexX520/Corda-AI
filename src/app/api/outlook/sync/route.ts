import { operator, currentUser, errorResponse, sameOrigin } from '@/lib/auth';
import { command } from '@/lib/service';
import { syncOutlook } from '@/lib/outlook-service';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
export async function POST(req: Request) {
  try {
    sameOrigin(req);
    const user = await currentUser();
    operator(user);
    const body = await req.json().catch(() => ({}));
    const limit = Number.isFinite(body?.limit) ? Math.max(1, Math.min(10, Number(body.limit))) : undefined;
    const done = Array.isArray(body?.done) ? body.done.filter((x: unknown) => typeof x === 'string').slice(0, 500) : [];
    return Response.json(await syncOutlook(user, (input) => command(user, 'ingest', input), { limit, done }));
  } catch (e) {
    return errorResponse(e);
  }
}
