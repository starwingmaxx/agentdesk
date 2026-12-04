"""Optional advisory classification through a local Ollama server."""
import http.client
import json
import sys


MODEL = 'llama3.2:1b'
LABELS = {'notification', 'unknown'}
PROMPTS = {
    False: 'An inbox item has no subject or supported work fields. Answer unknown or notification.',
    True: 'An inbox item has a subject but no supported work fields. Answer unknown or notification.',
}
BUDGET = max(map(len, PROMPTS.values())) + 256


def main():
    prompt = PROMPTS[sys.argv[1] == 'subject']
    client = http.client.HTTPConnection('127.0.0.1', 11434, timeout=1)
    try:
        client.request('POST', '/api/generate', json.dumps({
            'model': MODEL, 'prompt': prompt, 'raw': True, 'stream': False,
            'options': {'num_predict': 8, 'num_ctx': 256, 'temperature': 0},
        }), {'Content-Type': 'application/json'})
        response = client.getresponse()
        if response.status != 200:
            raise ValueError('model unavailable')
        label = json.loads(response.read(8192))['response'].strip().lower()
        if label in LABELS:
            print(label)
        else:
            raise ValueError('unexpected model label')
    finally:
        client.close()


if __name__ == '__main__':
    main()
