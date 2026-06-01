'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { IReport } from '@/server/models/report';
import { WithId } from 'mongodb';
import { ScopePicker, PickerPlan, PickerEvent, ScopeValue } from '@/components/ScopePicker';
import { PresenterSelect } from '@/components/PresenterSelect';

interface ReportFormProps {
  report?: WithId<IReport>;
  plans: PickerPlan[];
  events: PickerEvent[];
  fiscalYears: string[];
}

function toSlug(title: string) {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-');
}

function deriveInitialScope(report: WithId<IReport> | undefined): ScopeValue | null {
  if (!report?.scope) return null;
  if (report.scope.type === 'custom') {
    // After JSON serialization, ObjectIds become hex strings.
    return {
      type: 'custom',
      planIds: (report.scope.planIds as unknown as string[]).map(String),
      eventIds: (report.scope.eventIds as unknown as string[]).map(String),
    };
  }
  return {
    type: 'period',
    fiscalYear: report.scope.fiscalYear,
    ...(report.scope.quarter ? { quarter: report.scope.quarter } : {}),
  };
}

export function ReportForm({ report, plans, events, fiscalYears }: ReportFormProps) {
  const router = useRouter();
  const isEditing = !!report;

  const [title, setTitle] = useState(report?.title ?? '');
  const [slug, setSlug] = useState(report?.slug ?? '');
  const [teaser, setTeaser] = useState(report?.teaser ?? '');
  const [content, setContent] = useState(report?.content ?? '');
  const [status, setStatus] = useState<'draft' | 'published'>(report?.status ?? 'draft');
  const [fiscalYear, setFiscalYear] = useState(report?.period.fiscalYear ?? '');
  const [quarter, setQuarter] = useState(report?.period.quarter ?? '');
  const [periodLabel, setPeriodLabel] = useState(report?.period.label ?? '');
  const [scope, setScope] = useState<ScopeValue | null>(deriveInitialScope(report));
  const [presenter, setPresenter] = useState(report?.presenter ?? '');
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(isEditing);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [regenerating, setRegenerating] = useState<'title' | 'teaser' | 'content' | null>(null);

  const publicUrl = typeof window !== 'undefined'
    ? `${window.location.origin}/reports/${report?.slug ?? slug}`
    : `/reports/${report?.slug ?? slug}`;

  const handleTitleChange = (value: string) => {
    setTitle(value);
    if (!slugManuallyEdited) {
      setSlug(toSlug(value));
    }
  };

  const handleSlugChange = (value: string) => {
    setSlug(value.toLowerCase().replace(/[^a-z0-9-]/g, ''));
    setSlugManuallyEdited(true);
  };

  const handleCopyUrl = () => {
    navigator.clipboard.writeText(publicUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const regenerateField = async (field: 'title' | 'teaser' | 'content') => {
    if (!scope) {
      setError('Set a data scope before regenerating.');
      return;
    }
    setRegenerating(field);
    setError(null);
    try {
      const res = await fetch(`/api/reports/generate-${field}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope, ...(presenter ? { presenter } : {}) }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error ?? `Failed to regenerate ${field}`);
      }
      const data = await res.json();
      if (field === 'title') setTitle(data.title);
      else if (field === 'teaser') setTeaser(data.teaser);
      else if (field === 'content') setContent(data.content);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to regenerate ${field}`);
    } finally {
      setRegenerating(null);
    }
  };

  const handleCopyTeaser = () => {
    const text = `${teaser}\n\n${publicUrl}`;
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleSave = async () => {
    setIsSaving(true);
    setError(null);

    const body = {
      title,
      slug,
      teaser,
      content,
      status,
      period: {
        fiscalYear,
        ...(quarter && { quarter }),
        ...(periodLabel && { label: periodLabel }),
      },
      ...(scope ? { scope } : {}),
      presenter: presenter || '',
    };

    try {
      const res = isEditing
        ? await fetch(`/api/reports/${report._id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        : await fetch('/api/reports', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error ?? 'Failed to save report');
      }

      if (!isEditing) {
        const created = await res.json();
        router.push(`/reports/${created._id}/edit`);
      } else {
        router.refresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!report) return;
    setIsDeleting(true);
    try {
      const res = await fetch(`/api/reports/${report._id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Failed to delete');
      router.push('/reports');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete');
      setIsDeleting(false);
    }
  };

  const initialScope = deriveInitialScope(report);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
      {/* Main form */}
      <div className="lg:col-span-2 space-y-6">
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-sm font-medium text-mongodb-evergreen">Title</label>
            <RegenButton field="title" busy={regenerating === 'title'} onClick={() => regenerateField('title')} disabled={!scope} />
          </div>
          <input
            type="text"
            value={title}
            onChange={e => handleTitleChange(e.target.value)}
            className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-mongodb-green"
            placeholder="MongoDB LATAM Enablement Report — FY27 Q1"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-mongodb-evergreen mb-1">Slug</label>
          <div className="flex items-center gap-2">
            <span className="text-sm text-mongodb-slate shrink-0">/reports/</span>
            <input
              type="text"
              value={slug}
              onChange={e => handleSlugChange(e.target.value)}
              className="flex-1 px-3 py-2 border border-gray-200 rounded-lg text-sm font-mono focus:outline-none focus:ring-2 focus:ring-mongodb-green"
              placeholder="q1-2026-latam-enablement"
            />
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-sm font-medium text-mongodb-evergreen">Teaser</label>
            <RegenButton field="teaser" busy={regenerating === 'teaser'} onClick={() => regenerateField('teaser')} disabled={!scope} />
          </div>
          <p className="text-xs text-mongodb-slate mb-2">Shared alongside the link. Regenerate pulls fresh data only; your edits are kept until you click.</p>
          <textarea
            value={teaser}
            onChange={e => setTeaser(e.target.value)}
            rows={4}
            className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-mongodb-green resize-none"
            placeholder="Two to four sentences leading with specific numbers."
          />
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-sm font-medium text-mongodb-evergreen">Content</label>
            <RegenButton field="content" busy={regenerating === 'content'} onClick={() => regenerateField('content')} disabled={!scope} />
          </div>
          <p className="text-xs text-mongodb-slate mb-2">Markdown supported. Regenerate replaces the entire content from the current scope.</p>
          <textarea
            value={content}
            onChange={e => setContent(e.target.value)}
            rows={28}
            className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm font-mono focus:outline-none focus:ring-2 focus:ring-mongodb-green resize-y"
            placeholder="## Executive Summary..."
          />
        </div>

        {error && (
          <p className="text-sm text-red-600">{error}</p>
        )}

        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={handleSave}
            disabled={isSaving || !title || !slug || !teaser || !content || !fiscalYear}
            className="px-5 py-2.5 bg-mongodb-green text-mongodb-evergreen font-medium rounded-lg hover:bg-mongodb-green/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isSaving ? 'Saving...' : isEditing ? 'Save changes' : 'Create report'}
          </button>

          {isEditing && (
            confirmDelete ? (
              <div className="flex items-center gap-3">
                <span className="text-sm text-gray-500">Are you sure?</span>
                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={isDeleting}
                  className="px-4 py-2 bg-red-600 text-white text-sm font-medium rounded-lg hover:bg-red-700 transition-colors disabled:opacity-50"
                >
                  {isDeleting ? 'Deleting...' : 'Yes, delete'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="text-sm text-mongodb-slate hover:text-mongodb-evergreen transition-colors"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="text-sm text-red-500 hover:text-red-700 transition-colors"
              >
                Delete report
              </button>
            )
          )}
        </div>
      </div>

      {/* Sidebar */}
      <div className="space-y-6">
        {/* Data scope */}
        <div className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">
          <h3 className="text-sm font-semibold text-mongodb-evergreen">Data scope</h3>
          <ScopePicker
            plans={plans}
            events={events}
            fiscalYears={fiscalYears}
            initialMode={initialScope?.type ?? 'period'}
            initialPlanIds={initialScope?.type === 'custom' ? initialScope.planIds : []}
            initialEventIds={initialScope?.type === 'custom' ? initialScope.eventIds : []}
            initialFiscalYear={initialScope?.type === 'period' ? initialScope.fiscalYear : ''}
            initialQuarter={initialScope?.type === 'period' ? (initialScope.quarter ?? '') : ''}
            onChange={setScope}
          />
          <PresenterSelect value={presenter} onChange={setPresenter} />
        </div>

        {/* Status + period */}
        <div className="bg-white rounded-xl border border-gray-200 p-5 space-y-4">
          <h3 className="text-sm font-semibold text-mongodb-evergreen">Settings</h3>

          <div>
            <label className="block text-xs font-medium text-mongodb-slate mb-1 uppercase tracking-wider">Status</label>
            <select
              value={status}
              onChange={e => setStatus(e.target.value as 'draft' | 'published')}
              className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-mongodb-green"
            >
              <option value="draft">Draft</option>
              <option value="published">Published</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-mongodb-slate mb-1 uppercase tracking-wider">Fiscal Year</label>
            <input
              type="text"
              value={fiscalYear}
              onChange={e => setFiscalYear(e.target.value)}
              className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-mongodb-green"
              placeholder="FY27"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-mongodb-slate mb-1 uppercase tracking-wider">Quarter</label>
            <input
              type="text"
              value={quarter}
              onChange={e => setQuarter(e.target.value)}
              className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-mongodb-green"
              placeholder="Q1"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-mongodb-slate mb-1 uppercase tracking-wider">Period label</label>
            <input
              type="text"
              value={periodLabel}
              onChange={e => setPeriodLabel(e.target.value)}
              className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-mongodb-green"
              placeholder="Q1 2026 LATAM"
            />
          </div>
        </div>

        {/* Share panel — only when editing a published report */}
        {isEditing && report.status === 'published' && (
          <div className="bg-mongodb-mint rounded-xl border border-mongodb-forest/10 p-5 space-y-4">
            <h3 className="text-sm font-semibold text-mongodb-forest">Share this report</h3>

            <div>
              <p className="text-xs font-medium text-mongodb-forest/70 uppercase tracking-wider mb-2">Teaser</p>
              <p className="text-sm text-mongodb-evergreen leading-relaxed">{teaser}</p>
            </div>

            <div>
              <p className="text-xs font-medium text-mongodb-forest/70 uppercase tracking-wider mb-2">Public URL</p>
              <p className="text-xs font-mono text-mongodb-evergreen break-all bg-white/60 rounded-lg px-3 py-2">{publicUrl}</p>
            </div>

            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={handleCopyUrl}
                className="w-full px-3 py-2 text-sm font-medium text-mongodb-forest bg-white/60 hover:bg-white/90 rounded-lg transition-colors"
              >
                {copied ? 'Copied!' : 'Copy URL'}
              </button>
              <button
                type="button"
                onClick={handleCopyTeaser}
                className="w-full px-3 py-2 text-sm font-medium text-mongodb-evergreen bg-mongodb-green hover:bg-mongodb-green/90 rounded-lg transition-colors"
              >
                Copy teaser + URL
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function RegenButton({ field, busy, onClick, disabled }: { field: string; busy: boolean; onClick: () => void; disabled: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy || disabled}
      title={disabled ? 'Set a data scope first' : `Regenerate ${field} from scope data`}
      className="text-xs text-mongodb-forest hover:text-mongodb-evergreen transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1"
    >
      {busy ? (
        <>
          <svg className="w-3 h-3 animate-spin" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
          </svg>
          Regenerating...
        </>
      ) : (
        <>
          <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
          </svg>
          Regenerate
        </>
      )}
    </button>
  );
}
