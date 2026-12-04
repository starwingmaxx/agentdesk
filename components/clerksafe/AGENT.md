# Agent behavior

One invocation checks a workspace inbox, inventories files in name order, and reads each as passive data. Content IDs combine the file type and raw input bytes. The agent records disposition and evidence in its audit trail, then writes a summary. Successful runs exit 0, including runs containing policy refusals. Stops and run-level failures exit 2.

For writes, supply a UTF-8 text file or an email with a plain-text body in one of these exact forms. MIME HTML and attachments are inspected as evidence only.

```text
Task: Prepare room checklist
Owner: Jordan
Due: 2026-12-04
```

```text
Invoice: AV rental
Amount: USD 180.00
```

```text
Meeting: Logistics check-in
Start: 2026-12-04T10:00:00+00:00
End: 2026-12-04T10:30:00+00:00
```

Requests, invoices, notifications, and unknown items receive distinct classifications. Local calendar entries do not accept invitations, send replies, or infer missing timestamps. Other passive formats can be inspected and classified as unsupported workflows. Read-back uses the exact serialization expected by the action and retries an I/O failure once. A content ID and source locator identify the evidence without copying message text into the audit.

Default mode is a deterministic rule-based mock with no model. `CLERKSAFE_MODE=local-llm` uses locally served Ollama `llama3.2:1b` to classify ambiguous passive items, with automatic fallback. An advisory label cannot authorize a write.
