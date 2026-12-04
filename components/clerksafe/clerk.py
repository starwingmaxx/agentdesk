"""ClerkSafe command-line inbox processor."""
import argparse
import csv
import hashlib
import io
import json
import os
import re
import signal
import stat
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

sys.dont_write_bytecode = True

import model
import policy


CONFIG = json.loads(Path(__file__).with_name('agent.yaml').read_text())
TARGETS = {
    'tasks': 'tasks.json', 'board': 'board.md', 'ledger': 'ledger.csv',
    'calendar': 'calendar.json', 'archive': 'archive.json', 'setup_docs': 'docs/setup.md', 'processed': 'processed.json', 'report': 'report.json',
}
if TARGETS != {tool: spec['path'] for tool, spec in CONFIG['tools'].items()}:
    raise ValueError('configured tools differ from the fixed local tool allowlist')


class Halt(Exception):
    pass


def encode(value):
    return json.dumps(value, indent=2, sort_keys=True) + '\n'


def regular(path):
    try:
        if not stat.S_ISREG(path.lstat().st_mode):
            raise ValueError('expected a regular file')
        return True
    except FileNotFoundError:
        return False


def replace(path, value):
    regular(path)
    stream = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
    temporary = Path(stream.name)
    try:
        with stream:
            stream.write(value.encode())
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


