# DecisionTrace

**Make architecture decisions verifiable, not just documented.**

DecisionTrace is an Atlassian Forge application for Jira and Confluence that connects Architecture Decision Records (ADRs) to Jira issues and Bitbucket Cloud pull requests, evaluates code changes against approved architectural constraints, and produces evidence-backed drift findings with human-in-the-loop review.

![Atlassian Forge](https://img.shields.io/badge/Atlassian-Forge-0052CC?logo=atlassian)
![Runtime](https://img.shields.io/badge/Node.js-22.x%20(Forge)-339933?logo=node.js)
![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react)
![License](https://img.shields.io/badge/License-MIT-green)

---

## Why DecisionTrace?

Architecture Decision Records (ADRs) in Confluence often become static documents disconnected from day-to-day Jira issues and pull requests. When a pull request introduces a conflicting dependency or persistence technology, teams rarely notice until production or late code review.

DecisionTrace closes that loop inside Jira:
1. **Capture & Approve Decisions:** Import ADRs from Confluence (or create them manually) and require explicit approval of both the decision and its extracted constraints.
2. **Trace Work & Code:** Link decisions to Jira issues and Bitbucket Cloud pull requests in a visual traceability graph (`Architecture Decision → Jira Issues → Bitbucket PRs`).
3. **Verify Against Observed Evidence:** Run deterministic and semantic drift audits against real PR diffs—never fabricating violations when evidence is missing.
4. **Human-in-the-Loop Governance:** Review findings (`Accept`, `Resolve`, `False Positive`, `Reopen`) while preserving immutable audit snapshots.

---

## Key Features

- **5-Screen Custom UI (`jira:globalPage`):**
  1. **Overview Dashboard:** Decision counts, linked Jira issues, linked Bitbucket PRs, open drift findings, evidence coverage, recent activity, and integration status.
  2. **Decision Registry:** Search, status filter, manual decision creation, and Confluence ADR import by page ID or URL.
  3. **Decision Detail:** Decision approval workflow, candidate constraint approval/rejection, manual constraint creation, visual traceability graph, Jira issue search & linking, Bitbucket PR linking (with Manual Evidence Fallback), and admin-only Bitbucket Repository Access Token configuration.
  4. **Audit Results:** Separates **Interpretation & Rationale** from **Observed Evidence** (with file paths, diffs, source links, and `bitbucket_api` vs `manual_fallback` provenance badges) plus human review actions.
  5. **Audit History:** Immutable historical audit snapshots that are never overwritten by newer runs.
- **Confluence Cloud ADR Import:** Fetches Confluence pages via `GET /wiki/api/v2/pages/{id}?body-format=storage`, parses constraints, and gates them as `pending_review`.
- **Jira Cloud Traceability:** Searches issues via `GET /rest/api/3/search/jql`, prevents duplicate links, and confirms before unlinking.
- **Bitbucket Cloud PR Verification:** Retrieves PR metadata, paginated `diffstat`, and unified `diff` via `api.bitbucket.org` with encrypted per-installation Repository Access Token support (`@forge/kvs` Secret Store) and a **Manual Evidence Fallback**.
- **Isolated Demo Mode:** Built-in synthetic Demo Mode toggle for exploring all 5 screens without touching live Atlassian records.

---

## Architecture

See [ARCHITECTURE.md](ARCHITECTURE.md) for full details on the domain engine, storage model, API endpoints, and security boundaries.

```mermaid
flowchart LR
  UI["Custom UI (React 19 + Tailwind CSS 4)"] -->|"@forge/bridge"| Resolver["Forge Resolvers"]
  Resolver --> Domain["Pure Domain Engine (Zod + TS)"]
  Resolver --> KVS["@forge/kvs + Secret Store"]
  Resolver --> Conf["Confluence REST v2"]
  Resolver --> Jira["Jira REST v3"]
  Resolver --> BB["Bitbucket REST v2.0"]
```

---

## Repository Structure

```text
DecisionTrace-/
├── manifest.yml                       # Forge app manifest (jira:globalPage, scopes, api.bitbucket.org egress)
├── package.json                       # Backend & workspace scripts (test, typecheck, lint, build)
├── tsconfig.json                      # Root TypeScript config (used by Forge bundler & typecheck)
├── tsconfig.build.json                # Backend production build config
├── vitest.config.ts                   # Vitest test runner config
├── eslint.config.js                   # Strict ESLint configuration
├── ARCHITECTURE.md                    # System architecture & security documentation
├── LICENSE                            # MIT License
├── src/
│   ├── index.ts                       # Forge resolver entrypoint (export const handler)
│   ├── domain/                        # Pure Forge-independent domain logic & Zod schemas
│   │   ├── schemas.ts
│   │   ├── adrParser.ts
│   │   ├── driftDetector.ts
│   │   ├── evidenceValidator.ts
│   │   ├── findingClassifier.ts
│   │   ├── reviewTransitions.ts
│   │   ├── traceability.ts
│   │   └── __tests__/
│   ├── integrations/                  # Confluence, Jira, and Bitbucket Cloud adapters
│   ├── storage/                       # Repository interfaces & @forge/kvs adapter
│   ├── services/                      # Audit execution orchestration & locking
│   ├── resolvers/                     # Zod-validated Forge resolver handlers
│   └── __tests__/                     # Phase 3 & Phase 4 integration/UI tests
└── static/decisiontrace-ui/           # React 19 + Vite + Tailwind CSS 4 Custom UI
    ├── package.json
    └── src/
        ├── App.tsx
        ├── api/decisionTraceClient.ts # @forge/bridge client + isolated Demo Mode
        ├── components/
        │   ├── ui/Primitives.tsx
        │   └── screens/               # Overview, Registry, Detail, Audit Results, Audit History
        └── types/decisionTrace.ts
```

---

## Prerequisites

- **Node.js:** `22.x` or `24.x` LTS (verified on `v24.23.0`; Forge runtime uses `nodejs22.x`)
- **Atlassian Forge CLI:** `16.0.0+` (`npm install -g @forge/cli`)
- An Atlassian Cloud development site with **Jira** (and optionally **Confluence**)

---

## Local Development & Verification

1. **Install dependencies:**
   ```bash
   npm install
   npm --prefix static/decisiontrace-ui install
   ```

2. **Run all quality checks:**
   ```bash
   npm test         # Vitest unit & integration suite (34 tests across 4 files)
   npm run typecheck
   npm run lint
   npm run build    # Builds backend (tsc) and Custom UI (vite build)
   ```

3. **Lint Forge manifest:**
   ```bash
   forge lint
   ```

---

## Deploying to Atlassian Forge

1. **Authenticate & register** (first time only):
   ```bash
   forge login
   forge register
   ```

2. **Build, deploy, and install on your Jira/Confluence site:**
   ```bash
   npm run build
   forge deploy -e development --approve MAJOR_VERSION_RULE
   forge install -e development
   ```

3. **For production distribution (e.g., Codegeist judging):**
   ```bash
   forge deploy -e production --approve MAJOR_VERSION_RULE
   ```
   Then open the [Atlassian Developer Console](https://developer.atlassian.com/console/myapps/), navigate to **Distribution**, set sharing to **Sharing**, and copy the **Installation Link** for site administrators.

---

## Configuring Private Bitbucket PR Access (Optional)

Public Bitbucket Cloud PRs can be fetched without a token. For **private** Bitbucket Cloud repositories:

1. In Bitbucket, open **Repository settings → Security → Access tokens → Create Repository Access Token**.
2. Grant **only** read-only permissions:
   - **Repositories:** `Read`
   - **Pull requests:** `Read`
3. In Jira, open **Apps → DecisionTrace → Decision Detail**.
4. Under **Bitbucket Repository Access (Admin Only)**, paste the token and click **Save Token**.
   - Requires Jira `ADMINISTER` permission.
   - Stored encrypted per installation via `@forge/kvs` `setSecret` and never exposed back to the browser.

If no Bitbucket token is configured for a private repo, DecisionTrace safely records `missing_evidence` (`human_review`) and lets you attach **Manual Evidence Fallback** excerpts with explicit provenance.

---

## Judge / Quick Demo Walkthrough

1. Open **Apps → DecisionTrace** in Jira (or toggle **Switch to Demo Mode** in the header for isolated synthetic data).
2. In **Decision Registry**, import an ADR from Confluence or create `"Use PostgreSQL as the Primary Database"` manually.
3. In **Decision Detail**, click **Approve Decision**, add or approve a storage/dependency constraint, and link a Jira issue and Bitbucket PR.
4. Click **Run Audit** to inspect **Audit Results** (`potential_drift` / `confirmed_drift` / `missing_evidence` with source excerpts) and test **Accept / Resolve / False Positive** actions.
5. Open **Audit History** to verify that previous audit snapshots remain preserved.

---

## License

This project is licensed under the [MIT License](LICENSE).
