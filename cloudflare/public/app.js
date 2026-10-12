const $ = selector => document.querySelector(selector);
const state = {
  tab: location.hash.replace('#', '').split('/')[0] || 'home', apiKey: localStorage.getItem('socialai-key') || '', config: null,
  dashboard: null, candidateView: localStorage.getItem('socialai-candidate-filter') || 'pending', candidatePage: 1,
  candidates: [], candidateCounts: {}, selected: new Set(), mergeIds: [], mergePreview: null,
  files: [], busy: false, auth: null, inboxItems: [], inboxSelected: new Set(), inboxSource: '', promptDraftVersion: null
};
const labels = { home: '오늘의 운영', content: '콘텐츠 등록', candidates: '후보 관리', schedule: '예약 관리', history: '게시 기록' };
const filterLabels = { pending: '확인 필요', all: '전체', approved: '승인됨', scheduled: '예약됨', published: '게시됨', rejected: '거절됨', failed: '실패', trash: '휴지통' };
const errorLabels = {
  unauthorized: '개인 API 키를 확인해주세요.', content_required: '원문을 입력해주세요.', content_too_large: '원문이 너무 깁니다.',
  sensitive_content_not_stored: '비밀정보나 개인정보가 감지되어 서버에 저장하지 않았습니다.', threads_text_too_long: '게시글은 SocialAI 기준 800자 이하여야 합니다.',
  schedule_conflict: '같은 예약 시각에 다른 게시글이 있습니다.', schedule_must_be_future: '현재보다 미래 시간을 선택해주세요.',
  explicit_confirmation_required: '실행 여부를 다시 확인해주세요.', concurrent_update: '다른 작업과 겹쳤습니다. 새로고침 후 다시 시도해주세요.',
  daily_ai_limit_exceeded: '오늘 AI 호출 한도에 도달했습니다.', batch_limit_exceeded: '한 번에 처리할 수 있는 수를 초과했습니다.',
  cloud_run_budget_exceeded: '이번 달 Cloud Run 무료 사용량 안전 한도에 도달해 요청을 차단했습니다. 원문은 보존했습니다.',
  candidate_requires_length_review: 'Threads 글자 수 제한을 확인하고 직접 수정해주세요.', prompt_test_required: '적용 전에 원재료로 비교 테스트를 실행해주세요.',
  self_hosted_endpoint_required: 'Self-hosted HTTPS Endpoint를 입력해주세요.', secret_must_be_worker_secret: 'API Key는 설정 화면이 아니라 Cloudflare Worker Secret에 등록해야 합니다.'
};

async function api(path, options = {}, retry = true) {
  const headers = new Headers(options.headers || {}); if (state.apiKey) headers.set('X-SocialAI-Key', state.apiKey);
  if (options.body && typeof options.body === 'string') headers.set('Content-Type', 'application/json');
  const response = await fetch(path, { ...options, headers });
  if (response.status === 401 && retry) {
    if (state.auth?.googleEnabled) throw new Error('Google 로그인이 필요합니다. 설정에서 로그인해주세요.');
    const dialog = $('#settings-dialog'); if (dialog && !dialog.open) { $('#admin-key').value = state.apiKey; dialog.showModal(); }
    throw new Error('로컬 개발 API 키를 설정해주세요.');
  }
  if (!response.ok) {
    let data = null; try { data = await response.json(); } catch { data = { error: `HTTP ${response.status}` }; }
    const error = new Error(errorLabels[data.error] || data.detail || data.error || `요청 실패 (${response.status})`); error.data = data; throw error;
  }
  return response.status === 204 ? null : response.json();
}

function setBusy(value, target) {
  state.busy = value; (target || $('#app')).classList.toggle('loading', value);
  document.querySelectorAll('button').forEach(button => { if (button.dataset.keepEnabled !== 'true') button.disabled = value; });
}
function toast(message, type = '') { const target = $('#toast'); target.textContent = message; target.className = `toast ${type}`; target.hidden = false; clearTimeout(toast.timer); toast.timer = setTimeout(() => target.hidden = true, 3600); }
function el(tag, className, text) { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; }
function button(text, action, className = '') { const node = el('button', className, text); node.type = 'button'; node.addEventListener('click', action); return node; }
function fmt(value, withDate = true) { if (!value) return '기록 없음'; return new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: withDate ? 'short' : undefined, day: withDate ? 'numeric' : undefined, weekday: withDate ? 'short' : undefined, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value)); }
function localInputValue(iso) { const date = new Date(iso || Date.now() + 3600000); const parts = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(date); return parts.replace(' ', 'T'); }
function kstInputToIso(value) { return value ? new Date(`${value}:00+09:00`).toISOString() : ''; }

async function switchTab(tab, updateHash = true) {
  if (!labels[tab]) tab = 'home'; state.tab = tab;
  document.querySelectorAll('.view').forEach(view => view.classList.toggle('active', view.dataset.view === tab));
  document.querySelectorAll('.bottom-nav button').forEach(item => item.classList.toggle('active', item.dataset.tab === tab));
  $('#page-title').textContent = labels[tab]; if (updateHash) history.replaceState(null, '', `#${tab}`);
  try { if (tab === 'home') await loadHome(); if (tab === 'content') await loadContentHistory(); if (tab === 'candidates') await loadCandidates(); if (tab === 'schedule') await loadSchedule(); if (tab === 'history') await loadHistory(); }
  catch (error) { $('#status-line').textContent = error.message; toast(error.message, 'danger'); }
}

