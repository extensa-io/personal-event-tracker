'use client';
import Link from 'next/link';
import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import type { ReviewCase, ReviewPreviewDTO } from '@/server/models/attendeeReview';

// Deliberately local to duplicate reviews; no app-wide modal behavior.
function ReviewProgressModal({ open, working, error, message, onClose, onRetry, onReload }: {
  open: boolean; working: boolean; error: boolean; message: string;
  onClose: () => void; onRetry?: () => void; onReload: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open) {
      const previous = document.activeElement as HTMLElement | null;
      element.showModal();
      const overflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        element.close(); document.body.style.overflow = overflow;
        if (previous?.isConnected) previous.focus();
        else document.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
      };
    }
  }, [open]);
  return <dialog ref={dialog} aria-labelledby="review-progress-title" aria-describedby="review-progress-message"
    onCancel={event => { event.preventDefault(); if (!working) onClose(); }}
    className="fixed inset-0 m-auto h-fit max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-2xl border border-gray-200 bg-white p-6 text-mongodb-evergreen shadow-2xl backdrop:bg-mongodb-evergreen/35 backdrop:backdrop-blur-sm">
    <div className="flex items-center gap-3 mb-4">
      {working ? <span aria-hidden="true" className="h-6 w-6 shrink-0 animate-spin rounded-full border-2 border-mongodb-green/30 border-t-mongodb-forest" /> :
        <span aria-hidden="true" className={`flex h-8 w-8 items-center justify-center rounded-full ${error ? 'bg-orange-100 text-orange-800' : 'bg-mongodb-mint text-mongodb-forest'}`}>{error ? '!' : '✓'}</span>}
      <h2 id="review-progress-title" className="text-lg font-semibold">{error ? 'Update needs attention' : working ? 'Updating review' : 'Done'}</h2>
    </div>
    <p id="review-progress-message" role={error ? 'alert' : 'status'} aria-live="polite" className="text-sm leading-6 text-mongodb-slate">{message}</p>
    <div className="mt-6 flex flex-wrap justify-end gap-2">
      {error && !working && <>
        <button type="button" onClick={onReload} className="rounded-lg border px-4 py-2 text-sm">Reload matches</button>
        {onRetry && <button type="button" onClick={onRetry} className="rounded-lg bg-mongodb-green px-4 py-2 text-sm font-medium">Retry update</button>}
      </>}
      <button type="button" onClick={onClose} className="rounded-lg border px-4 py-2 text-sm">{working ? 'Hide progress' : 'Close'}</button>
    </div>
  </dialog>;
}

class ReviewRequestError extends Error {
  constructor(message: string, readonly code?: string) { super(message); }
}

