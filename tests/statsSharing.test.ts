import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { auth } from '@/auth';
import { UserRole } from '@/server/models/user';
import { getDb } from '@/lib/db';
import { POST, DELETE, GET } from '@/app/api/stats/shares/route';
import { GET as publicCsv } from '@/app/api/shared/stats/[token]/route';
import { createStatsShare, findStatsShare, statsCsv } from '@/lib/statsSharing';
import { getEventStats } from '@/lib/stats';
const request = (method: string, body?: object) => new NextRequest('http://localhost/api/stats/shares', { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
const scope = { fy: 'FY27', quarter: 'Q4', presenter: 'Synthetic Presenter' };
async function setup() {
  const db = await getDb();
  await db.collection('presenters').insertOne({ name: scope.presenter, isActive: true });
  await db.collection('events').insertMany([
    { name: 'Selected', period: { fiscalYear: 'FY27', quarter: 'Q4' }, sessions: [{ handsOn: true, presenter: { name: scope.presenter } }], report: { attendees: { total: 123, totalBadges: 0 } }, eventAttendees: [], privateEmail: 'private@example.test' },
    { name: 'Excluded', period: { fiscalYear: 'FY27', quarter: 'Q1' }, sessions: [{ handsOn: true, presenter: { name: scope.presenter } }], report: { attendees: { total: 999 } } },
  ]);
  vi.mocked(auth).mockResolvedValue({ user: { id: 'share-owner', role: UserRole.Viewer } } as never);
}
describe('public stats sharing', () => {
  it('requires authentication to create and rejects invalid scopes', async () => {
    vi.mocked(auth).mockResolvedValue(null as never);
    expect((await POST(request('POST', scope))).status).toBe(401);
    await setup();
    expect((await POST(request('POST', { ...scope, quarter: 'Q5' }))).status).toBe(400);
    expect((await POST(request('POST', { ...scope, presenter: 'Unknown' }))).status).toBe(400);
    const cross = new NextRequest('http://localhost/api/stats/shares', { method: 'POST', headers: { origin: 'https://other.test' }, body: JSON.stringify(scope) });
    expect((await POST(cross)).status).toBe(403);
  });
  it('pins scope, reuses a link, serves live public aggregates without emails, and revokes by owner only', async () => {
    await setup();
    const created = await (await POST(request('POST', scope))).json();
    expect(created.token).toMatch(/^[a-f0-9]{64}$/);
    expect((await (await POST(request('POST', scope))).json()).token).toBe(created.token);
    expect((await (await GET(request('GET'))).json())[0].ownerId).toBeUndefined();
    const params = { params: Promise.resolve({ token: created.token }) };
    vi.mocked(auth).mockResolvedValue(null as never);
    const response = await publicCsv(new NextRequest(`http://localhost/api/shared/stats/${created.token}?fy=FY26`), params);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const csv = await response.text();
    expect(csv).toContain('"Hands-on attendees","123"');
    expect(csv).not.toContain('999'); expect(csv).not.toContain('private@example.test');
    await (await getDb()).collection('events').updateOne({ name: 'Selected' }, { $set: { 'report.attendees.total': 150 } });
    expect(await (await publicCsv(new NextRequest('http://localhost'), params)).text()).toContain('"Hands-on attendees","150"');
    vi.mocked(auth).mockResolvedValue({ user: { id: 'other-user', role: UserRole.Admin } } as never);
    expect((await DELETE(request('DELETE', { token: created.token }))).status).toBe(404);
    vi.mocked(auth).mockResolvedValue({ user: { id: 'share-owner', role: UserRole.Viewer } } as never);
    expect((await DELETE(request('DELETE', { token: created.token }))).status).toBe(200);
    expect(await findStatsShare(created.token)).toBeNull();
    expect((await publicCsv(new NextRequest('http://localhost'), params)).status).toBe(404);
    expect((await createStatsShare(scope, 'share-owner')).token).not.toBe(created.token);
  });
  it('escapes CSV values and neutralizes spreadsheet formula injection', async () => {
    await setup();
    const stats = await getEventStats('FY27', 'Q4');
    stats.presenterStats = [{ name: '=HYPERLINK("evil")', role: '', sessionCount: 1, totalAttendees: 1, totalBadges: 0, badgedAttendees: 0, avgBadgesPerSession: 0, presented: { timesPresented: 1, inPerson: 1, virtual: 0 } }];
    expect(statsCsv(stats, scope)).toContain("'=HYPERLINK");
    expect(await findStatsShare('invalid')).toBeNull();
  });
});
