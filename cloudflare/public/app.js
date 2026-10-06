// Mobile-first, dependency-free SocialAI management UI. No external service tokens are used in this client.
const state = {
  tab: 'home',
  filter: localStorage.getItem('socialai-filter') || 'Pending',
  candidates: [], inbox: [], selected: new Map(), summary: {}, operations: null,
  editing: null, scheduling: null, mergePreview: null, offset: 0,
  apiKey: localStorage.getItem('socialai-key') || '', busy: false
};
const $ = selector => document.querySelector(selector);
const titles = { home: '운영 현황', inbox: '콘텐츠 등록', candidates: '게시 후보', schedule: '예약 관리', history: '게시 기록' };

function el(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined && text !== null) element.textContent = String(text);
  return element;
}
function button(text, onClick, className = 'secondary') {
  const node = el('button', className, text);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}
function info(value) { return value || '정보 없음'; }
function kst(value) {
  if (!value || Number.isNaN(Date.parse(value))) return '미배정';
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false
  }).format(new Date(value));
}
function kstLocalString(value = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(value);
  const get = name => parts.find(part => part.type === name)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
}
function manualIso(value) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) throw new Error('날짜와 시간을 입력하세요.');
  const date = new Date(`${value}:00+09:00`);
  if (Number.isNaN(date.getTime()) || kstLocalString(date) !== value) throw new Error('올바르지 않은 한국시간입니다.');
  if (date.getTime() <= Date.now() + 15000) throw new Error('현재 이후의 시각을 지정하세요.');
  return date.toISOString();
}
function parseDetail(raw) {
  try {
    const parsed = JSON.parse(raw);
    const messages = {
      daily_post_limit_four: '하루 최대 4건까지 예약할 수 있습니다.',
      schedule_conflict_or_candidate_changed: '다른 예약과 시간이 겹치거나 후보 상태가 변경됐습니다.',
      candidate_changed_or_publishing: '게시 처리 중이거나 상태가 변경되어 작업할 수 없습니다.',
      invalid_schedule_or_no_free_slot: '예약 가능한 기본 시간이 없습니다.',
      content_required_or_too_long: '본문은 1~30,000자까지 입력할 수 있습니다.',
      candidate_already_exists: '이미 같은 원재료에서 만든 후보가 있습니다.',
      live_mode_required: 'DRY_RUN에서는 실제 게시할 수 없습니다.',
      unsafe_content: '민감정보가 감지되어 승인할 수 없습니다.'
    };
    if (parsed.error) return `${messages[parsed.error] || parsed.error}${parsed.detail ? ': ' + parsed.detail : ''}`;
    return raw;
  } catch { return raw; }
}
async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (state.apiKey) headers.set('X-SocialAI-Key', state.apiKey);
  if (options.body) headers.set('Content-Type', 'application/json');
  let response = await fetch(path, { ...options, headers });
  if (response.status === 401) {
    const entered = prompt('관리자 API 키를 입력하세요. Threads 토큰은 입력하지 마세요.');
    if (!entered?.trim()) throw new Error('관리자 인증이 필요합니다.');
    state.apiKey = entered.trim();
    localStorage.setItem('socialai-key', state.apiKey);
    headers.set('X-SocialAI-Key', state.apiKey);
    response = await fetch(path, { ...options, headers });
  }
  if (!response.ok) throw new Error(parseDetail(await response.text()) || `HTTP ${response.status}`);
  return response.status === 204 ? null : response.json();
}
async function busy(task) {
  if (state.busy) { state.pendingRefresh = true; return; }
  state.busy = true;
  document.body.classList.add('busy');
  try { return await task(); }
  catch (error) { alert(error.message || String(error)); }
  finally {
    state.busy = false; document.body.classList.remove('busy');
    if (state.pendingRefresh) { state.pendingRefresh = false; queueMicrotask(() => refresh()); }
  }
}
function empty(target, text) { target.replaceChildren(el('div', 'empty-state', text)); }
function view(tab) {
  state.tab = titles[tab] ? tab : 'home';
  document.querySelectorAll('.tab-panel').forEach(item => { item.hidden = item.id !== `${state.tab}-panel`; });
  document.querySelectorAll('[data-tab]').forEach(item => item.classList.toggle('active', item.dataset.tab === state.tab));
  $('#page-title').textContent = titles[state.tab];
  $('#selection-bar').hidden = state.tab !== 'candidates' || state.selected.size < 2;
  location.hash = `#${state.tab}`;
  refresh();
}
async function refresh() {
  await busy(async () => {
    const config = await fetch('/api/config', { cache: 'no-store' }).then(res => res.json());
    state.publishMode = config.publishMode;
    $('#status-line').textContent = `${config.publishMode} · ${config.publishMode === 'LIVE' ? '실제 게시 모드' : '실제 게시 차단 중'}`;
    if (state.tab === 'home') await loadHome();
    if (state.tab === 'inbox') await loadInbox();
    if (state.tab === 'candidates') await loadCandidates();
    if (state.tab === 'schedule') await loadSchedule();
    if (state.tab === 'history') await loadHistory();
  });
}
async function loadHome() {
  const [summary, operations] = await Promise.all([api('/api/summary'), api('/api/operations')]);
  state.summary = summary; state.operations = operations;
  const grid = $('#summary'); grid.replaceChildren();
  [['검토 대기', summary.pending], ['예약 승인', summary.approved], ['실제 게시', summary.published], ['실패', summary.failed]]
    .forEach(([title, value]) => {
      const card = el('div', 'summary-item');
      card.append(el('strong', null, value ?? 0), el('span', null, title)); grid.append(card);
    });
  const target = $('#operations-summary'); target.replaceChildren();
  target.append(el('p', null, `수집 원재료: ${operations.activities}건 · 오늘 AI 호출: ${operations.aiCallsToday}/${operations.aiDailyLimit}`));
  operations.sourceStatus?.forEach(item => target.append(el('p', 'hint', `${item.source} · ${item.count}건 · 마지막 동기화 ${kst(item.lastSyncedUtc)}`)));
  if (summary.legacySimulated) target.append(el('p', 'hint error-text', `과거 DRY_RUN에서 게시 완료로 잘못 기록된 후보: ${summary.legacySimulated}건 (실제 게시 성공에서 제외)`));
  if (!operations.recentJobs?.length) target.append(el('p', 'hint', '자동 작업 실행 기록이 없습니다. 데이터가 없다면 후보 생성도 불가능합니다.'));
  operations.recentJobs?.forEach(job => {
    const detail = parseEvent(job.details);
    target.append(el('p', 'hint', `${kst(job.createdAtUtc)} · ${detail.job || job.type} · ${job.type === 'JOB_FAILED' ? '실패: ' + info(detail.error) : `${detail.count ?? 0}건 처리`}`));
  });
}
async function loadInbox() {
  state.inbox = await api('/api/inbox');
  const root = $('#inbox-list'); root.replaceChildren();
  if (!state.inbox.length) return empty(root, '등록된 원재료가 없습니다.');
  state.inbox.forEach(item => {
    const card = el('article', 'mini-card');
    card.append(el('strong', null, item.title), el('p', 'hint', `${item.sourceType} · ${kst(item.createdAtUtc)} · ${item.processed ? '가공됨' : '미가공'}`), el('p', 'line-clamp', item.content));
    const actions = el('div', 'compact-actions');
    if (!item.processed) actions.append(button('AI 게시글 생성', () => busy(async () => {
      await api(`/api/inbox/${encodeURIComponent(item.id)}/generate`, { method: 'POST', body: JSON.stringify({ action: 'generate' }) });
      alert('게시 후보로 등록됐습니다. 후보 관리에서 확인하세요.'); await loadInbox();
    }), 'primary'));
    actions.append(button('삭제', () => busy(async () => {
      if (!confirm(`원재료 '${item.title}'을(를) 수집함에서 제외할까요?`)) return;
      await api(`/api/inbox/${encodeURIComponent(item.id)}/delete`, { method: 'POST' }); await loadInbox();
    })));
    card.append(actions); root.append(card);
  });
}
async function registerContent(event) {
  event.preventDefault();
  await busy(async () => {
    const files = Array.from($('#register-files').files || []);
    const text = $('#register-content').value.trim();
    if (!text && !files.length) throw new Error('내용을 입력하거나 파일을 선택하세요.');
    const payloads = [];
    if (text) payloads.push({ title: $('#register-title').value.trim() || '직접 입력', content: text });
    for (const file of files) {
      if (!/\.(md|txt)$/i.test(file.name) || file.size > 120000) throw new Error(`${file.name}: 최대 120KB의 Markdown/TXT만 허용합니다.`);
      payloads.push({ title: file.name.replace(/\.(md|txt)$/i, ''), content: await file.text() });
    }
    let completed = 0, duplicates = 0, errors = [];
    for (const item of payloads) {
      try {
        const result = await api('/api/inbox', { method: 'POST', body: JSON.stringify({ ...item, source: $('#register-source').value, category: 'Learning', action: $('#register-action').value }) });
        result.duplicate ? duplicates++ : completed++;
      } catch (error) { errors.push(`${item.title}: ${error.message}`); }
    }
    if (!errors.length) {
      $('#register-title').value = ''; $('#register-content').value = ''; $('#register-files').value = '';
      localStorage.removeItem('socialai-draft');
      $('#draft-status').textContent = '등록 후 임시 저장을 비웠습니다.';
    }
    alert(`등록 ${completed}건 · 중복 ${duplicates}건${errors.length ? ` · 오류 ${errors.length}건\n${errors.join('\n').slice(0, 600)}` : ''}`);
    await loadInbox();
  });
}
async function loadCandidates(append = false) {
  const filter = $('#candidate-filter').value;
  const offset = append ? state.offset : 0;
  const query = new URLSearchParams({ offset: String(offset) });
  if (filter !== 'all') query.set('status', filter);
  if ($('#candidate-date').value) query.set('date', $('#candidate-date').value);
  const rows = await api(`/api/candidates?${query}`);
  state.candidates = append ? [...state.candidates, ...rows] : rows;
  state.offset = offset + rows.length;
  $('#candidate-count').textContent = `${state.candidates.length}개 표시 · 선택 ${state.selected.size}개`;
  $('#candidate-next').hidden = rows.length < 100;
  renderCandidates();
}
function renderCandidates() {
  const root = $('#candidate-list'); root.replaceChildren();
  if (!state.candidates.length) return empty(root, '이 조건에 해당하는 후보가 없습니다.');
  state.candidates.forEach(candidate => root.append(createCandidateCard(candidate)));
  updateSelection();
}
function candidateActions(candidate) {
  const actions = el('div', 'compact-actions');
  const post = (action, label, confirmText, cls) => actions.append(button(label, () => busy(async () => {
    if (confirmText && !confirm(confirmText)) return;
    await api(`/api/candidates/${encodeURIComponent(candidate.id)}/${action}`, { method: 'POST' });
    state.selected.delete(candidate.id); await loadCandidates();
  }), cls));
  if (candidate.deletedAtUtc) { post('restore', '복원', null, 'primary'); return actions; }
  if (candidate.status === 'Pending') {
    actions.append(button('OK · 예약', () => openSchedule(candidate, 'approve'), 'primary'));
    actions.append(button('수정', () => openEditor(candidate)));
    post('reject', 'NO', `'${candidate.topic}' 후보를 거절할까요?`);
    post('delete', '삭제', `'${candidate.topic}' 후보를 휴지통으로 이동할까요?`);
  } else if (candidate.status === 'Approved') {
    actions.append(button('시간 변경', () => openSchedule(candidate, 'reschedule'), 'primary'));
    post('cancel', '승인 취소', `'${candidate.topic}' 예약을 취소하고 다시 검토할까요?`);
    post('delete', '삭제', `'${candidate.topic}' 예약을 취소하고 휴지통으로 이동할까요?`);
  } else if (candidate.status === 'Rejected') {
    post('reopen', '검토함 복구', null, 'primary');
    post('delete', '삭제', `'${candidate.topic}' 후보를 휴지통으로 이동할까요?`);
  } else if (candidate.status === 'Failed') {
    if (/^HTTP (400|401|403|404|422)/.test(candidate.lastPublishResult || '')) actions.append(button('다시 예약', () => openSchedule(candidate, 'approve'), 'primary'));
    else actions.append(el('p', 'hint', '게시 여부가 불확실할 수 있습니다. Threads 계정에서 먼저 확인하세요.'));
    post('delete', '삭제', null);
  }
  if (state.publishMode === 'LIVE' && ['Pending', 'Approved'].includes(candidate.status) && !candidate.deletedAtUtc) {
    actions.append(button('지금 게시', () => busy(async () => {
      if (!confirm(`지금 Threads에 실제 게시합니다.\n\n${candidate.topic}\n\n${candidate.content}\n\n이대로 게시할까요?`)) return;
      const result = await api(`/api/candidates/${encodeURIComponent(candidate.id)}/publish-now`, {
        method: 'POST', body: JSON.stringify({ confirm: true })
      });
      alert(result.published ? 'Threads 게시 완료' : `게시 완료를 확인하지 못했습니다. 상태: ${result.status}. 게시 기록을 확인하세요.`);
      await loadCandidates();
    }), 'primary'));
  }
  return actions;
}
function createCandidateCard(candidate) {
  const card = el('article', 'candidate-card');
  if (state.selected.has(candidate.id)) card.classList.add('selected');
  const heading = el('div', 'candidate-top');
  heading.append(el('strong', 'card-heading', candidate.topic), el('span', 'risk', candidate.deletedAtUtc ? '삭제됨' : candidate.status));
  card.append(heading);
  const scheduleLabel = candidate.status === 'Pending' || candidate.status === 'Rejected'
    ? '게시시간 미배정'
    : candidate.status === 'Approved' ? `예약 ${kst(candidate.scheduledAtUtc)}` : kst(candidate.scheduledAtUtc);
  card.append(el('p', 'hint', `${candidate.sourceTypes || candidate.generationType} · ${candidate.risk} · ${scheduleLabel}`));
  const content = el('p', 'candidate-content line-clamp', candidate.content);
  card.append(content);
  const more = button('전체 글 보기', () => { content.classList.toggle('line-clamp'); more.textContent = content.classList.contains('line-clamp') ? '전체 글 보기' : '접기'; }, 'text-button');
  card.append(more);
  if (candidate.lastPublishResult) card.append(el('p', 'hint error-text', `게시 결과: ${candidate.lastPublishResult}`));
  if (candidate.status === 'Pending' && !candidate.deletedAtUtc) {
    const selector = el('label', 'card-select');
    const checkbox = el('input'); checkbox.type = 'checkbox';
    checkbox.checked = state.selected.has(candidate.id);
    checkbox.addEventListener('change', () => {
      checkbox.checked ? state.selected.set(candidate.id, candidate) : state.selected.delete(candidate.id);
      card.classList.toggle('selected', checkbox.checked); updateSelection();
    });
    selector.append(checkbox, document.createTextNode(' 합치기 선택')); card.append(selector);
  }
  card.append(candidateActions(candidate));
  return card;
}
function updateSelection() {
  $('#selection-count').textContent = `${state.selected.size}개 선택됨`;
  $('#selection-bar').hidden = state.tab !== 'candidates' || state.selected.size < 2;
  const root = $('#selected-preview'); root.replaceChildren();
  const items = [...state.selected.entries()];
  items.forEach(([id, candidate], index) => {
    const row = el('div', 'selected-row'); row.append(el('span', null, `${index + 1}. ${candidate.topic}`));
    row.append(button('↑', () => moveSelected(index, -1), 'mini-button'));
    row.append(button('↓', () => moveSelected(index, +1), 'mini-button'));
    row.append(button('×', () => { state.selected.delete(id); renderCandidates(); }, 'mini-button'));
    root.append(row);
  });
  $('#merge-button').disabled = state.selected.size < 2 || state.selected.size > 4;
}
function moveSelected(index, direction) {
  const entries = [...state.selected.entries()]; const target = index + direction;
  if (target < 0 || target >= entries.length) return;
  [entries[index], entries[target]] = [entries[target], entries[index]];
  state.selected = new Map(entries); updateSelection();
}
async function createMergePreview() {
  if (state.selected.size < 2 || state.selected.size > 4) return;
  await busy(async () => {
    state.mergePreview = await api('/api/candidates/merge-preview', {
      method: 'POST', body: JSON.stringify({ candidateIds: [...state.selected.keys()], style: 'natural' })
    });
    $('#merge-content').value = state.mergePreview.content;
    $('#merge-dialog').showModal();
  });
}
async function saveMerge() {
  await busy(async () => {
    if (!state.mergePreview) return;
    const content = $('#merge-content').value.trim();
    if (!content || content.length > 500) throw new Error('최종 글은 1~500자로 입력하세요.');
    await api('/api/candidates/merge', { method: 'POST', body: JSON.stringify({ candidate: { ...state.mergePreview, content } }) });
    $('#merge-dialog').close(); state.selected.clear();
    $('#candidate-filter').value = 'Pending'; await loadCandidates();
    alert('합쳐진 글을 Pending 후보로 저장했습니다. 원본은 그대로 유지됩니다.');
  });
}
function openEditor(candidate) {
  state.editing = candidate;
  $('#dialog-title').textContent = candidate.topic;
  $('#editor-content').value = candidate.content;
  $('#version-list').replaceChildren();
  $('#editor-dialog').showModal();
}

