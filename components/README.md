# Vendored components

AgentDesk is a new application. Two earlier open-source projects by the same
author are vendored here, unmodified, as its disclosed building blocks. The
web app in this repository ports their core logic to browser JavaScript (see
`js/safety.js` and `js/memory.js`); the original sources below are the
reference implementations and remain fully usable on their own.

## ClerkSafe — `clerksafe/`

A synthetic inbox-to-workspace agent with evidence-bound policy checks:
pattern-based detection of prompt injection, data exfiltration, tool misuse
and hallucinated actions (including HTML-entity, invisible-character and
Base64 decoding before inspection), strict action schemas, and canary-marker
redaction.

- Origin: built for the Agentware 2026 hackathon.
- Upstream: https://github.com/starwingmaxx/clerksafe
- License: see `clerksafe/LICENSE`.
- AgentDesk port: `js/safety.js` re-implements `inspect_text`, the decoding
  pipeline, the typed-record planner (Task / Invoice / Meeting) and
  `validate_action` from `clerksafe/policy.py`.

## GraphMemo — `graphmemo/`

An MCP server that gives agents persistent graph memory: memories as nodes,
directed labelled relationships as edges, and recall that starts from text
matches and expands along relationships, returning hop distance and path
evidence.

- Origin: built for the Relate by Neo4j hackathon.
- Upstream: https://github.com/starwingmaxx/graphmemo
- License: see `graphmemo/LICENSE` (its embedded Relate dependency is
  Apache-2.0).
- AgentDesk port: `js/memory.js` re-implements the store semantics of
  `graphmemo/src/store.js` (remember / recall with bounded traversal /
  relate / forget) on an in-browser graph persisted to localStorage. It does
  not use the Relate database; the traversal and result ordering mirror the
  original.
