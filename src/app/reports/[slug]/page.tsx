import { notFound } from 'next/navigation';
import { findReportBySlug } from '@/server/repositories/reportRepository';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';
import { resolveScopeToEvents, applyPresenterFilter, aggregateAttendees, computeScopeStats, aggregateBadges, collectQuotes, BadgeStats, EventQuote } from '@/lib/report-scope';
import { ReportDataSection } from '@/components/ReportDataSection';

type PageParams = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: PageParams) {
  const { slug } = await params;
  const report = await findReportBySlug(slug);
  if (!report || report.status !== 'published') return {};
  return { title: report.title, description: report.teaser };
}

export default async function PublicReportPage({ params }: PageParams) {
  const { slug } = await params;
  const report = await findReportBySlug(slug);
  if (!report || report.status !== 'published') notFound();

  const periodLabel = report.period.label
    ?? [report.period.fiscalYear, report.period.quarter].filter(Boolean).join(' ');

  let dataSection: {
    badges: BadgeStats[];
    stats: ReturnType<typeof computeScopeStats>;
    quotes: EventQuote[];
  } | null = null;
  if (report.scope) {
    const rawEvents = await resolveScopeToEvents(report.scope);
    const events = await applyPresenterFilter(rawEvents, report.presenter);
    const attendees = await aggregateAttendees(events);
    const badges = await aggregateBadges(events, attendees, report.presenter);
    dataSection = {
      badges,
      stats: computeScopeStats(events, attendees),
      quotes: collectQuotes(events),
    };
  }

  return (
    <div className="min-h-screen bg-mongodb-mist">
      <div className="max-w-4xl mx-auto px-4 py-12 sm:px-6">
        {/* Header */}
        <div className="mb-10">
          <p className="text-xs font-medium text-mongodb-slate uppercase tracking-widest mb-3">{periodLabel}</p>
          <h1 className="text-3xl font-bold text-mongodb-evergreen mb-6 leading-tight">{report.title}</h1>
          <div className="border-l-4 border-mongodb-green pl-5">
            <p className="text-base text-mongodb-slate leading-relaxed italic">{report.teaser}</p>
          </div>
        </div>

        <hr className="border-gray-200 mb-10" />

        {/* Content */}
        <article className="prose prose-slate max-w-none
          prose-headings:text-mongodb-evergreen
          prose-h1:text-2xl prose-h1:font-bold prose-h1:mt-10 prose-h1:mb-4
          prose-h2:text-xl prose-h2:font-semibold prose-h2:mt-8 prose-h2:mb-3
          prose-h3:text-base prose-h3:font-semibold prose-h3:mt-6 prose-h3:mb-2
          prose-p:text-gray-700 prose-p:leading-relaxed
          prose-strong:text-mongodb-evergreen
          prose-blockquote:border-l-4 prose-blockquote:border-mongodb-green/60 prose-blockquote:bg-mongodb-mint/50 prose-blockquote:rounded-r-lg prose-blockquote:py-3 prose-blockquote:px-5 prose-blockquote:my-6 prose-blockquote:not-italic
          prose-blockquote:text-mongodb-forest prose-blockquote:text-base prose-blockquote:font-normal prose-blockquote:leading-relaxed
          [&_blockquote_p:first-of-type]:before:content-none [&_blockquote_p:last-of-type]:after:content-none
          [&_blockquote_blockquote]:border-l-[6px] [&_blockquote_blockquote]:border-mongodb-green [&_blockquote_blockquote]:bg-mongodb-mint [&_blockquote_blockquote]:rounded-r-xl [&_blockquote_blockquote]:py-5 [&_blockquote_blockquote]:px-7 [&_blockquote_blockquote]:my-8 [&_blockquote_blockquote]:italic
          [&_blockquote_blockquote]:text-mongodb-evergreen [&_blockquote_blockquote]:text-xl [&_blockquote_blockquote]:font-medium [&_blockquote_blockquote]:leading-relaxed [&_blockquote_blockquote]:shadow-md [&_blockquote_blockquote]:not-prose
          prose-table:text-sm
          prose-th:text-mongodb-evergreen prose-th:font-semibold prose-th:bg-mongodb-mist
          prose-td:text-gray-700
          prose-code:text-mongodb-forest prose-code:bg-mongodb-mint/60 prose-code:rounded prose-code:px-1 prose-code:text-xs
          prose-pre:bg-mongodb-evergreen prose-pre:text-mongodb-green
        ">
          <ReactMarkdown
            remarkPlugins={[remarkGfm, remarkBreaks]}
            components={{
              a: ({ href, children }) => (
                <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
              ),
              h1: () => null,
            }}
          >
            {report.content}
          </ReactMarkdown>
        </article>

        {dataSection && (
          <ReportDataSection
            badges={dataSection.badges}
            stats={dataSection.stats}
            quotes={dataSection.quotes}
          />
        )}

        {/* Footer */}
        <div className="mt-16 pt-8 border-t border-gray-200">
          <div className="flex items-center gap-3">
            <div className="w-6 h-6 bg-mongodb-green rounded flex items-center justify-center">
              <svg className="w-4 h-4 text-mongodb-evergreen" fill="currentColor" viewBox="0 0 24 24">
                <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z"/>
              </svg>
            </div>
            <span className="text-sm text-mongodb-slate">MongoDB Developer Relations</span>
          </div>
        </div>
      </div>
    </div>
  );
}