async function loadHome() {
  const config = await fetch('/api/config').then(response => response.json()); state.config = config; const mode = $('#mode-banner');
  const [dashboard, sources] = await Promise.all([api('/api/dashboard'), api('/api/sources')]); state.dashboard = dashboard;
  const stopped = dashboard.operations.emergencyStopped;
  mode.className = `mode-banner ${stopped ? 'live' : ''}`;
  $('#auto-mode-indicator').textContent = stopped ? 'AUTO MODE · 오늘 중지됨' : dashboard.operations.autoModeEnabled ? 'AUTO MODE · ON' : 'AUTO MODE · OFF';
  $('#publish-mode-note').textContent = config.publishMode === 'LIVE' ? '예약 시각에 실제 Threads 게시' : 'DRY_RUN · 실제 Threads 게시 없이 시뮬레이션';
  $('#emergency-stop-button').textContent = stopped ? '자동 게시 다시 켜기' : '오늘 자동 게시 중지';
  const summary = $('#summary'); summary.replaceChildren();
  [['게시 완료', dashboard.today?.published], ['게시 예정', dashboard.today?.scheduled], ['문제', dashboard.today?.issueCount]].forEach(([label, value]) => {
    const item = el('div', 'summary-item'); item.append(el('strong', '', String(value ?? 0)), el('span', '', label)); summary.append(item);
  });
  const next = $('#next-post'); next.replaceChildren();
  if (dashboard.nextPost) {
    next.append(el('strong', '', dashboard.nextPost.title), el('time', '', fmt(dashboard.nextPost.scheduledAtUtc)));
    const actions = el('div', 'card-actions');
    actions.append(button('게시', () => quickPublish(dashboard.nextPost), 'approve'), button('건너뛰기', () => candidateAction(dashboard.nextPost.id, 'skip')));
    next.append(actions);
  } else next.append(el('p', 'muted', dashboard.emptyReason === 'NO_NEW_MATERIAL' ? '오늘 게시할 좋은 콘텐츠가 없습니다.' : '다음 게시 후보를 준비하고 있습니다.'));
  const weekly = dashboard.today?.weekly || {}; const report = $('#weekly-report'); report.replaceChildren();
  if (!weekly.metricsAvailable) report.append(el('p', 'muted', '성과 데이터가 모이면 주간 요약을 표시합니다.'));
  else {
    report.append(el('p', '', `게시 ${weekly.posts}개 · 조회 ${weekly.metrics.views ?? '수집 불가'} · 좋아요 ${weekly.metrics.likes ?? '수집 불가'} · 댓글 ${weekly.metrics.replies ?? '수집 불가'}`));
    report.append(el('p', 'muted', `리포스트 ${weekly.metrics.reposts ?? '수집 불가'} · 인용 ${weekly.metrics.quotes ?? '수집 불가'} · 공유 ${weekly.metrics.shares ?? '수집 불가'}`));
    if (weekly.topTopics?.length) report.append(el('p', 'muted', `반응이 좋았던 주제: ${weekly.topTopics.map(item => item.topic).join(' · ')}`));
  }
  const operations = $('#operation-grid'); operations.replaceChildren();
  [['예약 실행', dashboard.operations.schedulerHealthy ? '정상' : '확인 필요', dashboard.operations.schedulerHealthy], ['최근 실행', fmt(dashboard.operations.schedulerLastRunUtc), dashboard.operations.schedulerHealthy], ['최근 AI', fmt(dashboard.operations.lastAiUtc), true], ['최근 게시', fmt(dashboard.operations.lastPublishedUtc), true]].forEach(([label, value, good]) => {
    const item = el('div', 'operation-item'); const small = el('small', '', label); const line = el('div'); line.append(el('span', `status-dot ${good ? '' : 'bad'}`), document.createTextNode(value)); item.append(small, line); operations.append(item);
  });
  const usage = dashboard.aiUsage || { total: 0, success: 0, failed: 0, dailyLimit: 12, byProvider: {} };
  const cloudflareUsage = usage.byProvider?.CLOUDFLARE_WORKERS_AI?.total || 0; const selfHostedUsage = usage.byProvider?.SELF_HOSTED?.total || 0;
  const cloudRunUsage = usage.byProvider?.GOOGLE_CLOUD_RUN?.total || 0;
  $('#ai-usage-total').textContent = `${usage.total} / ${usage.dailyLimit}`; $('#ai-usage-detail').textContent = `Cloudflare ${cloudflareUsage} · Self-hosted ${selfHostedUsage} · Cloud Run ${cloudRunUsage} · 실패 ${usage.failed} · 배치 최대 ${usage.batchLimit}`;
  $('#ai-usage-bar').style.width = `${Math.min(100, usage.total / Math.max(1, usage.dailyLimit) * 100)}%`;
  renderCloudRunBudget(usage.googleCloudRun);
  renderSources(sources); updateNotificationBadge(dashboard.operations.unreadNotifications); $('#status-line').textContent = `${stopped ? '오늘 자동 게시 중지' : dashboard.operations.schedulerHealthy ? '자동 운영 정상' : '자동 운영 확인 필요'} · ${fmt(new Date().toISOString())} 갱신`;
}
function renderCloudRunBudget(budget) {
  const panel = $('#cloud-run-budget-panel'); if (!budget) { panel.hidden = true; return; } panel.hidden = false;
  const ok = Boolean(budget.canRun); $('#cloud-run-budget-state').textContent = ok ? '요청 가능' : '안전 한도 차단';
  $('#cloud-run-budget-state').className = ok ? 'success' : 'danger';
  $('#cloud-run-budget-detail').textContent = `오늘 ${budget.todayRequests} / ${budget.dailyRequestLimit}회 · 이번 달 ${budget.monthRequests} / ${budget.monthlyRequestLimit}회 · CPU ${Math.round(budget.cpuSecondsEstimated)} / ${budget.monthlyCpuSecondsLimit} vCPU-s · 메모리 ${Math.round(budget.memoryGibSecondsEstimated)} / ${budget.monthlyMemoryGibSecondsLimit} GiB-s · 차단 ${budget.blockedRequests}회`;
  const fractions = [budget.todayRequests / Math.max(1, budget.dailyRequestLimit), budget.monthRequests / Math.max(1, budget.monthlyRequestLimit), budget.cpuSecondsEstimated / Math.max(1, budget.monthlyCpuSecondsLimit), budget.memoryGibSecondsEstimated / Math.max(1, budget.monthlyMemoryGibSecondsLimit)];
  $('#cloud-run-budget-bar').style.width = `${Math.min(100, Math.max(...fractions) * 100)}%`;
}
function renderSources(sources) { const target = $('#source-list'); target.replaceChildren(); sources.forEach(source => { const item = el('div', 'compact-item'); item.append(el('strong', '', source.source_type), el('p', '', `${source.execution_mode} · 마지막 성공 ${fmt(source.last_success_at_utc)} · 최근 ${source.last_item_count || 0}건${source.last_error ? ` · 오류: ${source.last_error}` : ''}`)); target.append(item); }); }
function updateNotificationBadge(count) { const badge = $('#notification-badge'); badge.hidden = !count; badge.textContent = count > 99 ? '99+' : String(count || ''); }

async function loadContentHistory() {
  restoreDraft(); const params = new URLSearchParams({ page: 1, pageSize: 50 }); if (state.inboxSource) params.set('source', state.inboxSource);
  const data = await api(`/api/inbox?${params}`); state.inboxItems = data.items; const target = $('#input-history'); target.replaceChildren();
  if (!data.items.length) target.append(el('p', 'muted', '등록된 원재료가 없습니다.'));
  data.items.forEach(input => { const item = el('div', `compact-item inbox-item ${state.inboxSelected.has(input.id) ? 'selected' : ''}`); const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.checked = state.inboxSelected.has(input.id); checkbox.disabled = input.processingStatus === 'Processed'; checkbox.addEventListener('change', () => { checkbox.checked ? state.inboxSelected.add(input.id) : state.inboxSelected.delete(input.id); renderInboxSelection(); loadContentHistory(); });
    const body = el('div'); body.append(el('strong', '', input.title)); const meta = el('div', 'inbox-meta'); meta.append(el('span', 'chip', input.sourceType), el('span', 'chip', input.contentType), el('span', 'chip', input.processingStatus), el('span', 'chip', `후보 ${input.candidateCount || 0}`)); body.append(meta, el('p', '', input.preview), el('p', 'inbox-tags', (input.tags || []).map(tag => `#${tag}`).join(' ') || `ID ${input.id}`)); item.append(checkbox, body); target.append(item); }); renderInboxSelection();
}
function renderInboxSelection() { $('#inbox-selection-count').textContent = `${state.inboxSelected.size}개 선택`; }
function saveDraft() { const draft = { title: $('#input-title').value, content: $('#input-content').value, source: $('#input-source').value, type: $('#input-type').value, instruction: $('#input-instruction').value }; localStorage.setItem('socialai-draft', JSON.stringify(draft)); $('#draft-state').textContent = `임시 저장 ${new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}`; }
function restoreDraft() { try { const draft = JSON.parse(localStorage.getItem('socialai-draft') || 'null'); if (!draft || $('#input-content').value) return; $('#input-title').value = draft.title || ''; $('#input-content').value = draft.content || ''; $('#input-source').value = draft.source || 'Manual'; $('#input-type').value = draft.type || '개발 학습'; $('#input-instruction').value = draft.instruction || ''; } catch {} }

