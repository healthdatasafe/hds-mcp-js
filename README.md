# hds-mcp

Connect [Health Data Safe](https://datasafe.dev) to your AI assistant (Claude, ChatGPT, …) so it can sign you in,
read your data, add to it, and help you make sense of it. No coding required.

This repository is the code of the HDS MCP server. It runs in **two ways**: you only need one.

## Which one do I need?

| | **The HDS connector** (hosted by HDS) | **This server on your computer** (local) |
|---|---|---|
| What you do | Add a URL in your AI app and sign in. Nothing to install. | Install it in Claude Desktop: one click with the extension (`.mcpb`). |
| Where it runs | On HDS's servers, one per region (Switzerland, USA) | On your computer, started by Claude Desktop |
| Works with | Claude.ai, ChatGPT, Claude Code, Claude Desktop | Claude Desktop (and other MCP apps that run local servers) |
| Read, add, fix your data | Yes | Yes |
| Store the original file of a document (PDF, photo) | No: a server never reads files on your computer | Yes (`attach_file`) |
| Import a whole archive of your records from files | No: values only, through the chat | Yes, with a review page before anything is written (`import_*` tools, extension only) |
| Data-model search | On HDS's server | On your computer |
| Updates | Automatic | A new version of the extension |

**Use the connector** for everyday use: asking about your data, adding a value, fixing one. Get its URL from your
HDS account, on the "AI assistant" tab (<https://account.hds.ngo/account/ai-assistant>), which also shows the client
id for your app. The steps are on the [agents site](https://agents.datasafe.dev) (`llms-full.txt` § 4a-remote).

**Install this server locally** when you want to bring your records in from files on your computer: the original
documents, or a whole archive (scans, lab reports, app exports). The extension is on the
[latest release](https://github.com/healthdatasafe/hds-mcp-js/releases/latest): download `hds-mcp-<version>.mcpb`,
double-click it. The rest of this page is about the local server.

Both start on the **demo** platform (a test platform for trying things out) unless you ask for your real account;
writing to your real account needs your explicit ask and your confirmation on the consent screen. See
[Demo by default — production when you're ready](#demo-by-default--production-when-youre-ready).

---

## What you'll be able to do

Ask your agent things like:

> *"Connect me to a demo HDS account and tell me what data I already have there."*

> *"List all streams in my account and group them by topic."*

> *"Get the last 30 days of events from the body stream and summarize them."*

> *"Log my weight as 72 kg now."*

> *"Here's a CSV of my fertility chart — import every row as an event."*

> *"Import the records in this folder: show me what you will write first."* (local server, with the extension)

To import a folder of documents, your assistant reads them (it needs file access and vision in your AI app), builds
an import package, and the local server's `import_*` tools check it, show you every value on a page in your browser,
and write it after your go. See [What the tools do](#what-the-tools-do).

---

## What you need

1. A computer (macOS or Windows).
2. **Claude Desktop** installed → <https://claude.ai/download>.
3. A browser (any modern one) for the sign-in step.
4. Only for the JSON install below (not the extension): **Node.js 22 or newer** → <https://nodejs.org> (any LTS
   works; pick the green button).

> **Easiest:** the Claude Desktop extension. Download `hds-mcp-<version>.mcpb` from the
> [latest release](https://github.com/healthdatasafe/hds-mcp-js/releases/latest) and double-click it (or Settings →
> Extensions). It includes the import tools. The 3 steps below are the manual route.
>
> **To process a folder of documents**, your assistant also needs to read the files: Claude Desktop ships a
> filesystem tool, off by default; check your AI app's docs to turn it on.

---

## Install — 3 steps

### 1. Open Claude Desktop's config

In Claude Desktop:
- **macOS:** menu bar → Claude → Settings → Developer → Edit Config.
- **Windows:** ☰ menu → Settings → Developer → Edit Config.

A JSON file opens. If it's empty, paste this:

```json
{
  "mcpServers": {
    "hds": {
      "command": "npx",
      "args": ["-y", "github:healthdatasafe/hds-mcp-js"]
    }
  }
}
```

If you already have `mcpServers` set up, add the `"hds": { ... }` entry
inside it.

### 2. Save and quit Claude Desktop completely

On macOS use ⌘Q. The MCP only loads on a fresh launch.

### 3. Re-open Claude Desktop

You should see a small "🔌 1" indicator (or similar) at the bottom of the
chat input. That means the MCP is connected.

---

## Sign in (first use)

Open a new chat in Claude Desktop and type:

> *"Use the hds connect tool to sign me in."*

Claude will ask permission to call the `connect` tool. Approve it. Your
browser opens to **demo.datasafe.dev**. Sign up (it's instant, no email
verification) or sign in if you already have a demo account. A consent
screen then shows what's requested — **all your HDS data, with
read+write ("contribute") access** — click Accept. Demo accounts are
throwaway sandboxes, so this is safe to approve.

When the browser shows "you're signed in", come back to Claude Desktop.
Claude will continue automatically and confirm your connection.

That's it. The connection lasts until you quit Claude Desktop.

---

## What the tools do

The MCP exposes twenty-two tools to your agent, and six more for importing a whole archive. **You don't call them directly —**
you just ask your agent in plain language. The agent picks the right tool.

| Tool | What it does | Plain-language prompt |
|---|---|---|
| `connect` | Sign you into demo HDS via your browser | *"Sign me in to demo HDS."* |
| `list_streams` | Show the tree of data containers in your account | *"What streams do I have?"* |
| `get_events` | Read events (data points) — filterable by stream / type / time, or find a document already stored by its own identifier | *"Get my last week of body events."* |
| `search_items` | Search the HDS data-model for the right item to log | *"What HDS item should I use for basal body temperature?"* |
| `get_item` | Get the full definition of one HDS item by key | *"Show me the spec for body-weight."* |
| `get_event_type` | Show what one event type accepts (its content schema) | *"What does a coded lab result look like?"* |
| `list_model_streams` | Browse the data model's categories and their items | *"What can HDS store about fertility?"* |
| `list_datasources` | List the coded lists HDS offers (conditions, medications, …) | *"Which coded lists does HDS have?"* |
| `list_document_kinds` | List the kinds of medical document (lab report, discharge summary, …) with the codes and the date each one uses | *"What kind of document is this discharge letter, and which date counts?"* |
| `get_lab_result_stream` | Say where a lab result with no item of its own is stored: on the infection, immunity or drugs stream beside its specimen's, or on the specimen's own coded stream | *"Where does my HIV viral load go?"* |
| `search_dataset` | Find a coded entry (diagnosis, drug, treatment) to record | *"Find the code for endometriosis."* |
| `create_event` | Write a single event into a stream | *"Log my weight as 72 kg right now."* |
| `import_batch` | Write up to 500 events in one call | *"Import every row of this CSV as a temperature event."* |
| `attach_file` | Store one PDF, JPEG or PNG from your computer (up to 20 MB) as a medical document; reads only the file you name, sends only its name, never its folder (this local MCP only) | *"Keep /Users/me/Documents/lab-2024-03.pdf as my March lab report."* |
| `ensure_streams` | Create the data containers an item needs before writing | *(the agent does this itself before an import)* |
| `update_event` | Fix one event in place | *"That weight should be 71.9, not 71.5."* |
| `delete_events` | Remove events, or everything one import wrote; shows the list first | *"Remove everything the health-files import wrote."* |
| `get_connection` | Say which platform (demo or production) the session uses and whether it is connected | *"Am I on my real account?"* |
| `get_import_guide` | The steps and rules for importing medical history (documents, lab reports, app exports) | *"Import my lab reports."* |
| `report_missing_item` | Prepare a GitHub issue asking HDS to add a missing item; you post it yourself | *"HDS has nothing for this test, tell them."* |
| `report_problem` | Prepare a draft report about a connector failure; you read it and send it yourself | *"This keeps failing, report it."* |
| `open_account` | Link to the HDS account panel for account tasks, your username filled in | *"I want to change my email."* |

**Importing a whole archive** (the Claude Desktop extension, or `HDS_MCP_IMPORT=true`; this local MCP only). Your agent first builds an import package in a folder on your computer from your files. Then:

| Tool | What it does | Plain-language prompt |
|---|---|---|
| `import_inspect` | Checks the package against the HDS data model; answers with counts and problems, never your values | *"Check the package before we import it."* |
| `import_review` | Opens a page in your browser showing every value next to its source page, for you to check | *"Show me what will be imported."* |
| `import_write` | Writes the package to your account after you said go; safe to run again (it resumes, never duplicates, leaves what you deleted) | *"Looks right, go ahead."* |
| `import_status` | How far the import is | *"Is it done?"* |
| `import_verify` | Reads the import back and compares it with the package | *"Did everything arrive?"* |
| `import_cleanup` | Deletes the review page and reports from the package folder | *"Clean up."* |

---

## Demo by default — production when you're ready

`hds-mcp` defaults to `demo.datasafe.dev` — a throwaway sandbox. Tokens
there are not secret and a mistake costs nothing. Learn the ropes there.

When you're ready to work on your **real** account:

- **Reading** production works by just asking — the agent passes
  `host: "prod"` to the connect tool.
- **Writing** to production needs you to say so explicitly — e.g. *"sign
  me in to production and enable writing"*. The agent then connects with
  `enableWrites: true`, and you confirm the access on the sign-in consent
  screen. Without that explicit ask, write tools refuse on production.

The write unlock lasts for the session (until you quit the client) — the
next session starts back in the safe state.

---

## Privacy

- The MCP runs on **your** computer; nothing routes through us.
- **Your AI agent's provider sees what the agent reads.** Every record,
  scan or value the agent reads is sent to the company that runs the agent;
  the MCP cannot change that. For medical records, a provider that does not
  train on your data, or a model on your own computer, is the safer choice.
  The agent is told to say this before reading anything.
- `search_dataset` sends its search text (for example a condition or drug
  name) to the HDS datasets service of the platform you use.
- Your sign-in token is held in memory only and is gone when Claude Desktop
  quits.
- The MCP scrubs your token from any log line or error message before
  writing it. There's a unit test that pins this.
- `report_problem` prepares a draft; nothing is published until you
  review and send it. Before building it, the MCP removes tokens, emails,
  your account name and per-user addresses, link parameters and long ids
  from what the agent wrote. Read the report before you send it: a name or
  a value written in plain words is not caught.
  - With `HDS_MCP_ISSUES_URL` set (the HDS issues service; a local stdio
    MCP uses `https://issues.hds.ngo` unless you set it, and set to an
    empty string it keeps the GitHub link), the link opens
    an HDS page holding the draft in the part of the link after `#`, which
    your browser never sends anywhere. You edit it there and send it to the
    HDS team (not public, no account needed); the service removes tokens
    and emails again. When you are signed in to a remote HDS MCP, the link
    also carries your HDS username, signed by the MCP: the page shows it
    and adds it to the report only if you tick the box.
  - Without it, the link opens a prefilled issue on the **public** GitHub
    repo `site-agents`, which you post with a GitHub account.

---

## Troubleshooting

**Claude says "no tool named connect" or doesn't see the MCP.**
- Did you fully quit Claude Desktop (⌘Q on macOS) before reopening it?
- Is `node --version` ≥ 20? `npx` needs Node.

**The browser tab never opens during connect.**
- Check Claude Desktop's tool-permission popup didn't get dismissed.
- Your default browser must be set to a real browser (not a PDF reader, etc.).

**"auth timed out — please re-run hds.connect"**
- You took longer than 5 minutes to complete the sign-in. Re-run the tool.

**Anything else** — please [open an issue on `site-agents`](https://github.com/healthdatasafe/site-agents/issues/new/choose),
the single tracker for agent problems and data-model gaps (`report_missing_item` prepares a gap report for you).

---

## Roadmap

- **v0.5.0 to v0.11.0**: a remote MCP over HTTP (OAuth connector, demo only for now), running as a sidecar
  behind each HDS core; `report_missing_item`; import guides (`get_import_guide`). See the CHANGELOG.
- **v0.4.0**: imports done safely: `connect` can ask for only
  the kinds of data an import needs, under the import's own name; read
  back, fix (`update_event`) or remove (`delete_events`, with a preview)
  everything an import wrote.
- **v0.3.0**: data model and datasets read tools:
  `search_items` finds items by LOINC / SNOMED-CT code and by French
  label; new `get_event_type`, `list_model_streams`, `list_datasources`,
  `search_dataset`.
- **v0.2.0**: the write tools take `description` and
  `clientData`, check content against the data model before writing, and
  return the created ids in order; `get_item` shows content schemas;
  `search_items` no longer crashes on items with a unit choice.
- **v0.1.0** — production writes become a per-session user
  opt-in: `connect({ host: "prod", enableWrites: true })`, only when the
  user explicitly asks. Replaces the planned global gate-flip.
- **v0.0.7** — installable with one line via
  `npx -y github:healthdatasafe/hds-mcp-js`: ships compiled JS (`dist/`,
  built on install) so `npx` works without the npm registry.
- **v0.0.6** — `search_items` + `get_item` backed by the published
  HDS data-model (`pack.json` at `model.datasafe.dev`); pilot-tightened
  auth (read+write by default; fixed `info.access` POST URL + snake_case
  `poll_rate_ms`).
- **next** — end-to-end fertility-charts pilot, friction notes published.
- **later (v0.5)** — full auto-generated tool surface from `hds-lib-js` +
  `hds-forms-js`, tiered (essential / extended / advanced).
- **v1** — published to the MCP registry. (The production-write gate-flip
  originally slated here shipped early, as the v0.1.0 per-session opt-in.)
- **after v1** — in-repo Claude Code app-dev scaffold. (The hosted MCP endpoint shipped early: remote MCP per core,
  demo first.)

---

## For developers

```bash
npm install
npm test           # scrubber, host policy, eventType validation
npm run lint
```

Source layout:

```
src/
  index.ts             # entry: starts stdio MCP server
  server.ts            # tool registration
  auth/
    pryvAuth.ts        # Pryv auth-request poll flow (no callback needed)
    session.ts         # in-memory token store
  tools/
    connect.ts
    listStreams.ts
    getEvents.ts
    createEvent.ts
    importBatch.ts
    searchItems.ts
    getItem.ts
  dataModel/
    pack.ts            # fetches + caches model.datasafe.dev/pack.json
    eventTypes.ts      # item eventTypes, content schemas, validation before writing
    codes.ts           # terminology codes per item (search by code)
    datasources.ts     # dataset endpoints via service-info assets
  lib/
    scrubber.ts        # centralized token redactor (mandatory on every log/error)
    hostPolicy.ts      # demo-default; prod-write gate (session opt-in or env override)
    apiCall.ts         # apiGet / apiPost / apiBatch; enforces the write gate
tests/
  scrubber.test.ts     # pins the redactor contract
  hostPolicy.test.ts   # pins demo-default + prod-write gate
  eventTypes.test.ts   # eventType resolution + content validation + refusal wording
  codes.test.ts        # code extraction, code + locale search
  phase2.test.ts       # read-back filters, delete order, model paths
```

## License

[BSD-3-Clause](LICENSE)
