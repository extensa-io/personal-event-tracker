'use client';
import Link from 'next/link';
import { useState } from 'react';
import type { ReviewCase, ReviewAction, ReviewPreviewDTO } from '@/server/models/attendeeReview';

const labels: Record<ReviewAction, string> = { 'same-person': 'Global same person', 'event-attribution': 'Event-only badge attribution', 'different-people': 'Global different people', 'off-roster': 'Not on this event’s roster (badge attribution)', defer: 'Defer / insufficient evidence' };
export function AttendeeReviews({ rows, total, page, eventId, canEdit, isAdmin }: { rows: ReviewCase[]; total: number; page: number; eventId?: string; canEdit: boolean; isAdmin: boolean }) {
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const [preview, setPreview] = useState<ReviewPreviewDTO>();
  const [sourcePreview, setSourcePreview] = useState<{ id: string; action: string; sourceName: string; selectedName?: string; explanation: string }>();
  async function sourceRequest(item?: ReviewCase, action?: string) {
    setBusy(true); setNotice('');
    try {
      if (item && action) {
        const ids = selected[item.key] ?? [];
        if (action === 'confirmed-person' && ids.length !== 1) throw new Error('Select exactly one profile for this source observation.');
        setSourcePreview(await request({ operation: 'source-preview', sourceId: item.key.slice(7), action, attendeeId: action === 'confirmed-person' ? ids[0] : null }));
        setReason(''); setConfirmed(false);
      } else if (sourcePreview) {
        await request({ operation: 'source-confirm', id: sourcePreview.id, reason });
        setSourcePreview(undefined); setNotice('Source decision saved. No aliases or attendance changed.');
      }
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Source decision failed'); }
    finally { setBusy(false); }
  }
  const [batchItems, setBatchItems] = useState<ReviewPreviewDTO[]>([]);
  const [batch, setBatch] = useState<{ id: string; previews: { id: string; name: string; action: string; affectedEvents: number; affectedPlans: number }[]; explanation: string }>();
  async function batchRequest(confirmBatch: boolean) {
    setBusy(true); setNotice('');
    try {
      if (confirmBatch && batch) {
        const result = await request({ operation: 'batch-confirm', id: batch.id, reason });
        setNotice(result.results.map((item: { status: string; code?: string }, index: number) => `Item ${index + 1}: ${item.status}${item.code ? ` (${item.code})` : ''}`).join('; '));
      } else { setBatch(await request({ operation: 'batch-preview', items: batchItems.map(item => ({ id: item.id, revision: item.revision, inputDigest: item.inputDigest })) })); setConfirmed(false); setReason(''); }
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Batch failed'); }
    finally { setBusy(false); }
  }
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [retryKey, setRetryKey] = useState<string>();
  const [analysis, setAnalysis] = useState<{ id: string; state: string; error?: string; model?: string; promptVersion?: string; candidates?: { label: string; id: string; name: string }[]; feedback?: { candidate: string; reason: string }[]; suggestions?: { candidate: string; decision: string; rationale: string; confidence: string; evidenceIds: string[]; contradictionIds: string[] }[]; evidence?: { id: string; candidate: string; value: string }[] }>();
  const [feedbackReason, setFeedbackReason] = useState('');
  async function rejectSuggestion(candidate: string) {
    if (!analysis || !feedbackReason.trim()) return;
    setBusy(true);
    try {
      await request({ operation: 'reject-analysis', id: analysis.id, candidate, reason: feedbackReason });
      setNotice('Suggestion rejection saved. No identity or attendance decision was made.');
      setAnalysis(previous => previous ? { ...previous, feedback: [...(previous.feedback ?? []), { candidate, reason: feedbackReason }] } : previous);
      setFeedbackReason('');
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Feedback failed'); }
    finally { setBusy(false); }
  }
  const [analysisRequest, setAnalysisRequest] = useState<{ key: string; requestKey: string }>();
  async function analyze(item?: ReviewCase) {
    setBusy(true); setNotice('');
    const key = item?.key ?? 'synthetic';
    const requestKey = analysisRequest?.key === key ? analysisRequest.requestKey : crypto.randomUUID();
    setAnalysisRequest({ key, requestKey });
    try { setAnalysis(await request({ operation: 'analysis', requestKey, ...(item ? { key: item.key, fingerprint: item.fingerprint } : { synthetic: true }) })); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Analysis dispatch failed'); }
    finally { setBusy(false); }
  }
  async function refreshAnalysis() {
    if (!analysis) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/attendees/reviews?analysisId=${analysis.id}`, { cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Analysis unavailable');
      setAnalysis(result);
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Analysis status failed'); }
    finally { setBusy(false); }
  }
  async function request(body: object) {
    const response = await fetch('/api/attendees/reviews', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? 'Review request failed');
    return result;
  }
  async function showPreview(item: ReviewCase, action: ReviewAction) {
    setBusy(true); setNotice(''); setPreview(undefined); setConfirmed(false); setReason(''); setRetryKey(undefined);
    try { setPreview(await request({ operation: 'preview', key: item.key, fingerprint: item.fingerprint, action, selectedAttendeeIds: ['off-roster', 'defer'].includes(action) ? [] : selected[item.key] ?? [] })); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Preview failed'); }
    finally { setBusy(false); }
  }
  async function apply() {
    if (!preview || !confirmed || !reason.trim()) return;
    setBusy(true); setNotice('');
    const key = retryKey ?? crypto.randomUUID(); setRetryKey(key);
    try {
      const result = await request({ operation: 'confirm', id: preview.id, revision: preview.revision, inputDigest: preview.inputDigest, idempotencyKey: key, reason });
      if (result.projections === 'failed') setNotice(result.error);
      else { setPreview(undefined); setNotice('Decision saved. Reload reviews to see current evidence.'); }
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Confirmation failed'); }
    finally { setBusy(false); }
  }
  const href = (number: number) => `/attendees/reviews?${new URLSearchParams({ page: String(number), ...(eventId ? { eventId } : {}) })}`;
  return <section className="space-y-5">
    <header><Link href="/attendees" className="text-sm underline">← Attendees</Link><h1 className="mt-4 text-2xl font-bold">Identity reviews</h1><p>{total} pending cases. Evidence is private. Suggestions never establish identity or attendance.</p><p className="mt-2 text-sm">AI is disabled by default. When approved, it compares source names, email domains and bounded context using an external provider—not full emails. Suggestions never approve a decision. Human review remains available.</p>{canEdit && <button disabled={busy} onClick={() => analyze()} className="mt-2 rounded border px-3 py-2">Run synthetic AI smoke test</button>}</header>
    {notice && <p role="status" className="rounded border p-3">{notice}</p>}
    {sourcePreview && <section aria-label="Source identity preview" className="rounded border bg-white p-4 space-y-2">
      <h2 className="font-bold">Source: {sourcePreview.sourceName} · {sourcePreview.action}</h2><p>Selected person: {sourcePreview.selectedName ?? 'No owner — quarantined'}</p><p>{sourcePreview.explanation}</p>
      <label>Source decision reason<input value={reason} maxLength={500} onChange={event => setReason(event.target.value)} className="ml-2 border p-2" /></label>
      <label className="block"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /> I reviewed this source observation and scope.</label>
      <button disabled={busy || !confirmed || !reason.trim()} onClick={() => sourceRequest()} className="border p-2 disabled:opacity-40">Confirm source decision</button>
      <button disabled={busy} onClick={() => setSourcePreview(undefined)} className="ml-2 underline">Cancel source preview</button>
    </section>}
    {!!batchItems.length && <section aria-label="Selected batch" className="rounded border bg-white p-4 space-y-2">
      <h2 className="font-bold">{batchItems.length} explicitly selected review previews</h2>
      <button disabled={busy} onClick={() => batchRequest(false)} className="underline">Preview selected batch</button>
      <button disabled={busy} onClick={() => { setBatchItems([]); setBatch(undefined); }} className="ml-3 underline">Clear batch</button>
      {batch && <div className="space-y-2"><p>{batch.explanation}</p>{batch.previews.map(item => <p key={item.id}>{item.name}: {item.action} · {item.affectedEvents} events · {item.affectedPlans} plans</p>)}
        <label>Batch reason<input value={reason} onChange={event => setReason(event.target.value)} maxLength={500} className="ml-2 border p-2" /></label>
        <label className="block"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /> I reviewed every selected item and its scope.</label>
        <button disabled={busy || !confirmed || !reason.trim()} onClick={() => batchRequest(true)} className="rounded border p-2 disabled:opacity-40">Confirm selected batch</button>
      </div>}
    </section>}
    {analysis && <section aria-label="AI analysis status" className="rounded border bg-white p-4 space-y-2">
      <h2 className="font-bold">Advisory analysis: {analysis.state}</h2><p>{analysis.error}</p><p>{analysis.model} · {analysis.promptVersion}</p>
      <button disabled={busy} onClick={refreshAnalysis} className="underline">Refresh analysis status</button>
      {analysis.suggestions?.map(suggestion => <div key={suggestion.candidate} className="border-t py-2">
        <p>{analysis.candidates?.find(candidate => candidate.label === suggestion.candidate)?.name ?? suggestion.candidate}: {suggestion.decision} · advisory confidence {suggestion.confidence} (not a probability)</p><p>{suggestion.rationale}</p>
        <p>Evidence: {suggestion.evidenceIds.join(', ')} · Contradictions: {suggestion.contradictionIds.join(', ') || 'None cited'}</p>
        {analysis.candidates?.find(candidate => candidate.label === suggestion.candidate)?.id && <Link href={`/attendees/${analysis.candidates.find(candidate => candidate.label === suggestion.candidate)!.id}`} className="underline">Open candidate profile</Link>}
        {analysis.feedback?.some(item => item.candidate === suggestion.candidate) ? <p>Suggestion rejected — feedback recorded.</p> : canEdit && <div>
          <label>Rejection reason<input value={feedbackReason} maxLength={500} onChange={event => setFeedbackReason(event.target.value)} className="ml-2 rounded border p-2" /></label>
          <button disabled={busy || !feedbackReason.trim()} onClick={() => rejectSuggestion(suggestion.candidate)} className="ml-2 underline disabled:opacity-40">Reject incorrect suggestion</button>
        </div>}
      </div>)}
      {analysis.evidence?.map(evidence => <p key={evidence.id} className="text-sm break-words">{evidence.id} · {evidence.candidate}: {evidence.value}</p>)}
    </section>}
    {preview && <section aria-label="Decision impact preview" className="rounded-xl border-2 border-mongodb-forest bg-white p-5 space-y-3">
      <h2 className="font-bold">Preview: {labels[preview.action]}</h2><p>{preview.explanation}</p>
      <p>Selected: {preview.case.candidates.filter(candidate => preview.selectedAttendeeIds.includes(candidate.id)).map(candidate => candidate.name).join(', ') || 'No profiles'}</p>
      <p>Impacted: {preview.impact.events} events · {preview.impact.plans} plans · {preview.impact.histories} history records</p>
      {!!preview.impact.aliases.length && <p className="break-all">Aliases: {preview.impact.aliases.join(', ')}</p>}
      {preview.impact.blockers.map(blocker => <p role="alert" key={blocker}>{blocker}</p>)}
      <label className="block">Reason<textarea value={reason} maxLength={500} onChange={event => setReason(event.target.value)} disabled={busy || !!retryKey} className="block w-full rounded border p-2" /></label>
      <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />I reviewed the evidence, selected profiles and scope above.</label>
      <button onClick={apply} disabled={busy || !confirmed || !reason.trim() || !!preview.impact.blockers.length} className="rounded bg-mongodb-forest px-3 py-2 text-white disabled:opacity-40">{retryKey ? 'Retry same confirmation' : 'Confirm this decision'}</button>
      <button disabled={busy || batchItems.length >= 10 || !!preview.impact.blockers.length || batchItems.some(item => item.case.key === preview.case.key)} onClick={() => { setBatchItems(previous => [...previous, preview]); setBatch(undefined); setPreview(undefined); }} className="ml-3 underline disabled:opacity-40">Add this reviewed preview to batch</button>
      <button onClick={() => setPreview(undefined)} disabled={busy} className="ml-3 underline">Cancel</button>
    </section>}
    {rows.map(item => <article key={item.key} className="rounded-xl border bg-white p-5 space-y-3">
      <h2 className="font-bold">{item.kind.replaceAll('-', ' ')} · {item.name}</h2>
      {item.eventId && <Link href={`/events/${item.eventId}`} className="underline">{item.eventName}</Link>}
      <p className="break-all">Observed emails: {item.emails.join(', ') || 'Unavailable'}</p><p>Badges: {item.badges.join(', ') || 'No event badge evidence'}</p>
      {item.warnings.map(warning => <p key={warning} className="text-sm">{warning}</p>)}
      {item.candidateLimitReached && <p role="status">Candidate suggestions are capped; do not assume the displayed alternatives are exhaustive.</p>}
      <fieldset disabled={busy || !canEdit}><legend className="font-medium">Select candidates explicitly</legend>
        {item.candidates.map(candidate => <label key={candidate.id} className="flex gap-3 border-t py-3"><input type="checkbox" aria-label={`Select ${candidate.name} ${candidate.emails[0] ?? candidate.id}`} checked={(selected[item.key] ?? []).includes(candidate.id)} onChange={event => setSelected(previous => ({ ...previous, [item.key]: event.target.checked ? [...(previous[item.key] ?? []), candidate.id] : (previous[item.key] ?? []).filter(id => id !== candidate.id) }))} />
          <span className="min-w-0"><Link href={`/attendees/${candidate.id}`} className="font-medium underline">{candidate.name}</Link><span className="block break-all">{candidate.emails.join(', ')} · {candidate.company || 'Company unknown'}</span><span className="block text-sm">{candidate.onRoster ? 'Recorded on this event roster' : 'Not recorded on this event roster'}; {candidate.evidence.join('; ')}</span></span>
        </label>)}
      </fieldset>
      {isAdmin && item.key.startsWith('source:') && <div className="flex flex-wrap gap-2">{['confirmed-person', 'shared-mailbox', 'reassigned-mailbox', 'insufficient-evidence'].map(action => <button disabled={busy} key={action} onClick={() => sourceRequest(item, action)} className="border p-2">Preview source {action}</button>)}</div>}
      {canEdit && <button disabled={busy || item.candidateLimitReached} onClick={() => analyze(item)} className="rounded border px-3 py-2">Request advisory AI comparison (requires privacy approval)</button>}
      {canEdit && <div className="flex flex-wrap gap-2">{(Object.keys(labels) as ReviewAction[]).filter(action => (isAdmin || !['same-person', 'different-people'].includes(action)) && (item.eventId || !['event-attribution', 'off-roster'].includes(action))).map(action => <button key={action} disabled={busy} onClick={() => showPreview(item, action)} className="rounded border px-3 py-2 disabled:opacity-40">Preview {labels[action]}</button>)}</div>}
    </article>)}
    {!rows.length && <p>No pending cases in this scope.</p>}
    <nav aria-label="Review pages" className="flex gap-4">{page > 1 && <Link href={href(page - 1)}>Previous</Link>}{page * 25 < total && <Link href={href(page + 1)}>Next</Link>}<Link href={href(page)}>Reload reviews</Link></nav>
  </section>;
}
