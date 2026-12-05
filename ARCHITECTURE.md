# DecisionTrace Architecture

DecisionTrace is built on Atlassian Forge with a strict separation between **pure, Forge-independent domain logic** (`src/domain/`), **Forge runtime adapters & storage** (`src/integrations/`, `src/storage/`, `src/services/`, `src/resolvers/`), and the **React Custom UI** (`static/decisiontrace-ui/`).

---

## High-Level System Diagram

```mermaid
flowchart LR
  UI["Custom UI (React 19 + Vite + Tailwind CSS 4)"]
  Bridge["@forge/bridge invoke()"]
  Resolver["Forge Resolver (src/resolvers/decisionTraceResolver.ts)"]
  Domain["Pure Domain Engine (src/domain/*)"]
  Audit["Audit Service (src/services/auditService.ts)"]
  KVS["@forge/kvs + Encrypted Secret Store"]
  Conf["Confluence Cloud REST v2"]
  Jira["Jira Cloud REST v3"]
  BB["Bitbucket Cloud REST v2.0"]

  UI --> Bridge --> Resolver
  Resolver --> Domain
  Resolver --> Audit
  Audit --> Domain
  Resolver --> KVS
  Audit --> KVS
  Resolver -->|"api.asUser().requestConfluence"| Conf
  Resolver -->|"api.asUser().requestJira"| Jira
  Audit -->|"fetch (Authorization: Bearer)"| BB
```

---

## 1. Pure Domain Engine (`src/domain/`)

All domain modules are pure TypeScript with **zero `@forge/*` imports** and full **Zod v4** schema validation:

- **`schemas.ts`**: Canonical domain entities:
  - `ArchitectureDecision` (`draft | approved | superseded | deprecated`)
  - `ArchitectureConstraint` (`dependency | boundary | api_contract | security | storage | observability | other`, with `approvalStatus: pending_review | approved | rejected`)
  - `TraceLink` (`jira_issue | bitbucket_pr`)
  - `EvidenceReference` (`confluence_page | jira_issue | bitbucket_pr_metadata | bitbucket_pr_files | bitbucket_pr_diff`)
  - `AuditRun`
  - `AuditFinding` (`missing_traceability | missing_evidence | potential_drift | confirmed_drift | aligned`)
  - `HumanReviewAction` (`accept | resolve | mark_false_positive | reopen`)
- **`adrParser.ts`**: Parses Confluence/Markdown ADRs into `ArchitectureDecision` and normalized `ArchitectureConstraint` records.
- **`traceability.ts`**: Enforces decision eligibility (`approved` only; excludes `draft`, `superseded`, `deprecated`) and checks Decision → Jira → Bitbucket PR traceability.
- **`driftDetector.ts`**:
  - Evaluates approved `deterministic` rules (`forbidden_import`, `forbidden_path_pattern`, `required_path_pattern`, `text_pattern`).
  - Evaluates semantic/ambiguous signals: database migrations (`isAmbiguousDatabaseMigrationEvidence`) and competing persistence technology introductions (`isCompetingPersistenceEvidence` across `postgresql`, `mongodb`, `mysql`, `dynamodb`, `cassandra`, `sqlite`, `redis`).
  - Deduplicates findings across constraints and prior runs.
- **`evidenceValidator.ts` & `findingClassifier.ts`**: Guarantees that `confirmed_drift` and `potential_drift` always reference validated `EvidenceReference` items, and missing/invalid evidence never becomes a confirmed violation.
- **`reviewTransitions.ts`**: Enforces valid state machine transitions for both `ArchitectureDecision` statuses and `AuditFinding` human-review resolutions.

---

## 2. Forge Storage & Multi-Tenant Isolation (`src/storage/`)

- **`ForgeKvsRepository`** (`src/storage/forgeKvsRepository.ts`) implements `DecisionTraceRepository` on top of `@forge/kvs`:
  - Every record key is prefixed with `inst:<installationId>:<collection>:<id>` for strict installation isolation.
  - List operations use `kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(...).cursor(...)` with clamped pagination (`1..100`).
  - Per-decision audit locks (`auditlock:<decisionId>`) prevent concurrent audit corruption.
  - Each `AuditRun` persists an immutable `AuditSnapshot` containing the decision, constraints, trace links, evidence items, and evidence provenance (`bitbucket_api` vs `manual_fallback`).
  - Bitbucket Repository Access Tokens are stored encrypted at rest via `kvs.setSecret` / `kvs.getSecret` / `kvs.deleteSecret`.

---

## 3. Atlassian & External Integrations (`src/integrations/`)

| Integration | Method | Endpoint(s) | Scope / Egress |
|---|---|---|---|
| **Confluence Cloud** | `api.asUser().requestConfluence` | `GET /wiki/api/v2/pages/{id}?body-format=storage` | `read:page:confluence` |
| **Jira Cloud** | `api.asUser().requestJira` | `GET /rest/api/3/search/jql`, `GET /rest/api/3/mypermissions?permissions=ADMINISTER` | `read:jira-work` |
| **Bitbucket Cloud** | `@forge/api` `fetch` | `GET /2.0/repositories/{workspace}/{repo}/pullrequests/{id}`, `/diffstat`, `/diff` | `external.fetch.backend: api.bitbucket.org` |

> **Why `fetch` for Bitbucket?** Forge disallows mixing Bitbucket workspace scopes with Jira/Confluence site scopes in a single `manifest.yml`. Using server-side `fetch` against `api.bitbucket.org` with an optional, installation-scoped, read-only **Repository Access Token** stored in Forge KVS Secret Store allows a Jira/Confluence app to read private PR diffs securely—and cleanly falls back to `Manual Evidence Fallback` + `missing_evidence` when unavailable.

---

## 4. Security Boundaries

- **Zero client-side secrets:** Tokens are never sent to the browser, logged, or returned by resolvers (`getBitbucketAuthStatus` returns `{ configured: boolean }` only).
- **Administrator-gated secret management:** `saveBitbucketToken` and `clearBitbucketToken` require Jira `ADMINISTER` permission.
- **Explicit human approval gates:** Imported/manually added constraints start as `pending_review` and draft decisions start as `draft`; neither is evaluated for drift until explicitly approved.
- **No fabricated evidence or drift:** Missing/revoked Bitbucket access produces `missing_evidence` with `requiresHumanReview: true`, never `confirmed_drift`.
