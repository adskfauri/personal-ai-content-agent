#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(here, '..');
const maxRequestChars = 200_000;

function readDevVar(contents, name) {
  for (const line of contents.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (match?.[1] === name) return (match[2] ?? '').replace(/^(['"])(.*)\1$/, '$2');
  }
  return '';
}

async function localApiKey() {
  if (process.env.PERSONAL_API_KEY) return process.env.PERSONAL_API_KEY;
  try {
    return readDevVar(await readFile(resolve(repositoryRoot, 'cloudflare/.dev.vars'), 'utf8'), 'PERSONAL_API_KEY');
  } catch {
    return '';
  }
}

let requestText = '';
for await (const chunk of process.stdin) {
  requestText += chunk;
  if (requestText.length > maxRequestChars) {
    process.stderr.write('요청이 너무 큽니다.\n');
    process.exit(2);
  }
}

let payload;
try {
  payload = JSON.parse(requestText);
} catch {
  process.stderr.write('stdin에 Command API 요청 JSON을 전달하세요.\n');
  process.exit(2);
}

// 우선순위: 개인 API 토큰(SOCIALAI_API_TOKEN, 권장) → 기존 정적 키(폐기 예정).
const apiToken = process.env.SOCIALAI_API_TOKEN || '';
const key = apiToken || await localApiKey();
if (!key) {
  process.stderr.write('SOCIALAI_API_TOKEN(권장) 또는 PERSONAL_API_KEY를 환경변수로 설정하세요.\n');
  process.exit(2);
}

const baseUrl = process.env.SOCIALAI_COMMAND_API_URL || 'http://127.0.0.1:8787';
let endpoint;
try {
  endpoint = new URL('/api/commands', baseUrl);
} catch {
  process.stderr.write('SOCIALAI_COMMAND_API_URL이 올바르지 않습니다.\n');
  process.exit(2);
}
if (endpoint.protocol !== 'https:' && !['localhost', '127.0.0.1', '::1'].includes(endpoint.hostname)) {
  process.stderr.write('원격 Command API는 HTTPS 주소를 사용해야 합니다.\n');
  process.exit(2);
}

try {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(apiToken ? { Authorization: `Bearer ${apiToken}` } : { 'X-SocialAI-Key': key }) },
    body: JSON.stringify(payload),
  });
  const text = await response.text();
  process.stdout.write(text ? `${text}\n` : '{}\n');
  if (!response.ok) process.exitCode = 1;
} catch {
  process.stderr.write('Command API에 연결하지 못했습니다. API 주소와 Worker 상태를 확인하세요.\n');
  process.exit(1);
}
