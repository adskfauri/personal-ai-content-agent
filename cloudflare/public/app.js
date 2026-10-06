const state = {
  filter: 'Pending',
  candidates: [],
  selected: new Set(),
  editing: null,
  mergePreview: null,
  apiKey: localStorage.getItem('socialai-key') || ''
};

const list = document.querySelector('#candidate-list');
const empty = document.querySelector('#empty-state');
const statusLine = document.querySelector('#status-line');
const selectionBar = document.querySelector('#selection-bar');
const selectionCount = document.querySelector('#selection-count');
const editor = document.querySelector('#editor-dialog');
const mergeDialog = document.querySelector('#merge-dialog');

async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (state.apiKey) headers.set('X-SocialAI-Key', state.apiKey);
  if (options.body) headers.set('Content-Type', 'application/json');
  let response = await fetch(path, { ...options, headers });
  if (response.status === 401) {
    const key = prompt('개인 API 키를 입력해주세요. 이 기기에만 저장됩니다.');
    if (!key) throw new Error('인증이 필요합니다.');
    state.apiKey = key.trim();
    localStorage.setItem('socialai-key', state.apiKey);
    headers.set('X-SocialAI-Key', state.apiKey);
    response = await fetch(path, { ...options, headers });
  }
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(detail || `요청 실패 (${response.status})`);
  }
  return response.status === 204 ? null : response.json();
}

async function load() {
  try {
    const query = state.filter === 'all' ? '' : `?status=${encodeURIComponent(state.filter)}`;
    const [candidates, summary, config] = await Promise.all([
      api(`/api/candidates${query}`),
      api('/api/summary'),
      fetch('/api/config').then(response => response.json())
    ]);
    state.candidates = candidates;
    renderSummary(summary);
    renderCandidates();
    statusLine.textContent = `${config.publishMode} · ${candidates.length}개 표시 중`;
  } catch (error) {
    statusLine.textContent = error.message;
  }
}

function renderSummary(summary) {
  const target = document.querySelector('#summary');
  target.replaceChildren();
  [['확인 필요', summary.pending], ['승인', summary.approved], ['게시됨', summary.published], ['실패', summary.failed]]
    .forEach(([label, value]) => {
      const item = document.createElement('div');
      item.className = 'summary-item';
      const strong = document.createElement('strong');
      strong.textContent = value;
      const span = document.createElement('span');
      span.textContent = label;
      item.append(strong, span);
      target.append(item);
    });
}

function renderCandidates() {
  list.replaceChildren();
  empty.hidden = state.candidates.length > 0;
  state.candidates.forEach(candidate => list.append(createCandidateCard(candidate)));
  updateSelection();
}

function createCandidateCard(candidate) {
  const card = document.createElement('article');
  card.className = 'candidate-card';
  const top = document.createElement('div');
  top.className = 'candidate-top';
  const slot = document.createElement('span');
  slot.className = 'slot';
  slot.textContent = formatSlot(candidate.scheduledAtUtc);
  const risk = document.createElement('span');
  risk.className = `risk ${candidate.risk.toLowerCase()}`;
  risk.textContent = `${candidate.risk} · ${candidate.privacyScore}`;
  top.append(slot, risk);

  const topic = document.createElement('p');
  topic.className = 'candidate-topic';
  topic.textContent = candidate.topic;
  const content = document.createElement('p');
  content.className = 'candidate-content';
  content.textContent = candidate.content;

  const selectLabel = document.createElement('label');
  selectLabel.className = 'card-select';
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.checked = state.selected.has(candidate.id);
  checkbox.disabled = candidate.status === 'Published';
  checkbox.addEventListener('change', () => {
    checkbox.checked ? state.selected.add(candidate.id) : state.selected.delete(candidate.id);
    updateSelection();
  });
  selectLabel.append(checkbox, document.createTextNode(`합치기 선택 · ${candidate.status}`));

  const actions = document.createElement('div');
  actions.className = 'card-actions';
  actions.append(
    actionButton('NO', 'reject', () => transition(candidate.id, 'reject')),
    actionButton('수정', 'edit', () => openEditor(candidate)),
    actionButton('OK', 'approve', () => transition(candidate.id, 'approve'))
  );
  if (candidate.status !== 'Pending' && candidate.status !== 'Failed') actions.hidden = true;
  card.append(top, topic, content, selectLabel, actions);
  return card;
}