async function buildContentPayloads() {
  const base = { title: $('#input-title').value.trim(), content: $('#input-content').value, sourceType: $('#input-source').value, contentType: $('#input-type').value, instructions: $('#input-instruction').value.trim(), mode: 'Threads' };
  return state.files.length ? Promise.all(state.files.map(async file => ({ ...base, title: base.title || file.name.replace(/\.md$/i, ''), content: await file.text() }))) : [base];
}

function showContentSubmitResult(message, type = '') {
  const target = $('#content-submit-result');
  target.textContent = message;
  target.className = `notice ${type}`;
  target.hidden = !message;
}

async function processContent() {
  const payloads = await buildContentPayloads();
  if (payloads.every(item => !item.content.trim())) return toast('원문을 입력하거나 Markdown 파일을 선택해주세요.', 'danger');
  setBusy(true, $('[data-view="content"]')); let createdCount = 0; let duplicateCount = 0;
  try {
    for (const payload of payloads) {
      const created = await api('/api/content-inputs', { method: 'POST', body: JSON.stringify(payload) });
      created.duplicate ? duplicateCount++ : createdCount++;
    }
    const message = `${createdCount}개 원재료 보관${duplicateCount ? ` · 중복 ${duplicateCount}개` : ''} · AI 호출 0회`;
    showContentSubmitResult(message, 'success'); toast(message, 'success'); clearInputForm(); await loadContentHistory();
  } catch (error) { toast(error.message, 'danger'); }
  finally { setBusy(false, $('[data-view="content"]')); }
}

async function directCandidateContent() {
  const payloads = await buildContentPayloads();
  if (payloads.every(item => !item.content.trim())) return toast('원문을 입력하거나 Markdown 파일을 선택해주세요.', 'danger');
  setBusy(true, $('[data-view="content"]'));
  let created = 0; let duplicates = 0; let needsReview = 0; const failures = [];
  try {
    for (const payload of payloads) {
      try {
        const input = await api('/api/content-inputs', { method: 'POST', body: JSON.stringify(payload) });
        if (input.duplicate) duplicates++;
        if (!input.id) throw new Error('원재료 ID를 받지 못했습니다.');
        const result = await api(`/api/inbox/${encodeURIComponent(input.id)}/direct-candidate`, { method: 'POST', body: '{}' });
        created++;
        if (result.candidate?.needsReview) needsReview++;
      } catch (error) {
        failures.push(`${payload.title || '제목 없는 글'}: ${error.message}`);
      }
    }

    if (failures.length) {
      const message = `후보 ${created}개 등록${duplicates ? ` · 기존 원재료 ${duplicates}개 재사용` : ''} · 실패 ${failures.length}개\n${failures.slice(0, 2).join('\n')}`;
      showContentSubmitResult(message, 'danger'); toast(`AI 없이 후보 ${created}개 등록 · 실패 ${failures.length}개`, 'danger');
    } else {
      const message = `AI 없이 후보 ${created}개 등록 완료 · AI 호출 0회${needsReview ? ` · ${needsReview}개는 800자 길이 확인 필요` : ''}`;
      showContentSubmitResult(message, 'success'); toast(message, 'success'); clearInputForm();
    }
    await loadContentHistory();
  } catch (error) {
    showContentSubmitResult(error.message, 'danger'); toast(error.message, 'danger');
  } finally { setBusy(false, $('[data-view="content"]')); }
}

async function startInboxAi() {
  const ids = [...state.inboxSelected]; if (!ids.length) return toast('AI로 가공할 원재료를 선택해주세요.', 'danger');
  try { const estimate = await api('/api/inbox/process-estimate', { method: 'POST', body: JSON.stringify({ ids }) }); const target = $('#ai-confirm-summary'); target.replaceChildren();
    target.append(el('p', '', `선택한 원재료: ${estimate.selected}건`), el('p', '', `실행 가능: ${estimate.executable}건 · 코드 필터 제외: ${estimate.skipped}건`), el('p', '', `현재 사용량: ${estimate.currentUsage} / ${estimate.dailyLimit}`), el('p', '', `예상 실행 후: ${estimate.estimatedAfter} / ${estimate.dailyLimit}`), el('p', 'notice', '이 확인 버튼을 누를 때만 Workers AI가 호출됩니다.'));
    $('#confirm-inbox-ai').disabled = !estimate.canRun; $('#ai-confirm-dialog').showModal();
  } catch (error) { toast(error.message, 'danger'); }
}
async function confirmInboxAi() { const ids = [...state.inboxSelected]; setBusy(true, $('#ai-confirm-dialog')); try { const result = await api('/api/inbox/process', { method: 'POST', body: JSON.stringify({ ids, mode: $('#inbox-ai-mode').value, confirm: true }) }); $('#ai-confirm-dialog').close(); state.inboxSelected.clear(); toast(`${result.processed}개 원재료를 후보로 만들었습니다.`, result.processed ? 'success' : 'danger'); await loadContentHistory(); } catch (error) { toast(error.message, 'danger'); } finally { setBusy(false, $('#ai-confirm-dialog')); } }
async function ignoreInbox() { const ids = [...state.inboxSelected]; if (!ids.length) return toast('검토 대상에서 제외할 원재료를 선택해주세요.', 'danger'); try { for (const id of ids) await api(`/api/inbox/${id}/ignore`, { method: 'POST', body: '{}' }); state.inboxSelected.clear(); toast('검토 대상에서 제외했습니다. 원재료는 삭제되지 않았습니다.', 'success'); await loadContentHistory(); } catch (error) { toast(error.message, 'danger'); } }

async function directCandidateInbox() {
  const ids = [...state.inboxSelected];

  if (!ids.length) {
    return toast('후보로 등록할 원재료를 선택해주세요.', 'danger');
  }

  let created = 0;
  let failed = 0;

  for (const id of ids) {
    try {
      await api(`/api/inbox/${encodeURIComponent(id)}/direct-candidate`, {
        method: 'POST',
        body: '{}'
      });

      created++;
    } catch (error) {
      console.error('direct-candidate failed', id, error);
      failed++;
    }
  }

  state.inboxSelected.clear();

  if (failed > 0) {
    toast(`후보 ${created}개 등록 · 실패 ${failed}개`, 'danger');
  } else {
    toast(`${created}개 원재료를 AI 없이 후보로 등록했습니다.`, 'success');
  }

  await loadContentHistory();
}


