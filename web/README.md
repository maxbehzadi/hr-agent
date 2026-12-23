# Interview Studio frontend

An isolated Next.js educational demo for the HR Agent repository. Run from `web/`:

```bash
npm install
npm run dev
```

## Structure

- `app/`: App Router pages for overview, job description, candidates, interview, results, and evaluations.
- `components/`: responsive shell, app state provider, shared status and page components, and shadcn-style UI primitives in `components/ui/`.
- `lib/types.ts`: typed job, requirement, candidate, evidence, and interview contracts.
- `lib/mock-data.ts`: synthetic profiles, predefined questions, and the manual EVAL-001 record.
- `services/api.ts`: dedicated local demo adapter and future FastAPI integration seam.

The demo saves edits in browser `localStorage`. TXT uploads are read locally. The mock interview streams predefined questions through an async iterator. Existing numerical scores and evidence are seeded examples; new candidates and interview answers do not receive generated assessments or scores. No model or Python backend calls are made.

## Future FastAPI integration

Replace `api.load`, `api.save`, and `api.streamNextQuestion` in `services/api.ts` with endpoint calls while preserving the types in `lib/types.ts`. A streaming endpoint can feed the existing async iterator consumer in the interview page. Add server endpoints for job requirement extraction, resume evidence, and answer evaluation before enabling those actions. Keep model credentials on the Python server; do not expose them through `NEXT_PUBLIC_*` variables.

## Checks

```bash
npm run lint
npm run typecheck
npm run build
```
