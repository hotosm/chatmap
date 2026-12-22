This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building

Before any build, read the build sections of `README.md`: "The three flows",
"Before any build" and the section of the chosen flow. Offer the user the
options described there (which flow and profile, and whether to build on this
machine or in EAS cloud) and wait for the user to choose. Never start a build
without that choice.

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md

## Architecture & Coding Rules

- **Closed stack (no unapproved libraries):** Use `@tanstack/react-query`, direct `expo-sqlite` (`chatmap-app-db`, `WAL`, `foreign_keys = ON`, migrations via `PRAGMA user_version`), `openapi-fetch` typed against `src/lib/schema.d.ts` (with `expo/fetch` for file uploads), `@maplibre/maplibre-react-native` for maps (OpenFreeMap style), and Expo SDK 57 native modules directly. Do not add new JS or native packages without explicit approval.
- **No manual DI or `wiring/` layers:** Use direct module imports and standard React Native / Expo / TanStack Query hooks. Do not introduce dependency-injection factories, wrapper drivers, or interfaces created only for mocking.
- **Flat feature structure:** Organize code under `src/app/` (screens only), `src/lib/` (shared infra), `src/features/<feature>/`, and `src/components/`. Keep files cohesive and readable — avoid micro-files (<20 lines) and unnecessary `index.ts` barrel files.
- **Single source of truth for state:**
  - Durable local data (`maps`, `conversations`, `points`, `survey_answers`, `chat_messages`) lives in SQLite (`src/lib/db.ts`).
  - Server state and reactive SQLite reads are bridged through TanStack Query (`invalidateQueries` after local writes or sync progress).
  - Keep `useState` strictly for ephemeral UI state.
- **Explicit IDs:** Always distinguish `app_generated_id` from `server_generated_id` in DB tables and TypeScript types so local IDs are never sent to `/v2/points/{id}/...` endpoints by mistake.

## Working Cadence & Testing

- **Small vertical slices:** Align on a brief design before writing each slice, keep diffs small and easy to review, and wait for user review before moving to the next slice.
- **Behavior-focused tests:** Validate the pure bot conversation engine against `../conversation-scenarios/` (`shared/` and `app-only/`), keep focused tests for HTTP error classification and offline sync queue semantics, and rely on `.maestro/` for end-to-end device verification. Avoid large suites of internal fakes/mocks.
