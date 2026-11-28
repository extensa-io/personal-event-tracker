import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { processingJobsGet, processingJobsPost, processingJobPost } from '@/lib/attendees/processingJobApi';
import { UserRole } from '@/server/models/user';
import { getDb } from '@/lib/db';
import { ObjectId } from 'mongodb';
import { send } from '@vercel/queue';
vi.mock('@vercel/queue', () => ({ send: vi.fn() }));
vi.mock('@/auth', () => ({ auth: vi.fn() }));
import { auth } from '@/auth';
import { hashApiKey } from '@/lib/auth';
function request(body?: unknown, token?: string) {
  return new NextRequest('http://localhost/api/attendees/jobs', { method: body ? 'POST' : 'GET',
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}) });
}
beforeEach(() => {
  vi.stubEnv('ATTENDEE_REFRESH_JOBS_ENABLED', 'true');
  vi.mocked(send).mockResolvedValue({ messageId: 'fixture' } as never);
  vi.mocked(auth).mockResolvedValue({ user: { id: 'fixture-editor', role: UserRole.Editor } } as never);
});
describe('Processing API permissions and privacy', () => {
  it('requires auth and refuses viewer writes', async () => {
    vi.mocked(auth).mockResolvedValue(null as never);
    expect((await processingJobsGet(request())).status).toBe(401);
    vi.mocked(auth).mockResolvedValue({ user: { id: 'viewer', role: UserRole.Viewer } } as never);
    expect((await processingJobsPost(request({ requestKey: 'fixture-key' }))).status).toBe(403);
    expect((await processingJobsGet(request())).status).toBe(200);
  });
  it('editor enqueue returns job not counts; safe key permits refresh but never migration', async () => {
    const db = await getDb();
    await db.collection('apiKeys').insertOne({ name: 'fixture', keyHash: hashApiKey('fixture-secret'), isActive: true });
    expect((await processingJobsPost(request({ requestKey: 'key-refresh' }, 'fixture-secret'))).status).toBe(202);
    expect((await processingJobsPost(request({ requestKey: 'key-migrate', kind: 'history-backfill' }, 'fixture-secret'))).status).toBe(403);
    vi.mocked(auth).mockResolvedValue({ user: { id: 'admin', role: UserRole.Admin } } as never);
    expect((await processingJobsPost(request({ requestKey: 'admin-migrate', kind: 'history-backfill' }))).status).toBe(403);
  });
  it('does not expose actor/lease/credentials and validates body/actions', async () => {
    expect((await processingJobsPost(request({ requestKey: 'fixture-key', extra: true }))).status).toBe(400);
    const result = await processingJobsPost(request({ requestKey: 'fixture-key' }));
    const job = await result.json();
    const list = await (await processingJobsGet(request())).json();
    expect(list.jobs[0].actorId).toBeUndefined(); expect(list.jobs[0].lease).toBeUndefined(); expect(JSON.stringify(list)).not.toContain('fixture-editor');
    expect((await processingJobPost(request({ action: 'forged' }), job.id)).status).toBe(400);
  });
  it('blocks editor/API-key migration control independently of flag', async () => {
    const id = new ObjectId(); await (await getDb()).collection('attendeeProcessingJobs').insertOne({ _id: id, kind: 'history-backfill' });
    expect((await processingJobPost(request({ action: 'cancel' }), id.toHexString())).status).toBe(403);
  });
  it('truthfully returns disabled without enqueueing domain work', async () => {
    vi.stubEnv('ATTENDEE_REFRESH_JOBS_ENABLED', '');
    expect((await processingJobsPost(request({ requestKey: 'disabled-key' }))).status).toBe(503);
    expect(await (await getDb()).collection('attendeeProcessingJobs').countDocuments()).toBe(0);
  });
});
