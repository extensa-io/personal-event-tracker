'use client';

import { useActionState, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { EventType, EventStatus, Region, PresenterRole } from '@/server/models/enums';
import { QUARTERS, getCurrentPeriod, getFiscalYearOptions } from '@/lib/fiscal-year';
import { createEvent, updateEvent, type EventFormData } from '@/lib/actions/events';
import { ImportDropdown } from './ImportDropdown';
import { PresentationPicker, PRESENTATION_OTHER } from './PresentationPicker';
import { PresenterPicker, PRESENTER_OTHER } from './PresenterPicker';
import type { SurveyExtraction } from '@/lib/survey-prompt';
import type { IZoomStats } from '@/server/models/event';

interface Review {
  attendee: { name: string; email: string; company: string };
  text: string;
  sourceText?: string;
  sessionTitle?: string;
}

interface Insight {
  name: string;
  email: string;
  text: string;
}

interface FileItem {
  name: string;
  link: string;
}

interface Badge {
  name: string;
  link: string;
  totalEarned: number;
}

interface SessionItem {
  _id?: string;
  handsOn: boolean;
  presentationId: string;
  presentationName: string;
  presenterId: string;
  presenterName: string;
  presenterRole: string;
  link: string;
  badges: Badge[];
}

interface PresentationOption {
  _id: string;
  name: string;
}

interface PresenterOption {
  _id: string;
  name: string;
  role: string;
}

interface EventFormProps {
  event?: {
    _id: string;
    name: string;
    type: string;
    status: string;
    duration?: { hours: number; minutes: number };
    location: { virtual?: boolean; city: string; country: string; region: string };
    language: string;
    period: { date: string; fiscalYear: string; quarter: string };
    landingPage: string;
    report?: {
      nps?: number;
      csat?: number;
      betterEquipped?: number;
      attendees?: { total?: number; badgedAttendees?: number };
      reviews?: Review[];
      insights?: Insight[];
    };
    files?: FileItem[];
    sessions?: {
      _id?: string;
      handsOn?: boolean;
      presentation?: { _id?: string; name: string };
      presenter?: { _id?: string; name: string; role: string };
      link: string;
      badges?: Badge[];
    }[];
    badgedUsers?: { name: string; emails: string[]; badges: string[] }[];
    zoomStats?: IZoomStats;
    eventAttendees?: { attendeeId: string; engagement: 'premium' | 'meaningful' | 'low' | 'registered' }[];
    badgeEarnerAssignments?: { emails: string[]; attendeeId: string | null }[];
    attendeeIdentityRevision?: number;
  };
  isDuplicate?: boolean;
}

export function EventForm({ event, isDuplicate }: EventFormProps) {
  const router = useRouter();
  const isEditing = !!event && !isDuplicate;
  const fiscalYears = getFiscalYearOptions();
  const currentPeriod = getCurrentPeriod();

  const [reviews, setReviews] = useState<Review[]>(
    event?.report?.reviews?.filter(r => r.text || r.attendee?.name) || []
  );

  const [insights, setInsights] = useState<Insight[]>(
    event?.report?.insights?.filter(i => i.text) || []
  );

  const [files, setFiles] = useState<FileItem[]>(
    event?.files?.filter(f => f.name || f.link) || []
  );

  const [sessions, setSessions] = useState<SessionItem[]>(
    event?.sessions?.map(s => ({
      ...(isEditing && s._id ? { _id: s._id } : {}),
      handsOn: s.handsOn === true,
      presentationId: s.presentation?._id || '',
      presentationName: s.presentation?.name || '',
      presenterId: s.presenter?._id || '',
      presenterName: s.presenter?.name || '',
      presenterRole: s.presenter?.role || '',
      link: s.link || '',
      badges: s.badges || [],
    })).filter(s => s.presentationName || s.link) || []
  );

  const [presentations, setPresentations] = useState<PresentationOption[]>([]);
  const [presenters, setPresenters] = useState<PresenterOption[]>([]);

  useEffect(() => {
    fetch('/api/presentations')
      .then(r => (r.ok ? r.json() : []))
      .then((list: PresentationOption[]) => setPresentations(list))
      .catch(() => setPresentations([]));
  }, []);

  useEffect(() => {
    fetch('/api/presenters')
      .then(r => (r.ok ? r.json() : []))
      .then((list: PresenterOption[]) => setPresenters(list))
      .catch(() => setPresenters([]));
  }, []);

  const [eventType, setEventType] = useState(event?.type || '');
  const [durationHours, setDurationHours] = useState(event?.duration?.hours ?? 0);
  const [durationMinutes, setDurationMinutes] = useState(event?.duration?.minutes ?? 0);
  const [, setZoomStats] = useState<IZoomStats | null>(event?.zoomStats || null);
  const [isVirtual, setIsVirtual] = useState(event?.location?.virtual || false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [badgedAttendees, setBadgedAttendees] = useState(event?.report?.attendees?.badgedAttendees || 0);
  const [nps, setNps] = useState(event?.report?.nps || 0);
  const [csat, setCsat] = useState(event?.report?.csat || 0);
  const [betterEquipped, setBetterEquipped] = useState(event?.report?.betterEquipped || 0);
  const [attendeesTotal, setAttendeesTotal] = useState(event?.report?.attendees?.total || 0);

  const addReview = () => {
    setReviews([...reviews, { attendee: { name: '', email: '', company: '' }, text: '' }]);
  };

  const removeReview = (index: number) => {
    setReviews(reviews.filter((_, i) => i !== index));
  };

  const updateReview = (index: number, field: string, value: string) => {
    const updated = [...reviews];
    if (field.startsWith('attendee.')) {
      const subField = field.split('.')[1] as keyof Review['attendee'];
      updated[index] = { ...updated[index], attendee: { ...updated[index].attendee, [subField]: value } };
    } else {
      updated[index] = { ...updated[index], [field]: value };
    }
    setReviews(updated);
  };

  const [isAnalyzingSurvey, setIsAnalyzingSurvey] = useState(false);
  const [polishingInsight, setPolishingInsight] = useState<number | null>(null);

  const polishInsight = async (index: number) => {
    const text = insights[index]?.text;
    if (!text?.trim() || polishingInsight !== null) return;
    setPolishingInsight(index);
    try {
      const res = await fetch('/api/polish-insight', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      if (!res.ok) {
        const err = await res.json();
        alert(err.error || 'Failed to polish insight');
        return;
      }
      const data = await res.json();
      updateInsight(index, 'text', data.text);
    } finally {
      setPolishingInsight(null);
    }
  };

  const addInsight = () => {
    setInsights([...insights, { name: '', email: '', text: '' }]);
  };

  const removeInsight = (index: number) => {
    setInsights(insights.filter((_, i) => i !== index));
  };

  const updateInsight = (index: number, field: keyof Insight, value: string) => {
    const updated = [...insights];
    updated[index] = { ...updated[index], [field]: value };
    setInsights(updated);
  };

  const addFile = () => {
    setFiles([...files, { name: '', link: '' }]);
  };

  const removeFile = (index: number) => {
    setFiles(files.filter((_, i) => i !== index));
  };

  const updateFile = (index: number, field: keyof FileItem, value: string) => {
    const updated = [...files];
    updated[index] = { ...updated[index], [field]: value };
    setFiles(updated);
  };

  const addSession = () => {
    setSessions([...sessions, { handsOn: false, presentationId: '', presentationName: '', presenterId: '', presenterName: '', presenterRole: '', link: '', badges: [] }]);
  };

  const updateSessionPresentation = (index: number, next: { presentationId: string; presentationName: string }) => {
    const updated = [...sessions];
    updated[index] = { ...updated[index], ...next };
    setSessions(updated);
  };

  const updateSessionPresenter = (
    index: number,
    next: { presenterId: string; presenterName: string; presenterRole: string }
  ) => {
    const updated = [...sessions];
    updated[index] = { ...updated[index], ...next };
    setSessions(updated);
  };

  const removeSession = (index: number) => {
    setSessions(sessions.filter((_, i) => i !== index));
  };

  const updateSession = (index: number, field: keyof SessionItem, value: string | boolean) => {
    const updated = [...sessions];
    updated[index] = { ...updated[index], [field]: value };
    setSessions(updated);
  };

  const addBadge = (sessionIndex: number) => {
    const updated = [...sessions];
    updated[sessionIndex].badges = [...updated[sessionIndex].badges, { name: '', link: '', totalEarned: 0 }];
    setSessions(updated);
  };

  const removeBadge = (sessionIndex: number, badgeIndex: number) => {
    const updated = [...sessions];
    updated[sessionIndex].badges = updated[sessionIndex].badges.filter((_, i) => i !== badgeIndex);
    setSessions(updated);
  };

  const updateBadge = (sessionIndex: number, badgeIndex: number, field: keyof Badge, value: string | number) => {
    const updated = [...sessions];
    updated[sessionIndex].badges[badgeIndex] = {
      ...updated[sessionIndex].badges[badgeIndex],
      [field]: field === 'totalEarned' ? Number(value) : value
    };
    setSessions(updated);
  };

  const refreshBadges = async () => {
    if (!event?._id || isRefreshing) return;
    setIsRefreshing(true);
    try {
      const res = await fetch(`/api/events/${event._id}/refresh-badges`, { method: 'POST' });
      if (!res.ok) {
        const err = await res.json();
        alert(err.error || 'Failed to refresh badges');
        return;
      }
      const data = await res.json();
      setBadgedAttendees(data.badgedAttendees);

      // Re-fetch the event to get updated session badge counts
      const eventRes = await fetch(`/api/events/${event._id}`);
      if (eventRes.ok) {
        const updatedEvent = await eventRes.json();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const updatedSessions: SessionItem[] = (updatedEvent.sessions || []).map((ds: any) => ({
          _id: ds._id,
          handsOn: ds.handsOn === true,
          presentationId: ds.presentation?._id || '',
          presentationName: ds.presentation?.name || '',
          presenterName: ds.presenter?.name || '',
          presenterRole: ds.presenter?.role || '',
          link: ds.link || '',
          badges: (ds.badges || []).map((b: Badge) => ({
            name: b.name || '',
            link: b.link || '',
            totalEarned: b.totalEarned || 0,
          })),
        }));
        setSessions(updatedSessions);
      }
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleSurveyImport = (data: SurveyExtraction) => {
    if (data.nps !== null) setNps(data.nps);
    if (data.csat !== null) setCsat(data.csat);
    if (data.betterEquipped !== null) setBetterEquipped(data.betterEquipped);
    setReviews(data.reviews);
    // Replace both collections, including an empty result, so a re-import
    // cannot leave stale feedback from a previous survey.
    setInsights(data.insights);
  };

  const handleAttendeesImported = (result: { premium: number; meaningful: number; low: number; registered: number; zoomStats?: IZoomStats }) => {
    setAttendeesTotal(result.premium);
    if (result.zoomStats) setZoomStats(result.zoomStats);
  };

  const resolvePresentationId = async (name: string): Promise<string | null> => {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const known = presentations.find(p => p.name.toLowerCase() === trimmed.toLowerCase());
    if (known) return known._id;
    const res = await fetch('/api/presentations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: trimmed }),
    });
    if (res.ok) {
      const created = (await res.json()) as PresentationOption;
      setPresentations(prev => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
      return created._id;
    }
    if (res.status === 409) {
      const refreshed = await fetch('/api/presentations').then(r => r.json()) as PresentationOption[];
      setPresentations(refreshed);
      const match = refreshed.find(p => p.name.toLowerCase() === trimmed.toLowerCase());
      return match?._id || null;
    }
    return null;
  };

  const resolvePresenterId = async (
    name: string,
    role: string
  ): Promise<string | null> => {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const known = presenters.find(p => p.name.toLowerCase() === trimmed.toLowerCase());
    if (known) return known._id;
    const res = await fetch('/api/presenters', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: trimmed, role }),
    });
    if (res.ok) {
      const created = (await res.json()) as PresenterOption;
      setPresenters(prev => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
      return created._id;
    }
    if (res.status === 409) {
      const refreshed = await fetch('/api/presenters').then(r => r.json()) as PresenterOption[];
      setPresenters(refreshed);
      const match = refreshed.find(p => p.name.toLowerCase() === trimmed.toLowerCase());
      return match?._id || null;
    }
    return null;
  };

  const handleSubmit = async (prevState: unknown, formData: FormData) => {
    // Resolve any "Other" presentations/presenters by creating them in their
    // collections first, so the session embeds a real _id.
    const resolvedSessions = await Promise.all(
      sessions.map(async s => {
        let next = s;
        if (next.presentationId === PRESENTATION_OTHER && next.presentationName.trim()) {
          const id = await resolvePresentationId(next.presentationName);
          if (id) {
            next = { ...next, presentationId: id, presentationName: next.presentationName.trim() };
          }
        } else if (!next.presentationId && next.presentationName.trim()) {
          // Legacy session stored only a name. Re-link it by name on save rather
          // than writing the session back without a presentation._id.
          const match = presentations.find(
            p => p.name.toLowerCase() === next.presentationName.trim().toLowerCase()
          );
          if (match) next = { ...next, presentationId: match._id };
        }
        if (next.presenterId === PRESENTER_OTHER && next.presenterName.trim()) {
          const id = await resolvePresenterId(next.presenterName, next.presenterRole);
          if (id) {
            next = { ...next, presenterId: id, presenterName: next.presenterName.trim() };
          }
        } else if (!next.presenterId && next.presenterName.trim()) {
          // Legacy session stored only a name. Re-link it by name on save rather
          // than writing the session back without a presenter._id.
          const match = presenters.find(
            p => p.name.toLowerCase() === next.presenterName.trim().toLowerCase()
          );
          if (match) next = { ...next, presenterId: match._id };
        }
        return next;
      })
    );

    const data: EventFormData = {
      name: formData.get('name') as string,
      type: eventType,
      status: formData.get('status') as string,
      duration: { hours: durationHours, minutes: durationMinutes },
      location: {
        virtual: isVirtual,
        city: isVirtual ? '' : formData.get('city') as string,
        country: isVirtual ? '' : formData.get('country') as string,
        region: formData.get('region') as string,
      },
      language: formData.get('language') as string,
      period: {
        date: formData.get('date') as string,
        fiscalYear: formData.get('fiscalYear') as string,
        quarter: formData.get('quarter') as string,
      },
      landingPage: formData.get('landingPage') as string,
      report: {
        nps,
        csat,
        betterEquipped,
        attendees: {
          total: attendeesTotal,
          badgedAttendees: badgedAttendees,
        },
        reviews: reviews.filter(r => r.text || r.attendee.name),
        insights: insights.filter(i => i.text),
      },
      files: files.filter(f => f.name || f.link),
      sessions: resolvedSessions.filter(s => s.presentationName || s.link).map(s => ({
        ...(s._id ? { _id: s._id } : {}),
        handsOn: s.handsOn,
        presentation: s.presentationId && s.presentationId !== PRESENTATION_OTHER
          ? { _id: s.presentationId, name: s.presentationName }
          : { name: s.presentationName },
        presenter: s.presenterId && s.presenterId !== PRESENTER_OTHER
          ? { _id: s.presenterId, name: s.presenterName, role: s.presenterRole }
          : { name: s.presenterName, role: s.presenterRole },
        link: s.link,
        badges: s.badges.filter(b => b.name || b.link),
      })),
    };

    if (isEditing) {
      await updateEvent(event._id, data);
    } else {
      await createEvent(data);
    }
  };

  const [, formAction, isPending] = useActionState(handleSubmit, null);

  return (
    <form action={formAction} className="space-y-8">
      {/* Event Details */}
      <div className="bg-white rounded-xl p-6 border border-gray-100">
        <h2 className="text-lg font-semibold text-mongodb-evergreen mb-6">Event Details</h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="md:col-span-2">
            <label htmlFor="name" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
              Event Name *
            </label>
            <input
              type="text"
              id="name"
              name="name"
              required
              defaultValue={isDuplicate && event?.name ? `${event.name} (Copy)` : event?.name}
              className="block w-full px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent"
              placeholder="e.g., RBC MongoDB Day 2026"
            />
          </div>

          <div>
            <label htmlFor="type" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
              Event Type *
            </label>
            <select
              id="type"
              name="type"
              required
              value={eventType}
              onChange={(e) => setEventType(e.target.value)}
              className="block w-full px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent cursor-pointer"
            >
              <option value="">Select type...</option>
              {Object.values(EventType).sort((a, b) => a.localeCompare(b)).map((type) => (
                <option key={type} value={type}>{type}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="status" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
              Status *
            </label>
            <select
              id="status"
              name="status"
              required
              defaultValue={event?.status || EventStatus.Scheduled}
              className="block w-full px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent cursor-pointer"
            >
              <option value="">Select status...</option>
              {Object.values(EventStatus).map((status) => (
                <option key={status} value={status}>{status}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
              Duration
            </label>
            <div className="flex gap-2">
              <select
                value={durationHours}
                onChange={(e) => setDurationHours(Number(e.target.value))}
                className="flex-1 px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent cursor-pointer"
              >
                {Array.from({ length: 13 }, (_, i) => i).map(h => (
                  <option key={h} value={h}>{h}h</option>
                ))}
              </select>
              <select
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(Number(e.target.value))}
                className="flex-1 px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent cursor-pointer"
              >
                {[0, 15, 30, 45].map(m => (
                  <option key={m} value={m}>{m}m</option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="language" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
              Language *
            </label>
            <select
              id="language"
              name="language"
              required
              defaultValue={event?.language || 'English'}
              className="block w-full px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent cursor-pointer"
            >
              <option value="English">English</option>
              <option value="Spanish">Spanish</option>
              <option value="French">French</option>
              <option value="Portuguese">Portuguese</option>
            </select>
          </div>

          <div className="md:col-span-2">
            <label htmlFor="landingPage" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
              Landing Page URL
            </label>
            <input
              type="url"
              id="landingPage"
              name="landingPage"
              defaultValue={event?.landingPage}
              className="block w-full px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent"
              placeholder="https://..."
            />
          </div>
        </div>
      </div>

      {/* Location */}
      <div className="bg-white rounded-xl p-6 border border-gray-100">
        <h2 className="text-lg font-semibold text-mongodb-evergreen mb-6">Location</h2>

        <div className="grid grid-cols-3 gap-6 mb-6">

          <div>
            <label htmlFor="city" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
              City {!isVirtual && '*'}
            </label>
            <input
              type="text"
              id="city"
              name="city"
              required={!isVirtual}
              disabled={isVirtual}
              defaultValue={event?.location.city}
              className={`block w-full px-4 py-2.5 border border-gray-200 rounded-lg text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent ${isVirtual ? 'bg-gray-100 text-gray-400 cursor-not-allowed' : 'bg-white'}`}
              placeholder={isVirtual ? 'N/A' : 'e.g., Montréal'}
            />
          </div>

          <div>
            <label htmlFor="country" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
              Country {!isVirtual && '*'}
            </label>
            <input
              type="text"
              id="country"
              name="country"
              required={!isVirtual}
              disabled={isVirtual}
              defaultValue={event?.location.country}
              className={`block w-full px-4 py-2.5 border border-gray-200 rounded-lg text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent ${isVirtual ? 'bg-gray-100 text-gray-400 cursor-not-allowed' : 'bg-white'}`}
              placeholder={isVirtual ? 'N/A' : 'e.g., Canada'}
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
              &nbsp;
            </label>
            <label className="flex items-center gap-2 h-[42px] cursor-pointer">
              <input
                type="checkbox"
                checked={isVirtual}
                onChange={(e) => setIsVirtual(e.target.checked)}
                className="w-4 h-4 text-mongodb-green border-gray-300 rounded focus:ring-mongodb-green cursor-pointer"
              />
              <span className="text-sm text-mongodb-evergreen">Virtual Event</span>
            </label>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-6">
          <div>
            <label htmlFor="region" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
              Region *
            </label>
            <select
              id="region"
              name="region"
              required
              defaultValue={event?.location.region}
              className="block w-full px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent cursor-pointer"
            >
              <option value="">Select region...</option>
              {Object.values(Region).map((region) => (
                <option key={region} value={region}>{region}</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Period */}
      <div className="bg-white rounded-xl p-6 border border-gray-100">
        <h2 className="text-lg font-semibold text-mongodb-evergreen mb-6">Period</h2>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div>
            <label htmlFor="date" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
              Date *
            </label>
            <input
              type="date"
              id="date"
              name="date"
              required
              defaultValue={event?.period.date}
              className="block w-full px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent"
            />
          </div>

          <div>
            <label htmlFor="fiscalYear" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
              Fiscal Year *
            </label>
            <select
              id="fiscalYear"
              name="fiscalYear"
              required
              defaultValue={event?.period.fiscalYear ?? currentPeriod.fiscalYear}
              className="block w-full px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent cursor-pointer"
            >
              <option value="">Select fiscal year...</option>
              {fiscalYears.map((fy) => (
                <option key={fy} value={fy}>{fy}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="quarter" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
              Quarter *
            </label>
            <select
              id="quarter"
              name="quarter"
              required
              defaultValue={event?.period.quarter ?? currentPeriod.quarter}
              className="block w-full px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent cursor-pointer"
            >
              <option value="">Select quarter...</option>
              {QUARTERS.map((q) => (
                <option key={q} value={q}>{q}</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Report */}
      <div className="bg-white rounded-xl p-6 border border-gray-100">
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-lg font-semibold text-mongodb-evergreen">Report</h2>
          {isEditing && (
            <ImportDropdown
              eventId={event._id}
              currentValues={{ nps, csat, betterEquipped }}
              onSurveyApply={handleSurveyImport}
              onAttendeesImported={handleAttendeesImported}
              onBusyChange={setIsAnalyzingSurvey}
            />
          )}
        </div>

        <div className={`transition-opacity ${isAnalyzingSurvey ? 'opacity-30 pointer-events-none' : ''}`}>
        <div className="grid grid-cols-3 gap-6 mb-6">
          <div>
            <label htmlFor="nps" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
              NPS
            </label>
            <input
              type="number"
              id="nps"
              name="nps"
              value={nps || ''}
              onChange={(e) => setNps(Number(e.target.value))}
              className="block w-full px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen text-right focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
              placeholder="0"
            />
          </div>

          <div>
            <label htmlFor="csat" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
              CSAT %
            </label>
            <input
              type="number"
              id="csat"
              name="csat"
              value={csat || ''}
              onChange={(e) => setCsat(Number(e.target.value))}
              className="block w-full px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen text-right focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
              placeholder="0"
            />
          </div>

          <div>
            <label htmlFor="betterEquipped" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
              Better Equipped %
            </label>
            <input
              type="number"
              id="betterEquipped"
              name="betterEquipped"
              value={betterEquipped || ''}
              onChange={(e) => setBetterEquipped(Number(e.target.value))}
              className="block w-full px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen text-right focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
              placeholder="0"
            />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-6 mb-8">
          <div>
            <label htmlFor="attendeesTotal" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
              Total Attendees
            </label>
            <input
              type="number"
              id="attendeesTotal"
              name="attendeesTotal"
              value={attendeesTotal || ''}
              onChange={(e) => setAttendeesTotal(Number(e.target.value))}
              className="block w-full px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen text-right focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
              placeholder="0"
            />
          </div>

          <div>
            <label htmlFor="attendeesBadged" className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider mb-2">
              Badged Attendees (unique)
            </label>
            <input
              type="number"
              id="attendeesBadged"
              name="attendeesBadged"
              value={badgedAttendees}
              onChange={(e) => setBadgedAttendees(Number(e.target.value))}
              className="block w-full px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen text-right focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
              placeholder="0"
            />
          </div>
        </div>

        {/* Reviews */}
        <div>
          <div className="flex items-center justify-between mb-4">
            <label className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider">
              Reviews
            </label>
            <button
              type="button"
              onClick={addReview}
              className="text-sm text-mongodb-forest hover:text-mongodb-green transition-colors flex items-center gap-1"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
              </svg>
              Add Review
            </button>
          </div>

          <div className="space-y-4">
            {reviews.map((review, index) => (
              <div key={index} className="p-4 bg-gray-50 rounded-lg">
                <div className="flex justify-between items-start mb-3">
                  <span className="text-xs font-medium text-mongodb-slate">Review {index + 1}</span>
                  <button
                    type="button"
                    onClick={() => removeReview(index)}
                    className="text-red-500 hover:text-red-700 transition-colors"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-3">
                  <input
                    type="text"
                    value={review.attendee.name}
                    onChange={(e) => updateReview(index, 'attendee.name', e.target.value)}
                    placeholder="Attendee name"
                    className="block w-full px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent"
                  />
                  <input
                    type="email"
                    value={review.attendee.email}
                    onChange={(e) => updateReview(index, 'attendee.email', e.target.value)}
                    placeholder="Email"
                    className="block w-full px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent"
                  />
                  <input
                    type="text"
                    value={review.attendee.company}
                    onChange={(e) => updateReview(index, 'attendee.company', e.target.value)}
                    placeholder="Company"
                    className="block w-full px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent"
                  />
                </div>
                <textarea
                  value={review.text}
                  onChange={(e) => updateReview(index, 'text', e.target.value)}
                  placeholder="Review text..."
                  rows={4}
                  className="block w-full px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent"
                />
              </div>
            ))}
            {reviews.length === 0 && (
              <p className="text-sm text-mongodb-slate text-center py-4">No reviews added yet.</p>
            )}
          </div>
        </div>

        {/* Insights */}
        <div className="mt-8 pt-8 border-t border-gray-200">
          <div className="flex items-center justify-between mb-4">
            <label className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider">
              Insights
            </label>
            <button
              type="button"
              onClick={addInsight}
              className="text-sm text-mongodb-forest hover:text-mongodb-green transition-colors flex items-center gap-1"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
              </svg>
              Add Insight
            </button>
          </div>

          <div className="space-y-4">
            {insights.map((insight, index) => (
              <div key={index} className="p-4 bg-gray-50 rounded-lg">
                <div className="flex justify-between items-start mb-3">
                  <span className="text-xs font-medium text-mongodb-slate">Insight {index + 1}</span>
                  <button
                    type="button"
                    onClick={() => removeInsight(index)}
                    className="text-red-500 hover:text-red-700 transition-colors"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-3">
                  <input
                    type="text"
                    value={insight.name}
                    onChange={(e) => updateInsight(index, 'name', e.target.value)}
                    placeholder="Attendee name (optional)"
                    className="block w-full px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent"
                  />
                  <input
                    type="email"
                    value={insight.email}
                    onChange={(e) => updateInsight(index, 'email', e.target.value)}
                    placeholder="Email (optional)"
                    className="block w-full px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent"
                  />
                </div>
                <div className="relative">
                  <textarea
                    value={insight.text}
                    onChange={(e) => updateInsight(index, 'text', e.target.value)}
                    placeholder="Insight text..."
                    rows={4}
                    className="block w-full px-3 py-2 pr-9 bg-white border border-gray-200 rounded-lg text-sm text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent"
                  />
                  <button
                    type="button"
                    onClick={() => polishInsight(index)}
                    disabled={polishingInsight !== null || !insight.text?.trim()}
                    title="Polish with AI"
                    className="absolute right-2 top-2 p-1 text-mongodb-slate hover:text-mongodb-forest transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                  >
                    {polishingInsight === index ? (
                      <svg className="w-4 h-4 animate-spin" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                      </svg>
                    ) : (
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>
            ))}
            {insights.length === 0 && (
              <p className="text-sm text-mongodb-slate text-center py-4">No insights added yet.</p>
            )}
          </div>
        </div>
        </div>
      </div>

      {/* Files */}
      <div className="bg-white rounded-xl p-6 border border-gray-100">
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-lg font-semibold text-mongodb-evergreen">Files</h2>
          <button
            type="button"
            onClick={addFile}
            className="text-sm text-mongodb-forest hover:text-mongodb-green transition-colors flex items-center gap-1"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            Add File
          </button>
        </div>

        <div className="space-y-3">
          {files.map((file, index) => (
            <div key={index} className="flex items-center gap-3">
              <input
                type="text"
                value={file.name}
                onChange={(e) => updateFile(index, 'name', e.target.value)}
                placeholder="File name"
                className="flex-1 px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent"
              />
              <input
                type="url"
                value={file.link}
                onChange={(e) => updateFile(index, 'link', e.target.value)}
                placeholder="File URL"
                className="flex-1 px-4 py-2.5 bg-white border border-gray-200 rounded-lg text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent"
              />
              <button
                type="button"
                onClick={() => removeFile(index)}
                className="p-2 text-red-500 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          ))}
          {files.length === 0 && (
            <p className="text-sm text-mongodb-slate text-center py-4">No files added yet.</p>
          )}
        </div>
      </div>

      {/* Sessions */}
      <div className="bg-white rounded-xl p-6 border border-gray-100">
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-lg font-semibold text-mongodb-evergreen">Sessions</h2>
          <div className="flex items-center gap-3">
            {isEditing && (
              <button
                type="button"
                onClick={refreshBadges}
                disabled={isRefreshing}
                className="text-sm text-mongodb-forest hover:text-mongodb-green transition-colors flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <svg className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
                {isRefreshing ? 'Refreshing...' : 'Refresh Badges'}
              </button>
            )}
            <button
              type="button"
              onClick={addSession}
              className="text-sm text-mongodb-forest hover:text-mongodb-green transition-colors flex items-center gap-1"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
              </svg>
              Add Session
            </button>
          </div>
        </div>

        <div className="space-y-4">
          {sessions.map((session, index) => (
            <div key={index} className="p-4 bg-gray-50 rounded-lg">
              <div className="flex justify-between items-start mb-3">
                <span className="text-xs font-medium text-mongodb-slate">Session {index + 1}</span>
                <button
                  type="button"
                  onClick={() => removeSession(index)}
                  className="text-red-500 hover:text-red-700 transition-colors"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-3 mb-3">
                <PresentationPicker
                  presentations={presentations}
                  presentationId={session.presentationId}
                  presentationName={session.presentationName}
                  onChange={(next) => updateSessionPresentation(index, next)}
                />
                <input
                  type="url"
                  value={session.link}
                  onChange={(e) => updateSession(index, 'link', e.target.value)}
                  placeholder="Session link"
                  className="block w-full px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent"
                />
                <label className="flex items-center gap-2 whitespace-nowrap text-sm text-mongodb-evergreen">
                  <input type="checkbox" checked={session.handsOn} onChange={e => updateSession(index, 'handsOn', e.target.checked)} />
                  Hands-on
                </label>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-4">
                <PresenterPicker
                  presenters={presenters}
                  presenterId={session.presenterId}
                  presenterName={session.presenterName}
                  presenterRole={session.presenterRole}
                  onChange={(next) => updateSessionPresenter(index, next)}
                />
                <select
                  value={session.presenterRole}
                  onChange={(e) => updateSession(index, 'presenterRole', e.target.value)}
                  className="block w-full px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent cursor-pointer"
                >
                  <option value="">Select role...</option>
                  {Object.values(PresenterRole).map((role) => (
                    <option key={role} value={role}>{role}</option>
                  ))}
                </select>
              </div>

              {/* Badges subsection */}
              <div className="mt-4 pt-4 border-t border-gray-300">
                <div className="flex items-center justify-between mb-3">
                  <label className="block text-xs font-medium text-mongodb-slate uppercase tracking-wider">
                    Badges
                  </label>
                  <button
                    type="button"
                    onClick={() => addBadge(index)}
                    className="text-xs text-mongodb-forest hover:text-mongodb-green transition-colors flex items-center gap-1"
                  >
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                    </svg>
                    Add Badge
                  </button>
                </div>

                <div className="space-y-2">
                  {session.badges.map((badge, badgeIndex) => (
                    <div key={badgeIndex} className="flex items-center gap-2 bg-white p-3 rounded-lg border border-gray-200">
                      <input
                        type="text"
                        value={badge.name}
                        onChange={(e) => updateBadge(index, badgeIndex, 'name', e.target.value)}
                        placeholder="Badge name"
                        className="flex-1 px-3 py-1.5 bg-gray-50 border border-gray-200 rounded text-xs text-mongodb-evergreen focus:outline-none focus:ring-1 focus:ring-mongodb-green focus:border-transparent"
                      />
                      <input
                        type="url"
                        value={badge.link}
                        onChange={(e) => updateBadge(index, badgeIndex, 'link', e.target.value)}
                        placeholder="Badge URL"
                        className="flex-1 px-3 py-1.5 bg-gray-50 border border-gray-200 rounded text-xs text-mongodb-evergreen focus:outline-none focus:ring-1 focus:ring-mongodb-green focus:border-transparent"
                      />
                      <input
                        type="number"
                        value={badge.totalEarned}
                        onChange={(e) => updateBadge(index, badgeIndex, 'totalEarned', e.target.value)}
                        placeholder="0"
                        className="w-20 px-3 py-1.5 bg-gray-50 border border-gray-200 rounded text-xs text-mongodb-evergreen text-right focus:outline-none focus:ring-1 focus:ring-mongodb-green focus:border-transparent [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                      />
                      <button
                        type="button"
                        onClick={() => removeBadge(index, badgeIndex)}
                        className="p-1.5 text-red-500 hover:text-red-700 hover:bg-red-50 rounded transition-colors"
                        title="Remove badge"
                      >
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                      </button>
                    </div>
                  ))}
                  {session.badges.length === 0 && (
                    <p className="text-xs text-mongodb-slate text-center py-2">No badges added yet.</p>
                  )}
                </div>
              </div>
            </div>
          ))}
          {sessions.length === 0 && (
            <p className="text-sm text-mongodb-slate text-center py-4">No sessions added yet.</p>
          )}
        </div>
      </div>

      {/* Form Actions */}
      <div className="flex items-center justify-end gap-4">
        <button
          type="button"
          onClick={() => router.back()}
          className="px-6 py-2.5 text-mongodb-slate hover:text-mongodb-evergreen transition-colors"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={isPending}
          className="px-6 py-2.5 bg-mongodb-green text-mongodb-evergreen font-medium rounded-lg hover:bg-mongodb-green/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {isPending ? 'Saving...' : isEditing ? 'Update Event' : 'Create Event'}
        </button>
      </div>
    </form>
  );
}