export function AttendeeReviews({ rows, total, page, eventId, canEdit, isAdmin }: { rows: ReviewCase[]; total: number; page: number; eventId?: string; canEdit: boolean; isAdmin: boolean }) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [modalOpen, setModalOpen] = useState(false);
  const [modalError, setModalError] = useState(false);
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  // Refresh after merges to update changed fingerprints. Refreshing must not
  // lock the page: the server still rejects stale previews before any writes.
  const refreshQueue = () => {
    setSelected({});
    setModalOpen(true);
    startRefresh(() => router.refresh());
  };
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [retryItem, setRetryItem] = useState<string>();
  const [saved, setSaved] = useState<Record<string, string>>({});
  const visibleRows = rows.filter(item => saved[item.key] !== item.fingerprint);
  const remainingTotal = Math.max(0, total - (rows.length - visibleRows.length));
  const [activeKey, setActiveKey] = useState<string>();
  const pendingDecisions = useRef(new Map<string, { preview: ReviewPreviewDTO; idempotencyKey: string; reason: string }>());
  const inFlight = useRef(false);
  const lastAction = useRef<'same-person' | 'not-duplicate'>('same-person');
  async function decide(item: ReviewCase, action: 'same-person' | 'not-duplicate') {
    if (inFlight.current) return;
    inFlight.current = true;
    lastAction.current = action;
    setActiveKey(item.key); setBusy(true); setNotice(''); setModalError(false); setModalOpen(true);
    try {
      let pending = pendingDecisions.current.get(item.key);
      if (!pending) {
        const result: ReviewPreviewDTO = await request({ operation: 'preview', key: item.key, fingerprint: item.fingerprint, action, selectedAttendeeIds: action === 'same-person' ? item.candidates.length === 2 ? item.candidates.map(candidate => candidate.id) : selected[item.key] ?? [] : [] });
        if (result.impact.blockers.length) throw new Error(result.impact.blockers.join('; '));
        pending = { preview: result, idempotencyKey: crypto.randomUUID(), reason: action === 'same-person' ? 'User confirmed: Same person' : 'User marked this review item as not a duplicate' };
        pendingDecisions.current.set(item.key, pending);
        setRetryItem(item.key);
      }
      const confirmation = { operation: 'confirm', id: pending.preview.id, revision: pending.preview.revision, inputDigest: pending.preview.inputDigest, idempotencyKey: pending.idempotencyKey, reason: pending.reason };
      let result = await request(confirmation);
      // Continue bounded batches automatically while they make progress. Stop
      // on a real failure/no progress; keep the identical durable retry intact.
      for (let batch = 1; batch < 5 && result.projections === 'failed' && result.repairProgress > 0; batch++) {
        setNotice(`Profiles merged. Updating remaining events (${result.remainingRepairs})…`);
        result = await request(confirmation);
      }
      if (result.projections === 'failed') throw new Error(result.error || 'Profiles merged; some event updates are pending. Retry update to continue.');
      setSaved(previous => ({ ...previous, [item.key]: pending.preview.case.fingerprint }));
      setNotice(pending.preview.action === 'same-person' ? 'Decision saved.' : 'Marked as not a duplicate.');
      pendingDecisions.current.delete(item.key); setRetryItem(undefined);
      setSelected({});
      // Dismissal changes only this item, not other profiles/fingerprints.
      // Refresh an event queue only when this was its last visible item so the
      // server can navigate back to the event. Global queues stay interactive.
      if (pending.preview.action === 'same-person' || eventId && remainingTotal <= 1) refreshQueue();
    } catch (error) {
      if (error instanceof ReviewRequestError && error.code === 'STALE') {
        // A rejected stale confirmation did not apply this decision. Do not
        // keep retrying its obsolete preview or auto-approve changed evidence.
        pendingDecisions.current.delete(item.key);
        setRetryItem(undefined);
        setActiveKey(undefined);
        setNotice('Matches changed after an update. Reloading them now; check the updated records before choosing again.');
        refreshQueue();
      } else {
        setModalError(true);
        setNotice(error instanceof Error ? error.message : 'Unable to save. Please retry.');
      }
    }
    finally { setBusy(false); inFlight.current = false; }
  }
  async function request(body: object) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    try {
      const response = await fetch('/api/attendees/reviews', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: controller.signal });
      const result = await response.json();
      if (!response.ok) throw new ReviewRequestError(result.error ?? 'Unable to save. Please try again.', result.code);
      return result;
    } catch (error) {
      if (controller.signal.aborted) throw new Error('The request timed out. Its save status is unknown. Retry this update or reload matches before deciding again.');
      throw error;
    } finally { clearTimeout(timeout); }
  }
  useEffect(() => {
    if (!modalOpen || busy || refreshing || modalError) return;
    const timer = setTimeout(() => setModalOpen(false), 900);
    return () => clearTimeout(timer);
  }, [modalOpen, busy, refreshing, modalError, notice]);
  const href = (number: number) => `/attendees/reviews?${new URLSearchParams({ page: String(number), ...(eventId ? { eventId } : {}) })}`;
  const buttonClass = 'rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium hover:bg-gray-50 disabled:opacity-40';
  return <section className="space-y-6 text-mongodb-evergreen">
    <header>
      <Link href={eventId ? `/events/${eventId}` : '/attendees'} className="text-sm text-mongodb-forest underline">← {eventId ? 'Back to event' : 'Attendees'}</Link>
      <h1 className="mt-4 text-2xl font-bold">Are these the same person?</h1>
      <p className="mt-2 text-mongodb-slate">{remainingTotal} matches to review. Compare the profiles, then choose your answer. For groups larger than two, select the profiles to merge.</p>
      {!isAdmin && canEdit && <p className="mt-2 text-sm text-mongodb-slate">An administrator is needed to merge profiles.</p>}
    </header>
    <ReviewProgressModal open={modalOpen} working={busy || refreshing} error={modalError}
      message={busy ? notice || 'Saving your decision…' : refreshing ? 'Refreshing review list…' : notice || 'Review list refreshed.'}
      onClose={() => setModalOpen(false)}
      onRetry={modalError && activeKey && retryItem ? () => {
        const item = rows.find(row => row.key === activeKey);
        if (item) void decide(item, lastAction.current);
      } : undefined}
      onReload={() => { setModalError(false); setNotice(''); refreshQueue(); }} />
    {visibleRows.map(item => {
      const pair = item.candidates.length === 2;
      const ids = pair ? item.candidates.map(candidate => candidate.id) : selected[item.key] ?? [];
      return <article key={item.key} className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6 shadow-sm space-y-4">
        {item.eventId && <Link href={`/events/${item.eventId}`} prefetch={false} className="text-sm text-mongodb-forest underline">{item.eventName}</Link>}
        <fieldset disabled={busy || !canEdit || retryItem === item.key}>
          <legend className="sr-only">Possible duplicate profiles for {item.name}</legend>
          <div className="grid sm:grid-cols-2 gap-3">
            {item.candidates.map(candidate => {
              // Off-roster alone does not establish badge provenance. Only
              // label a badge record when its observed email belongs here.
              const badgeRecord = candidate.emails.some(email => item.emails.includes(email));
              const provenance = [
                ...(candidate.onRoster ? ['Event attendee list'] : []),
                ...(badgeRecord ? ['Badge record'] : []),
              ];
              const Wrapper = pair ? 'div' : 'label';
              return <Wrapper key={candidate.id} className={`flex items-start gap-3 rounded-lg border p-4 ${!pair ? 'cursor-pointer' : ''} ${!pair && ids.includes(candidate.id) ? 'border-mongodb-forest bg-mongodb-green/10' : 'border-gray-200'}`}>
                {!pair && <input type="checkbox" className="mt-1" aria-label={`Select ${candidate.name} ${candidate.emails[0] ?? candidate.id}`} checked={ids.includes(candidate.id)} onChange={event => setSelected(previous => ({ ...previous, [item.key]: event.target.checked ? [...(previous[item.key] ?? []), candidate.id] : (previous[item.key] ?? []).filter(id => id !== candidate.id) }))} />}
                <div className="min-w-0">
                  <h2 className="font-semibold"><Link href={`/attendees/${candidate.id}`} prefetch={false} className="underline">{candidate.name}</Link></h2>
                  <p className="break-all text-sm mt-1">{candidate.emails.join(', ') || 'No email recorded'}</p>
                  {candidate.company && <p className="text-sm text-mongodb-slate mt-1">{candidate.company}</p>}
                  <div className="flex flex-wrap gap-2 mt-2">{(provenance.length ? provenance : ['Attendee profile']).map(label => <span key={label} className="rounded-full bg-mongodb-mint/30 px-2 py-1 text-xs text-mongodb-forest">{label}</span>)}</div>
                  {badgeRecord && !!item.badges.length && <p className="mt-2 text-sm text-mongodb-slate">{item.badges.join(' · ')}</p>}
                </div>
              </Wrapper>;
            })}
          </div>
          {!item.candidates.length && <p className="text-sm text-mongodb-slate">No matching profiles found.</p>}
        </fieldset>
        {isAdmin && canEdit && item.candidates.length > 2 && <p className="text-sm text-mongodb-slate">Select at least two profiles. Same person merges them immediately.</p>}
        {item.candidateLimitReached && <p className="text-sm text-mongodb-slate">More possible matches exist. Open a profile to check before deciding.</p>}
        {canEdit && <div className="flex flex-wrap gap-2">
          {retryItem === item.key ? !modalOpen && <button disabled={busy} onClick={() => { setModalOpen(true); setModalError(true); }} className={buttonClass}>Retry update</button> : <>
          {isAdmin && item.candidates.length >= 2 && <>
            <button disabled={busy || ids.length < 2} onClick={() => decide(item, 'same-person')} className={`${buttonClass} bg-mongodb-green/20`}>Same person</button>
          </>}
          <button disabled={busy} onClick={() => decide(item, 'not-duplicate')} className={buttonClass}>Not a duplicate</button>
          </>}
        </div>}
      </article>;
    })}
    {!visibleRows.length && <p role="status" className="rounded-lg bg-white p-5">{eventId ? 'No more matches for this event.' : 'No more matches on this page.'}</p>}
    <nav aria-label="Review pages" className="flex gap-4 text-sm text-mongodb-forest">{page > 1 && <Link href={href(page - 1)}>Previous</Link>}{page * 25 < total && <Link href={href(page + 1)}>Next</Link>}<button type="button" disabled={busy} onClick={() => { setModalError(false); setNotice(''); refreshQueue(); }} className="underline">Reload matches</button></nav>
  </section>;
}
