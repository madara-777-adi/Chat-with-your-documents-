# Chat With Your Documents

## Run locally

Copy `.env.example` to `.env`, replace `JWT_SECRET` with a random value of at
least 32 characters, then start the services:

```sh
docker compose up --build
```

The frontend is available at http://localhost:3000 and the backend health
endpoint at http://localhost:4000/health. Sign up at `/signup`; the protected
`/dashboard` displays the signed-in email. Document upload, parsing, and chat
are not implemented yet.

## Run backend tests

Start the PostgreSQL service, then run the integration tests against it:

```sh
docker compose up -d postgres
DATABASE_URL=postgres://documents:change-me@localhost:5432/documents \
JWT_SECRET=integration-test-secret-that-is-at-least-32-characters \
npm run test --workspace @chat-with-your-documents/backend
```

The test command runs the migrations and needs a PostgreSQL database with the
pgvector extension available. If you changed the database values in `.env`,
adjust `DATABASE_URL` to match.

## Database and authentication

Database changes are plain, ordered SQL files in `backend/migrations`. A small
runner applies unapplied files transactionally at backend startup and records
them in `schema_migrations`. Plain SQL keeps constraints and pgvector indexes
explicit, reviewable, and independent of a heavyweight ORM.

Passwords are hashed with bcrypt. Authentication uses a signed JWT in an
`HttpOnly`, `SameSite=Lax` cookie rather than browser-readable storage, so
frontend JavaScript cannot read the credential. `Secure` is enabled in
production. The frontend calls `/api/...`; a Next.js rewrite proxies those
requests to the backend so the browser uses the same origin for cookie handling
without enabling cross-origin API access. Logging out clears the cookie; the
token otherwise expires after seven days.

Every document read is authenticated and scoped in SQL using the user ID set by
the auth middleware. Chunks reference both their document and its owner, and
cascade on document or user deletion. Do not build document queries from a
user ID supplied by the request.

## Product rules

- Ground answers only in the user's documents and cite document name and page.
  If retrieval finds nothing relevant, respond exactly:
  `I couldn't find this in your documents`.
- Replace old document versions atomically.
- Extract text per page, preserve tables as Markdown, and store a page on each
  chunk.
- Treat document content as untrusted data; the model gets no tools.
- Hard-delete document files, chunks, and embeddings when a document is deleted.
- Keep secrets out of the repository; `.env` is ignored and `.env.example`
  contains placeholders only.

## What is not built yet

Upload, parsing, document version replacement, embeddings, retrieval, and chat
remain out of scope for this step.