async function deleteInbox() {
  const ids = [...state.inboxSelected];

  if (!ids.length) {
    return toast('삭제할 원재료를 선택해주세요.', 'danger');
  }

  const confirmed = window.confirm(
    `${ids.length}개 원재료를 삭제하시겠습니까?\n\n이미 생성된 게시 후보는 삭제되지 않습니다.`
  );

  if (!confirmed) return;

  let deleted = 0;
  let failed = 0;

  for (const id of ids) {
    try {
      await api(`/api/inbox/${encodeURIComponent(id)}/delete`, {
        method: 'POST',
        body: '{}'
      });

      deleted++;
    } catch (error) {
      console.error('inbox delete failed', id, error);
      failed++;
    }
  }

  state.inboxSelected.clear();

  if (failed > 0) {
    toast(`원재료 ${deleted}개 삭제 · 실패 ${failed}개`, 'danger');
  } else {
    toast(`${deleted}개 원재료를 삭제했습니다.`, 'success');
  }

  await loadContentHistory();
}

function clearInputForm() { $('#input-title').value = ''; $('#input-content').value = ''; $('#input-instruction').value = ''; $('#markdown-files').value = ''; $('#upload-preview').hidden = true; $('#upload-preview').replaceChildren(); state.files = []; localStorage.removeItem('socialai-draft'); }

async function loadCandidates() {
  const params = new URLSearchParams({ view: state.candidateView, page: state.candidatePage, pageSize: 20 }); if ($('#candidate-search').value.trim()) params.set('q', $('#candidate-search').value.trim()); if ($('#candidate-date').value) params.set('date', $('#candidate-date').value);
  const data = await api(`/api/candidates?${params}`); state.candidates = data.items; state.candidateCounts = data.counts; renderCandidateFilters(); renderCandidates(); renderPagination($('#candidate-pagination'), data.page, data.totalPages, page => { state.candidatePage = page; loadCandidates(); }); $('#candidate-total').textContent = `총 ${data.total}개`; $('#status-line').textContent = `${filterLabels[state.candidateView]} · ${data.total}개`;
}
function renderCandidateFilters() { const target = $('#candidate-filters'); target.replaceChildren(); Object.entries(filterLabels).forEach(([key, label]) => { const item = button('', async () => { state.candidateView = key; state.candidatePage = 1; state.selected.clear(); localStorage.setItem('socialai-candidate-filter', key); await loadCandidates(); }); item.classList.toggle('active', key === state.candidateView); item.append(document.createTextNode(label), el('em', '', String(state.candidateCounts[key] || 0))); target.append(item); }); }
function renderCandidates() { const target = $('#candidate-list'); target.replaceChildren(); $('#candidate-empty').hidden = state.candidates.length > 0;
  state.candidates.forEach(candidate => { const card = el('article', `candidate-card ${state.selected.has(candidate.id) ? 'selected' : ''}`); const header = document.createElement('header'); const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.className = 'checkbox'; checkbox.checked = state.selected.has(candidate.id); checkbox.disabled = candidate.status === 'Published'; checkbox.addEventListener('change', () => { checkbox.checked ? state.selected.add(candidate.id) : state.selected.delete(candidate.id); renderCandidates(); updateSelection(); });
    const meta = el('div', 'candidate-meta'); meta.append(el('span', `chip ${candidate.risk.toLowerCase()}`, candidate.risk), el('span', 'chip', candidate.status), el('span', 'chip', candidate.sourceType)); header.append(meta, checkbox);
    const quality = `품질 ${candidate.contentScore ?? 0}/100 · ${[...candidate.content].length}/${state.config?.threadsTextLimit || 800}자 · ${candidate.promptVersion ? `Prompt v${candidate.promptVersion}` : '직접 작성'} · ${candidate.risk} · ${candidate.duplicateCheckPassed === false ? '유사 글 검토 필요' : '중복 검사 통과'}${candidate.needsReview ? ' · 길이 검토 필요' : ''}`;
    card.append(header, el('h3', '', candidate.title), el('p', 'candidate-preview', candidate.content), el('p', 'tiny-status', quality), el('p', 'candidate-time', candidate.status === 'Approved' ? `예약 ${fmt(candidate.scheduledAtUtc)}` : `${candidate.contentType} · ${fmt(candidate.createdAtUtc)}`));
    const actions = el('div', 'card-actions'); actions.append(button('상세', () => openCandidate(candidate.id)));
    if (candidate.status === 'Pending') actions.append(button('NO', () => candidateAction(candidate.id, 'reject'), 'danger'), button('OK · 예약', () => candidateAction(candidate.id, 'approve'), 'approve'));
    if (candidate.status === 'Failed') actions.append(button('수정 후 재시도', () => openCandidate(candidate.id)), button('재시도 예약', () => candidateAction(candidate.id, 'approve'), 'approve'));
    if (candidate.status === 'Approved') actions.append(button('승인 취소', () => candidateAction(candidate.id, 'cancel-approval')));
    if (candidate.deletedAtUtc) actions.append(button('복원', () => candidateAction(candidate.id, 'restore'), 'approve'));
    card.append(actions); card.addEventListener('dblclick', () => openCandidate(candidate.id)); target.append(card); }); updateSelection(); }
function updateSelection() { $('#selection-count').textContent = state.selected.size; $('#selection-bar').hidden = state.selected.size < 1; $('#merge-button').disabled = state.selected.size < 2 || state.selected.size > 6; $('#select-all').checked = state.candidates.length > 0 && state.candidates.every(item => state.selected.has(item.id)); }
function renderPagination(target, page, totalPages, change) { target.replaceChildren(); if (totalPages <= 1) return; const previous = button('이전', () => change(page - 1)); previous.disabled = page <= 1; const next = button('다음', () => change(page + 1)); next.disabled = page >= totalPages; target.append(previous, el('span', 'muted', `${page} / ${totalPages}`), next); }
async function candidateAction(id, action, body = {}) { try { const result = await api(`/api/candidates/${id}/${action}`, { method: 'POST', body: JSON.stringify(body) }); state.selected.delete(id); toast(action === 'approve' ? `${fmt(result.scheduledAtUtc)}에 자동 예약했습니다.` : action === 'skip' ? '이번 게시를 건너뛰었습니다.' : '처리했습니다.', 'success'); if ($('#candidate-dialog').open) $('#candidate-dialog').close(); if (state.tab === 'history') await loadHistory(); else if (state.tab === 'schedule') await loadSchedule(); else if (state.tab === 'home') await loadHome(); else await loadCandidates(); } catch (error) { toast(error.message, 'danger'); } }

