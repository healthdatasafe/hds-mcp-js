# Agent primer — hds-mcp-js

This file orients agents (Claude or others) working **on** `hds-mcp-js` or
**through** it. The end-user [`README.md`](README.md) is for humans
installing the MCP into Claude Desktop; this file is for agents that need
to understand the tool surface, the rules baked into the tool
descriptions, and the design choices behind them.

If you are an agent that **consumes** `hds-mcp` (Claude Desktop, ChatGPT
desktop, …), the canonical reference is the agents site:
<https://agents.datasafe.dev> and
<https://agents.datasafe.dev/llms-full.txt>. Read this AGENTS.md
when you are editing the MCP code itself.

---

## What `hds-mcp` is (and is not)

`hds-mcp` exposes Health Data Safe (HDS) / Pryv operations to AI agents. One codebase, two servers:

- **Hosted connector** (`hds-mcp-http`, [`src/httpMain.ts`](src/httpMain.ts)): runs on HDS's servers as a sidecar of
  each core (demo, us1, ch1), Streamable HTTP, OAuth. The person adds a URL in their AI app; nothing to install.
  It never reads the caller's disk: no `connect`, no `attach_file`, no import tools.
- **Local server** (`hds-mcp`, [`src/index.ts`](src/index.ts)): stdio, on the person's computer, started by Claude
  Desktop (the `.mcpb` extension or a JSON config entry). Adds `connect` (browser sign-in), `attach_file`, and with
  `HDS_MCP_IMPORT=true` (the extension) the import kit: the only way to bring records in from files.

The everyday choice for a person is the hosted connector; the local server is for importing from files
(README "Which one do I need?"). Both are **deliberately thin** — it does not
ship filesystem I/O, OCR, vision, Excel parsing, or any composition
beyond mapping MCP tool calls to Pryv API calls. The agent's client is
expected to provide everything else.

