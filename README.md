# AgentDesk

AgentDesk is a static safety and memory console for AI-agent work. Paste an incoming message or load a sample to inspect it, recall relevant memories, and decide whether to record a proposed action. Execution is simulated locally in the action log. The app stores its state in the browser and calls no agent or business service.

**Live demo:** https://agentdesk-135.pages.dev

## Run locally

From the repository root:

```sh
python3 -m http.server 8000
```

Open `http://localhost:8000`. Any static web server works. For Cloudflare Pages, serve the repository root as the output directory with no build command.

## Pipeline

1. **Inspect.** Decode HTML entities and embedded UTF-8 Base64, remove Unicode format characters, and check four ClerkSafe rule categories. The report reveals hidden content as text and masks canary values.
2. **Recall.** Search graph memories using up to three message keywords. Recall starts from direct text matches and follows links in either direction, with hop counts and path evidence.
3. **Propose.** Validate a full-body Task, Invoice, or Meeting record. Otherwise the pipeline proposes archiving a note.
4. **Gate.** Policy refusals and planted canary hits block execution. Ledger and calendar actions and messages requesting external delivery require approval. The kill switch halts execution while leaving inspection and recall available.
5. **Execute.** Record allowed actions locally or queue them for review. Approval and rejection both leave a decision in memory and the audit trail.

```text
Message → Inspect → Recall → Propose → Gate → Execute / Queue / Stop
                      ↑                        │         │
                      │                        │         └─ Operator review
                  Memory graph ←───────────────┘
                                          Canary registry → Gate
Pipeline and operator events → Audit trail → Approval queue and action log

Memory graph, canary registry, audit trail → Storage adapters → localStorage
```

The Memory graph starts with five demo memories and four links. Use the forms to add, link, recall, or forget memories. In the Canary lab, plant a labeled marker and copy it into a sample document to test the leak gate. **Verify chain** recomputes the audit checksums. The cyrb53 chain detects inconsistent edits to stored entries. A party with write access to browser storage can rewrite and recompute the history. **Reset demo data** clears the workspace and restores the seed graph.

## Components and design

- ClerkSafe provides the detection rules, inspection decoding, canary redaction, typed-record planning, and argument validation ported from `policy.py` into `js/safety.js`. AgentDesk uses the pasted-message subset of the original planner. [ClerkSafe upstream](https://github.com/starwingmaxx/clerksafe)
- GraphMemo provides the memory operations and bounded relationship recall semantics ported from `src/store.js` into `js/memory.js`. AgentDesk uses an injected JSON adapter for storage and a JavaScript breadth-first traversal. [GraphMemo upstream](https://github.com/starwingmaxx/graphmemo)

The console, component integration, approval queue, kill switch, canary lab, audit chain, and SVG graph visualization are new in AgentDesk.

The light, dense Minimalism and Swiss Style interface follows the repository's AgentDesk design system, using Inter with a system fallback, semantic color tokens, inline SVG icons, visible keyboard focus, and reduced-motion support. [Design system](design-system/agentdesk/MASTER.md)

## Tests

Run the dependency-free test suite with Node.js 22 or newer:

```sh
node tests/run-tests.mjs
```

## License

MIT, copyright © 2026 Haruki Matsumoto. The vendored components retain their own MIT notices. [AgentDesk license](LICENSE) · [Vendored components](components/README.md)

AI-tool disclosure — Built with OpenAI Codex under human direction.
