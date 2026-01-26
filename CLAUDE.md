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
- **Auth**: API key-based (Bearer tokens, SHA-256 hashed)

## Project Structure

```
src/
├── app/
│   └── api/
│       └── events/
│           ├── route.ts                    # GET all, POST
│           └── [id]/
│               ├── route.ts                # GET, PUT, DELETE
│               └── sessions/
│                   ├── route.ts            # GET all, POST
│                   └── [sessionId]/
│                       └── route.ts        # GET, PUT, DELETE
├── lib/
│   ├── db.ts                               # MongoDB connection
│   └── auth.ts                             # API key auth utilities
├── server/
│   ├── models/
│   │   ├── event.ts                        # IEvent interface
│   │   ├── session.ts                      # ISession interface
│   │   └── apiKey.ts                       # IApiKey interface
│   └── repositories/
│       ├── eventRepository.ts              # Event data layer
│       └── sessionRepository.ts            # Session data layer
└── scripts/
    └── createApiKey.ts                     # CLI script to create API keys
```

## API Endpoints

All endpoints require `Authorization: Bearer <api_key>` header.

### Events
- `GET /api/events` - List all events
- `POST /api/events` - Create event
- `GET /api/events/:id` - Get event by ID
- `PUT /api/events/:id` - Update event
- `DELETE /api/events/:id` - Delete event

### Sessions (nested under events)
- `GET /api/events/:id/sessions` - List sessions for event
- `POST /api/events/:id/sessions` - Add session to event
- `GET /api/events/:id/sessions/:sessionId` - Get session
- `PUT /api/events/:id/sessions/:sessionId` - Update session
- `DELETE /api/events/:id/sessions/:sessionId` - Delete session

## Data Models

### Event
- Name, location (city, country, region), language
- Period: date, fiscalYear (required), quarter (optional)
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
npm run dev              # Start development server
npm run build            # Production build
npm run start            # Start production server
npm run lint             # Run ESLint
npm test                 # Run tests
npm run test:watch       # Run tests in watch mode
npm run create-api-key   # Create a new API key
```

## Testing

Tests are located in `/tests` and use Vitest with MongoDB Memory Server.

```
tests/
├── setup.ts             # Test setup (MongoDB Memory Server)
├── helpers.ts           # Test utilities
├── auth.test.ts         # Authentication tests
├── events.test.ts       # Event API tests
└── sessions.test.ts     # Session API tests
```

**Pre-push hook**: Tests run automatically before any push to `main`. If tests fail, the push is aborted.

## Environment Variables (Required)

```
MONGODB_URI=     # MongoDB Atlas connection string
```

## Creating an API Key

```bash
# Create with default name
npm run create-api-key

# Create with custom name
npm run create-api-key "my-client-app"
```

Save the returned key securely - it cannot be retrieved later (only the hash is stored).

## Conventions

- TypeScript strict mode
- Models prefixed with `I` (e.g., `IEvent`, `ISession`)
- API routes in `src/app/api/`
- Data layer in `src/server/repositories/`
- Use MongoDB ObjectId for document references