async function loadVersions() {
  if (!state.editing) return;
  await busy(async () => {
    const versions = await api(`/api/candidates/${encodeURIComponent(state.editing.id)}/versions`);
    const root = $('#version-list'); root.replaceChildren();
    if (!versions.length) return empty(root, '이전 수정 기록이 없습니다.');
    versions.forEach(version => {
      const card = el('div', 'mini-card');
      card.append(el('p', 'hint', kst(version.createdAtUtc)), el('p', 'line-clamp', version.content),
        button('이 문구 불러오기', () => { $('#editor-content').value = version.content; }, 'secondary'));
      root.append(card);
    });
  });
}

async function bulkAction(action) {
  if (!state.selected.size) return;
  const items = [...state.selected.values()];
  const name = { approve: '자동 예약', reject: '거절', delete: '휴지통 이동' }[action] || action;
  if (!confirm(`${items.length}개의 게시 후보를 일괄 ${name}할까요?`)) return;
  await busy(async () => {
    let success = 0; const errors = [];
    for (const item of items) {
      try {
        await api(`/api/candidates/${encodeURIComponent(item.id)}/${action}`, {
          method: 'POST', body: action === 'approve' ? JSON.stringify({ mode: 'auto' }) : undefined
        });
        state.selected.delete(item.id); success++;
      } catch (error) { errors.push(`${item.topic}: ${error.message}`); }
    }
    await loadCandidates();
    alert(`완료 ${success}건 · 실패 ${errors.length}건${errors.length ? '\n' + errors.slice(0, 4).join('\n') : ''}`);
  });
}
async function saveEdit() {
  if (!state.editing) return;
  await busy(async () => {
    const content = $('#editor-content').value.trim();
    if (!content || content.length > 500) throw new Error('1~500자 게시글만 저장할 수 있습니다.');
    await api(`/api/candidates/${encodeURIComponent(state.editing.id)}`, { method: 'PUT', body: JSON.stringify({ content, approve: false }) });
    $('#editor-dialog').close(); await loadCandidates();
  });
}
async function rewrite(style) {
  if (!state.editing) return;
  await busy(async () => {
    const result = await api(`/api/candidates/${encodeURIComponent(state.editing.id)}/rewrite-preview`, { method: 'POST', body: JSON.stringify({ style }) });
    $('#editor-content').value = result.content;
  });
}
function openSchedule(candidate, action) {
  state.scheduling = { candidate, action };
  $('#schedule-title').textContent = action === 'approve' ? `승인 · ${candidate.topic}` : `시간 변경 · ${candidate.topic}`;
  document.querySelector('input[name="schedule-mode"][value="auto"]').checked = action === 'approve';
  document.querySelector('input[name="schedule-mode"][value="manual"]').checked = action !== 'approve';
  $('#schedule-datetime').value = action === 'reschedule' ? kstLocalString(new Date(candidate.scheduledAtUtc)) : kstLocalString(new Date(Date.now() + 10 * 60000));
  $('#manual-schedule-row').hidden = action === 'approve';
  document.querySelector('input[name="schedule-mode"][value="auto"]').disabled = action !== 'approve';
  $('#schedule-dialog').showModal();
}
async function confirmSchedule() {
  if (!state.scheduling) return;
  await busy(async () => {
    const { candidate, action } = state.scheduling;
    const manual = document.querySelector('input[name="schedule-mode"]:checked').value === 'manual' || action === 'reschedule';
    const payload = manual
      ? { mode: 'manual', scheduledAtUtc: manualIso($('#schedule-datetime').value) }
      : { mode: 'auto' };
    const url = `/api/candidates/${encodeURIComponent(candidate.id)}/${action}`;
    await api(url, { method: 'POST', body: JSON.stringify(payload) });
    $('#schedule-dialog').close();
    if (state.tab === 'schedule') await loadSchedule(); else await loadCandidates();
  });
}
async function loadSchedule() {
  const candidates = await api('/api/candidates?status=Approved');
  const root = $('#schedule-list'); root.replaceChildren();
  if (!candidates.length) return empty(root, '예약된 게시글이 없습니다. 후보 관리에서 OK를 누르면 자동 배정됩니다.');
  candidates.forEach(item => {
    const card = el('article', 'mini-card');
    card.append(el('strong', null, item.topic), el('p', 'hint', `${kst(item.scheduledAtUtc)} (한국시간)`), el('p', 'line-clamp', item.content));
    const actions = el('div', 'compact-actions');
    actions.append(button('시간 변경', () => openSchedule(item, 'reschedule'), 'primary'));
    actions.append(button('승인 취소', () => busy(async () => {
      if (!confirm(`${item.topic}: 예약을 취소할까요?`)) return;
      await api(`/api/candidates/${encodeURIComponent(item.id)}/cancel`, { method: 'POST' }); await loadSchedule();
    })));
    card.append(actions); root.append(card);
  });
}
function parseEvent(value) {
  try { return typeof value === 'string' ? JSON.parse(value) : value || {}; }
  catch { return { message: String(value || '') }; }
}
async function loadHistory() {
  const [published, failed, notifications] = await Promise.all([
    api('/api/candidates?status=Published'), api('/api/candidates?status=Failed'), api('/api/notifications')
  ]);
  const root = $('#history-list'); root.replaceChildren();
  for (const item of [...failed, ...published].sort((a, b) => b.updatedAtUtc.localeCompare(a.updatedAtUtc))) {
    const card = el('article', 'mini-card');
    card.append(el('strong', null, item.topic), el('p', 'hint', `${item.status} · ${kst(item.updatedAtUtc)}`), el('p', 'line-clamp', item.content));
    if (item.lastPublishResult) card.append(el('p', 'hint error-text', item.lastPublishResult === 'DRY_RUN'
      ? '과거 DRY_RUN의 잘못된 게시완료 기록입니다. 실제 게시된 글이 아닙니다.'
      : `결과: ${item.lastPublishResult}`));
    root.append(card);
  }
  if (!root.children.length) empty(root, '게시 기록이 없습니다.');
  const notices = $('#notification-list'); notices.replaceChildren();
  notifications.forEach(item => {
    const detail = parseEvent(item.details);
    const card = el('article', 'mini-card');
    card.append(el('strong', null, detail.title || item.type), el('p', 'hint', kst(item.createdAtUtc)), el('p', 'line-clamp', detail.body || detail.reason || detail.error || '실행 정보 기록'));
    notices.append(card);
  });
  if (!notifications.length) empty(notices, '운영 알림이 없습니다.');
}
async function enablePush() {
  await busy(async () => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error('현재 브라우저에서 Push를 지원하지 않습니다.');
    const config = await fetch('/api/config').then(res => res.json());
    if (!config.pushPublicKey) throw new Error('서버에 Push 키가 설정되지 않았습니다. 대시보드 알림은 계속 조회 가능합니다.');
    const registration = await navigator.serviceWorker.ready;
    if (await Notification.requestPermission() !== 'granted') throw new Error('알림 권한이 거부됐습니다.');
    const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(config.pushPublicKey) });
    await api('/api/push/subscribe', { method: 'POST', body: JSON.stringify(subscription.toJSON()) });
    alert('Push 알림을 활성화했습니다.');
  });
}
function urlBase64ToUint8Array(value) {
  const input = (value + '='.repeat((4 - value.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(input), char => char.charCodeAt(0));
}

// Events
$('#register-form').addEventListener('submit', registerContent);
$('#register-content').addEventListener('input', () => {
  const draft = { title: $('#register-title').value, content: $('#register-content').value, source: $('#register-source').value };
  localStorage.setItem('socialai-draft', JSON.stringify(draft)); $('#draft-status').textContent = '이 기기에 임시 저장됨';
});
$('#register-title').addEventListener('input', () => $('#register-content').dispatchEvent(new Event('input')));
$('#go-register').addEventListener('click', () => view('inbox'));
$('#refresh-home').addEventListener('click', refresh);
$('#candidate-filter').addEventListener('change', () => {
  state.filter = $('#candidate-filter').value;
  localStorage.setItem('socialai-filter', state.filter);
  loadCandidates().catch(error => alert(error.message));
});
$('#candidate-date').addEventListener('change', () => loadCandidates().catch(error => alert(error.message)));
$('#clear-date').addEventListener('click', () => { $('#candidate-date').value = ''; loadCandidates().catch(error => alert(error.message)); });
$('#candidate-next').addEventListener('click', () => busy(() => loadCandidates(true)));
$('#clear-selection').addEventListener('click', () => { state.selected.clear(); renderCandidates(); });
$('#merge-button').addEventListener('click', createMergePreview);
$('#regenerate-merge').addEventListener('click', () => { $('#merge-dialog').close(); createMergePreview(); });
$('#use-merge').addEventListener('click', saveMerge);
$('#save-pending').addEventListener('click', saveEdit);
$('#load-versions').addEventListener('click', loadVersions);
$('#bulk-approve').addEventListener('click', () => bulkAction('approve'));
$('#bulk-reject').addEventListener('click', () => bulkAction('reject'));
$('#bulk-delete').addEventListener('click', () => bulkAction('delete'));
$('#confirm-schedule').addEventListener('click', confirmSchedule);
$('#push-button').addEventListener('click', enablePush);
$('#settings-button').addEventListener('click', () => {
  const value = prompt('관리자 API 키를 변경합니다. Threads 토큰은 입력하지 마세요.');
  if (value !== null && value.trim()) { state.apiKey = value.trim(); localStorage.setItem('socialai-key', state.apiKey); refresh(); }
});
document.querySelectorAll('[data-close]').forEach(item => item.addEventListener('click', () => $(`#${item.dataset.close}`).close()));
document.querySelectorAll('[data-tab]').forEach(item => item.addEventListener('click', () => view(item.dataset.tab)));
document.querySelectorAll('[data-style]').forEach(item => item.addEventListener('click', () => rewrite(item.dataset.style)));
document.querySelectorAll('input[name="schedule-mode"]').forEach(item => item.addEventListener('change', () => {
  $('#manual-schedule-row').hidden = document.querySelector('input[name="schedule-mode"]:checked').value !== 'manual';
}));
try {
  const draft = JSON.parse(localStorage.getItem('socialai-draft') || '{}');
  $('#register-title').value = draft.title || ''; $('#register-content').value = draft.content || '';
  if (draft.source && [...$('#register-source').options].some(item => item.value === draft.source)) $('#register-source').value = draft.source;
} catch { /* Invalid local draft: keep form empty. */ }
$('#candidate-filter').value = [...$('#candidate-filter').options].some(item => item.value === state.filter) ? state.filter : 'Pending';
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
view((location.hash || '#home').slice(1));
