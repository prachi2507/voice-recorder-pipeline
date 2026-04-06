# Voice Recorder — Reliable Chunking Pipeline

A production-grade audio recording pipeline with real-time transcription.

## Features

- Record audio in browser, split into 5-second WAV chunks
- OPFS (Origin Private File System) as durable client-side buffer — zero data loss
- Upload chunks to server storage with PostgreSQL acknowledgment
- Automatic reconciliation — detects and repairs any missing chunks
- Live transcription of each chunk via Whisper (Groq API)
- Speaker labeling per chunk

## How it works

```
Browser records audio
  → Split into 5s WAV chunks
  → Save to OPFS (survives tab crash/network drop)
  → Upload to server bucket
  → Acknowledge in PostgreSQL
  → Auto-transcribe via Whisper API
  → Display transcript per chunk in real time

On stop:
  → Reconcile: find DB acks with missing bucket files
  → Re-upload any missing chunks from OPFS
  → OPFS cleared only after full confirmation
```

## Stack

- **Frontend**: Next.js 16, TailwindCSS, shadcn/ui
- **Backend**: Hono + Bun
- **Database**: PostgreSQL via Drizzle ORM (Neon)
- **Transcription**: Whisper via Groq API
- **Monorepo**: Turborepo

## Setup

### 1. Clone and install
```bash
git clone https://github.com/YOUR_USERNAME/voice-recorder-pipeline
cd voice-recorder-pipeline
npm install
```

### 2. Environment variables

**apps/server/.env**
```
DATABASE_URL=your_neon_postgres_url
CORS_ORIGIN=http://localhost:3001
NODE_ENV=development
GROQ_API_KEY=your_groq_api_key
```

**apps/web/.env.local**
```
NEXT_PUBLIC_SERVER_URL=http://localhost:3000
```

### 3. Push database schema
```bash
npm run db:push
```

### 4. Run
```bash
npm run dev
```

- Web: http://localhost:3001/recorder
- API: http://localhost:3000

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| POST | /api/chunks/upload | Upload a WAV chunk |
| GET | /api/chunks/reconcile/:sessionId | Find missing chunks |
| POST | /api/chunks/transcript-single | Transcribe one chunk |
| GET | /api/chunks/transcript/:sessionId | Full session transcript |

## Get free API keys

- **Database**: [neon.tech](https://neon.tech) — free PostgreSQL
- **Transcription**: [console.groq.com](https://console.groq.com) — free Whisper API