async function openCandidate(id) { try { const detail = await api(`/api/candidates/${id}`); renderCandidateDetail(detail); $('#candidate-dialog').showModal(); } catch (error) { toast(error.message, 'danger'); } }
function renderCandidateDetail(detail) { const candidate = detail.candidate; $('#candidate-dialog-title').textContent = candidate.title; const target = $('#candidate-detail'); target.replaceChildren();
  const final = el('section', 'detail-section'); final.append(el('h3', '', 'Threads 미리보기'), el('p', 'detail-content', candidate.content), el('p', 'tiny-status', `${[...candidate.content].length}/${state.config?.threadsTextLimit || 800}자 · ${candidate.promptVersion ? `Prompt v${candidate.promptVersion}` : '직접 작성'} · ${candidate.risk}${candidate.content.length > (state.config?.threadsMainTextLimit || 500) ? ' · 나머지는 Threads 텍스트 첨부로 게시' : ''}`));
  const meta = el('section', 'detail-section'); meta.append(el('h3', '', '상태'), el('p', '', `${candidate.status} · ${candidate.publicationState} · ${candidate.risk}`), el('p', 'muted', `${candidate.sourceType} · ${candidate.contentType} · 예약 ${fmt(candidate.scheduledAtUtc)}`));
  const raw = el('details', 'detail-section'); const summary = el('summary', '', '원문 보기'); raw.append(summary, el('p', 'detail-content', candidate.rawContent || '연결된 원재료가 없습니다.'));
  const history = el('section', 'detail-section'); history.append(el('h3', '', '수정·작업 이력'), el('p', 'muted', detail.events.length ? detail.events.map(event => `${fmt(event.created_at_utc)} ${event.action}`).join('\n') : '기록 없음'));
  const actions = el('div', 'detail-actions');
  if (candidate.status === 'Pending') actions.append(button('수정', () => editCandidatePrompt(candidate)), button('거절', () => candidateAction(candidate.id, 'reject'), 'danger'), button('승인·자동 예약', () => candidateAction(candidate.id, 'approve'), 'primary'));
  if (candidate.status === 'Failed') actions.append(button('수정 후 재시도', () => editCandidatePrompt(candidate)), button('재시도 예약', () => candidateAction(candidate.id, 'approve'), 'primary'));
  if (candidate.status === 'Approved') actions.append(button('시간 변경', () => schedulePrompt(candidate)), button('건너뛰기', () => candidateAction(candidate.id, 'skip')), button('지금 게시', () => publishNow(candidate), 'primary'));
  if (!candidate.deletedAtUtc && candidate.publicationState !== 'Publishing') actions.append(button('삭제', () => confirm('휴지통으로 이동할까요?') && candidateAction(candidate.id, 'delete'), 'danger'));
  if (candidate.deletedAtUtc) actions.append(button('복원', () => candidateAction(candidate.id, 'restore'), 'primary'));
  target.append(final, meta, raw, history, actions);
}
async function editCandidatePrompt(candidate) { const content = prompt('게시글을 수정하세요. (800자 이내)', candidate.content); if (content === null) return; try { await api(`/api/candidates/${candidate.id}`, { method: 'PUT', body: JSON.stringify({ title: candidate.title, content }) }); toast('수정 내용을 저장했습니다.', 'success'); $('#candidate-dialog').close(); await loadCandidates(); } catch (error) { toast(error.message, 'danger'); } }
async function schedulePrompt(candidate) { const value = prompt('한국시간 예약 시각을 입력하세요. (YYYY-MM-DDTHH:mm)', localInputValue(candidate.scheduledAtUtc)); if (!value) return; await candidateAction(candidate.id, 'schedule', { scheduledAtUtc: kstInputToIso(value) }); }
async function publishNow(candidate) { const mode = state.config?.publishMode || 'DRY_RUN'; const message = mode === 'LIVE' ? `"${candidate.title}"을 지금 실제 Threads에 게시합니다. 계속할까요?` : `DRY_RUN 시뮬레이션만 실행합니다. 실제 Threads에는 게시되지 않습니다. 계속할까요?`; if (!confirm(message)) return; await candidateAction(candidate.id, 'publish-now', { confirm: true }); }
async function quickPublish(candidate) { await candidateAction(candidate.id, 'publish-now', { confirm: true }); }
async function toggleEmergencyStop() { const stopped = state.dashboard?.operations?.emergencyStopped; try { await api(`/api/automation/${stopped ? 'resume' : 'stop'}`, { method: 'POST', body: '{}' }); toast(stopped ? '오늘 자동 게시를 다시 켰습니다.' : '오늘 자동 게시를 중지했습니다.', 'success'); await loadHome(); } catch (error) { toast(error.message, 'danger'); } }

async function openMerge() { state.mergeIds = [...state.selected]; renderMergeSources(); $('#merge-dialog').showModal(); await regenerateMerge(); }
function renderMergeSources() { const target = $('#merge-sources'); target.replaceChildren(); state.mergeIds.forEach((id, index) => { const candidate = state.candidates.find(item => item.id === id); const item = el('div', 'sortable-item'); item.append(button('↑', () => moveMerge(index, -1)), button('↓', () => moveMerge(index, 1)), el('span', '', candidate?.title || id), button('×', () => { state.mergeIds.splice(index, 1); renderMergeSources(); })); target.append(item); }); }
function moveMerge(index, direction) { const next = index + direction; if (next < 0 || next >= state.mergeIds.length) return; [state.mergeIds[index], state.mergeIds[next]] = [state.mergeIds[next], state.mergeIds[index]]; renderMergeSources(); }
async function regenerateMerge() { if (state.mergeIds.length < 2) return toast('두 개 이상 선택해주세요.', 'danger'); setBusy(true, $('#merge-dialog')); try { const result = await api('/api/candidates/merge-preview', { method: 'POST', body: JSON.stringify({ candidateIds: state.mergeIds, style: 'natural' }) }); state.mergePreview = result.candidate; $('#merge-content').value = result.candidate.content; $('#merge-warning').hidden = !result.warning; $('#merge-warning').textContent = result.warning || ''; } catch (error) { toast(error.message, 'danger'); } finally { setBusy(false, $('#merge-dialog')); } }
async function saveMerge() { if (!state.mergePreview) return; state.mergePreview.content = $('#merge-content').value; try { await api('/api/candidates/merge', { method: 'POST', body: JSON.stringify({ candidate: state.mergePreview, sourceDisposition: $('#merge-disposition').value }) }); state.selected.clear(); $('#merge-dialog').close(); toast('합친 글을 새 Pending 후보로 저장했습니다.', 'success'); await loadCandidates(); } catch (error) { toast(error.message, 'danger'); } }
async function bulkAction(action) { if (!state.selected.size) return; if (!confirm(`${state.selected.size}개 후보를 ${action === 'delete' ? '삭제' : '거절'}할까요?`)) return; try { const result = await api('/api/candidates/bulk', { method: 'POST', body: JSON.stringify({ ids: [...state.selected], action }) }); const failures = (result.results || []).filter(item => !item.ok); state.selected = new Set(failures.map(item => item.id)); const notice = $('#bulk-result'); notice.hidden = failures.length === 0; notice.textContent = failures.length ? `실패 원인: ${failures.map(item => `${state.candidates.find(candidate => candidate.id === item.id)?.title || item.id} — ${errorLabels[item.reason] || item.reason || `HTTP ${item.status}`}`).join(' · ')}` : ''; toast(`${result.succeeded}개 처리, ${result.failed}개 실패${failures.length ? ' · 아래에 실패 이유를 표시했습니다.' : ''}`, failures.length ? 'danger' : 'success'); await loadCandidates(); } catch (error) { toast(error.message, 'danger'); } }