**One exception: `attach_file`** (perki 2026-11-17,
[site-agents#36](https://github.com/healthdatasafe/site-agents/issues/36)). A medical document
(`file/xds-v1`, data-model DOCUMENTS.md) is a Pryv attachment, which no other tool can send, and a
model cannot pass a 20 MB PDF through a tool argument. So the stdio MCP reads **one file the user
named by its absolute path**, once, into memory, and uploads it to a document event that has no file
yet. Nothing else is read, and it is never offered by the hosted MCP (HTTP, OAuth or raw mode): a
server must not read its own disk on a caller's behalf. The checks live in
[`tools/attachFile.ts`](src/tools/attachFile.ts): an absolute path to a regular file (`lstat` and an
`O_NOFOLLOW` open: no symlink, folder or device), at most 20 MB (the core takes 50 MB, demo nginx 55m),
PDF / JPEG / PNG from the magic bytes with an extension that agrees, and only the base name sent or
echoed, never the path.

**Second exception: the local import kit** (perki 2026-11-19, plan 130,
[site-agents#36](https://github.com/healthdatasafe/site-agents/issues/36) A4/A5). A whole medical archive (thousands of
events, hundreds of MB of PDFs) cannot go through the model's output, and a person with no technical knowledge cannot
run a writer of their own. So the stdio MCP, **only when started with `HDS_MCP_IMPORT=true`** (the Claude Desktop
extension sets it; `scripts/build-mcpb.sh`), reads a **package folder** the agent built on the person's computer
(`manifest.json`, `events.jsonl`, `files/`) and writes it with the llms-full § 5f contract. It is never registered
over HTTP, and refuses inside a request context. Code in [`src/import/`](src/import/), its own module:

- **Reads only inside the package folder:** relative paths without `..`, no symbolic link anywhere on the path
  (`lstat`, `realpath`, `O_NOFOLLOW`), regular files only, size limits; writes only in its `.hds-import/` subfolder.
- **Tool answers carry counts, item keys, problem codes and line numbers:** no value, name or date of the record, no
  folder path, and schema errors as field path + keyword (never ajv `params`). The values are shown on a local review
  page (`import_review`: static HTML, no script, CSP `default-src 'none'`), not in the chat.
- **Writes (`import_write`, a background job followed by `import_status`):** the account is read first on every run
  (`clientData.sourceKey` prefix, `state: 'all'`, 1900-2100) and is the truth; missing model streams are created;
  events go in dependency order (`{ "$ref": "<sourceKey>" }` resolved to ids, `clientData.related` mirrored); a key
  absent is created, present is updated only when it differs, trashed is left; a document is created, then its file
  uploaded, and a document without its file gets it on the next run; a document already held under its
  `hdsDocumentUniqueId` is linked, not duplicated; events of the import no longer in the package are counted, never
  deleted. Same production-write gate, timeouts and scrubbing as every other write ([`lib/apiCall.ts`](src/lib/apiCall.ts)).

Design choices (locked during the v1 scoping; tracked in the project's
planning issues — see [healthdatasafe/_macro#23](https://github.com/healthdatasafe/_macro/issues/23)):

- **Hand-written tool surface for v1.** Auto-generation from
  `hds-lib-js` + `hds-forms-js` types is the v0.5 goal. Hand-writing the
  essential 7 surfaces real auth + description bugs that auto-gen would
  have masked behind library-internals churn.
- **Demo by default.** `connect` with no `host` arg targets
  `demo.datasafe.dev`. Production needs an explicit `host: "prod"`.
- **In-memory tokens.** No disk, no keychain. Re-OAuth on every restart.
- **Centralised token scrubber.** Every log / error / telemetry path
  runs through [`lib/scrubber.ts`](src/lib/scrubber.ts). Unit-tested.
  Hard rule — do not add a `console.log` or `process.stderr.write`
  that bypasses it.
- **Production-write gate (session opt-in since v0.1.0).** `create_event`,
  `import_batch` and every other write tool (`attach_file` included) refuse on prod hosts unless the session was opened
  with `connect({ host: "prod", enableWrites: true })` — which the agent
  may only pass when the user explicitly asked to write to production.
  `HDS_MCP_PROD_WRITES_ENABLED=true` in the MCP environment remains as a
  global override. Enforced in
  [`lib/hostPolicy.ts`](src/lib/hostPolicy.ts) +
  [`lib/apiCall.ts`](src/lib/apiCall.ts); the session flag lives in
  [`auth/session.ts`](src/auth/session.ts) and resets on every restart.
- **No mutation gating at the MCP layer** beyond the prod-write gate —
  rely on the client's per-tool-call permission prompt (Claude Desktop /
  ChatGPT already do this).

---

## Tool catalogue (tier=essential)

Every tool below is tagged `essential` and exposed by default (the runtime list is `TOOL_NAMES` in `src/server.ts`). The
`extended` and `advanced` tiers are reserved for the v0.5 auto-gen pass.

| Tool                  | Purpose                                                                 | Notable behaviour                                                                                                                                                                                                                                                                                                                  |
|-----------------------|-------------------------------------------------------------------------|----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| **`connect`**         | OAuth (Pryv poll-mode) — opens browser, polls until accept              | Defaults: `host: "demo"`, `level: "contribute"`, scope **all data**: one permission per data-model root, minus the roots marked `explicitGrantOnly` (`genetics`), never `*` (site-agents#37; a `level: 'none'` mask next to `*` would create the masked stream at sign-in). `roots: [{ streamId, level? }]` scopes the access to those roots (default level `manage`, `defaultName` from the pack, `*` refused); `importName` signs in as its own app access `hds-mcp-<importName>` (llms-full §5f.2-3). Other levels: `read`, `manage`. `enableWrites: true` (only with `host: "prod"`, only on the user's explicit ask) unlocks prod writes for the session. Returns `apiEndpoint` (held in-memory in [`auth/session.ts`](src/auth/session.ts)). |
| **`list_streams`**    | List the user's stream tree                                             | Reads always allowed on demo + prod.                                                                                                                                                                                                                                                                                               |
| **`get_events`**      | Query events, filtered by stream / type / time range                    | Reads always allowed on demo + prod. Batch `events.get`, so `state`, `skip` and clientData conditions pass through: `sourceKeyPrefix` (`{ path: 'sourceKey', prefix }`), `relatedTo` (`{ path: 'related.<id>', exists: true }`), `documentUniqueId` (normalised like hds-lib `normalizeDocumentUniqueId`, port in [`dataModel/documentUniqueId.ts`](src/dataModel/documentUniqueId.ts), then `{ path: 'hdsDocumentUniqueId', eq }`; refused when no document can hold it); a clientData filter without times searches 1900-2100.                                                                                                                                                                                                                                                                                               |
| **`ensure_streams`**  | Create the model streams given items need, parents first                | Gated on prod. Reads `streams.get` (state all), creates only the missing ones with data-model names.                                                                                                                                                                                                                             |
| **`update_event`**    | Change one event in place                                               | Gated on prod. Validates content against the (new or current) type via `events.getOne` first. `clientData` is merged key by key by the core; a `null` value removes the key. A change of `content` or `type` on an event carrying `clientData.hdsRescaledFrom` adds `hdsRescaledFrom: null` to the update (data-model 4.101.0 stale-key rule, `dataModel/rescale.ts`, as hds-lib `staleRescaledFromOf`); a non-null key is refused (no check of it here). The import kit's re-run applies the same rule.                                                                                                                                                                                          |
| **`delete_events`**   | Delete by ids or by `sourceKeyPrefix`                                   | Gated on prod. Dry run unless `confirm: true`; citing events (those with `clientData.related` to another in the set) go before their sources; first delete trashes, second deletes for good.                                                                                                                                      |
| **`search_items`**    | Search the HDS data-model catalogue                                     | Backed by [`dataModel/pack.ts`](src/dataModel/pack.ts) which fetches + caches `model.datasafe.dev/pack.json`. Scoring in [`tools/searchItems.ts`](src/tools/searchItems.ts) — exact-key match > exact code match (LOINC / SNOMED-CT / ICD-10 / ICF from `references`, per-unit `loinc`, `fhir.code` / `alsoMatch`: [`dataModel/codes.ts`](src/dataModel/codes.ts)) > exact-label match (any locale) > substring matches. `lang` picks the label language; deprecated items hidden unless `includeDeprecated`.                                                                                              |
| **`get_item`**        | Get one HDS item's full definition by key                               | Pulls from the same cached pack. Returns localised label/description, `streamId`, `eventType` (or `variations.eventType.options[]`), `type`, the content schema of each eventType and the data-model version (resolution in [`dataModel/eventTypes.ts`](src/dataModel/eventTypes.ts)).                                                                                                                                                                                       |
| **`get_event_type`**  | One eventType: content schema, unit name, attachment flag, items using it | Pack only, no account needed.                                                                                                                                                                                                                                                                                                    |
| **`list_model_streams`** | Browse the model's stream tree (roots or one stream's children) with items per stream | Pack only. Not the user's account (`list_streams` is).                                                                                                                                                                                                                                                         |
| **`list_datasources`** | The HDS datasets and the items fed by each (an item's own `datasource`, or a composite field's) | Pack only.                                                                                                                                                                                                                                                                                                                       |
| **`list_document_kinds`** | The document kinds (data-model 4.17.0 `pack.documentKinds`); with `key`, that kind's class / type Codings as JSON | Pack only. Deprecated kinds left out of the list, still returned by key. With `key`, the text also says the document goes on `documents` and which class her HDS app proposes for it (data-model 4.35.0 kind `stream`, [`dataModel/documentStreams.ts`](src/dataModel/documentStreams.ts)); never in the JSON, which is copied into the content. |
| **`get_lab_result_stream`** | The stream of coded lab results (`lab-result/coded-v1`), from their LOINC codes and the specimen's coded stream (data-model 4.91.0 `pack.labResultThemes`) | Pack only. `{ codedStream, loincCodes[] }` (the residual stream, or the specimen alone: `blood` → `body-blood-coded`); text plus a JSON list `{ code, stream, theme?, item?, why }`. Mirrors data-model `codedStreamFor` ([`dataModel/labResultThemes.ts`](src/dataModel/labResultThemes.ts)): the theme stream beside the specimen's, else the residual stream (a code the table does not list, or a specimen with no stream of that theme). A code an item owns answers with the item. A code the table does not list gets the LOINC class rule in the text. A pack before 4.91.0 has no table: the answer says so. Another stream than a residual one is refused, naming them. |
| **`search_dataset`**  | Search one dataset (condition, finding, medication, procedure, treatment, allergen, manifestation) | Endpoint resolved like hds-lib: `datasets://<kind>` joined to `assets.datasets` of the connected platform's service-info, demo when not connected ([`dataModel/datasources.ts`](src/dataModel/datasources.ts)). The search text reaches the HDS datasets service; the description tells the agent to say so. |
| **`create_event`**    | Create one event                                                        | **Gated** on prod hosts via `assertWriteAllowed`. Description primes the agent to call `search_items` → `get_item` first. Takes optional `description` and `clientData`. Type + content validated against the pack before the call (`validateEvent`); refused with nothing written. A new `file/xds-v1` document is written on `["documents"]` alone: a stream below it (`documents-clinical`, …, or an unknown `documents-…` id), a `share-…` id or any other stream is refused, since filing and sharing are the person's, in their HDS app (data-model DOCUMENTS.md § Filing: every other writer writes on the root). The result says it is not filed and which class her app proposes (plan 144); `update_event` says the same after a content change. |
| **`import_batch`**    | Create 1–500 events in one call                                         | Same gate. Same itemDef-first priming. Same fields and validation; one invalid event refuses the whole batch. Returns the created ids in input order (`null` where the core refused one).                                                                                                                                                                                                                                                                                             |
| **`attach_file`**     | Upload one local file as the attachment of a `file/xds-v1` document event | **stdio only** (not registered when `buildServer({ http: true })`; refused inside an HTTP request too). Same gate. The event is read first (`events.getOne`): it must be `file/xds-v1`, not trashed, with no attachment; then `POST /events/{id}` multipart, one `file` part named with the base name. PDF / JPEG / PNG by magic bytes, extension agreeing, at most 20 MB. On stdio, `create_event` / `update_event` accept `file/xds-v1` content (checked against its schema) so the event can exist first; `import_batch` still refuses attachment types. |
| **`import_inspect`** / **`import_review`** / **`import_write`** / **`import_status`** / **`import_verify`** / **`import_cleanup`** | The local import kit ([`src/import/`](src/import/), plan 130) | **stdio only and only with `HDS_MCP_IMPORT=true`**. See "Second exception" above. Package `hds-import-package/1`; `import_write` takes `confirm: true` (the person's go after the review page), runs in the background (one job at a time), refuses when the pack changed since `import_inspect` wrote `.hds-import/report.json`. A document goes on `documents` (`itemKey: "document"`); explicit `streamIds` below it are refused (`document-not-on-root`). A re-run never rewrites a document's `streamIds`, since she files and shares it after the import (plan 144, `[IMP25-26]`). Tests `[IMP1-11]`; live demo probe in the plan. |

### Tool descriptions are part of the surface

The descriptions in [`src/server.ts`](src/server.ts) are not throwaway —
they are the **only signal** an agent receives when picking a tool from
the catalogue. Every change to a description is a behavioural change.
Key directives baked in:

- **itemDef-first**: `create_event` and `import_batch` lead with
  *"Always call `search_items` first to find the canonical HDS item …
  If no item matches, ask the user before inventing a type."* — without
  this, agents land first on the verb (`create / import`) and skip the
  data-model lookup, breaking the HealthKit / FHIR / SNOMED CT mapping
  HDS items carry.
- **Refuse-on-miss**: `search_items` says *"If a search returns no
  match, surface that to the user — do not fall back to inventing
  types."* Same reason.
- **streamIds distinction**: `create_event.streamIds` distinguishes
  HDS items (`get_item` is the source) from user-created streams
  (`list_streams` is the source).

---

## itemDef-first rule (canonical)

Whenever the user asks the agent to record or import health data:

```
1. search_items(query)           → find candidate items
2. get_item(key)                  → read its spec
3. create_event / import_batch    → use the item's streamId + eventType
```

Skipping steps 1–2 and inventing `streamId`s / `type` strings breaks
cross-system compatibility. The MCP tool descriptions enforce this; if
you are editing them, do not weaken that signal.

If no item matches, surface that to the user — the MCP does not invent.

---

## Error shapes (verbatim, as of v0.2.0)

| Trigger                                       | Message                                                                                  |
|-----------------------------------------------|------------------------------------------------------------------------------------------|
| No `connect` called yet                       | ``Not connected. Run the `hds.connect` tool first.``                                     |
| Unknown host alias                            | ``Unrecognised host: X. Use 'demo', 'prod', or a full service-info URL.``                |
| Prod write while gate is closed               | ``Writes to the production HDS host are disabled for this session. If the user explicitly asked to write to their production account, re-run connect with { host: 'prod', enableWrites: true } …`` |
| OAuth refused                                 | ``auth refused: <reason>``                                                               |
| OAuth poll timed out                          | ``auth timed out — please re-run hds.connect``                                           |
| Pryv API (GET) error                          | ``Pryv <path> failed: <upstream message>``                                               |
| Pryv API (POST) error                         | ``Pryv POST <path> failed: <upstream message>``                                          |
| Pryv batch error                              | ``Pryv batch failed: <upstream message>``                                                |
| Item key not found in pack.json               | ``No HDS item found for key "X".`` (with optional ``Did you mean one of: …?`` hint)      |
| `create_event`: type or content invalid       | ``Event refused, nothing written: <problems>``                                           |
| `create_event`: a document not on `["documents"]` alone | ``… a new document is written on stream "documents" alone, not on "X": filing and sharing it are the person's, in their HDS app`` |
| `import_batch`: any event invalid             | ``Batch refused, nothing written: N problem(s).`` then one ``- [index] <problem>`` line each (first 20) |
| Problem: type not in the data model           | ``Unknown event type "X": not in the HDS data model (data-model <version>). Use the eventType from get_item.`` |
| Problem: type needs an attachment             | ``Event type "X" needs an attachment, which this MCP cannot upload yet.`` (hosted MCP)   |
| Same, `import_batch` on stdio                 | ``Event type "X" needs an attachment: create it with create_event, then add its file with attach_file.`` |
| `attach_file`: path, file or type refused     | ``File refused, nothing written: <why>``, naming the base name only (relative path, symlink, folder, not a regular file, not found, larger than 20 MB, not a PDF/JPEG/PNG, extension disagreeing) |
| `attach_file`: event refused                  | ``Attachment refused, nothing written: event <id> <is of type "X" / already has an attachment / is in the trash>`` |
| `attach_file` inside an HTTP request          | ``attach_file is only available on the local (stdio) HDS MCP: the hosted connector reads no file on your computer.`` |
| Problem: content does not match the schema    | ``content<path> <message> (<params>)``, e.g. ``content must be number ({"type":"number"})`` |
| `get_event_type`: unknown type                | ``No HDS event type "X" in data-model <version>. Use search_items to find the item, then its eventType.`` |
| `list_model_streams`: unknown parent          | ``No stream "X" in the HDS data model (data-model <version>).``                          |
| `search_dataset`: unknown datasource          | ``No datasource "X" in data-model <version>. Available: <keys>.``                        |
| `search_dataset`: text too short              | ``Search text too short for "X": at least N characters.``                                |
| `search_dataset`: service error               | ``Dataset search failed: <upstream message>``                                            |
| `connect`: `*` in roots                       | ``roots must name streams; omit roots to request all data.``                             |
| `update_event`: invalid content               | ``Update refused, nothing written: <problems>``                                          |
| `update_event`: empty update                  | ``Nothing to update.``                                                                   |
| `update_event`: non-null `hdsRescaledFrom`    | ``Update refused, nothing written: update_event does not write clientData.hdsRescaledFrom, …`` |
| `delete_events`: no target                    | ``Give ids or a sourceKeyPrefix.``                                                       |
| `ensure_streams`: item stream not in model    | ``Stream "X" of item "Y" is not in the data-model stream tree.``                         |

Pryv backend status codes propagate through these wrappers; the
underlying error body shape is
`{ "error": { "id": "<error-id>", "message": "…" } }`.

---

## `report_problem` and the HDS issue intake

`report_problem` never sends anything: it returns a link, and its result tells the agent *"A draft was prepared;
nothing is published until the person reviews and sends it."*

- **`HDS_MCP_ISSUES_URL` set** (the https base URL of `hds-issues-service`; http only on the loopback, for local
  runs): the link is `<url>/new#<base64url(JSON draft)>`, with the draft
  `{ v: 1, source: "mcp", component: "report_problem", version, env: "demo" | "prod", title, body, att? }` (the
  intake's `docs/SERVICE-API.md`). The fragment never reaches a server; the person edits and sends it from the review
  page. `att` is added only when `HDS_MCP_ISSUES_KEY` + `HDS_MCP_ISSUES_KEY_ID` are set (a deployed MCP's source key,
  ≥ 16 chars, and its id in the intake's `attestation:keys`, e.g. `hds-mcp-us1`) **and** a session is connected:
  `b64url(claims).b64url(HMAC-SHA256(key, b64url(claims)))`, claims `{ src, r: "verified", env, iat }`, no username
  and no token. Otherwise the report is anonymous. `env` is the connected platform (demo when not connected). The
  stdio MCP holds no key.
- **Unset:** the prefilled `site-agents` GitHub issue link, as before.
- Every free-text field goes through `scrubReport` ([`lib/scrubber.ts`](src/lib/scrubber.ts)), whose output without
  a username is byte-identical to the intake's `scrubIntake`; `tests/scrubber.test.ts` pins the intake's table. Change
  both together.
- The body names the last tool that failed in this server instance and the core's `error.id`
  (`UpstreamError.errorId`, from `apiGet` / `apiPost` / `apiBatch`). One instance per stdio process and per raw-mode
  session; over OAuth a server lives for one request, so the agent's `happened` text is the only source there.
- The URL is capped at 6000 characters in both modes.

---

## How to extend (when adding a new tool)

1. Add the tool implementation under [`src/tools/`](src/tools/) — one
   file per tool, exporting both the Zod input schema (`<name>Input`)
   and the handler (`<name>Handler`).
2. Wire it in [`src/server.ts`](src/server.ts) via `server.tool(name,
   description, input, wrap(handler))`. The `wrap()` helper enforces
   that every thrown error goes through the scrubber before reaching
   the client.
3. If the tool writes to Pryv, route through
   [`lib/apiCall.ts`](src/lib/apiCall.ts)'s `apiPost` or `apiBatch` —
   both call `assertWriteAllowed` before the network round-trip.
4. Update the description with the itemDef-first directive **if the
   tool can create events**. Read existing `createEvent.ts` /
   `importBatch.ts` as the reference for wording.
5. Add tests under [`tests/`](tests/) — at minimum, type-check + lint
   pass + any new error message is tested for verbatim wording (we
   publish error wording in `llms-full.txt`).
6. Bump `version` in [`package.json`](package.json) — `src/server.ts`
   reads it at runtime (since v0.0.7), so there is nothing to bump in
   code.

---

## Remote transport (preview, plan 118)

`hds-mcp-http` serves the same tools (minus `connect`) over Streamable HTTP, for a deployment next to one HDS core
(a sidecar at `<core domain>/adapter/mcp/`, see below). Environment: `HDS_MCP_ISSUER` (the core's OAuth issuer), `HDS_MCP_PUBLIC_URL` (this
server's MCP URL, also the expected token audience), `HDS_MCP_INTROSPECT_CLIENT_ID` / `_SECRET` (a confidential
registry client with `--can-introspect`), `HDS_MCP_SERVICE_INFO` (`demo` default), `HDS_MCP_ALLOWED_ORIGINS`, `PORT`.

- **Credentials are per request.** [`auth/session.ts`](src/auth/session.ts) runs each HTTP request inside
  AsyncLocalStorage; a request never falls back to the stdio globals, and `connect` refuses inside one. Never add
  module-level state that holds a user's token or data: concurrent users share the process.
- **Spike token handling** (perki, 2026-11-02): the API is called with the same token at the `api_base` the core's
  introspection returns. The MCP spec forbids this passthrough; a separate credential through token exchange is a
  gate before production: `httpMain` refuses to start a production MCP without `HDS_MCP_TOKEN_EXCHANGE=true`.
- **One platform per MCP:** the platform comes from `HDS_MCP_SERVICE_INFO`; an `api_base` (or raw-mode access) on
  another platform is refused. On a production MCP the stdio write lock is open (`prodWritesEnabled`): the person's
  consent at sign-in (write scope per theme, raw mode's grant) is the write gate.
- **Token exchange** (`HDS_MCP_TOKEN_EXCHANGE=true`, off by default; core design PY1 R7): instead of introspecting,
  the MCP exchanges the connector's token at the core's `token_endpoint` (RFC 8693, `subject_token`, no scope
  narrowing) and calls the API with the derived token at the returned `api_base`. Needs the `hds-mcp` row flagged
  `--can-exchange` and the URN in the core's `oauth:grantTypesSupported`. `invalid_grant` / `invalid_target` → 401
  with `resource_metadata`; any other refusal (row not flagged, suspended, 421 `wrong_core`, never followed) → 500
  and a log line. Same 60 s cache, capped by `expires_in`.
- One MCP per core: issuers are per core, and clients follow only the first `authorization_servers` entry.
- **Sidecar behind the core** (Pryv adapter contract rule 5, perki 2026-11-04): with `HDS_MCP_PUBLIC_URL` =
  `https://<core domain>/adapter/mcp/mcp`, the adapter base is the MCP path's folder (`/adapter/mcp/`), and the
  manifest and status are served under it too (`/status` also stays at the root for the container healthcheck). The
  core must forward `<base>` and the root RFC 9728 path `/.well-known/oauth-protected-resource<MCP path>`: on demo
  through `infra/dev-deploy/dokku/create-sidecar.sh route … /adapter/mcp /.well-known/oauth-protected-resource/adapter/mcp`.
  A public URL of `/mcp` keeps everything at the root, as on a host of its own.
- **Discovery.** `GET <base>manifest.json` is the Pryv adapter manifest (`type: "mcp"`, `mcpEndpoint`,
  `authorizationServer`, connector `clients` from `HDS_MCP_CONNECTOR_CLIENTS="claude=…,chatgpt=…"`), public and
  CORS-open. A core lists this server's base URL in `/service/info` `adapters`; the account app reads the manifest to
  show the user their URL. Gated: nothing lists it until CIMD (perki).
- Tokens without `aud` are refused by default (since 0.7.2); `HDS_MCP_REQUIRE_AUDIENCE=false` accepts them, only for a
  core older than rc.70 or rows without `--audience`. A foreign `aud` is always refused.
- Outbound hardening (0.7.2): 10 s timeout on the AS metadata and introspection calls; the introspection endpoint
  (where the client secret goes) must be https on the issuer's host; `api_base` must be https.
- `HDS_MCP_SCOPES` (space-separated) is published as `scopes_supported`: the default a client asks for when it names
  no scope (Claude Code). Demo: `offline_access` + `hds/stream/<root>.read` on the 17 connector-row roots (perki,
  read-only default).
- Not offered over OAuth: `connect` (OAuth signs in) and `ensure_streams` (no grant carries `manage`). Raw mode
  (below) offers both: its own `connect`, and `ensure_streams` under its master access. `attach_file` is offered by
  neither: it reads a local file, stdio only.
- **Step-up** ([`src/http/stepUp.ts`](src/http/stepUp.ts)): before the transport, a `create_event` / `import_batch`
  whose target root the token cannot write gets 403 `insufficient_scope` with `scope` = current scopes plus
  `hds/stream/<root>.contribute` (plan 118 D-J3). Streams outside the model are left to the core.
- **Raw mode** ([`src/http/raw.ts`](src/http/raw.ts), `HDS_MCP_RAW=true`, at `<base>raw`; design and review:
  plan 118 RAW-MODE.md): the one stateful part. Sessions live in memory (a restart signs everyone out); the
  session id is the bearer of an app access, so: verify the accepted access, one-time hand-off, `expireAfter`,
  no host argument, never log sign-in or poll URLs, never return a token to the model. Raw `connect` /
  `connect_status` / `disconnect` are added through `buildServer({ extraTools })`.
- **Per-user addresses** ([`src/http/perUser.ts`](src/http/perUser.ts), `HDS_MCP_PER_USER_DOMAIN=api.datasafe.dev`,
  needs `HDS_MCP_TOKEN_EXCHANGE=true` and a core of rc.75 or later; plan 118 PER-USER-ADDRESS.md, core R10 + R11): on
  a per-user address the core sets `X-Adapter-Name` / `X-Adapter-Base` (stripping client copies; none on the region
  address). The resource is `X-Adapter-Base` + `mcp`, honoured only as `https://<name>.<domain>/adapter/mcp/`: its
  RFC 9728 metadata, 401 / 403 `resource_metadata` (`Vary: Host`), and `subject_token_resource` on the exchange (the
  core refuses a token issued for another address; the exchange cache is keyed by token + resource). A raw-mode
  session started there is pinned to that host and refuses (and deletes) an access of any other account than
  `X-Adapter-Name`. The manifest adds `baseTemplate` / `mcpEndpointTemplate` / `rawEndpointTemplate` with
  `{username}`. Which account may use the address is the core's check (R10: the signed-in account only, at sign-in and
  at the exchange); the region address keeps working as the legacy resource (R10 D4). Never test the Host here.

**Deploy.** CI-built image `ghcr.io/healthdatasafe/hds-mcp-js` (built on a `vX.Y.Z` tag by
`.github/workflows/build-image.yml`, deployed with `infra/dev-deploy/dokku/deploy-image.sh`), running
`node dist/httpMain.js` as uid 32767 on port **7450** (`PORT`, set in the image; map it with
`dokku ports:set <app> http:80:7450 https:443:7450`). `GET /status` answers `{ status, name, version }` without auth:
the Dokku startup healthcheck (`app.json`) and the deploy's version assertion read it. Environment: `HDS_MCP_ISSUER`,
`HDS_MCP_PUBLIC_URL`, `HDS_MCP_INTROSPECT_CLIENT_ID`, `HDS_MCP_INTROSPECT_CLIENT_SECRET`, `HDS_MCP_SERVICE_INFO`,
`HDS_MCP_ALLOWED_ORIGINS`, `PORT`, for `report_problem` `HDS_MCP_ISSUES_URL` / `HDS_MCP_ISSUES_KEY` /
`HDS_MCP_ISSUES_KEY_ID` (see above; the key is a per-env secret), and for telemetry `HDS_OTEL_ENDPOINT` (the host collector's bare base URL,
`http://172.17.0.1:4318`; unset = telemetry off) and `HDS_OTEL_SERVICE_NAME` (`hds-<env>-mcp`; default built from
`HDS_ENV`, itself defaulting to `dev`). Telemetry goes only through `hds-observability-js`
([`src/http/observability.ts`](src/http/observability.ts)): aggregate counts per registered route, never a concrete
path; never add a vendor agent. Logs go to stderr only, nothing is written under `/app`.

## Source layout

```
src/
  index.ts             # stdio MCP entry
  server.ts            # tool registration (THIS is what clients see)
  auth/
    pryvAuth.ts        # Pryv poll-mode auth-request (no callback URL)
    session.ts         # in-memory apiEndpoint store
  tools/               # one file per tool (input schema + handler)
  dataModel/
    pack.ts            # fetches + caches model.datasafe.dev/pack.json
    eventTypes.ts      # item eventTypes, content schemas, validateEvent (ajv draft-04)
    codes.ts           # every terminology code an item carries (search by code)
    datasources.ts     # datasource defs + endpoint resolution via service-info assets
    labResultThemes.ts # the coded stream of a lab result (pack.labResultThemes, data-model codedStreamFor)
  lib/
    scrubber.ts        # MANDATORY redactor on every log/error path
    hostPolicy.ts      # demo-default; PROD_WRITES_ENABLED gate
    apiCall.ts         # apiGet / apiPost / apiBatch (enforces write gate)
tests/
  scrubber.test.ts     # pins the redactor contract
  hostPolicy.test.ts   # pins demo-default + prod-write gate
  eventTypes.test.ts   # eventType resolution, validation, refusal wording
  codes.test.ts        # code extraction (all pack shapes), code + locale search, endpoint resolution
  phase2.test.ts       # events.get params (clientData filters, paging), delete order, model paths
  session.test.ts      # per-request credential isolation
  http.test.ts         # HTTP transport: 401 + metadata, origin check, per-user token isolation end to end
  attachFile.test.ts   # attach_file: multipart shape, file / event refusals, no path echoed, stdio only
```

`src/httpMain.ts` (HTTP entry) and `src/http/` (`app.ts`: express app; `introspection.ts`: token verifier) hold the
remote transport.

Auth flow is not unit-tested (network-dependent, browser-opening). It
is verified by live `curl` against `demo.datasafe.dev` + end-to-end
pilot runs.

---

## Cross-repo relationships

- **[hds-lib-js](https://github.com/healthdatasafe/hds-lib-js)** — the
  data-model + Pryv-wrapper library this MCP would consume in the v0.5
  auto-gen pass. Today the MCP duplicates the parts it needs (item
  search, event POST). When you add a new tool whose logic already
  lives in `hds-lib`, prefer wrapping over re-implementing.
  See [hds-lib-js/AGENTS.md](https://github.com/healthdatasafe/hds-lib-js/blob/main/AGENTS.md).
- **[site-agents](https://github.com/healthdatasafe/site-agents)** — owns
  `agents.datasafe.dev` (the agent-facing pages + the canonical
  `llms-full.txt` and `bootstrap.txt`). Tool-description wording in this
  repo is the source of truth; the docs cite it. When you change a
  description, also update `llms-full.txt` §4a and §7 in the same PR
  cycle. ([dev-site](https://github.com/healthdatasafe/dev-site) only
  keeps a teaser page that links out.)
- **[_macro](https://github.com/healthdatasafe/_macro)** — the workspace
  meta-repo whose issue tracker carries this project's planning and
  pilot notes (e.g. [#23](https://github.com/healthdatasafe/_macro/issues/23)).

---

## When in doubt

- For a Pryv question: read the Pryv API reference
  (<https://pryv.github.io/reference/>) — do not invent.
- For an HDS data-model question: the YAMLs at
  [healthdatasafe/data-model](https://github.com/healthdatasafe/data-model)
  are the source of truth; `pack.json` at `model.datasafe.dev` is the
  flattened agent-ready bundle.
- For the agent-facing tool surface, the canonical descriptions live
  in `src/server.ts`. The docs page mirrors them; if the two diverge,
  `server.ts` wins.