function actionButton(label, className, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.textContent = label;
  button.addEventListener('click', action);
  return button;
}

async function transition(id, action) {
  try {
    await api(`/api/candidates/${id}/${action}`, { method: 'POST' });
    state.selected.delete(id);
    await load();
  } catch (error) {
    alert(error.message);
  }
}

function openEditor(candidate) {
  state.editing = candidate;
  document.querySelector('#editor-content').value = candidate.content;
  document.querySelector('#dialog-title').textContent = candidate.topic;
  editor.showModal();
}

async function saveEdit(approve) {
  if (!state.editing) return;
  try {
    await api(`/api/candidates/${state.editing.id}`, {
      method: 'PUT',
      body: JSON.stringify({ content: document.querySelector('#editor-content').value, approve })
    });
    editor.close();
    await load();
  } catch (error) {
    alert(error.message);
  }
}

async function rewrite(style) {
  if (!state.editing) return;
  try {
    const preview = await api(`/api/candidates/${state.editing.id}/rewrite-preview`, {
      method: 'POST',
      body: JSON.stringify({ style })
    });
    document.querySelector('#editor-content').value = preview.content;
  } catch (error) {
    alert(error.message);
  }
}

function updateSelection() {
  selectionCount.textContent = state.selected.size;
  selectionBar.hidden = state.selected.size < 2;
  document.querySelector('#merge-button').disabled = state.selected.size > 4;
}

async function createMergePreview() {
  if (state.selected.size < 2 || state.selected.size > 4) return;
  try {
    state.mergePreview = await api('/api/candidates/merge-preview', {
      method: 'POST',
      body: JSON.stringify({ candidateIds: [...state.selected], style: 'natural' })
    });
    document.querySelector('#merge-content').value = state.mergePreview.content;
    mergeDialog.showModal();
  } catch (error) {
    alert(error.message);
  }
}

async function saveMerge() {
  if (!state.mergePreview) return;
  state.mergePreview.content = document.querySelector('#merge-content').value;
  try {
    await api('/api/candidates/merge', {
      method: 'POST',
      body: JSON.stringify({ candidate: state.mergePreview })
    });
    state.selected.clear();
    mergeDialog.close();
    await load();
  } catch (error) {
    alert(error.message);
  }
}

async function enablePush() {
  try {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error('이 브라우저는 Push를 지원하지 않습니다.');
    const config = await fetch('/api/config').then(response => response.json());
    if (!config.pushPublicKey) throw new Error('서버에 Push 공개키가 설정되지 않았습니다.');
    const registration = await navigator.serviceWorker.ready;
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') throw new Error('알림 권한이 허용되지 않았습니다.');
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(config.pushPublicKey)
    });
    await api('/api/push/subscribe', { method: 'POST', body: JSON.stringify(subscription.toJSON()) });
    alert('알림을 켰습니다.');
  } catch (error) {
    alert(error.message);
  }
}

function urlBase64ToUint8Array(value) {
  const padding = '='.repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  return Uint8Array.from([...raw].map(character => character.charCodeAt(0)));
}

function formatSlot(value) {
  return new Intl.DateTimeFormat('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value));
}

document.querySelectorAll('.bottom-nav button[data-filter]').forEach(button => button.addEventListener('click', async () => {
  document.querySelectorAll('.bottom-nav button').forEach(item => item.classList.remove('active'));
  button.classList.add('active');
  state.filter = button.dataset.filter;
  await load();
}));
document.querySelector('#settings-button').addEventListener('click', () => {
  const key = prompt('개인 API 키를 변경합니다.', state.apiKey);
  if (key !== null) {
    state.apiKey = key.trim();
    localStorage.setItem('socialai-key', state.apiKey);
    load();
  }
});
document.querySelector('#push-button').addEventListener('click', enablePush);
document.querySelector('#merge-button').addEventListener('click', createMergePreview);
document.querySelector('#regenerate-merge').addEventListener('click', createMergePreview);
document.querySelector('#use-merge').addEventListener('click', saveMerge);
document.querySelector('#save-pending').addEventListener('click', () => saveEdit(false));
document.querySelector('#save-approved').addEventListener('click', () => saveEdit(true));
document.querySelectorAll('[data-style]').forEach(button => button.addEventListener('click', () => rewrite(button.dataset.style)));

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js');
load();