async function loadSchedule() { const data = await api('/api/schedule'); const target = $('#schedule-list'); target.replaceChildren(); if (!data.items.length) target.append(el('p', 'muted', '예약된 게시글이 없습니다.'));
  data.items.forEach(item => { const row = el('div', 'timeline-item'); row.append(el('strong', '', item.title), el('time', '', `${fmt(item.scheduledAtUtc)} · ${item.scheduleType}`)); const actions = el('div', 'card-actions'); actions.append(button('시간 변경', () => schedulePrompt(item)), button('예약 취소', () => candidateAction(item.id, 'cancel-schedule'))); row.append(actions); target.append(row); });
  const slots = $('#open-slots'); slots.replaceChildren(); data.emptyDefaultSlots.slice(0, 16).forEach(value => slots.append(el('span', '', fmt(value)))); $('#status-line').textContent = `예약 ${data.items.length}개`;
}
async function loadHistory(page = 1) { const data = await api(`/api/publish-history?page=${page}&pageSize=20`); const target = $('#history-list'); target.replaceChildren(); if (!data.items.length) target.append(el('p', 'muted', '아직 게시 시도 기록이 없습니다.'));
  data.items.forEach(item => { const row = el('div', 'compact-item'); const title = el('strong', item.state === 'Succeeded' ? 'success' : item.state === 'Failed' || item.state === 'Uncertain' ? 'danger' : '', `${item.state} · ${item.candidate_title || '삭제된 후보'}`); row.append(title, el('p', '', `${item.mode} · ${fmt(item.started_at_utc)}${item.error_category ? ` · ${item.error_category}: ${item.error_message}` : ''}${item.external_post_id ? ` · 게시 ID ${item.external_post_id}` : ''}`)); if (item.state === 'Failed' && item.candidate_id) { const actions = el('div', 'card-actions'); actions.append(button('재시도 예약', () => candidateAction(item.candidate_id, 'approve')), button('수정 후 재시도', () => openCandidate(item.candidate_id)), button('삭제', () => candidateAction(item.candidate_id, 'delete'), 'danger')); row.append(actions); } target.append(row); }); renderPagination($('#history-pagination'), data.page, data.totalPages, loadHistory); $('#status-line').textContent = `게시 시도 ${data.total}건`;
}
async function openNotifications() { try { const items = await api('/api/notifications'); const target = $('#notification-list'); target.replaceChildren(); if (!items.length) target.append(el('p', 'muted', '알림이 없습니다.')); items.forEach(item => { const row = el('button', `compact-item ${item.read_at_utc ? '' : 'unread'}`); row.type = 'button'; row.append(el('strong', item.severity === 'error' ? 'danger' : '', item.title), el('p', '', `${fmt(item.created_at_utc)} · ${item.body}`)); row.addEventListener('click', async () => { await api(`/api/notifications/${item.id}/read`, { method: 'POST', body: '{}' }); if (item.action_url) location.hash = item.action_url.replace('/#', ''); row.classList.remove('unread'); }); target.append(row); }); $('#notifications-dialog').showModal(); } catch (error) { toast(error.message, 'danger'); } }
async function openSettings() {
  $('#admin-key').value = state.apiKey; renderAuthPanel();
  try {
    const [settings, prompts] = await Promise.all([api('/api/settings'), api('/api/prompts')]);
    $('#writing-style').value = settings.writing_style || ''; $('#daily-ai-limit').value = settings.daily_ai_limit || 12;
    $('#batch-ai-limit').value = settings.batch_ai_limit || 4;
    $('#default-slots').value = JSON.parse(settings.default_slots_kst || '["18:00","19:00","20:00","21:00"]').join(',');
    $('#auto-mode-enabled').checked = settings.auto_mode_enabled !== 'false'; $('#gap-filler-enabled').checked = settings.gap_filler_enabled !== 'false';
    $('#github-collection-enabled').checked = settings.automatic_github_collection !== 'false'; $('#web-search-enabled').checked = settings.web_search_enabled !== 'false';
    $('#no-response-publish-enabled').checked = settings.auto_publish_no_response !== 'false'; $('#auto-max-posts').value = settings.auto_max_posts_per_day || 4;
    let blocked = []; try { blocked = JSON.parse(settings.blocked_terms || '[]'); } catch { blocked = (settings.blocked_terms || '').split(',').map(value => value.trim()).filter(Boolean); }
    $('#blocked-terms').value = Array.isArray(blocked) ? blocked.join(', ') : '';
    $('#web-search-status').textContent = settings.web_search_configured ? 'Brave Search API가 연결되어 있으면 공식 출처만 검색합니다.' : 'BRAVE_SEARCH_API_KEY가 설정되지 않아 검색 fallback은 현재 대기 상태입니다.';
    $('#ai-provider').value = settings.aiProvider || 'CLOUDFLARE_WORKERS_AI'; $('#ai-model').value = settings.aiModel || '';
    $('#cloud-run-model').value = ['gemma-4-e2b', 'qwen3-4b'].includes(settings.aiModel) ? settings.aiModel : 'gemma-4-e2b';
    $('#self-hosted-endpoint').value = settings.selfHostedEndpoint || ''; $('#ai-fallback-provider').value = settings.fallbackProvider || 'CLOUDFLARE_WORKERS_AI';
    $('#ai-fallback-model').value = settings.fallbackModel || ''; $('#ai-fallback-enabled').checked = Boolean(settings.fallbackEnabled);
    $('#cloud-run-gemma-endpoint').value = settings.googleCloudRunGemmaEndpoint || ''; $('#cloud-run-qwen-endpoint').value = settings.googleCloudRunQwenEndpoint || '';
    const cloudRunBudget = settings.googleCloudRunBudget || {};
    $('#cloud-run-daily-limit').value = settings.google_cloud_run_daily_request_limit || cloudRunBudget.dailyRequestLimit || 3;
    $('#cloud-run-monthly-limit').value = settings.google_cloud_run_monthly_request_limit || cloudRunBudget.monthlyRequestLimit || 100;
    $('#cloud-run-cpu-limit').value = settings.google_cloud_run_monthly_cpu_seconds_limit || cloudRunBudget.monthlyCpuSecondsLimit || 90000;
    $('#cloud-run-memory-limit').value = settings.google_cloud_run_monthly_memory_gib_seconds_limit || cloudRunBudget.monthlyMemoryGibSecondsLimit || 180000;
    $('#cloud-run-max-seconds').value = settings.google_cloud_run_max_request_seconds || cloudRunBudget.maxRequestSeconds || 150;
    $('#cloud-run-startup-seconds').value = settings.google_cloud_run_startup_overhead_seconds || cloudRunBudget.startupOverheadSeconds || 60;
    $('#cloud-run-limit-fallback').checked = settings.google_cloud_run_limit_fallback_enabled === 'true';
    $('#google-service-account-status').textContent = `비공개 Cloud Run IAM 인증 · Worker Secret ${settings.googleServiceAccountConfigured ? '등록됨' : '미등록'} · JSON은 브라우저나 D1에 표시/저장하지 않습니다.`;
    $('#ai-secret-status').textContent = `SELF_HOSTED_AI_API_KEY ${settings.selfHostedApiKeyConfigured ? '등록됨' : '미등록(인증이 필요하면 Cloudflare Secret에 등록하세요)'} · 키는 D1에 저장하지 않습니다. Ollama 11434를 인터넷에 직접 공개하지 마세요.`;
    refreshAiProviderControls();
    state.prompts = prompts.items; loadPromptEditor();
  } catch {}
  $('#settings-dialog').showModal();
}
function renderAuthPanel() { const auth = state.auth || {}; $('#auth-status').textContent = auth.authenticated ? `${auth.email} 로그인됨` : auth.googleEnabled ? 'Google 로그인이 필요합니다.' : 'Google 인증 미설정 · 로컬/이전 키 모드'; $('#google-login').hidden = !auth.googleEnabled || auth.authenticated; $('#logout-button').hidden = !auth.authenticated; $('#legacy-key-field').hidden = auth.googleEnabled && !auth.localDevelopment; }
async function saveSettings() {
  if (!state.auth?.googleEnabled || state.auth.localDevelopment) { state.apiKey = $('#admin-key').value.trim(); localStorage.setItem('socialai-key', state.apiKey); }
  try {
    await api('/api/settings', { method: 'PUT', body: JSON.stringify({
      writingStyle: $('#writing-style').value, dailyAiLimit: Number($('#daily-ai-limit').value), batchAiLimit: Number($('#batch-ai-limit').value),
      defaultSlotsKst: $('#default-slots').value.split(',').map(value => value.trim()).filter(Boolean),
      aiProvider: $('#ai-provider').value, aiModel: $('#ai-provider').value === 'GOOGLE_CLOUD_RUN' ? $('#cloud-run-model').value : $('#ai-model').value.trim(), selfHostedEndpoint: $('#self-hosted-endpoint').value.trim(),
      googleCloudRunGemmaEndpoint: $('#cloud-run-gemma-endpoint').value.trim(), googleCloudRunQwenEndpoint: $('#cloud-run-qwen-endpoint').value.trim(),
      googleCloudRunDailyRequestLimit: Number($('#cloud-run-daily-limit').value), googleCloudRunMonthlyRequestLimit: Number($('#cloud-run-monthly-limit').value),
      googleCloudRunMonthlyCpuSecondsLimit: Number($('#cloud-run-cpu-limit').value), googleCloudRunMonthlyMemoryGibSecondsLimit: Number($('#cloud-run-memory-limit').value),
      googleCloudRunMaxRequestSeconds: Number($('#cloud-run-max-seconds').value), googleCloudRunStartupOverheadSeconds: Number($('#cloud-run-startup-seconds').value),
      googleCloudRunLimitFallbackEnabled: $('#cloud-run-limit-fallback').checked,
      fallbackProvider: $('#ai-fallback-provider').value, fallbackModel: $('#ai-fallback-model').value.trim(), fallbackEnabled: $('#ai-fallback-enabled').checked,
      autoModeEnabled: $('#auto-mode-enabled').checked, gapFillerEnabled: $('#gap-filler-enabled').checked,
      automaticGithubCollection: $('#github-collection-enabled').checked, webSearchEnabled: $('#web-search-enabled').checked,
      autoPublishNoResponse: $('#no-response-publish-enabled').checked, autoMaxPostsPerDay: Number($('#auto-max-posts').value),
      blockedTerms: $('#blocked-terms').value.split(',').map(value => value.trim()).filter(Boolean)
    }) });
    $('#settings-dialog').close(); toast('설정과 AI Provider를 저장했습니다.', 'success'); await switchTab(state.tab, false);
  } catch (error) { toast(error.message, 'danger'); }
}
async function testAiConnection() { const target = $('#ai-test-result'); target.textContent = '연결 확인 중…'; target.className = 'muted'; const provider = $('#ai-provider').value; const model = provider === 'GOOGLE_CLOUD_RUN' ? $('#cloud-run-model').value : $('#ai-model').value.trim(); const endpoint = provider === 'GOOGLE_CLOUD_RUN' ? (model === 'gemma-4-e2b' ? $('#cloud-run-gemma-endpoint').value : $('#cloud-run-qwen-endpoint').value) : $('#self-hosted-endpoint').value; try { const result = await api('/api/ai/test-connection', { method: 'POST', body: JSON.stringify({ provider, model, endpoint: endpoint.trim() }) }); target.textContent = `${result.provider} · ${result.model} 연결 성공`; target.className = 'success'; await loadHome(); } catch (error) { target.textContent = `연결 실패 · ${error.message}`; target.className = 'danger'; } }
function refreshAiProviderControls() { const provider = $('#ai-provider').value; const cloudRun = provider === 'GOOGLE_CLOUD_RUN'; $('#cloud-run-provider-fields').hidden = !cloudRun; $('#cloud-run-model-field').hidden = !cloudRun; $('#generic-ai-model-field').hidden = cloudRun; $('#self-hosted-endpoint-field').hidden = provider !== 'SELF_HOSTED'; }
function loadPromptEditor() { const key = $('#prompt-key').value; const prompt = (state.prompts || []).find(item => item.prompt_key === key && item.status === 'Active') || (state.prompts || []).find(item => item.prompt_key === key); $('#prompt-content').value = prompt?.content || ''; state.promptDraftVersion = prompt?.status === 'Draft' ? prompt.version : null; $('#prompt-test-result').hidden = true; }
async function savePromptDraft() { try { const result = await api('/api/prompts', { method: 'POST', body: JSON.stringify({ promptKey: $('#prompt-key').value, content: $('#prompt-content').value }) }); state.promptDraftVersion = result.version; toast(`Prompt v${result.version} 초안을 저장했습니다. 아직 운영에는 적용되지 않았습니다.`, 'success'); } catch (error) { toast(error.message, 'danger'); } }
async function testPrompt() { if (!state.promptDraftVersion) return toast('먼저 Prompt 초안을 저장해주세요.', 'danger'); const inboxId = $('#prompt-test-inbox').value.trim(); if (!inboxId) return toast('테스트할 Inbox ID를 입력해주세요.', 'danger'); try { const result = await api(`/api/prompts/${$('#prompt-key').value}/${state.promptDraftVersion}/test`, { method: 'POST', body: JSON.stringify({ inboxId }) }); const target = $('#prompt-test-result'); target.className = 'notice prompt-compare'; target.replaceChildren(); const current = el('div'); current.append(el('strong', '', `현재 v${result.current.version}`), el('p', '', result.current.result)); const draft = el('div'); draft.append(el('strong', '', `새 v${result.draft.version}`), el('p', '', result.draft.result)); target.append(current, draft); target.hidden = false; toast('비교 테스트 완료 · Candidate는 생성하지 않았습니다.', 'success'); } catch (error) { toast(error.message, 'danger'); } }
async function activatePrompt() { if (!state.promptDraftVersion) return toast('적용할 초안 버전이 없습니다.', 'danger'); if (!confirm(`Prompt v${state.promptDraftVersion}을 다음 AI 요청부터 운영에 적용할까요?`)) return; try { await api(`/api/prompts/${$('#prompt-key').value}/${state.promptDraftVersion}/activate`, { method: 'POST', body: '{}' }); const prompts = await api('/api/prompts'); state.prompts = prompts.items; state.promptDraftVersion = null; loadPromptEditor(); toast('운영 Prompt를 변경했습니다. 재배포는 필요하지 않습니다.', 'success'); } catch (error) { toast(error.message, 'danger'); } }
async function logoutApp() { try { await fetch('/api/auth/logout', { method: 'POST' }); location.reload(); } catch (error) { toast(error.message, 'danger'); } }
async function enablePush() { try { if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error('이 브라우저는 Web Push를 지원하지 않습니다.'); const config = state.config || await fetch('/api/config').then(response => response.json()); if (!config.pushPublicKey) throw new Error('서버 Push 공개키가 설정되지 않았습니다.'); const registration = await navigator.serviceWorker.ready; if (await Notification.requestPermission() !== 'granted') throw new Error('알림 권한이 허용되지 않았습니다.'); const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(config.pushPublicKey) }); await api('/api/push/subscribe', { method: 'POST', body: JSON.stringify(subscription.toJSON()) }); toast('Push 알림을 켰습니다.', 'success'); } catch (error) { toast(error.message, 'danger'); } }
function urlBase64ToUint8Array(value) { const padding = '='.repeat((4 - value.length % 4) % 4); const raw = atob((value + padding).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from([...raw].map(character => character.charCodeAt(0))); }

document.querySelectorAll('.bottom-nav button').forEach(item => item.addEventListener('click', () => switchTab(item.dataset.tab)));
document.querySelectorAll('[data-action="refresh"]').forEach(item => item.addEventListener('click', () => switchTab(state.tab, false)));
$('#process-content').addEventListener('click', processContent); $('#direct-candidate-content').addEventListener('click', directCandidateContent); $('#process-inbox-ai').addEventListener('click', startInboxAi); $('#confirm-inbox-ai').addEventListener('click', confirmInboxAi); $('#ignore-inbox').addEventListener('click', ignoreInbox);
['#input-title','#input-content','#input-instruction','#input-source','#input-type'].forEach(selector => $(selector).addEventListener('input', () => { clearTimeout(saveDraft.timer); saveDraft.timer = setTimeout(saveDraft, 350); }));
$('#markdown-files').addEventListener('change', async event => { state.files = [...event.target.files]; const target = $('#upload-preview'); target.replaceChildren(); for (const file of state.files) { const text = await file.text(); const item = el('div', 'file-preview-item'); item.append(el('strong', '', file.name), el('p', '', text.slice(0, 180).replace(/\s+/g, ' '))); target.append(item); } target.hidden = !state.files.length; toast(`${state.files.length}개 파일을 선택했습니다. 등록 전 AI 호출은 없습니다.`); });
document.querySelectorAll('[data-inbox-source]').forEach(item => item.addEventListener('click', async () => { state.inboxSource = item.dataset.inboxSource; document.querySelectorAll('[data-inbox-source]').forEach(button => button.classList.toggle('active', button === item)); await loadContentHistory(); }));
$('#candidate-search').addEventListener('input', () => { clearTimeout(loadCandidates.timer); loadCandidates.timer = setTimeout(() => { state.candidatePage = 1; loadCandidates(); }, 350); }); $('#candidate-date').addEventListener('change', () => { state.candidatePage = 1; loadCandidates(); });
$('#select-all').addEventListener('change', event => { state.candidates.forEach(item => { if (item.status !== 'Published') event.target.checked ? state.selected.add(item.id) : state.selected.delete(item.id); }); renderCandidates(); });
$('#selection-clear').addEventListener('click', () => { state.selected.clear(); $('#bulk-result').hidden = true; renderCandidates(); }); $('#merge-button').addEventListener('click', openMerge); $('#regenerate-merge').addEventListener('click', regenerateMerge); $('#save-merge').addEventListener('click', saveMerge); $('#ai-test-connection').addEventListener('click', testAiConnection);
$('#ai-provider').addEventListener('change', refreshAiProviderControls);
document.querySelectorAll('[data-bulk]').forEach(item => item.addEventListener('click', () => bulkAction(item.dataset.bulk))); $('#notification-button').addEventListener('click', openNotifications); $('#settings-button').addEventListener('click', openSettings); $('#save-settings').addEventListener('click', saveSettings); $('#enable-push').addEventListener('click', enablePush); $('#prompt-key').addEventListener('change', loadPromptEditor); $('#save-prompt-draft').addEventListener('click', savePromptDraft); $('#test-prompt').addEventListener('click', testPrompt); $('#activate-prompt').addEventListener('click', activatePrompt); $('#logout-button').addEventListener('click', logoutApp);
$('#selection-clear').addEventListener('click', () => { state.selected.clear(); $('#bulk-result').hidden = true; renderCandidates(); }); $('#merge-button').addEventListener('click', openMerge); $('#regenerate-merge').addEventListener('click', regenerateMerge); $('#save-merge').addEventListener('click', saveMerge); $('#ai-test-connection').addEventListener('click', testAiConnection);
document.querySelectorAll('[data-bulk]').forEach(item => item.addEventListener('click', () => bulkAction(item.dataset.bulk))); $('#notification-button').addEventListener('click', openNotifications); $('#settings-button').addEventListener('click', openSettings); $('#save-settings').addEventListener('click', saveSettings); $('#enable-push').addEventListener('click', enablePush); $('#emergency-stop-button').addEventListener('click', toggleEmergencyStop); $('#prompt-key').addEventListener('change', loadPromptEditor); $('#save-prompt-draft').addEventListener('click', savePromptDraft); $('#test-prompt').addEventListener('click', testPrompt); $('#activate-prompt').addEventListener('click', activatePrompt); $('#logout-button').addEventListener('click', logoutApp);
window.addEventListener('hashchange', () => switchTab(location.hash.replace('#', '').split('/')[0] || 'home', false));
window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js');
navigator.serviceWorker?.addEventListener('message', event => { if (event.data?.type === 'refresh') switchTab(state.tab, false); });
const shared = new URLSearchParams(location.search); if (shared.has('text') || shared.has('url')) { $('#input-title').value = shared.get('title') || ''; $('#input-content').value = [shared.get('text'), shared.get('url')].filter(Boolean).join('\n'); state.tab = 'content'; }
async function initialize() { try { state.auth = await fetch('/api/auth/config').then(response => response.json()); renderAuthPanel(); const authError = shared.get('authError'); if (authError) toast(authError, 'danger'); } catch {} await switchTab(state.tab, false); }
initialize();


function bindInboxExtraActions() {
  const directButton = $('#direct-candidate-inbox');
  const deleteButton = $('#delete-inbox');

  if (directButton && !directButton.dataset.socialAiBound) {
    directButton.dataset.socialAiBound = '1';
    directButton.addEventListener('click', directCandidateInbox);
  }

  if (deleteButton && !deleteButton.dataset.socialAiBound) {
    deleteButton.dataset.socialAiBound = '1';
    deleteButton.addEventListener('click', deleteInbox);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bindInboxExtraActions);
} else {
  bindInboxExtraActions();
}