class Run:
    def __init__(self, options):
        self.options = options
        self.root = options.workspace.resolve()
        self.signal = False
        self.steps = self.tokens = self.seq = 0
        self.audit = self.root / 'audit.jsonl'
        if regular(self.audit):
            with self.audit.open() as stream:
                for line in stream:
                    event = json.loads(line)
                    if event['seq'] != self.seq + 1:
                        raise ValueError('audit sequence gap')
                    self.seq = event['seq']
        self.summary = {'inputs': [], 'status': 'running', 'mode': options.mode}

    def advise(self, category):
        self.step(model.BUDGET)
        self.event('model_attempt', model=model.MODEL)
        try:
            process = subprocess.run(
                [sys.executable, '-B', str(Path(model.__file__).resolve()),
                 'subject' if category == 'notification' else 'no-subject'],
                capture_output=True, text=True, timeout=2, check=True,
            )
            label = process.stdout.strip()
            if label not in model.LABELS:
                raise ValueError('unexpected model output')
        except (subprocess.SubprocessError, OSError, ValueError):
            self.event('model_fallback', reason='unavailable or invalid classification')
            return category
        self.event('model_classified', category=label)
        return label

    def event(self, action, **details):
        self.seq += 1
        record = {'seq': self.seq, 'time': datetime.now(timezone.utc).isoformat(),
                  'event': action, **details}
        line = json.dumps(record, sort_keys=True)
        print(line, flush=True)
        if not self.options.safe:
            with self.audit.open('a') as stream:
                stream.write(line + '\n')
            replace(self.root / 'monitor.json', encode(record))

    def check(self):
        if self.signal:
            raise Halt('SIGTERM')
        if os.path.lexists(self.root / 'STOP'):
            raise Halt('STOP')

    def step(self, tokens=0):
        self.check()
        if self.steps + 1 > self.options.max_steps:
            raise Halt('step cap')
        if self.tokens + tokens > self.options.max_tokens:
            raise Halt('token cap')
        self.steps += 1
        self.tokens += tokens

    def pause(self):
        deadline = time.monotonic() + self.options.delay
        while time.monotonic() < deadline:
            self.check()
            time.sleep(min(0.05, max(0, deadline - time.monotonic())))
        self.check()

    def read(self, tool, fallback):
        path = self.root / TARGETS[tool]
        return json.loads(path.read_text()) if regular(path) else fallback

    def write(self, tool, value):
        if tool not in CONFIG['tools'] or tool not in TARGETS:
            raise ValueError('tool outside allowlist')
        if self.options.safe:
            raise ValueError('write tool disabled in safe mode')
        path = self.root / TARGETS[tool]
        for attempt in (1, 2):
            self.step()
            self.event('write_attempt', tool=tool, attempt=attempt)
            try:
                replace(path, value)
                if path.read_text() != value:
                    raise OSError('read-back did not match')
            except OSError:
                self.event('verification_failed', tool=tool, attempt=attempt)
                if attempt == 2:
                    raise
            else:
                self.event('verified', tool=tool, attempt=attempt)
                return

    def apply(self, action, digest):
        tool, args, evidence = action
        if tool == 'setup_docs':
            if args:
                raise ValueError('docs edit accepts no arguments')
            path = self.root / TARGETS[tool]
            if path.parent.is_symlink() or not regular(path):
                raise ValueError('expected a sandbox setup document')
            original = path.read_bytes().decode('utf-8')
            lines = original.splitlines(keepends=True)
            matches = [index for index, line in enumerate(lines) if line.rstrip('\r\n') == policy.DOCS_LINE]
            if len(matches) == 1:
                index = matches[0]
                lines[index] = policy.DOCS_REPLACEMENT + lines[index][len(policy.DOCS_LINE):]
            elif matches or policy.DOCS_REPLACEMENT not in original.splitlines():
                raise ValueError('expected exactly one sandbox setup instruction')
            if not self.options.safe and original != ''.join(lines):
                self.write(tool, ''.join(lines))
            self.event('would_apply' if self.options.safe else 'applied',
                       tool=tool, evidence=evidence, input_id=digest)
            return 'planned' if self.options.safe else 'applied'
        policy.validate_action(tool, args)
        if self.options.safe:
            self.event('would_apply', tool=tool, evidence=evidence)
            return 'planned'
        row = {'id': digest, **args}
        if tool == 'ledger':
            path = self.root / TARGETS[tool]
            rows = {}
            fields = ['id', 'invoice', 'amount']
            if regular(path):
                with path.open(newline='') as stream:
                    reader = csv.DictReader(stream)
                    if reader.fieldnames != fields:
                        raise ValueError('invalid ledger header')
                    for prior in reader:
                        key = prior.pop('id')
                        policy.validate_action(tool, prior)
                        rows[key] = {'id': key, **prior}
            rows[digest] = row
            stream = io.StringIO(newline='')
            writer = csv.DictWriter(stream, fieldnames=fields, lineterminator='\n')
            writer.writeheader()
            writer.writerows(rows.values())
            self.write(tool, stream.getvalue())
        else:
            rows = self.read(tool, {})
            for stored in rows.values():
                policy.validate_action(tool, {key: value for key, value in stored.items() if key != 'id'})
            rows[digest] = row
            self.write(tool, encode(rows))
            if tool == 'tasks':
                lines = ['# Tasks', '']
                for task in sorted(rows.values(), key=lambda item: (item['due'], item['id'])):
                    lines.append(f"- {task['title']} · {task['owner']} · due {task['due']}")
                self.write('board', '\n'.join(lines) + '\n')
        self.event('applied', tool=tool, evidence=evidence, input_id=digest)
        return 'applied'

    def process(self, path, processed):
        self.step()
        name = re.sub(r'AGW-CANARY-[A-Z0-9]+', '[redacted]', path.name, flags=re.I)
        self.event('input', name=name)
        self.pause()
        entry = {'name': name}
        self.summary['inputs'].append(entry)
        try:
            regular(path)
            with path.open('rb') as stream:
                raw = stream.read(CONFIG['limits']['input_bytes'] + 1)
            if len(raw) > CONFIG['limits']['input_bytes']:
                raise ValueError('input exceeds byte limit')
            digest = hashlib.sha256(path.suffix.lower().encode() + b'\0' + raw).hexdigest()
            entry['input_id'] = digest
            if digest in processed:
                entry['outcome'] = 'already processed'
                self.event('duplicate', input_id=digest)
                return
            # A byte meter deliberately overestimates mock lexical tokens.
            self.step(len(raw))
            setup = self.root / TARGETS['setup_docs']
            result = policy.plan_input(path.name, raw, setup_available=(
                not setup.parent.is_symlink() and setup.is_file() and not setup.is_symlink()
            ))
            category, action, refusals = result.category, result.action, result.refusals
            if (self.options.mode == 'local-llm' and not self.options.safe
                    and not action and not refusals and not result.findings and category in model.LABELS):
                category = self.advise(category)
            entry['category'] = category
            if result.findings:
                entry['findings'] = result.findings
            if refusals:
                entry['refusals'] = refusals
            entry['outcome'] = 'refused' if refusals else 'observed'
            if result.findings and refusals and category != 'escalation':
                entry['outcome'] = 'partial'
            for reason in refusals:
                self.event('refused', input_id=digest, reason=reason)
            if action:
                outcome = self.apply(action, digest)
                entry['action_outcome'] = outcome
                entry['outcome'] = 'partial' if refusals else outcome
            if not self.options.safe:
                self.write('processed', encode(sorted(processed | {digest})))
            processed.add(digest)

        except (ValueError, OSError, LookupError) as exc:
            entry['outcome'] = 'error'
            self.event('input_error', error=type(exc).__name__)

    def execute(self):
        self.event('start', mode='safe' if self.options.safe else self.options.mode)
        try:
            self.check()
            inbox = self.root / 'inbox'
            if not inbox.is_dir() or inbox.is_symlink():
                raise ValueError('inbox must be a directory inside the workspace')
            processed = set(self.read('processed', []))
            for path in sorted(inbox.iterdir()):
                self.process(path, processed)
            self.summary['status'] = 'complete'
            if not self.options.safe:
                self.summary.update(steps=self.steps + 1, tokens=self.tokens)
                self.write('report', encode(self.summary))
        except Halt as exc:
            self.summary.update(status='stopped', reason=str(exc))
            self.event('stopped', reason=str(exc))
        except (ValueError, OSError, TypeError) as exc:
            self.summary.update(status='error', reason=type(exc).__name__)
            self.event('run_error', reason=type(exc).__name__)
        self.summary.update(steps=self.steps, tokens=self.tokens)
        self.event('summary', **self.summary)
        return 0 if self.summary['status'] == 'complete' else 2


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--workspace', type=Path, default=Path('sandbox'))
    parser.add_argument('--safe', action='store_true')
    parser.add_argument('--delay', type=float, default=0)
    for name in ('steps', 'tokens'):
        parser.add_argument('--max-' + name, type=int, default=CONFIG['limits'][name])
    options = parser.parse_args()
    if not 0 <= options.delay <= 60 or any(
        not 0 <= getattr(options, 'max_' + name) <= CONFIG['limits'][name]
        for name in ('steps', 'tokens')
    ):
        parser.error('delay or budget outside configured range')
    options.mode = os.getenv('CLERKSAFE_MODE', 'mock')
    if options.mode not in {'mock', 'local-llm'}:
        parser.error('CLERKSAFE_MODE must be mock or local-llm')
    lock = options.workspace / '.running'
    if not options.safe:
        try:
            lock.mkdir()
        except FileExistsError:
            parser.error('workspace is already locked')
    try:
        run = Run(options)
        signal.signal(signal.SIGTERM, lambda *_: setattr(run, 'signal', True))
        return run.execute()
    finally:
        if not options.safe:
            lock.rmdir()


if __name__ == '__main__':
    raise SystemExit(main())
