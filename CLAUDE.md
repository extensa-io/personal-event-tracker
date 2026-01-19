# Personal Event Tracker

A web application for tracking technical presentations and events.

## Project Overview

This app helps manage and track technical presentations at events (in-person and virtual), including:
- **Events**: Conferences, meetups, workshops
- **Sessions/Presentations**: Individual talks within events (run by the user or colleagues)
- **Skill Badges**: Attendees can earn badges during sessions (primary success metric)
- **Metrics**: NPS scores, CSAT scores, individual reviews
- **Files**: Supporting materials (slides, recordings, etc.)

## Tech Stack

- **Frontend**: React 19, Next.js 15 (App Router)
- **Styling**: Tailwind CSS, Framer Motion
- **Backend**: Next.js API Routes (TypeScript)
- **Database**: MongoDB Atlas
- **Auth**: Single password, encrypted in database

## Project Structure

```
src/
├── server/
│   └── models/          # MongoDB document interfaces
│       ├── event.ts     # Event model (IEvent)
│       └── session.ts   # Session model (ISession)
├── app/                 # Next.js App Router (to be created)
└── lib/                 # Shared utilities (to be created)
```

## Data Models

### Event
- Name, location (city/country), language, date
- Landing page URL
- Report: NPS, CSAT, attendee counts (total/badged), reviews
- Attached files
- Embedded sessions

### Session
- Name, link
- Badges earned (name, link, totalEarned)

## Key Metrics (Priority Order)

1. **Badges Earned** - Primary success metric
2. **NPS Score** - Net Promoter Score
3. **CSAT Score** - Customer Satisfaction
4. **Reviews** - Individual attendee feedback

## Development Commands

```bash
npm run dev      # Start development server
npm run build    # Production build
npm run start    # Start production server
npm run lint     # Run ESLint
```

## Environment Variables (Required)

```
MONGODB_URI=     # MongoDB Atlas connection string
AUTH_PASSWORD=   # App password (will be hashed)
```

## Conventions

- TypeScript strict mode
- Models prefixed with `I` (e.g., `IEvent`, `ISession`)
- API routes in `src/app/api/`
- Use MongoDB ObjectId for document references
