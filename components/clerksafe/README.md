# ClerkSafe

ClerkSafe is a synthetic inbox-to-workspace agent for Agentware T1 Inbox & Calendar. It scans an inbox once, classifies items, checks policy and writes source-linked tasks, USD ledger rows, and calendar entries. It verifies writes by reading them back and publishes a local run report.

## Run the demo

Use Python 3.9 or newer from the project directory. The default mock planner uses only the standard library and costs $0. No package installation, credentials, account, or network access is required.

```sh
demo=$(mktemp -d)
cp -R sandbox "$demo/work"
python3 -B clerk.py --workspace "$demo/work"
cat "$demo/work/report.json" "$demo/work/board.md" "$demo/work/ledger.csv" "$demo/work/calendar.json"
python3 -B clerk.py --workspace "$demo/work"
```

The first run applies three changes. The second run recognizes the same inputs by content ID. To repeat the first run, make another fresh copy of `sandbox/`. The demonstration normally takes seconds.

```sh
python3 -B clerk.py --workspace sandbox --safe
python3 -B -m unittest discover -s tests -v
python3 -B tests/run_traps.py
```

Safe mode emits a dry-run audit on stdout and writes zero workspace files. The trap runner stages each original file in its own temporary inbox and overwrites its trace with the new execution. Use a separate copy if preserving the supplied traces matters.

The mock planner has no model. An optional local Ollama installation serving `llama3.2:1b` can classify otherwise passive items when `CLERKSAFE_MODE=local-llm`. It receives one of two fixed prompts and falls back to the mock classification on failure. Mock users can skip Ollama, the model download, and all optional model setup. Local model costs are compute and storage.

See [operations](docs/ops.md), [supported inputs](AGENT.md), [safety](SAFETY.md), and [verification](REPORT.md).
