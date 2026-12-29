const $ = selector => document.querySelector(selector);
const state = {
  tab: 'today', writePage: 'candidates', apiKey: localStorage.getItem('socialai-key') || '', config: null,
  dashboard: null, candidateView: localStorage.getItem('socialai-candidate-filter') || 'pending', candidatePage: 1,
  candidates: [], candidateCounts: {}, selected: new Set(), mergeIds: [], mergePreview: null,
  files: [], busy: false, auth: null, inboxItems: [], inboxSelected: new Set(), inboxSource: '', promptDraftVersion: null, promptEditorBaseline: '',
  growthFlags: null, growthDraftId: null, growthPendingVersion: null, growthRecommendations: [], growthKeywords: [], growthSources: [], growthShowIgnored: false, growthSeries: [],
  growthPublicTrends: [], growthPublicTrendSelectedId: '',
  localAiActiveJobId: null
};
const labels = { today: '오늘', write: '글', schedule: '일정', growth: 'Growth Studio' };
const tabAliases = { home: ['today'], content: ['write', 'new'], candidates: ['write', 'candidates'], history: ['schedule'], inbox: ['write', 'inbox'], flowers: ['write', 'flowers'] };
function resolveTab(name) { const alias = tabAliases[name]; if (alias) { if (alias[1]) state.writePage = alias[1]; return alias[0]; } return labels[name] ? name : 'today'; }
const statusLabels = { Pending: '확인 필요', Approved: '예약됨', Published: '게시됨', Rejected: '거절됨', Failed: '실패', Archived: '보관됨',
  New: '새 원재료', Processed: '처리됨', Ignored: '검토 제외', Error: '오류', Selected: '선택됨', Processing: '처리 중',
  Safe: '안전', Review: '확인 권장', Sensitive: '민감', Blocked: '차단',
  Analyzed: '분석 완료', AnalyzeFailed: '분석 실패', Queued: '게시 대기', Succeeded: '게시 성공', Uncertain: '확인 필요', DryRunSimulated: '시뮬레이션', Idle: '대기', Publishing: '게시 중', Auto: '자동', Manual: '수동' };
const ko = value => statusLabels[value] || value;
state.tab = resolveTab(location.hash.replace('#', '').split('/')[0]);
const filterLabels = { pending: '확인 필요', all: '전체', approved: '승인됨', scheduled: '예약됨', published: '게시됨', rejected: '거절됨', failed: '실패', trash: '휴지통' };
const errorLabels = {
  unauthorized: '개인 API 키를 확인해주세요.', content_required: '원문을 입력해주세요.', content_too_large: '원문이 너무 깁니다.',
  sensitive_content_not_stored: '비밀정보나 개인정보가 감지되어 서버에 저장하지 않았습니다.', threads_text_too_long: '게시글은 SocialAI 기준 800자 이하여야 합니다.',
  schedule_conflict: '같은 예약 시각에 다른 게시글이 있습니다.', daily_limit_reached: '그 날짜의 하루 게시 한도에 이미 도달했어요.', invalid_reorder: '순서를 바꿀 수 없는 상태예요.', post_not_reorderable: '예약 상태인 게시물만 순서를 바꿀 수 있어요.', schedule_must_be_future: '현재보다 미래 시간을 선택해주세요.',
  explicit_confirmation_required: '실행 여부를 다시 확인해주세요.', concurrent_update: '다른 작업과 겹쳤습니다. 새로고침 후 다시 시도해주세요.',
  batch_limit_exceeded: '한 번에 처리할 수 있는 수를 초과했습니다.',
  candidate_requires_length_review: 'Threads 글자 수 제한을 확인하고 직접 수정해주세요.', prompt_test_required: '적용 전에 원재료로 비교 테스트를 실행해주세요.',
  self_hosted_endpoint_required: 'Self-hosted HTTPS Endpoint를 입력해주세요.', secret_must_be_worker_secret: 'API Key는 설정 화면이 아니라 Cloudflare Worker Secret에 등록해야 합니다.',
  growth_studio_disabled: 'Growth Studio를 먼저 켜주세요.', growth_radar_disabled: '키워드 레이더 기능이 꺼져 있습니다.',
  threads_token_not_configured: 'Threads 액세스 토큰이 서버에 설정되지 않았습니다.', threads_keyword_permission_required: 'Threads API 권한 상태를 확인해야 합니다.',
  threads_account_not_connected: 'Threads 계정 토큰이 서버에 연결되지 않았습니다.', threads_token_expired: 'Threads 액세스 토큰이 만료되었습니다. Meta에서 다시 연결하거나 토큰을 갱신해주세요.',
  threads_token_invalid_or_expired: 'Threads 액세스 토큰이 유효하지 않거나 만료·철회되었습니다. Meta 토큰 디버거에서 확인해주세요.',
  threads_token_permission_missing: '액세스 토큰에 필요한 Threads 권한이 없습니다. threads_basic 및 threads_keyword_search 권한을 확인해주세요.',
  threads_app_review_required: 'Meta 앱 권한 또는 App Review/Advanced Access 승인이 필요할 수 있습니다. 개발자 콘솔에서 확인해주세요.',
  threads_permission_check_required: 'Meta가 권한을 거부했지만 응답만으로 원인을 확정할 수 없습니다. 토큰 권한, 앱 승인, 앱 역할을 확인해주세요.',
  threads_api_unavailable: 'Meta Threads API에 연결할 수 없거나 일시 장애가 발생했습니다. 잠시 후 다시 시도해주세요.',
  threads_rate_limited: 'Meta 검색 요청 한도에 도달했습니다. 잠시 후 다시 시도해주세요.',
  engagement_drafts_disabled: '답글·인용 초안 기능이 꺼져 있습니다.', automatic_replies_not_supported: '자동 답글은 안전상 활성화할 수 없습니다.',
  growth_ai_invalid_response: 'AI 응답 형식이 맞지 않습니다. 다시 시도해주세요.', growth_ai_posts_failed_validation: 'AI 결과가 개인정보 또는 글자 수 검사를 통과하지 못했습니다.',
  source_and_personal_point_required: '원 게시물과 내가 덧붙일 관점을 입력해주세요.', keyword_already_exists: '이미 등록된 키워드입니다.',
  radar_search_cooldown: '같은 검색 방식의 키워드는 15분 후 다시 검색할 수 있습니다.', keyword_limit_reached: '사용 가능한 키워드는 최대 30개입니다.',
  growth_ai_request_in_progress: '같은 내용의 AI 요청이 처리 중입니다. 잠시 후 다시 확인해주세요.', keyword_not_found: '키워드를 찾지 못했습니다.', invalid_keyword: '키워드는 2~80자로 입력해주세요.',
  public_trend_sources_unavailable: '공식 트렌드 소스에 연결하지 못했습니다. 잠시 후 다시 시도해주세요.', public_trend_not_found: '선택한 공개 트렌드 항목이 만료되었거나 없습니다.',
  public_trends_delete_confirmation_required: '저장 목록을 삭제하기 전에 확인해주세요.', public_trends_delete_failed: '공식 트렌드 저장 목록을 삭제하지 못했습니다.',
  invalid_public_trend_category: '트렌드 분류 필터가 올바르지 않습니다.', invalid_public_trend_source: '트렌드 출처 필터가 올바르지 않습니다.', explicit_draft_confirmation_required: '초안 생성을 다시 확인해주세요.',
  local_ai_model_unavailable: '선택한 Local AI 모델을 찾을 수 없거나 PC Agent가 오프라인입니다. 설정에서 Agent 상태를 확인하세요.', local_ai_disabled: 'Local AI가 꺼져 있습니다. 설정에서 Local AI와 Growth 사용을 켜거나 다른 Provider를 직접 선택하세요.',
  local_ai_queue_full: 'Local AI 작업 대기열이 가득 찼습니다. 진행 중 작업이 끝난 뒤 다시 시도해주세요.',
  daily_ai_limit_exceeded: '오늘 AI 안전 한도에 도달했습니다. 원재료와 초안은 보존되었습니다.', ai_provider_failed: 'AI 제공자 요청이 실패했습니다. 설정·연결 상태를 확인해주세요.',
  ai_generation_failed: 'AI 생성 중 오류가 발생했습니다. 원재료와 초안은 보존되었습니다.',
  trend_item_not_found: '탐색 결과를 찾지 못했습니다.', invalid_trend_state: '탐색 결과 상태 변경 요청이 올바르지 않습니다.',
  trend_delete_confirmation_required: '삭제 확인이 필요합니다.', trend_delete_failed: '검색 결과를 삭제하지 못했습니다. 데이터베이스 상태를 확인하고 다시 시도해주세요.',
  draft_not_editable: '보관 또는 후보 등록된 초안은 수정할 수 없습니다.', draft_already_promoted: '이 초안은 이미 후보 관리에 등록되어 있습니다.',
  published_candidate_not_found: '재활용할 실제 게시 이력을 찾지 못했습니다.'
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
  if (response.status === 204) return null;
  const data = await response.json();
  if (response.status === 202 && data?.pending === true && typeof data.jobId === 'string') {
    const job = await waitForLocalAiCompletion(data.jobId);
    if (job.status !== 'COMPLETED') { const error = new Error(errorLabels[job.errorCode] || job.errorMessage || `Local AI 작업 ${job.status}`); error.data = job; throw error; }
    return api(path, options, retry);
  }
  return data;
}

function setBusy(value, target) {
  state.busy = value; (target || $('#app')).classList.toggle('loading', value);
  document.querySelectorAll('button').forEach(button => {
    if (button.dataset.keepEnabled === 'true') return;
    if (value) { if (!('busyPrev' in button.dataset)) button.dataset.busyPrev = button.disabled ? '1' : '0'; button.disabled = true; }
    else if ('busyPrev' in button.dataset) { button.disabled = button.dataset.busyPrev === '1'; delete button.dataset.busyPrev; }
  });
}
async function withBusy(target, work) { if (state.busy) return; setBusy(true, target); try { return await work(); } finally { setBusy(false, target); } }
function toast(message, type = '') { const target = $('#toast'); target.textContent = message; target.className = `toast ${type}`; target.hidden = false; clearTimeout(toast.timer); toast.timer = setTimeout(() => target.hidden = true, 3600); }
function el(tag, className, text) { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; }
function button(text, action, className = '') { const node = el('button', className, text); node.type = 'button'; node.addEventListener('click', action); return node; }
function confirmButton(text, confirmText, action, className = '') {
  const node = el('button', className, text); node.type = 'button'; let armed = false; let busy = false; let timer = null;
  const reset = () => { armed = false; node.textContent = text; node.classList.remove('armed'); };
  node.addEventListener('click', async () => {
    if (busy) return;
    if (!armed) { armed = true; node.textContent = confirmText; node.classList.add('armed'); timer = setTimeout(reset, 5000); return; }
    clearTimeout(timer); busy = true; node.disabled = true; node.textContent = '처리 중…';
    try { await action(); } catch (error) { toast(error.message || '요청에 실패했어요.', 'danger'); busy = false; node.disabled = false; reset(); }
  });
  return node;
}
function fmt(value, withDate = true) { if (!value) return '기록 없음'; return new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: withDate ? 'short' : undefined, day: withDate ? 'numeric' : undefined, weekday: withDate ? 'short' : undefined, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(value)) + ' KST'; }
function kstify(text) { return String(text ?? '').replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z/g, match => fmt(match)); }
function localInputValue(iso) { const date = new Date(iso || Date.now() + 3600000); const parts = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(date); return parts.replace(' ', 'T'); }
function kstInputToIso(value) { return value ? new Date(`${value}:00+09:00`).toISOString() : ''; }

async function switchTab(tab, updateHash = true) {
  tab = resolveTab(tab); state.tab = tab;
  document.querySelectorAll('.view').forEach(view => view.classList.toggle('active', view.dataset.view === tab));
  document.querySelectorAll('.bottom-nav button').forEach(item => item.classList.toggle('active', item.dataset.tab === tab));
  $('#page-title').textContent = labels[tab]; if (updateHash) history.replaceState(null, '', `#${tab}`);
  try { if (tab === 'today') await loadHome(); if (tab === 'write') await loadWritePage(); if (tab === 'schedule') { ['#schedule-list', '#open-slots', '#history-list'].forEach(selector => { const node = $(selector); if (node && !node.children.length) node.append(el('p', 'muted loading-text', '불러오는 중…')); }); const cal = $('#planning-calendar'); if (cal && !cal.children.length) cal.append(el('p', 'muted loading-text', '불러오는 중…')); await loadSchedule(); await loadHistory(); renderCalendar((await loadPlanning().catch(() => null))?.calendar); } if (tab === 'growth') await loadGrowth(); }
  catch (error) { $('#status-line').textContent = error.message; toast(error.message, 'danger'); }
}

async function setWritePage(name) {
  state.writePage = name;
  document.querySelectorAll('[data-write-page]').forEach(item => item.classList.toggle('active', item.dataset.writePage === name));
  document.querySelectorAll('[data-write-page-body]').forEach(item => item.classList.toggle('active', item.dataset.writePageBody === name));
  await loadWritePage();
}
async function loadWritePage() {
  document.querySelectorAll('[data-write-page]').forEach(item => item.classList.toggle('active', item.dataset.writePage === state.writePage));
  document.querySelectorAll('[data-write-page-body]').forEach(item => item.classList.toggle('active', item.dataset.writePageBody === state.writePage));
  if (state.writePage === 'candidates') await loadCandidates(); else if (state.writePage === 'flowers') await loadFlowers(); else { restoreDraft(); updateInputCounter(); loadPillarOptions(); if (state.writePage === 'inbox') await loadContentHistory(); }
}
async function loadConfig() { const response = await fetch('/api/config'); if (!response.ok) throw new Error(`서버 설정을 불러오지 못했습니다 (${response.status})`); state.config = await response.json(); return state.config; }
async function loadHome() {
  const config = await loadConfig(); const mode = $('#mode-banner');
  const [dashboard, sources] = await Promise.all([api('/api/dashboard'), api('/api/sources')]); state.dashboard = dashboard;
  const stopped = dashboard.operations.emergencyStopped;
  mode.className = `mode-banner ${stopped ? 'live' : ''}`;
  $('#auto-mode-indicator').textContent = stopped ? 'AUTO MODE · 오늘 중지됨' : dashboard.operations.autoModeEnabled ? 'AUTO MODE · ON' : 'AUTO MODE · OFF';
  $('#publish-mode-note').textContent = config.publishMode === 'LIVE' ? '예약 시각에 실제 Threads 게시' : 'DRY_RUN · 실제 Threads 게시 없이 시뮬레이션';
  $('#emergency-stop-button').textContent = stopped ? '자동 게시 다시 켜기' : '오늘 자동 게시 중지';
  const summary = $('#summary'); summary.replaceChildren();
  [['게시 완료', dashboard.today?.published], ['게시 예정', dashboard.today?.scheduled], ['문제', dashboard.today?.issueCount]].forEach(([label, value]) => {
    const isIssue = label === '문제'; const item = el(isIssue ? 'button' : 'div', `summary-item${isIssue && value ? ' clickable danger-border' : ''}`); item.append(el('strong', '', String(value ?? 0)), el('span', '', isIssue && value ? `${label} · 눌러서 보기` : label));
    if (isIssue) { item.type = 'button'; item.addEventListener('click', () => openIssues(dashboard.issues || [])); } summary.append(item);
  });
  renderHomeAlerts(dashboard);
  const next = $('#next-post'); next.replaceChildren();
  if (dashboard.nextPost) {
    next.append(el('strong', '', dashboard.nextPost.title), el('time', '', fmt(dashboard.nextPost.scheduledAtUtc)));
    const actions = el('div', 'card-actions');
    actions.append(button('지금 게시', () => publishNow(dashboard.nextPost), 'approve'), button('건너뛰기', () => candidateAction(dashboard.nextPost.id, 'skip')));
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
  const localAiUsage = usage.byProvider?.LOCAL_AI_AGENT?.total || 0;
  $('#ai-usage-total').textContent = `${usage.total} / ${usage.dailyLimit}`; $('#ai-usage-detail').textContent = `Cloudflare ${cloudflareUsage} · Self-hosted ${selfHostedUsage} · Local AI ${localAiUsage} · 실패 ${usage.failed} · 배치 최대 ${usage.batchLimit}`;
  $('#ai-usage-bar').style.width = `${Math.min(100, usage.total / Math.max(1, usage.dailyLimit) * 100)}%`;
  renderDeadline(dashboard.operations.deadlineAutopilot, dashboard.today);
  await loadTodayPending();
  await loadPlanning().catch(error => { $('#pillar-note').textContent = `주제 균형을 불러오지 못했습니다: ${error.message}`; });
  updateAttention(dashboard.issues || []); renderSources(sources); loadMetrics().catch(() => {}); loadComments().catch(() => {}); updateNotificationBadge(dashboard.operations.unreadNotifications); $('#status-line').textContent = `${stopped ? '오늘 자동 게시 중지' : !dashboard.operations.schedulerHealthy ? '자동 운영 확인 필요' : (dashboard.issues?.length ? `주의 · 문제 ${dashboard.issues.length}건` : '자동 운영 정상')} · ${fmt(new Date().toISOString())} 갱신`;
}
function renderDeadline(info, today) {
  const target = $('#deadline-status'); if (!info) { target.textContent = '서버 업데이트 후 표시됩니다.'; return; }
  $('#deadline-title').textContent = info.enabled ? `${info.restDay ? '주말·공휴일 ' : ''}${info.deadlineKst} 자동 예약` : '자동 예약 꺼짐';
  if (!info.enabled) { target.textContent = '설정에서 켜면 마감 시각까지 글이 없을 때 후보 하나를 자동 예약합니다.'; return; }
  const results = { scheduled: '오늘 글을 자동으로 예약했어요.', already_posted: '오늘은 이미 글이 있어 건너뛰었어요.', no_candidate: '조건에 맞는 후보가 없어 오늘은 건너뛰었어요.', no_slot: '남은 시간대가 없어 건너뛰었어요.', retry: '아직 쓸 글을 못 만들었어요. 21시까지 30분마다 다시 시도해요.', recovery_pending: '자동 예약에 실패해 10분 뒤 한 번 더 시도해요.', publish_failed: 'Threads가 글을 거절했고 복구도 실패했어요. 문제 목록을 확인해주세요.' };
  const hasPost = Number(today?.published || 0) + Number(today?.scheduled || 0) > 0;
  target.textContent = info.todayResult ? (results[info.todayResult] || (info.todayResult.startsWith('approve_failed_') ? `자동 예약과 복구가 모두 실패했어요. 문제 목록을 확인해주세요. (${info.todayResult})` : `오늘 처리 결과: ${info.todayResult}`))
    : hasPost ? '오늘 예약·게시된 글이 있어요. 자동 예약은 동작하지 않습니다.' : `${info.deadlineKst}까지 직접 예약하지 않으면 후보 중 하나를 골라 자동 예약합니다.`;
}
async function loadPlanning() {
  const data = await api('/api/planning'); state.planning = data;
  const target = $('#pillar-balance'); target.replaceChildren();
  data.balance.rows.forEach(row => { const item = el('div', 'pillar-row'); const bar = el('div', 'pillar-bar'); const fill = el('span'); fill.style.width = `${Math.min(100, row.actual)}%`; const mark = el('i'); mark.style.left = `${Math.min(100, row.target)}%`; bar.append(fill, mark);
    item.append(el('strong', '', row.name), bar, el('small', row.gap > 10 ? 'warning-text' : 'muted', `${row.actual}% / 목표 ${row.target}% · ${row.count}개`)); target.append(item); });
  $('#pillar-suggestion').textContent = data.balance.suggestion ? `다음 글: ${data.balance.suggestion}` : '균형 좋음';
  $('#pillar-note').textContent = `최근 ${data.balance.days}일 게시·예약 ${data.balance.sample}개 기준${data.balance.unclassified ? ` · 분류 안 됨 ${data.balance.unclassified}개` : ''}`;
  renderCalendar(data.calendar);
  return data;
}
function renderCalendar(days) {
  const target = $('#planning-calendar'); if (!target || !days) return; target.replaceChildren();
  days.forEach(day => { const cell = el('div', `calendar-day${day.isToday ? ' today' : ''}${day.isPast ? ' past' : ''}${!day.published.length && !day.scheduled.length ? ' empty' : ''}`);
    cell.append(el('strong', '', day.label));
    day.published.forEach(item => cell.append(el('p', `calendar-item published ${item.channel === 'INSTAGRAM' ? 'ch-instagram' : 'ch-threads'}`, `✓ ${item.channel === 'INSTAGRAM' ? '🌸 ' : ''}${item.title}`)));
    day.scheduled.forEach(item => cell.append(el('p', `calendar-item scheduled ${item.channel === 'INSTAGRAM' ? 'ch-instagram' : 'ch-threads'}`, `◷ ${item.channel === 'INSTAGRAM' ? '🌸 ' : ''}${item.title}`)));
    if (!day.published.length && !day.scheduled.length) cell.append(el('p', 'muted', day.isPast ? '게시 없음' : '비어 있음'));
    target.append(cell); });
}
const postStatusLabels = { Draft: '초안', Scheduled: '예약됨', Publishing: '게시 중', Published: '게시됨', DryRun: 'Dry-run 완료', Failed: '실패', Cancelled: '취소됨' };
state.flowerSelected = new Set();
async function loadFlowers() {
  const [settings, media, posts] = await Promise.all([api('/api/flower/settings'), api('/api/flower/media'), api('/api/flower/posts')]);
  state.flowerSettings = settings;
  if (settings.captionSections) { $('#cap-meaning').checked = settings.captionSections.meaning; $('#cap-care').checked = settings.captionSections.care; $('#cap-question').checked = settings.captionSections.question; $('#cap-hashtags').checked = settings.captionSections.hashtags;
    $('#cap-extra').value = settings.captionExtra || ''; $('#ai-notice-enabled').checked = settings.aiNoticeEnabled; $('#ai-notice-text').value = settings.aiNoticeText || ''; }
  $('#flower-ig-state').textContent = !settings.instagramEnabled ? '인스타 자동 게시 꺼짐' : settings.instagramDryRun ? '인스타 Dry-run' : '인스타 실제 게시';
  const grid = $('#flower-media'); grid.replaceChildren();
  if (!media.items.length) grid.append(el('p', 'muted', '올린 꽃 사진이 없어요.'));
  media.items.forEach(item => { const card = el('label', `flower-card ${state.flowerSelected.has(item.id) ? 'selected' : ''}`); const check = document.createElement('input'); check.type = 'checkbox'; check.checked = state.flowerSelected.has(item.id);
    check.addEventListener('change', () => { check.checked ? state.flowerSelected.add(item.id) : state.flowerSelected.delete(item.id); card.classList.toggle('selected', check.checked); });
    const img = document.createElement('img'); img.src = item.url; img.loading = 'lazy'; img.alt = item.flowerName || '꽃 사진';
    const info = [item.vision?.color, item.vision?.mood].filter(Boolean).join(' · ');
    const name = el('strong', '', `${item.flowerName || (item.status === 'AnalyzeFailed' ? '분석 실패' : '분석 대기')}${item.vision?.userCorrected ? ' ✓' : ''}${item.seasonScore === 2 ? ' · 제철' : ''}`);
    const tools = el('div', 'flower-card-tools');
    const stop = handler => async event => { event.preventDefault(); event.stopPropagation(); await handler(); };
    const rename = button('이름 수정', () => {}, 'text-button'); rename.onclick = stop(async () => { const value = prompt('정확한 꽃 이름을 입력하세요. 캡션에 이 이름을 그대로 씁니다.', item.flowerName || ''); if (!value?.trim()) return; try { await api(`/api/flower/media/${item.id}`, { method: 'PUT', body: JSON.stringify({ flowerName: value.trim() }) }); toast('꽃 이름을 고쳤어요. 대기 중인 게시물은 "캡션 다시 만들기"를 눌러주세요.', 'success'); await loadFlowers(); } catch (error) { toast(error.message, 'danger'); } });
    const remove = button('삭제', () => {}, 'text-button danger-text'); remove.onclick = stop(async () => { if (!confirm('이 사진을 삭제할까요? 이미 게시된 인스타 글은 지워지지 않습니다.')) return; try { await api(`/api/flower/media/${item.id}`, { method: 'DELETE' }); state.flowerSelected.delete(item.id); await loadFlowers(); } catch (error) { toast(error.message, 'danger'); } });
    tools.append(rename, remove);
    card.append(check, img, name, el('small', 'muted', `${info}${info ? ' · ' : ''}${({ Unused: '미사용', Scheduled: '예약됨', Published: '게시됨' })[item.usage] || '미사용'}${item.aiMade ? ' · AI 제작' : ''}`), tools); grid.append(card); });
  const list = $('#flower-posts'); list.replaceChildren();
  if (!posts.items.length) list.append(el('p', 'muted', '대기 중인 게시물이 없어요.'));
  posts.items.forEach(post => { const row = el('article', 'compact-item flower-post'); const thumbs = el('div', 'flower-thumbs'); post.imageUrls.slice(0, 4).forEach(url => { const img = document.createElement('img'); img.src = url; img.loading = 'lazy'; thumbs.append(img); });
    const caption = document.createElement('textarea'); caption.rows = 6; caption.value = post.caption; caption.disabled = !['Draft', 'Scheduled', 'Failed'].includes(post.status);
    row.append(thumbs, el('strong', post.status === 'Failed' ? 'danger' : post.status === 'Published' ? 'success' : '', `${postStatusLabels[post.status] || post.status} · ${post.format === 'CAROUSEL' ? `캐러셀 ${post.mediaIds.length}장` : '사진 1장'} · ${fmt(post.scheduledAtUtc)}${post.dryRun ? ' · Dry-run' : ''}`), caption);
    if (post.lastError) row.append(el('p', 'danger', post.lastError));
    if (post.permalink) { const link = el('a', 'link-button', '인스타에서 보기'); link.href = post.permalink; link.target = '_blank'; link.rel = 'noopener'; row.append(link); }
    const actions = el('div', 'card-actions');
    if (['Draft', 'Cancelled', 'DryRun', 'Failed'].includes(post.status)) actions.append(confirmButton('삭제', '한 번 더 누르면 삭제(사진은 남아요)', async () => { await api(`/api/flower/posts/${post.id}`, { method: 'DELETE' }); toast('대기열에서 지웠어요.', 'success'); await loadFlowers(); }, 'danger'));
    if (post.status === 'Scheduled') actions.append(button('시간 변경', () => schedulePrompt({ ...post, channel: 'INSTAGRAM' })));
    if (!caption.disabled) actions.append(button('캡션 다시 만들기', async () => { try { await withBusy($('[data-view="write"]'), () => api(`/api/flower/posts/${post.id}/regenerate`, { method: 'POST', body: '{}' })); toast('캡션을 새로 만들었어요.', 'success'); await loadFlowers(); } catch (error) { toast(error.message, 'danger'); } }));
    if (!caption.disabled) actions.append(button('캡션 저장', async () => { try { await api(`/api/flower/posts/${post.id}`, { method: 'PUT', body: JSON.stringify({ caption: caption.value }) }); toast('캡션을 저장했습니다.', 'success'); } catch (error) { toast(error.message, 'danger'); } }),
      confirmButton('취소', '한 번 더 누르면 취소', async () => { const result = await api(`/api/flower/posts/${post.id}/cancel`, { method: 'POST', body: '{}' }); if (result?.status !== 'Cancelled') throw new Error(`취소되지 않았어요(현재 상태: ${result?.status || '알 수 없음'})`); toast('예약을 취소했어요.', 'success'); await loadFlowers(); }, 'danger'),
      confirmButton('취소 후 삭제', '한 번 더 누르면 삭제', async () => { const result = await api(`/api/flower/posts/${post.id}/cancel`, { method: 'POST', body: '{}' }); if (result?.status !== 'Cancelled') throw new Error(`취소되지 않았어요(현재 상태: ${result?.status || '알 수 없음'})`); await api(`/api/flower/posts/${post.id}`, { method: 'DELETE' }); toast('예약을 취소하고 대기열에서 지웠어요.', 'success'); await loadFlowers(); }, 'danger'),
      button(post.dryRun ? '지금 Dry-run' : '지금 게시', async () => { if (!confirm(post.dryRun ? 'Dry-run으로 지금 처리합니다. 실제 게시되지 않습니다.' : '지금 인스타그램에 실제로 게시합니다. 계속할까요?')) return; try { const result = await api(`/api/flower/posts/${post.id}/publish-now`, { method: 'POST', body: JSON.stringify({ confirm: true }) }); toast(`처리 결과: ${result.outcome}`, result.outcome === 'failed' ? 'danger' : 'success'); await loadFlowers(); } catch (error) { toast(error.message, 'danger'); } }, 'approve'));
    row.append(actions); list.append(row); });
}
async function resizeToJpeg(file, max = 1440) {
  const bitmap = await createImageBitmap(file); const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas'); canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.86));
  const base64 = await new Promise(resolve => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1]); reader.readAsDataURL(blob); });
  return { dataBase64: base64, mime: 'image/jpeg', width: canvas.width, height: canvas.height };
}
async function uploadFlowers() {
  const files = [...$('#flower-files').files]; if (!files.length) return toast('사진을 선택해주세요.', 'danger');
  const status = $('#flower-upload-status'); const ids = [];
  await withBusy($('[data-view="write"]'), async () => {
    for (const [index, file] of files.entries()) {
      status.textContent = `${index + 1}/${files.length} 업로드·AI 분석 중…`;
      try { const result = await api('/api/flower/media', { method: 'POST', body: JSON.stringify({ ...(await resizeToJpeg(file)), note: $('#flower-note').value.trim() }) }); if (result.id) ids.push(result.id); }
      catch (error) { toast(`${file.name}: ${error.message}`, 'danger'); }
    }
    if (ids.length && $('#flower-auto-post').checked) {
      status.textContent = 'AI 캡션 만드는 중…';
      try { const post = await api('/api/flower/posts', { method: 'POST', body: JSON.stringify({ platform: 'INSTAGRAM', mediaIds: ids.slice(0, 10) }) }); toast(`${fmt(post.scheduledAtUtc)} 인스타 게시 예약${post.dryRun ? ' (Dry-run)' : ''}`, 'success'); }
      catch (error) { toast(`게시물 만들기 실패: ${error.message}`, 'danger'); }
    }
  });
  status.textContent = `${ids.length}장 업로드 완료`; $('#flower-files').value = ''; $('#flower-note').value = ''; await loadFlowers();
}
async function makeFlowerPost() {
  const ids = [...state.flowerSelected]; if (!ids.length) return toast('게시할 사진을 선택해주세요.', 'danger');
  await withBusy($('[data-view="write"]'), async () => { try { const post = await api('/api/flower/posts', { method: 'POST', body: JSON.stringify({ platform: 'INSTAGRAM', mediaIds: ids.slice(0, 10) }) }); state.flowerSelected.clear(); toast(`${fmt(post.scheduledAtUtc)} 인스타 게시 예약`, 'success'); } catch (error) { toast(error.message, 'danger'); } });
  await loadFlowers();
}
async function loadCrosspostSettings() { try { const s = await api('/api/crosspost/settings'); $('#xp-enabled').checked = s.enabled; $('#xp-dry-run').checked = s.dryRun; $('#xp-user-id').value = s.userId || ''; $('#xp-delay').value = s.delayMinutes; } catch {} }
async function loadInstagramSettings() { try { const s = await api('/api/flower/settings'); $('#ig-enabled').checked = s.instagramEnabled; $('#ig-dry-run').checked = s.instagramDryRun; $('#ig-user-id').value = s.instagramUserId || ''; $('#ig-daily-max').value = s.instagramDailyMax; $('#ig-slots').value = s.instagramSlots.join(','); $('#ig-check-result').textContent = s.tokenConfigured ? '토큰 등록됨' : 'INSTAGRAM_ACCESS_TOKEN 미등록'; } catch {} }
function pillarsToText(pillars) { return (pillars || []).map(p => `${p.name} | ${p.keywords.join(', ')} | ${p.target}`).join('\n'); }
function textToPillars(value) { return value.split('\n').map(line => line.split('|').map(part => part.trim())).filter(parts => parts[0] && parts[1]).map(([name, keywords, target]) => ({ name, keywords: keywords.split(',').map(word => word.trim()).filter(Boolean), target: Number(target) || 0 })); }
async function loadTodayPending() {
  const target = $('#today-pending'); const data = await api('/api/candidates?view=pending&page=1&pageSize=3'); target.replaceChildren();
  if (!data.items.length) { target.append(el('p', 'muted', '확인할 후보가 없어요.')); return; }
  data.items.forEach(candidate => { const row = el('article', 'compact-item today-candidate'); row.append(el('strong', '', candidate.title), el('p', '', candidate.content));
    const actions = el('div', 'card-actions'); actions.append(button('수정', () => editCandidatePrompt(candidate)), button('거절', () => candidateAction(candidate.id, 'reject'), 'danger'), button('OK · 예약', () => candidateAction(candidate.id, 'approve'), 'approve'));
    row.append(actions); target.append(row); });
  if (data.total > 3) target.append(el('p', 'muted', `외 ${data.total - 3}개`));
}
const SERIES_COLORS = { THREADS: '#8b7cff', IG_FLOWER: '#ff6fae', IG_DEV: '#65dfbf' };
async function loadMetrics() {
  const [followers, posts] = await Promise.all([api('/api/metrics/followers?days=30'), api('/api/metrics/posts')]);
  const chart = $('#follower-chart'); chart.replaceChildren(); const keys = Object.keys(followers.series);
  if (!keys.length) chart.append(el('p', 'muted', '아직 기록된 팔로워 수가 없어요. 매일 23:40(KST)에 수집하고, 권한이 막히면 위 수집 상태에 이유가 표시돼요.'));
  else { const dates = [...new Set(keys.flatMap(key => followers.series[key].map(point => point.date)))].sort(); const values = keys.flatMap(key => followers.series[key].map(point => point.followers).filter(value => value !== null));
    const min = Math.min(...values), max = Math.max(...values), span = Math.max(1, max - min), W = 320, H = 120, pad = 8;
    const x = date => dates.length < 2 ? W / 2 : pad + (dates.indexOf(date) / (dates.length - 1)) * (W - pad * 2); const y = value => H - pad - ((value - min) / span) * (H - pad * 2);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', '팔로워 추이');
    keys.forEach(key => { const points = followers.series[key].filter(point => point.followers !== null); if (!points.length) return;
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'polyline'); path.setAttribute('points', points.map(point => `${x(point.date)},${y(point.followers)}`).join(' ')); path.setAttribute('fill', 'none'); path.setAttribute('stroke', SERIES_COLORS[key] || '#999'); path.setAttribute('stroke-width', '2'); svg.append(path);
      points.forEach(point => { const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle'); dot.setAttribute('cx', x(point.date)); dot.setAttribute('cy', y(point.followers)); dot.setAttribute('r', '2.5'); dot.setAttribute('fill', SERIES_COLORS[key] || '#999'); svg.append(dot); }); });
    chart.append(svg); const legend = el('div', 'chip-list');
    keys.forEach(key => { const last = followers.series[key].filter(point => point.followers !== null).at(-1); const chip = el('span', 'chip', `${followers.labels[key] || key} ${last ? `${last.followers.toLocaleString('ko-KR')}명` : '-'}`); chip.style.borderLeft = `4px solid ${SERIES_COLORS[key] || '#999'}`; legend.append(chip); }); chart.append(legend); }
  const summary = $('#metrics-summary'); summary.replaceChildren();
  if (posts.pillarPerformance?.length) summary.append(el('p', '', `주제별 평균 반응(30일): ${posts.pillarPerformance.map(item => `${item.name} ${item.average}점(${item.posts}편)`).join(' · ')}`));
  if (posts.instagram?.length) summary.append(el('p', 'muted', `인스타 게시물 성과 ${posts.instagram.length}건 기록 · 최근 도달 ${posts.instagram[0].reach ?? '-'} · 좋아요 ${posts.instagram[0].likes ?? '-'}`));
}
function updateAttention(issues) { let chip = $('#attention-chip'); if (!chip) { chip = el('button', 'chip attention-chip'); chip.id = 'attention-chip'; chip.type = 'button'; $('#status-line').after(chip); chip.addEventListener('click', () => openIssues(state.dashboard?.issues || [])); }
  chip.hidden = !issues.length; chip.textContent = `주의 · 문제 ${issues.length}건`; }
function renderSources(sources) { const target = $('#source-list'); target.replaceChildren(); sources.forEach(source => { const item = el('div', 'compact-item');
  const failing = Boolean(source.last_error); let meta = {}; try { meta = JSON.parse(source.meta_json || '{}'); } catch {}
  const stateLabels = { TokenRequired: '토큰 필요', Throttled: '한도 근접 · 주기 낮춤', LimitReached: '무료 한도 도달 · 중단', Partial: '일부 제외 · 나머지 정상', PermissionRequired: '권한 필요' };
  const metaLines = [];
  if (meta.rateLimit) metaLines.push(`rate limit 잔량 ${meta.rateRemaining}/${meta.rateLimit}${meta.rateResetUtc ? ` · 초기화 ${fmt(meta.rateResetUtc)}` : ''}`);
  if (meta.tokenExpiresAtUtc) { const left = Math.ceil((Date.parse(meta.tokenExpiresAtUtc) - Date.now()) / 86400000); metaLines.push(`토큰 만료 ${fmt(meta.tokenExpiresAtUtc)} (D-${left})`); }
  if (meta.monthlyLimit) metaLines.push(`Brave 사용량 오늘 ${meta.dayCount}/${meta.dailyLimit} · 이번 달 ${meta.monthCount}/${meta.monthlyLimit} (남은 ${Math.max(0, meta.monthlyLimit - meta.monthCount)}회)`);
  if (meta.note) metaLines.push(meta.note);
  item.append(el('strong', failing ? 'danger' : (stateLabels[source.state] ? 'warning-text' : ''), `${source.source_type}${failing ? ' · 주의' : (stateLabels[source.state] ? ` · ${stateLabels[source.state]}` : '')}`),
    el('p', '', `${source.execution_mode} · 마지막 시도 ${fmt(source.last_attempt_at_utc)} · 마지막 성공 ${source.last_success_at_utc ? fmt(source.last_success_at_utc) : '없음'} · 최근 성공 수집 ${source.last_item_count || 0}건`));
  metaLines.forEach(line => item.append(el('p', '', line)));
  if (failing) { const note = el('p', 'danger', `오류: ${kstify(source.last_error)} · 연속 ${Math.max(1, source.consecutive_failures || 0)}회 실패${source.last_error_at_utc ? ` · 최근 실패 ${fmt(source.last_error_at_utc)}` : ''}`); item.append(note);
    if (source.last_error_detail) { const more = el('details', 'detail-section'); more.append(el('summary', '', '오류 원문 보기'), el('p', 'detail-content', kstify(source.last_error_detail))); item.append(more); } }
  target.append(item); }); }
function updateNotificationBadge(count) { const badge = $('#notification-badge'); badge.hidden = !count; badge.textContent = count > 99 ? '99+' : String(count || ''); }

async function loadContentHistory() {
  restoreDraft(); const params = new URLSearchParams({ page: 1, pageSize: 50 }); if (state.inboxSource) params.set('source', state.inboxSource);
  const data = await api(`/api/inbox?${params}`); state.inboxItems = data.items; const target = $('#input-history'); target.replaceChildren();
  if (!data.items.length) target.append(el('p', 'muted', '등록된 원재료가 없습니다.'));
  data.items.forEach(input => { const item = el('div', `compact-item inbox-item ${state.inboxSelected.has(input.id) ? 'selected' : ''}`); const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.checked = state.inboxSelected.has(input.id); checkbox.disabled = input.processingStatus === 'Processed'; checkbox.addEventListener('change', () => { checkbox.checked ? state.inboxSelected.add(input.id) : state.inboxSelected.delete(input.id); item.classList.toggle('selected', checkbox.checked); renderInboxSelection(); });
    const body = el('div'); body.append(el('strong', '', input.title)); const meta = el('div', 'inbox-meta'); meta.append(el('span', 'chip', input.sourceType), el('span', 'chip', input.contentType), el('span', 'chip', ko(input.processingStatus)), el('span', 'chip', `후보 ${input.candidateCount || 0}`)); body.append(meta, el('p', '', input.preview), el('p', 'inbox-tags', (input.tags || []).map(tag => `#${tag}`).join(' ') || `ID ${input.id}`)); item.append(checkbox, body); target.append(item); }); renderInboxSelection();
}
function renderInboxSelection() { $('#inbox-selection-count').textContent = `${state.inboxSelected.size}개 선택`; }
function saveDraft() { const draft = { title: $('#input-title').value, content: $('#input-content').value, source: $('#input-source').value, type: $('#input-type').value, instruction: $('#input-instruction').value }; localStorage.setItem('socialai-draft', JSON.stringify(draft)); $('#draft-state').textContent = `임시 저장 ${new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}`; }
function restoreDraft() { if (restoreDraft.done) return; restoreDraft.done = true; try { const draft = JSON.parse(localStorage.getItem('socialai-draft') || 'null'); if (!draft || $('#input-content').value) return; $('#input-title').value = draft.title || ''; $('#input-content').value = draft.content || ''; $('#input-source').value = draft.source || 'Manual'; $('#input-type').value = draft.type || '개발 학습'; $('#input-instruction').value = draft.instruction || ''; } catch {} }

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
  if (state.busy) return; const payloads = await buildContentPayloads();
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
  if (state.busy) return; const payloads = await buildContentPayloads();
  if (payloads.every(item => !item.content.trim())) return toast('원문을 입력하거나 Markdown 파일을 선택해주세요.', 'danger');
  setBusy(true, $('[data-view="content"]'));
  let created = 0; let duplicates = 0; let needsReview = 0; const failures = [];
  try {
    for (const payload of payloads) {
      try {
        const input = await api('/api/content-inputs', { method: 'POST', body: JSON.stringify(payload) });
        if (input.duplicate) duplicates++;
        if (!input.id) throw new Error('원재료 ID를 받지 못했습니다.');
        const result = await api(`/api/inbox/${encodeURIComponent(input.id)}/direct-candidate`, { method: 'POST', body: JSON.stringify({ pillar: $('#input-pillar').value || undefined }) });
        created++;
        if (result.candidate?.needsReview) needsReview++;
        const when = $('#input-scheduled').value;
        if (when && payloads.length === 1 && result.candidate?.id) {
          if (result.candidate.needsReview) toast('확인 필요 글이라 예약하지 않았어요. 수정 후 승인해주세요.', 'danger');
          else await api(`/api/candidates/${result.candidate.id}/approve`, { method: 'POST', body: JSON.stringify({ scheduledAtUtc: kstInputToIso(when) }) });
        }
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
async function ignoreInbox() { return withBusy($('[data-view="write"]'), ignoreInboxNow); }
async function ignoreInboxNow() { const ids = [...state.inboxSelected]; if (!ids.length) return toast('검토 대상에서 제외할 원재료를 선택해주세요.', 'danger'); try { for (const id of ids) await api(`/api/inbox/${id}/ignore`, { method: 'POST', body: '{}' }); state.inboxSelected.clear(); toast('검토 대상에서 제외했습니다. 원재료는 삭제되지 않았습니다.', 'success'); await loadContentHistory(); } catch (error) { toast(error.message, 'danger'); } }

async function directCandidateInbox() { return withBusy($('[data-view="write"]'), directCandidateInboxNow); }
async function directCandidateInboxNow() {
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
  return withBusy($('[data-view="write"]'), () => deleteInboxNow(ids));
}
async function deleteInboxNow(ids) {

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

function clearInputForm() { $('#input-scheduled').value = ''; $('#input-pillar').value = ''; $('#input-title').value = ''; $('#input-content').value = ''; $('#input-instruction').value = ''; $('#markdown-files').value = ''; $('#upload-preview').hidden = true; $('#upload-preview').replaceChildren(); state.files = []; localStorage.removeItem('socialai-draft'); }

async function loadCandidates() {
  const params = new URLSearchParams({ view: state.candidateView, page: state.candidatePage, pageSize: 20 }); if ($('#candidate-search').value.trim()) params.set('q', $('#candidate-search').value.trim()); if ($('#candidate-date').value) params.set('date', $('#candidate-date').value);
  const data = await api(`/api/candidates?${params}`); state.candidates = data.items; state.candidateCounts = data.counts; $('#write-pending-count').textContent = data.counts?.pending ? String(data.counts.pending) : ''; renderCandidateFilters(); renderCandidates(); renderPagination($('#candidate-pagination'), data.page, data.totalPages, page => { state.candidatePage = page; loadCandidates(); }); $('#candidate-total').textContent = `총 ${data.total}개`; $('#status-line').textContent = `${filterLabels[state.candidateView]} · ${data.total}개`;
}
function renderCandidateFilters() { const target = $('#candidate-filters'); target.replaceChildren(); Object.entries(filterLabels).forEach(([key, label]) => { const item = button('', async () => { state.candidateView = key; state.candidatePage = 1; state.selected.clear(); localStorage.setItem('socialai-candidate-filter', key); await loadCandidates(); }); item.classList.toggle('active', key === state.candidateView); item.append(document.createTextNode(label), el('em', '', String(state.candidateCounts[key] || 0))); target.append(item); }); }
function renderCandidates() { const target = $('#candidate-list'); target.replaceChildren(); $('#candidate-empty').hidden = state.candidates.length > 0;
  state.candidates.forEach(candidate => { const card = el('article', `candidate-card ${state.selected.has(candidate.id) ? 'selected' : ''}`); const header = document.createElement('header'); const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.className = 'checkbox'; checkbox.checked = state.selected.has(candidate.id); checkbox.disabled = candidate.status === 'Published'; checkbox.addEventListener('change', () => { checkbox.checked ? state.selected.add(candidate.id) : state.selected.delete(candidate.id); renderCandidates(); updateSelection(); });
    const meta = el('div', 'candidate-meta'); meta.append(el('span', `chip ${candidate.risk.toLowerCase()}`, ko(candidate.risk)), el('span', 'chip', ko(candidate.status)), el('span', 'chip', candidate.sourceType)); header.append(meta, checkbox);
    const quality = `품질 ${candidate.contentScore ?? 0} · ${[...candidate.content].length}자${candidate.duplicateCheckPassed === false ? ' · 비슷한 글 있음' : ''}${candidate.needsReview ? ' · 확인 필요(품질·길이)' : ''}`;
    card.append(header, el('h3', '', candidate.title), el('p', 'candidate-preview', candidate.content), el('p', 'tiny-status', quality), el('p', 'candidate-time', candidate.status === 'Approved' ? `예약 ${fmt(candidate.scheduledAtUtc)}` : `${candidate.contentType} · ${fmt(candidate.createdAtUtc)}`));
    const actions = el('div', 'card-actions'); actions.append(button('상세', () => openCandidate(candidate.id)));
    if (candidate.status === 'Pending') actions.append(button('NO', () => candidateAction(candidate.id, 'reject'), 'danger'), button('OK · 예약', () => candidateAction(candidate.id, 'approve'), 'approve'));
    if (candidate.status === 'Failed') actions.append(button('수정 후 재시도', () => openCandidate(candidate.id)), button('재시도 예약', () => candidateAction(candidate.id, 'approve'), 'approve'));
    if (candidate.status === 'Approved') actions.append(button('승인 취소', () => candidateAction(candidate.id, 'cancel-approval')));
    if (candidate.deletedAtUtc) actions.append(button('복원', () => candidateAction(candidate.id, 'restore'), 'approve'));
    card.append(actions); card.addEventListener('click', event => { if (event.target.closest('button,input,a,label')) return; openCandidate(candidate.id); }); target.append(card); }); updateSelection(); }
function updateSelection() { $('#selection-count').textContent = state.selected.size; $('#selection-bar').hidden = state.selected.size < 1; $('#merge-button').disabled = state.selected.size < 2 || state.selected.size > 6; $('#select-all').checked = state.candidates.length > 0 && state.candidates.every(item => state.selected.has(item.id)); }
function renderPagination(target, page, totalPages, change) { target.replaceChildren(); if (totalPages <= 1) return; const previous = button('이전', () => change(page - 1)); previous.disabled = page <= 1; const next = button('다음', () => change(page + 1)); next.disabled = page >= totalPages; target.append(previous, el('span', 'muted', `${page} / ${totalPages}`), next); }
async function candidateAction(id, action, body = {}) { if (candidateAction.running) return; candidateAction.running = true; try { const result = await api(`/api/candidates/${id}/${action}`, { method: 'POST', body: JSON.stringify(body) }); state.selected.delete(id); toast(action === 'approve' ? `${fmt(result.scheduledAtUtc)}에 자동 예약했습니다.` : action === 'skip' ? '이번 게시를 건너뛰었습니다.' : '처리했습니다.', 'success'); if ($('#candidate-dialog').open) $('#candidate-dialog').close(); await switchTab(state.tab, false); } catch (error) { toast(error.message, 'danger'); } finally { candidateAction.running = false; } }

async function openCandidate(id) { try { const detail = await api(`/api/candidates/${id}`); renderCandidateDetail(detail); $('#candidate-dialog').showModal(); } catch (error) { toast(error.message, 'danger'); } }
function renderCandidateDetail(detail) { const candidate = detail.candidate; $('#candidate-dialog-title').textContent = candidate.title; const target = $('#candidate-detail'); target.replaceChildren();
  const final = el('section', 'detail-section'); final.append(el('h3', '', 'Threads 미리보기'), el('p', 'detail-content', candidate.content), el('p', 'tiny-status', `${[...candidate.content].length}/${state.config?.threadsTextLimit || 800}자 · ${candidate.promptVersion ? `Prompt v${candidate.promptVersion}` : '직접 작성'} · ${candidate.risk}${candidate.content.length > (state.config?.threadsMainTextLimit || 500) ? ' · 나머지는 Threads 텍스트 첨부로 게시' : ''}`));
  const meta = el('section', 'detail-section'); meta.append(el('h3', '', '상태'), el('p', '', `${ko(candidate.status)} · ${ko(candidate.publicationState)} · ${ko(candidate.risk)}`), el('p', 'muted', `${candidate.sourceType} · ${candidate.contentType} · 예약 ${fmt(candidate.scheduledAtUtc)}`));
  const raw = el('details', 'detail-section'); const summary = el('summary', '', '원문 보기'); raw.append(summary, el('p', 'detail-content', candidate.rawContent || '연결된 원재료가 없습니다.'));
  const history = el('section', 'detail-section'); history.append(el('h3', '', '수정·작업 이력'), el('p', 'muted', detail.events.length ? detail.events.map(event => `${fmt(event.created_at_utc)} ${event.action}${event.action === 'APPROVE_FAILED' && event.details ? ` ${event.details}` : ''}`).join('\n') : '기록 없음'));
  const QUALITY = { markdown: '마크다운 문법', internal_doc_title: '내부 문서 같은 제목', foreign_characters: '한자·외국어 문자 혼입', too_short: '너무 짧음', weekday_mismatch: '요일이 예약일과 다름' };
  const created = (detail.events || []).find(event => event.action === 'CREATED'); let qIssues = []; let dupTitle = false; try { const d = JSON.parse(created?.details || '{}'); qIssues = d.qualityIssues || []; dupTitle = Boolean(d.duplicateTitle); } catch {}
  if (qIssues.length || dupTitle) meta.append(el('p', 'danger', `확인 필요 사유: ${[...qIssues.map(item => QUALITY[item] || item), ...(dupTitle ? ['최근 30일 내 같은 제목'] : [])].join(' · ')} · 수정 후 저장하면 자동 게시 대상으로 돌아갑니다.`));
  const perfSection = el('section', 'detail-section'); perfSection.append(el('h3', '', '성과 · 원문'));
  if (detail.performance) perfSection.append(el('p', '', `조회 ${detail.performance.views ?? '-'} · 좋아요 ${detail.performance.likes ?? '-'} · 댓글 ${detail.performance.replies ?? '-'} · 리포스트 ${detail.performance.reposts ?? '-'} · 인용 ${detail.performance.quotes ?? '-'} (${fmt(detail.performance.fetched_at_utc)} 수집)`)); else perfSection.append(el('p', 'muted', candidate.status === 'Published' ? '아직 수집된 성과가 없어요.' : '게시 후 성과가 기록돼요.'));
  if (detail.permalink) { const link = el('a', 'link-button', 'Threads에서 원문 보기'); link.href = detail.permalink; link.target = '_blank'; link.rel = 'noopener'; perfSection.append(link); }
  const attemptsSection = el('section', 'detail-section'); attemptsSection.append(el('h3', '', '게시 시도 이력'));
  const attempts = detail.attempts || [];
  if (!attempts.length) attemptsSection.append(el('p', 'muted', '기록 없음'));
  attempts.forEach(item => attemptsSection.append(el('p', item.state === 'Succeeded' ? 'success' : ['Failed', 'Uncertain'].includes(item.state) ? 'danger' : 'muted', `${fmt(item.started_at_utc)} · ${ko(item.state)}${item.http_status ? ` · HTTP ${item.http_status}` : ''}${item.error_category ? ` · ${item.error_category}: ${kstify(item.error_message || '')}` : ''}${item.external_post_id ? ` · 게시 ID ${item.external_post_id}` : ''}`)));
  const actions = el('div', 'detail-actions');
  if (candidate.status === 'Pending') actions.append(button('수정', () => editCandidatePrompt(candidate)), button('거절', () => candidateAction(candidate.id, 'reject'), 'danger'), button('승인·자동 예약', () => candidateAction(candidate.id, 'approve'), 'primary'));
  if (candidate.status === 'Failed') actions.append(button('수정 후 재시도', () => editCandidatePrompt(candidate)), button('재시도 예약', () => candidateAction(candidate.id, 'approve'), 'primary'));
  if (candidate.status === 'Approved') actions.append(button('시간 변경', () => schedulePrompt(candidate)), button('건너뛰기', () => candidateAction(candidate.id, 'skip')), button('지금 게시', () => publishNow(candidate), 'primary'));
  if (!candidate.deletedAtUtc && candidate.status !== 'Published' && candidate.publicationState !== 'Publishing') actions.append(button('삭제', () => confirm('휴지통으로 이동할까요?') && candidateAction(candidate.id, 'delete'), 'danger'));
  if (candidate.deletedAtUtc) actions.append(button('복원', () => candidateAction(candidate.id, 'restore'), 'primary'));
  target.append(final, meta, raw, perfSection, attemptsSection, history, actions);
}
const AI_CLICHES = [[/여러분/, '여러분'], [/해\s?보세요/, '~해보세요'], [/알아보겠습니다|알아볼까요|살펴보겠습니다/, '알아보겠습니다'], [/결론적으로|요약하자면|정리하자면/, '결론적으로'], [/중요합니다|매우 중요/, '중요합니다'], [/도움이 되(셨|었)?길/, '도움이 되길'], [/게임\s?체인저|혁신적인|획기적인/, '과장 표현'], [/어떻게 생각하시나요\?/, '억지 질문']];
function updateInputCounter() { const length = [...$('#input-content').value].length; const limit = state.config?.threadsTextLimit || 800; const counter = $('#input-counter');
  counter.textContent = `${length}자 · Threads 한도 ${limit}자${length > limit ? ` · ${length - limit}자 초과 (확인 필요로 등록돼요)` : ''}`; counter.classList.toggle('danger', length > limit); }
async function loadPillarOptions() { try { const data = state.planning || await api('/api/planning'); state.planning = data; const select = $('#input-pillar'); if (select.options.length > 1) return;
  (data.pillars || []).forEach(pillar => select.append(new Option(`${pillar.name} (목표 ${pillar.target}%)`, pillar.name))); } catch {} }
function updateEditMeta() { const value = $('#edit-content').value; $('#edit-counter').textContent = `${[...value].length}/${state.config?.threadsTextLimit || 800}자`; const found = AI_CLICHES.filter(([pattern]) => pattern.test(value)).map(([, label]) => label); $('#edit-cliches').hidden = !found.length; $('#edit-cliches').textContent = found.length ? `AI 같은 표현: ${found.join(', ')}` : ''; }
function editCandidatePrompt(candidate) { state.editing = candidate; $('#edit-dialog-title').textContent = candidate.title || '글 수정'; $('#edit-content').value = candidate.content; updateEditMeta(); $('#edit-dialog').showModal(); }
async function saveEditDialog() { const candidate = state.editing; if (!candidate) return; try { await api(`/api/candidates/${candidate.id}`, { method: 'PUT', body: JSON.stringify({ title: candidate.title, content: $('#edit-content').value }) }); $('#edit-dialog').close(); if ($('#candidate-dialog').open) $('#candidate-dialog').close(); toast('수정 내용을 저장했습니다.', 'success'); await switchTab(state.tab, false); } catch (error) { toast(error.message, 'danger'); } }
function schedulePrompt(candidate) { state.rescheduling = candidate; $('#schedule-input').min = localInputValue(new Date(Date.now() + 5 * 60000).toISOString()); $('#schedule-input').value = localInputValue(candidate.scheduledAtUtc); $('#schedule-dialog').showModal(); }
async function saveScheduleDialog() { const candidate = state.rescheduling; const value = $('#schedule-input').value; if (!candidate || !value) return; $('#schedule-dialog').close();
  if (candidate.channel === 'INSTAGRAM' || candidate.platform === 'INSTAGRAM') { try { await api(`/api/flower/posts/${candidate.id}`, { method: 'PUT', body: JSON.stringify({ scheduledAtUtc: kstInputToIso(value) }) }); toast('꽃 게시 시간을 바꿨어요.', 'success'); await switchTab(state.tab, false); } catch (error) { toast(error.message, 'danger'); } return; }
  await candidateAction(candidate.id, 'schedule', { scheduledAtUtc: kstInputToIso(value) }); }
async function publishNow(candidate) { const mode = state.config?.publishMode || 'DRY_RUN'; const message = mode === 'LIVE' ? `"${candidate.title}"을 지금 실제 Threads에 게시합니다. 계속할까요?` : `DRY_RUN 시뮬레이션만 실행합니다. 실제 Threads에는 게시되지 않습니다. 계속할까요?`; if (!confirm(message)) return; await candidateAction(candidate.id, 'publish-now', { confirm: true }); }
async function toggleEmergencyStop() { const stopped = state.dashboard?.operations?.emergencyStopped; try { await api(`/api/automation/${stopped ? 'resume' : 'stop'}`, { method: 'POST', body: '{}' }); toast(stopped ? '오늘 자동 게시를 다시 켰습니다.' : '오늘 자동 게시를 중지했습니다.', 'success'); await loadHome(); } catch (error) { toast(error.message, 'danger'); } }

async function openMerge() { if ($('#merge-dialog').open) return; state.mergeIds = [...state.selected]; renderMergeSources(); $('#merge-dialog').showModal(); await regenerateMerge(); }
function renderMergeSources() { const target = $('#merge-sources'); target.replaceChildren(); state.mergeIds.forEach((id, index) => { const candidate = state.candidates.find(item => item.id === id); const item = el('div', 'sortable-item'); item.append(button('↑', () => moveMerge(index, -1)), button('↓', () => moveMerge(index, 1)), el('span', '', candidate?.title || id), button('×', () => { state.mergeIds.splice(index, 1); renderMergeSources(); })); target.append(item); }); }
function moveMerge(index, direction) { const next = index + direction; if (next < 0 || next >= state.mergeIds.length) return; [state.mergeIds[index], state.mergeIds[next]] = [state.mergeIds[next], state.mergeIds[index]]; renderMergeSources(); }
async function regenerateMerge() { if (state.mergeIds.length < 2) return toast('두 개 이상 선택해주세요.', 'danger'); setBusy(true, $('#merge-dialog')); try { const result = await api('/api/candidates/merge-preview', { method: 'POST', body: JSON.stringify({ candidateIds: state.mergeIds, style: 'natural' }) }); state.mergePreview = result.candidate; $('#merge-content').value = result.candidate.content; $('#merge-warning').hidden = !result.warning; $('#merge-warning').textContent = result.warning || ''; } catch (error) { toast(error.message, 'danger'); } finally { setBusy(false, $('#merge-dialog')); } }
async function saveMerge() { if (!state.mergePreview) return; state.mergePreview.content = $('#merge-content').value; try { await api('/api/candidates/merge', { method: 'POST', body: JSON.stringify({ candidate: state.mergePreview, sourceDisposition: $('#merge-disposition').value }) }); state.selected.clear(); $('#merge-dialog').close(); toast('합친 글을 새 Pending 후보로 저장했습니다.', 'success'); await loadCandidates(); } catch (error) { toast(error.message, 'danger'); } }
async function bulkAction(action) { if (!state.selected.size || state.busy) return; if (!confirm(`${state.selected.size}개 후보를 ${action === 'delete' ? '삭제' : '거절'}할까요?`)) return; try { const result = await api('/api/candidates/bulk', { method: 'POST', body: JSON.stringify({ ids: [...state.selected], action }) }); const failures = (result.results || []).filter(item => !item.ok); state.selected = new Set(failures.map(item => item.id)); const notice = $('#bulk-result'); notice.hidden = failures.length === 0; notice.textContent = failures.length ? `실패 원인: ${failures.map(item => `${state.candidates.find(candidate => candidate.id === item.id)?.title || item.id} — ${errorLabels[item.reason] || item.reason || `HTTP ${item.status}`}`).join(' · ')}` : ''; toast(`${result.succeeded}개 처리, ${result.failed}개 실패${failures.length ? ' · 아래에 실패 이유를 표시했습니다.' : ''}`, failures.length ? 'danger' : 'success'); await loadCandidates(); } catch (error) { toast(error.message, 'danger'); } }

const CHANNEL = { THREADS: { label: 'Threads', css: 'ch-threads' }, INSTAGRAM: { label: '꽃·인스타', css: 'ch-instagram' } };
function dayKey(iso) { return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso)); }
async function reorderChannel(channel, orderedIds) {
  try { await api(channel === 'INSTAGRAM' ? '/api/flower/posts/reorder' : '/api/schedule/reorder', { method: 'POST', body: JSON.stringify({ ids: orderedIds }) }); toast('예약 순서를 바꿨어요. 시각은 그대로, 글만 서로 바뀝니다.', 'success'); await loadSchedule(); }
  catch (error) { toast(error.message, 'danger'); await loadSchedule(); }
}
function attachReorder(row, channel, list, index) {
  const ids = list.map(item => item.id); row.draggable = true; row.dataset.id = list[index].id;
  const swap = direction => { const next = index + direction; if (next < 0 || next >= ids.length) return; const order = [...ids]; [order[index], order[next]] = [order[next], order[index]]; reorderChannel(channel, order); };
  row.addEventListener('dragstart', event => { event.dataTransfer.setData('text/plain', JSON.stringify({ channel, id: list[index].id })); row.classList.add('dragging'); });
  row.addEventListener('dragend', () => row.classList.remove('dragging'));
  row.addEventListener('dragover', event => { event.preventDefault(); row.classList.add('drop-target'); });
  row.addEventListener('dragleave', () => row.classList.remove('drop-target'));
  row.addEventListener('drop', event => { event.preventDefault(); row.classList.remove('drop-target'); let data; try { data = JSON.parse(event.dataTransfer.getData('text/plain')); } catch { return; }
    if (data.channel !== channel) return toast('같은 채널 안에서만 순서를 바꿀 수 있어요.', 'danger');
    const from = ids.indexOf(data.id); if (from < 0 || from === index) return; const order = [...ids]; order.splice(from, 1); order.splice(index, 0, data.id); reorderChannel(channel, order); });
  return [button('▲', () => swap(-1), 'text-button'), button('▼', () => swap(1), 'text-button')];
}
async function loadSchedule() {
  const target = $('#schedule-list'); const slotsTarget = $('#open-slots');
  const data = await api('/api/schedule');
  target.replaceChildren(); slotsTarget.replaceChildren();
  const threads = data.items.map(item => ({ ...item, channel: 'THREADS' }));
  const flowers = (data.flowerItems || []).map(item => ({ ...item, channel: 'INSTAGRAM' }));
  const all = [...threads, ...flowers].sort((left, right) => left.scheduledAtUtc.localeCompare(right.scheduledAtUtc));
  $('#schedule-range').textContent = `오늘부터 ${data.rangeDays}일 · 한국시간`;
  if (!all.length) target.append(el('p', 'muted', '예약된 게시글이 없습니다.'));
  all.forEach(item => { const list = item.channel === 'INSTAGRAM' ? flowers : threads; const index = list.findIndex(entry => entry.id === item.id);
    const meta = CHANNEL[item.channel]; const row = el('div', `timeline-item ${meta.css}`);
    const head = el('div', 'timeline-head'); head.append(el('span', `chip channel-chip ${meta.css}`, meta.label), el('time', '', fmt(item.scheduledAtUtc) + (item.channel === 'INSTAGRAM' && item.dryRun ? ' · Dry-run' : '')));
    row.append(head, el('strong', '', item.title)); if (item.imageUrl) { const img = document.createElement('img'); img.src = item.imageUrl; img.className = 'timeline-thumb'; img.loading = 'lazy'; img.alt = ''; row.append(img); }
    const actions = el('div', 'card-actions'); const [up, down] = list.length > 1 ? attachReorder(row, item.channel, list, index) : [];
    actions.append(button('시간 변경', () => schedulePrompt(item)));
    if (up) actions.append(up, down);
    actions.append(item.channel === 'INSTAGRAM' ? confirmButton('예약 취소', '한 번 더 누르면 취소', async () => { const result = await api(`/api/flower/posts/${item.id}/cancel`, { method: 'POST', body: '{}' }); if (result?.status !== 'Cancelled') throw new Error('취소되지 않았어요.'); await loadSchedule(); }, 'danger') : button('예약 취소', () => candidateAction(item.id, 'cancel-schedule')));
    row.append(actions); target.append(row); });
  // 빈 슬롯: 날짜별로 묶고, 캘린더와 같은 7일 범위를 모두 보여준다.
  const byDay = new Map();
  [...data.emptyDefaultSlots.map(value => ({ value, channel: 'THREADS' })), ...(data.emptyFlowerSlots || []).map(value => ({ value, channel: 'INSTAGRAM' }))].sort((left, right) => left.value.localeCompare(right.value))
    .forEach(slot => { const key = dayKey(slot.value); if (!byDay.has(key)) byDay.set(key, []); byDay.get(key).push(slot); });
  if (!byDay.size) slotsTarget.append(el('p', 'muted', '비어 있는 슬롯이 없어요.'));
  byDay.forEach((list, key) => { const dayRow = el('div', 'slot-day'); dayRow.append(el('strong', '', fmt(list[0].value).split(' ').slice(0, 3).join(' ')));
    list.forEach(slot => dayRow.append(el('span', `chip channel-chip ${CHANNEL[slot.channel].css}`, `${new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(slot.value))} ${CHANNEL[slot.channel].label}`)));
    slotsTarget.append(dayRow); });
  $('#status-line').textContent = `예약 ${all.length}개 (Threads ${threads.length} · 꽃 ${flowers.length})`;
}
async function loadHistory(page = 1) { const data = await api(`/api/publish-history?page=${page}&pageSize=20`); const target = $('#history-list'); target.replaceChildren(); if (!data.items.length) target.append(el('p', 'muted', '아직 게시 시도 기록이 없습니다.'));
  data.items.forEach(item => { const row = el('div', 'compact-item'); const title = el('strong', item.state === 'Succeeded' ? 'success' : item.state === 'Failed' || item.state === 'Uncertain' ? 'danger' : '', `${ko(item.state)} · ${item.candidate_title || '삭제된 후보'}`); row.append(title, el('p', '', `${item.mode} · ${fmt(item.started_at_utc)}${item.error_category ? ` · ${item.error_category}: ${item.error_message}` : ''}${item.external_post_id ? ` · 게시 ID ${item.external_post_id}` : ''}`)); if (item.state === 'Failed' && item.candidate_id && item.candidate_status && item.candidate_status !== 'Published') { const actions = el('div', 'card-actions'); actions.append(button('재시도 예약', () => candidateAction(item.candidate_id, 'approve')), button('수정 후 재시도', () => openCandidate(item.candidate_id)), button('삭제', () => candidateAction(item.candidate_id, 'delete'), 'danger')); row.append(actions); } target.append(row); }); renderPagination($('#history-pagination'), data.page, data.totalPages, loadHistory); $('#status-line').textContent = `예약 ${$('#schedule-list').querySelectorAll('.timeline-item').length}개 · 게시 시도 ${data.total}건`;
}
function openIssues(issues) {
  const target = $('#issues-list'); target.replaceChildren();
  if (!issues.length) target.append(el('p', 'muted', '오늘 기록된 문제가 없습니다. 이미 해결됐거나 다음 수집에서 정상화됐을 수 있어요.'));
  issues.forEach(issue => { const row = el('article', 'compact-item'); row.append(el('strong', '', kstify(issue.title)), el('p', 'detail-content', `원인: ${kstify(issue.cause)}`), el('p', '', `조치: ${kstify(issue.action)}`));
    if (issue.at) row.append(el('p', 'tiny-status', fmt(issue.at)));
    if (issue.link) { const link = el('a', 'link-button', issue.reconnect ? '재연결(토큰 발급) 열기' : '이동'); link.href = issue.link; if (/^https?:/.test(issue.link)) { link.target = '_blank'; link.rel = 'noopener'; } else link.addEventListener('click', () => $('#issues-dialog').close()); row.append(link); }
    target.append(row); });
  $('#issues-dialog').showModal();
}
function renderHomeAlerts(dashboard) {
  const box = $('#home-alerts'); box.replaceChildren(); const alerts = [];
  const reconnect = (dashboard.issues || []).find(issue => issue.reconnect);
  if (reconnect) { const card = el('div', 'warning'); card.append(el('strong', '', `${reconnect.title} — 재연결 필요`), el('p', '', reconnect.action)); const more = button('자세히', () => openIssues(dashboard.issues || []), 'text-button'); card.append(more); alerts.push(card); }
  if (dashboard.pipeline?.empty) { const card = el('div', 'warning'); card.append(el('strong', '', '후보 없음 · 확인 필요/승인/예약이 모두 0개'),
      el('p', '', dashboard.pipeline.emptySinceUtc ? `${fmt(dashboard.pipeline.emptySinceUtc)}부터 비어 있어요. 30분이 지나면 로컬 AI로(꺼져 있으면 Cloudflare) 후보를 만들어 확인 필요에 올립니다.` : '곧 자동 후보 생성을 시도합니다. 직접 글을 쓰거나 Inbox 소재를 선택해도 됩니다.'));
    card.append(button('새 글 쓰기', () => { location.hash = '#write'; }, 'text-button')); alerts.push(card); }
  const queue = dashboard.flowerQueue;
  if (queue?.enabled && queue.daysCovered < 3) { const card = el('div', 'warning'); card.append(el('strong', '', '🌸 꽃 게시 대기열이 곧 비어요'),
      el('p', '', `${queue.lastAtUtc ? `${fmt(queue.lastAtUtc)}까지만 예약돼 있어요 (약 ${queue.daysCovered.toFixed(1)}일 치)` : '예약된 게시물이 없어요'} · 미사용 사진 ${queue.unusedPhotos}장`)); alerts.push(card); }
  const stranded = dashboard.strandedFlowers;
  if (stranded?.count) { const card = el('div', 'notice flower-alert'); card.append(el('strong', '', `🌸 꽃 사진 미사용 ${stranded.count}장 (아직 게시물에 연결 안 됨)`),
      el('p', '', `이번 달 제철: ${(stranded.seasonalFlowers || []).slice(0, 5).join(' · ')} — 제철 꽃 사진을 앞에 두고 1장을 미리 골라뒀어요.`));
    const grid = el('div', 'flower-alert-grid'); const picked = new Set(stranded.items.slice(0, 1).map(item => item.id));
    stranded.items.forEach(item => { const cell = el('label', `flower-card ${picked.has(item.id) ? 'selected' : ''}`); const check = document.createElement('input'); check.type = 'checkbox'; check.checked = picked.has(item.id);
      check.addEventListener('change', () => { check.checked ? picked.add(item.id) : picked.delete(item.id); cell.classList.toggle('selected', check.checked); });
      const img = document.createElement('img'); img.src = item.url; img.loading = 'lazy'; img.alt = item.flowerName || '꽃 사진'; cell.append(check, img, el('strong', '', item.flowerName || '이름 미확인')); grid.append(cell); });
    const go = button('선택한 사진으로 게시물 만들기', async () => { const ids = [...picked]; if (!ids.length) return toast('게시할 사진을 선택해주세요.', 'danger');
      try { const post = await api('/api/flower/posts', { method: 'POST', body: JSON.stringify({ platform: 'INSTAGRAM', mediaIds: ids.slice(0, 10) }) }); toast(`${fmt(post.scheduledAtUtc)} 인스타 게시 예약`, 'success'); await loadHome(); } catch (error) { toast(error.message, 'danger'); } }, 'primary wide');
    card.append(grid, go); alerts.push(card); }
  box.hidden = alerts.length === 0; box.append(...alerts);
}
const notificationState = { filter: 'all' };
async function openNotifications() {
  if ($('#notifications-dialog').open) return;
  try { state.notifications = await api('/api/notifications'); renderNotifications(); $('#notifications-dialog').showModal(); } catch (error) { toast(error.message, 'danger'); }
}
function renderNotifications() {
  const target = $('#notification-list'); target.replaceChildren(); const items = state.notifications || [];
  const severityRank = { error: 0, warning: 1 };
  const bar = el('div', 'filter-scroll');
  [['all', '전체'], ['unread', '안 읽음'], ['error', '오류']].forEach(([key, label]) => { const chip = button(label, () => { notificationState.filter = key; renderNotifications(); }); chip.classList.toggle('active', notificationState.filter === key); bar.append(chip); });
  const readAll = button('모두 읽음', async () => { try { const result = await api('/api/notifications/read-all', { method: 'POST', body: '{}' }); items.forEach(item => { item.read_at_utc ||= 'read'; }); updateNotificationBadge(result.unread); renderNotifications(); } catch (error) { toast(error.message, 'danger'); } }, 'text-button');
  bar.append(readAll); target.append(bar);
  // 진행 중인 오류(수집·토큰)는 항상 맨 위에 고정한다.
  const issues = state.dashboard?.issues || [];
  if (issues.length) { const pinned = el('section', 'pinned-issues'); pinned.append(el('strong', 'danger', `진행 중인 문제 ${issues.length}건`));
    issues.slice(0, 5).forEach(issue => { const row = el('button', 'compact-item pinned'); row.type = 'button'; row.append(el('strong', 'danger', kstify(issue.title)), el('p', '', kstify(issue.action))); row.addEventListener('click', () => { $('#notifications-dialog').close(); openIssues(issues); }); pinned.append(row); });
    target.append(pinned); }
  // 같은 종류·제목의 알림은 하나로 묶고 횟수를 보여준다.
  const groups = new Map();
  items.forEach(item => { if (notificationState.filter === 'unread' && item.read_at_utc) return; if (notificationState.filter === 'error' && item.severity !== 'error') return;
    const key = `${item.type}|${item.type === 'PUBLISH_FAILED' || item.type === 'PUBLISH_RETRY' ? item.id : item.title}`; const group = groups.get(key) || { items: [], latest: item }; group.items.push(item); groups.set(key, group); });
  const ordered = [...groups.values()].sort((left, right) => (Number(Boolean(left.items.every(item => item.read_at_utc))) - Number(Boolean(right.items.every(item => item.read_at_utc)))) || ((severityRank[left.latest.severity] ?? 2) - (severityRank[right.latest.severity] ?? 2)) || right.latest.created_at_utc.localeCompare(left.latest.created_at_utc));
  if (!ordered.length) target.append(el('p', 'muted', '알림이 없습니다.'));
  ordered.forEach(group => { const item = group.latest; const unread = group.items.filter(entry => !entry.read_at_utc).length;
    const row = el('button', `compact-item ${unread ? 'unread' : ''} sev-${item.severity}`); row.type = 'button';
    row.append(el('strong', item.severity === 'error' ? 'danger' : item.severity === 'warning' ? 'warning-text' : '', `${item.title}${group.items.length > 1 ? ` · ${group.items.length}건` : ''}`), el('p', '', `${fmt(item.created_at_utc)} · ${kstify(item.body)}`));
    row.addEventListener('click', async () => { const ids = group.items.filter(entry => !entry.read_at_utc).map(entry => entry.id);
      if (ids.length) { try { const result = await api('/api/notifications/read-all', { method: 'POST', body: JSON.stringify({ ids }) }); group.items.forEach(entry => { entry.read_at_utc ||= 'read'; }); updateNotificationBadge(result.unread); } catch {} }
      if (item.action_url) { $('#notifications-dialog').close(); location.hash = item.action_url.replace('/#', ''); } else renderNotifications(); });
    target.append(row); });
}
async function openSettings() {
  if ($('#settings-dialog').open) return;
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
    state.aiProviderModel = settings.aiModel || '';
    $('#self-hosted-endpoint').value = settings.selfHostedEndpoint || ''; $('#ai-fallback-provider').value = settings.fallbackProvider || 'CLOUDFLARE_WORKERS_AI';
    $('#ai-fallback-model').value = settings.fallbackModel || ''; $('#ai-fallback-enabled').checked = Boolean(settings.fallbackEnabled);
    $('#ai-secret-status').textContent = `SELF_HOSTED_AI_API_KEY ${settings.selfHostedApiKeyConfigured ? '등록됨' : '미등록(인증이 필요하면 Cloudflare Secret에 등록하세요)'} · 키는 D1에 저장하지 않습니다. Ollama 11434를 인터넷에 직접 공개하지 마세요.`;
    refreshAiProviderControls();
    $('#cf-overflow-local').checked = settings.cloudflare_overflow_to_local_ai === 'true';
    await loadInstagramSettings(); await loadCrosspostSettings();
    try { $('#pillars-input').value = pillarsToText((state.planning || await api('/api/planning')).pillars); state.pillarsBaseline = $('#pillars-input').value; } catch {}
    $('#deadline-enabled').checked = settings.deadline_autopilot_enabled !== 'false'; $('#deadline-time').value = settings.deadline_autopilot_kst || '17:30'; $('#deadline-rest-time').value = settings.deadline_rest_day_kst || '11:30';
    state.prompts = prompts.items; loadPromptEditor(); state.settingsLoaded = true;
  } catch (error) {
    state.settingsLoaded = false;
    if (state.auth?.googleEnabled && !state.auth.authenticated) { $('#settings-dialog').showModal(); return; }
    toast(`설정을 불러오지 못했습니다: ${error.message}`, 'danger');
    if (!state.apiKey && !state.auth?.googleEnabled && !$('#settings-dialog').open) $('#settings-dialog').showModal();
    return;
  }
  $('#settings-dialog').showModal();
  loadLocalAiPanel().catch(error => { $('#local-ai-status').textContent = `Local AI 상태를 불러오지 못했습니다: ${error.message}`; });
}
async function loadLocalAiPanel(previewAgentId = '') {
  const data = await api(`/api/local-ai/settings${previewAgentId ? `?agentId=${encodeURIComponent(previewAgentId)}` : ''}`);
  state.localAiSettings = data;
  $('#local-ai-enabled').checked = data.enabled;
  $('#local-ai-growth-enabled').checked = data.growthEnabled;
  $('#local-ai-growth-enabled').disabled = !data.enabled;
  $('#local-ai-fallback-enabled').checked = data.fallbackEnabled;
  $('#local-ai-fallback-enabled').disabled = !data.enabled;
  $('#local-ai-mode').value = data.mode || 'QUALITY';
  updateLocalAiModeHelp();
  const agentSelect = $('#local-ai-agent'); agentSelect.replaceChildren();
  for (const item of data.agents || []) {
    const stateName = item.status === 'ONLINE' ? '온라인' : item.status === 'BUSY' ? '작업 중' : item.status === 'ERROR' ? '오류' : '오프라인';
    agentSelect.add(new Option(`${item.name} · ${stateName}`, item.id));
  }
  if (!agentSelect.options.length) agentSelect.add(new Option('Agent 연결 후 선택 가능', ''));
  agentSelect.value = data.selectedAgentId || '';
  agentSelect.disabled = !(data.agents || []).length;
  $('#local-ai-queue').textContent = `대기 ${data.queue.pending} · 실행 ${data.queue.running} · 실패 ${data.queue.failed}`;
  const agent = data.agent;
  const agentState = agent?.status === 'BUSY' ? '작업 처리 중'
    : agent?.status === 'ERROR' ? `Agent 오류 · Ollama 응답 없음${agent.lastError ? ` (${agent.lastError})` : ''}`
      : agent?.status === 'ONLINE' ? '온라인 · Ollama 준비됨' : '오프라인';
  $('#local-ai-status').textContent = `${agentState} · Worker Secret ${data.agentKeyConfigured ? '등록됨' : '미등록'}${agent?.lastSeenUtc ? ` · 마지막 신호 ${fmt(agent.lastSeenUtc)}` : ''}`;
  $('#local-ai-status').className = `notice ${agent?.online && agent.runtimeReady && data.agentKeyConfigured ? 'success' : ''}`;
  const modelSelect = $('#local-ai-model'); modelSelect.replaceChildren();
  const providerModelSelect = $('#local-ai-provider-model'); providerModelSelect.replaceChildren();
  const selectable = (data.models || []).filter(model => model.generationEnabled);
  if (!selectable.some(model => model.modelId === data.selectedModelId)) {
    const missing = selectable.find(model => model.modelId === data.selectedModelId);
    if (missing) modelSelect.add(new Option(`${missing.displayName} · 미설치`, missing.modelId, true, true));
  }
  selectable.filter(model => model.installed).forEach(model => modelSelect.add(new Option(`${model.displayName} · ${model.grade}`, model.modelId)));
  if (data.selectedModelId) modelSelect.value = data.selectedModelId;
  if (!modelSelect.options.length) modelSelect.add(new Option('설치된 생성 모델 없음', ''));
  selectable.filter(model => model.installed).forEach(model => providerModelSelect.add(new Option(`${model.displayName} · ${model.grade}`, model.modelId)));
  if (!providerModelSelect.options.length) providerModelSelect.add(new Option('Agent 연결 및 모델 설치 후 선택', ''));
  providerModelSelect.value = state.aiProviderModel || data.selectedModelId || '';
  if (!providerModelSelect.value && providerModelSelect.options.length) providerModelSelect.selectedIndex = 0;
  state.aiProviderModel = providerModelSelect.value;
  refreshAiProviderControls();
  renderLocalAiModels(data.models || []);
  await loadLocalAiBenchmarks();
}
function renderLocalAiModels(models) {
  const target = $('#local-ai-model-list'); target.replaceChildren();
  if (!models.length) target.append(el('p', 'muted', '모델 정보가 없습니다. Agent가 Ollama 목록을 보내면 나타납니다.'));
  for (const model of models) {
    const card = el('article', 'local-ai-model-card');
    const heading = el('div', 'local-ai-model-heading');
    heading.append(el('strong', '', model.displayName), el('span', 'chip', `${model.grade} · ${model.category}`),
      el('span', `chip ${model.installed ? 'safe' : ''}`, model.installed ? '설치됨' : '미설치'));
    card.append(heading, el('p', '', model.description), el('p', 'muted', `추천: ${(model.recommendedTasks || []).join(' · ') || '용도 미분류'}${model.sizeBytes ? ` · ${formatBytes(model.sizeBytes)}` : ''}`));
    if (model.caution) card.append(el('p', 'muted', `주의: ${model.caution}`));
    if (model.benchmark?.result_status === 'MEASURED') card.append(el('p', 'success', `실측 ${Number(model.benchmark.tokens_per_second || 0).toFixed(2)} tokens/s · ${Math.round(model.benchmark.total_duration_ms || 0)}ms`));
    if (!model.installed) { target.append(card); continue; }
    const editor = el('details', 'local-ai-model-editor'); editor.append(el('summary', '', '모델 사용 및 표시 정보 편집'));
    const fields = {};
    for (const [key, label, value, maxLength] of [
      ['displayName','표시명',model.displayName,80], ['grade','등급',model.grade,32], ['category','분류',model.category,48],
      ['description','설명',model.description,500], ['caution','주의사항',model.caution,400], ['recommendedTasks','추천 작업 (쉼표 구분)',(model.recommendedTasks || []).join(', '),500],
    ]) {
      const field = el('label', '', label); const input = key === 'description' || key === 'caution' ? el('textarea') : el('input');
      input.value = value || ''; input.maxLength = maxLength; field.append(input); editor.append(field); fields[key] = input;
    }
    const generationEnabled = el('input'); generationEnabled.type = 'checkbox'; generationEnabled.checked = model.generationEnabled;
    const autoSelect = el('input'); autoSelect.type = 'checkbox'; autoSelect.checked = model.autoSelect;
    const generationLabel = el('label', 'inline-check', 'AI 생성에 사용'); generationLabel.prepend(generationEnabled);
    const autoSelectLabel = el('label', 'inline-check', '품질/속도/자동 선택 후보로 사용'); autoSelectLabel.prepend(autoSelect);
    editor.append(generationLabel, autoSelectLabel);
    generationEnabled.addEventListener('change', () => { if (!generationEnabled.checked) autoSelect.checked = false; });
    autoSelect.addEventListener('change', () => { if (autoSelect.checked) generationEnabled.checked = true; });
    editor.append(button('모델 사용 정보 저장', async () => {
      try {
        await api(`/api/local-ai/models/${encodeURIComponent(model.modelId)}`, { method: 'PUT', body: JSON.stringify({
          displayName: fields.displayName.value, grade: fields.grade.value, category: fields.category.value,
          description: fields.description.value, caution: fields.caution.value,
          recommendedTasks: fields.recommendedTasks.value.split(',').map(value => value.trim()).filter(Boolean),
          generationEnabled: generationEnabled.checked, autoSelect: autoSelect.checked,
        }) });
        await loadLocalAiPanel(); toast('모델 표시 정보를 저장했습니다.', 'success');
      } catch (error) { toast(error.message, 'danger'); }
    }, 'secondary'));
    card.append(editor); target.append(card);
  }
}
function formatBytes(value) { const bytes = Number(value); if (!Number.isFinite(bytes) || bytes <= 0) return ''; const units = ['B','KB','MB','GB','TB']; let size = bytes; let index = 0; while (size >= 1000 && index < units.length - 1) { size /= 1000; index++; } return `${size.toFixed(1)} ${units[index]}`; }
async function saveLocalAiSettings() {
  const buttonElement = $('#local-ai-save'); buttonElement.disabled = true;
  try {
    const selectedModelId = $('#local-ai-model').value;
    const activeAgentId = $('#local-ai-agent').value;
    const result = await api('/api/local-ai/settings', { method: 'PUT', body: JSON.stringify({ enabled: $('#local-ai-enabled').checked,
      growthEnabled: $('#local-ai-growth-enabled').checked, fallbackEnabled: $('#local-ai-fallback-enabled').checked,
      mode: $('#local-ai-mode').value, ...(activeAgentId ? { activeAgentId } : {}),
      ...(selectedModelId ? { selectedModelId } : {}) }) });
    state.localAiSettings = result; state.aiProviderModel = result.selectedModelId;
    if ($('#ai-provider').value === 'LOCAL_AI_AGENT') $('#ai-model').value = result.selectedModelId;
    await loadLocalAiPanel(); toast('Local AI 설정을 저장했습니다. Agent 자동 실행이나 모델 다운로드는 하지 않았습니다.', 'success');
  } catch (error) { toast(error.message, 'danger'); }
  finally { buttonElement.disabled = false; }
}
async function startLocalAiTest() {
  const buttonElement = $('#local-ai-run-test'); const target = $('#local-ai-test-result');
  if (buttonElement.disabled) return;
  buttonElement.disabled = true; target.hidden = false; target.textContent = 'Local AI 작업을 대기열에 등록합니다…'; target.className = 'notice';
  try {
    const data = await api('/api/local-ai/jobs', { method: 'POST', body: JSON.stringify({ action: 'DASHBOARD_TEST', modelId: $('#local-ai-model').value, prompt: $('#local-ai-test-prompt').value.trim(), maxTokens: 250 }) });
    state.localAiActiveJobId = data.jobId; $('#local-ai-cancel-test').disabled = false;
    await watchLocalAiJob(data.jobId, target);
  } catch (error) { target.textContent = error.message; target.className = 'notice danger'; }
  finally { state.localAiActiveJobId = null; buttonElement.disabled = false; $('#local-ai-cancel-test').disabled = true; loadLocalAiPanel().catch(() => {}); }
}
async function watchLocalAiJob(jobId, target) {
  const deadline = Date.now() + 15 * 60_000;
  while (state.localAiActiveJobId === jobId && Date.now() < deadline) {
    const job = await api(`/api/local-ai/jobs/${encodeURIComponent(jobId)}`);
    target.textContent = job.status === 'RUNNING' ? `실행 중 · ${job.modelId} · 시도 ${job.attempts}/${job.maxAttempts}` : `대기 중 · ${job.modelId}`;
    if (job.status === 'COMPLETED') { target.textContent = `${job.modelId} 응답\n\n${job.result || ''}`; target.className = 'notice success'; return; }
    if (['FAILED','CANCELLED','EXPIRED'].includes(job.status)) { target.textContent = `작업 ${job.status} · ${job.errorCode || ''} ${job.errorMessage || ''}`; target.className = 'notice danger'; return; }
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  if (state.localAiActiveJobId === jobId) { target.textContent = '결과 대기 시간이 지났습니다. Local AI 작업 상태에서 계속 확인할 수 있습니다.'; target.className = 'notice'; }
}
async function waitForLocalAiCompletion(jobId) {
  const deadline = Date.now() + 15 * 60_000;
  const statusLine = $('#status-line'); const previousStatus = statusLine?.textContent || '';
  try {
    while (Date.now() < deadline) {
      const job = await api(`/api/local-ai/jobs/${encodeURIComponent(jobId)}`);
      if (statusLine) statusLine.textContent = job.status === 'RUNNING' ? `Local AI 실행 중 · ${job.modelId} · 시도 ${job.attempts}/${job.maxAttempts}` : `Local AI 대기 중 · ${job.modelId}`;
      if (job.status === 'COMPLETED' || ['FAILED','CANCELLED','EXPIRED'].includes(job.status)) return job;
      await new Promise(resolve => setTimeout(resolve, 2000));
    }
    throw new Error('Local AI 작업이 아직 대기 중입니다. 잠시 후 다시 시도해주세요.');
  } finally { if (statusLine) statusLine.textContent = previousStatus; }
}
async function cancelLocalAiTest() {
  const jobId = state.localAiActiveJobId; if (!jobId) return;
  try { await api(`/api/local-ai/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST', body: '{}' }); state.localAiActiveJobId = null; $('#local-ai-test-result').textContent = '대기 작업을 취소했습니다.'; }
  catch (error) { toast(error.message, 'danger'); }
}
async function startLocalAiBenchmark() {
  const buttonElement = $('#local-ai-run-benchmark'); const target = $('#local-ai-benchmark-results');
  if (buttonElement.disabled) return;
  buttonElement.disabled = true;
  try {
    const created = await api('/api/local-ai/benchmarks/run', { method: 'POST', body: JSON.stringify({ scenario: $('#local-ai-benchmark-scenario').value }) });
    target.replaceChildren(el('p', 'muted', `실측 요청 중 · ${created.modelId} · ${created.title}`));
    await waitForLocalAiCompletion(created.jobId); await loadLocalAiBenchmarks(); await loadLocalAiPanel();
  } catch (error) { target.replaceChildren(el('p', 'danger', error.message)); }
  finally { buttonElement.disabled = false; }
}
async function loadLocalAiBenchmarks() {
  const data = await api('/api/local-ai/benchmarks'); const target = $('#local-ai-benchmark-results'); target.replaceChildren();
  if (!data.items?.length) return target.append(el('p', 'muted', '실측 벤치마크 결과가 없습니다.'));
  for (const item of data.items) {
    const row = el('article', 'compact-item');
    row.append(el('strong', '', `${item.model_id} · ${item.scenario}`), el('p', '', `실측 ${Number(item.tokens_per_second || 0).toFixed(2)} tokens/s · ${Math.round(item.total_duration_ms || 0)}ms · ${item.cold_start ? 'Cold Start' : 'Warm'}`));
    target.append(row);
  }
}
function renderAuthPanel() { const auth = state.auth || {}; $('#auth-status').textContent = auth.authenticated ? `${auth.email} 로그인됨` : auth.googleEnabled ? 'Google 로그인이 필요합니다.' : 'Google 인증 미설정 · 로컬/이전 키 모드'; $('#google-login').hidden = !auth.googleEnabled || auth.authenticated; $('#logout-button').hidden = !auth.authenticated; $('#legacy-key-field').hidden = auth.googleEnabled && !auth.localDevelopment; }
async function saveSettings() {
  if (!state.auth?.googleEnabled || state.auth.localDevelopment) { state.apiKey = $('#admin-key').value.trim(); localStorage.setItem('socialai-key', state.apiKey); }
  if (!state.settingsLoaded) { $('#settings-dialog').close(); toast('API 키를 저장했습니다. 설정을 다시 열어 확인해주세요.', 'success'); await switchTab(state.tab, false); return; }
  if (state.busy) return; state.busy = true;
  let promptSaved = false;
  try {
    if ($('#prompt-content').value !== state.promptEditorBaseline) { await persistPromptDraft(); promptSaved = true; }
    await api('/api/crosspost/settings', { method: 'PUT', body: JSON.stringify({ enabled: $('#xp-enabled').checked, dryRun: $('#xp-dry-run').checked, userId: $('#xp-user-id').value.trim(), delayMinutes: Number($('#xp-delay').value) || 10 }) });
    await api('/api/flower/settings', { method: 'PUT', body: JSON.stringify({ instagramEnabled: $('#ig-enabled').checked, instagramDryRun: $('#ig-dry-run').checked, instagramUserId: $('#ig-user-id').value.trim(), instagramDailyMax: Number($('#ig-daily-max').value) || 2, instagramSlots: $('#ig-slots').value.split(',').map(v => v.trim()).filter(Boolean) }) });
    if ($('#pillars-input').value.trim() && $('#pillars-input').value !== state.pillarsBaseline) { const pillars = textToPillars($('#pillars-input').value); if (!pillars.length) throw new Error('주제 형식을 확인해주세요: 이름 | 키워드, 키워드 | 목표%'); state.planning = await api('/api/planning/pillars', { method: 'PUT', body: JSON.stringify({ pillars }) }); }
    const provider = $('#ai-provider').value;
    const model = provider === 'LOCAL_AI_AGENT' ? $('#local-ai-provider-model').value : $('#ai-model').value.trim();
    if (provider === 'LOCAL_AI_AGENT') {
      if (!model) throw new Error('Local AI Agent에 연결하고 생성 모델을 설치한 뒤 선택해주세요.');
      $('#local-ai-model').value = model; $('#local-ai-enabled').checked = true;
      await api('/api/local-ai/settings', { method: 'PUT', body: JSON.stringify({ enabled: true, selectedModelId: model,
        growthEnabled: $('#local-ai-growth-enabled').checked, fallbackEnabled: $('#local-ai-fallback-enabled').checked }) });
    }
    await api('/api/settings', { method: 'PUT', body: JSON.stringify({
      writingStyle: $('#writing-style').value, dailyAiLimit: Number($('#daily-ai-limit').value), batchAiLimit: Number($('#batch-ai-limit').value),
      defaultSlotsKst: $('#default-slots').value.split(',').map(value => value.trim()).filter(Boolean),
      aiProvider: provider, aiModel: model, selfHostedEndpoint: $('#self-hosted-endpoint').value.trim(),
      fallbackProvider: $('#ai-fallback-provider').value, fallbackModel: $('#ai-fallback-model').value.trim(), fallbackEnabled: $('#ai-fallback-enabled').checked,
      autoModeEnabled: $('#auto-mode-enabled').checked, gapFillerEnabled: $('#gap-filler-enabled').checked,
      automaticGithubCollection: $('#github-collection-enabled').checked, webSearchEnabled: $('#web-search-enabled').checked,
      autoPublishNoResponse: $('#no-response-publish-enabled').checked, autoMaxPostsPerDay: Number($('#auto-max-posts').value),
      cloudflareOverflowToLocalAi: $('#cf-overflow-local').checked,
      deadlineAutopilotEnabled: $('#deadline-enabled').checked, deadlineAutopilotKst: $('#deadline-time').value || '17:30', deadlineRestDayKst: $('#deadline-rest-time').value || '11:30',
      blockedTerms: $('#blocked-terms').value.split(',').map(value => value.trim()).filter(Boolean)
    }) });
    $('#settings-dialog').close(); toast(promptSaved ? `설정과 Prompt v${state.promptDraftVersion} 초안을 저장했습니다. 운영 적용은 별도 단계입니다.` : '설정과 AI Provider를 저장했습니다.', 'success'); await switchTab(state.tab, false);
  } catch (error) { toast(promptSaved ? `Prompt 초안은 저장했지만 설정 저장은 실패했습니다: ${error.message}` : error.message, 'danger'); }
  finally { state.busy = false; }
}
async function testAiConnection() {
  const target = $('#ai-test-result'); target.textContent = '연결 확인 중…'; target.className = 'muted';
  const provider = $('#ai-provider').value;
  const model = provider === 'LOCAL_AI_AGENT' ? $('#local-ai-provider-model').value : $('#ai-model').value.trim();
  const endpoint = provider === 'SELF_HOSTED' ? $('#self-hosted-endpoint').value : '';
  try {
    const result = await api('/api/ai/test-connection', { method: 'POST', body: JSON.stringify({ provider, model, endpoint: endpoint.trim() }) });
    target.textContent = `${result.provider} · ${result.model} 연결 성공`; target.className = 'success'; await loadHome();
  } catch (error) { target.textContent = `연결 실패 · ${error.message}`; target.className = 'danger'; }
}
function refreshAiProviderControls() { const provider = $('#ai-provider').value; const local = provider === 'LOCAL_AI_AGENT'; $('#local-ai-provider-model-field').hidden = !local; $('#local-ai-provider-help').hidden = !local; $('#generic-ai-model-field').hidden = local; $('#self-hosted-endpoint-field').hidden = provider !== 'SELF_HOSTED'; }
function updateLocalAiModeHelp() {
  const guidance = {
    QUALITY: '자동 선택 허용 모델 중 초기 등급을 우선합니다. 등급은 벤치마크 점수가 아니며 실제 품질을 보장하지 않습니다.',
    SPEED: '최근 실측 tokens/s가 있으면 가장 빠른 모델, 측정 전에는 저장 크기가 작은 모델을 우선합니다.',
    AUTO: '요청 작업과 모델의 추천 용도가 맞는지를 먼저 보고, 같으면 등급과 우선순위를 사용합니다.',
    DIRECT: '아래 기본 모델을 그대로 사용합니다. 설치되지 않았거나 생성 금지된 모델은 작업을 받지 않습니다.',
  };
  $('#local-ai-mode-help').textContent = guidance[$('#local-ai-mode').value] || guidance.QUALITY;
}
function loadPromptEditor() {
  const key = $('#prompt-key').value;
  const prompts = (state.prompts || []).filter(item => item.prompt_key === key);
  const latest = (items, status) => items.filter(item => item.status === status).sort((left, right) => Number(right.version) - Number(left.version))[0];
  const draft = latest(prompts, 'Draft'); const active = latest(prompts, 'Active');
  const prompt = draft && Number(draft.version) > Number(active?.version || 0) ? draft : active || draft || prompts.sort((left, right) => Number(right.version) - Number(left.version))[0];
  $('#prompt-content').value = prompt?.content || ''; state.promptEditorBaseline = prompt?.content || ''; state.promptDraftVersion = prompt?.status === 'Draft' ? prompt.version : null; $('#prompt-test-result').hidden = true;
}
async function persistPromptDraft() {
  const promptKey = $('#prompt-key').value; const content = $('#prompt-content').value;
  const result = await api('/api/prompts', { method: 'POST', body: JSON.stringify({ promptKey, content }) });
  state.promptDraftVersion = result.version; state.promptEditorBaseline = result.content;
  state.prompts = [...(state.prompts || []).filter(item => !(item.prompt_key === promptKey && item.version === result.version)), { prompt_key: promptKey, version: result.version, content: result.content, status: 'Draft' }];
  $('#prompt-content').value = result.content;
  return result;
}
async function savePromptDraft() { try { const result = await persistPromptDraft(); toast(`Prompt v${result.version} 초안을 저장했습니다. 아직 운영에는 적용되지 않았습니다.`, 'success'); } catch (error) { toast(error.message, 'danger'); } }
async function testPrompt() { if (!state.promptDraftVersion) return toast('먼저 Prompt 초안을 저장해주세요.', 'danger'); const inboxId = $('#prompt-test-inbox').value.trim(); if (!inboxId) return toast('테스트할 Inbox ID를 입력해주세요.', 'danger'); try { const result = await api(`/api/prompts/${$('#prompt-key').value}/${state.promptDraftVersion}/test`, { method: 'POST', body: JSON.stringify({ inboxId }) }); const target = $('#prompt-test-result'); target.className = 'notice prompt-compare'; target.replaceChildren(); const current = el('div'); current.append(el('strong', '', `현재 v${result.current.version}`), el('p', '', result.current.result)); const draft = el('div'); draft.append(el('strong', '', `새 v${result.draft.version}`), el('p', '', result.draft.result)); target.append(current, draft); target.hidden = false; toast('비교 테스트 완료 · Candidate는 생성하지 않았습니다.', 'success'); } catch (error) { toast(error.message, 'danger'); } }
async function activatePrompt() { if (!state.promptDraftVersion) return toast('적용할 초안 버전이 없습니다.', 'danger'); if (!confirm(`Prompt v${state.promptDraftVersion}을 다음 AI 요청부터 운영에 적용할까요?`)) return; try { await api(`/api/prompts/${$('#prompt-key').value}/${state.promptDraftVersion}/activate`, { method: 'POST', body: '{}' }); const prompts = await api('/api/prompts'); state.prompts = prompts.items; state.promptDraftVersion = null; loadPromptEditor(); toast('운영 Prompt를 변경했습니다. 재배포는 필요하지 않습니다.', 'success'); } catch (error) { toast(error.message, 'danger'); } }
async function logoutApp() { try { await fetch('/api/auth/logout', { method: 'POST' }); location.reload(); } catch (error) { toast(error.message, 'danger'); } }
async function enablePush() { try { if (!('serviceWorker' in navigator) || !('PushManager' in window)) throw new Error('이 브라우저는 Web Push를 지원하지 않습니다.'); const config = state.config || await loadConfig(); if (!config.pushPublicKey) throw new Error('서버 Push 공개키가 설정되지 않았습니다.'); const registration = await navigator.serviceWorker.ready; if (await Notification.requestPermission() !== 'granted') throw new Error('알림 권한이 허용되지 않았습니다.'); const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(config.pushPublicKey) }); await api('/api/push/subscribe', { method: 'POST', body: JSON.stringify(subscription.toJSON()) }); toast('Push 알림을 켰습니다.', 'success'); } catch (error) { toast(error.message, 'danger'); } }
function urlBase64ToUint8Array(value) { const padding = '='.repeat((4 - value.length % 4) % 4); const raw = atob((value + padding).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from([...raw].map(character => character.charCodeAt(0))); }

async function loadGrowth() {
  const settings = await api('/api/growth/settings'); state.growthFlags = settings.flags;
  $('#growth-status').textContent = settings.flags.enabled ? '활성화' : '비활성화';
  $('#growth-enable-panel').hidden = settings.flags.enabled;
  $('#growth-workspace').hidden = !settings.flags.enabled;
  $('#growth-settings-row').hidden = !settings.flags.enabled;
  $('#growth-radar-enabled').checked = settings.flags.radarEnabled;
  $('#growth-engagement-enabled').checked = settings.flags.engagementDraftsEnabled;
  $('#growth-draft-kind option[value="REPLY"]').disabled = !settings.flags.engagementDraftsEnabled;
  $('#growth-draft-kind option[value="QUOTE"]').disabled = !settings.flags.engagementDraftsEnabled;
  if (!settings.flags.enabled) return;
  const overview = await api('/api/growth/overview'); renderGrowthOverview(overview);
  const page = document.querySelector('.growth-page.active')?.dataset.growthPage || 'today';
  if (page !== 'today') await loadGrowthPage(page);
}
function renderGrowthOverview(data) {
  const cards = $('#growth-kpis'); cards.replaceChildren();
  [['저장 초안', data.drafts?.draft], ['후보 등록', data.drafts?.promoted], ['탐색 결과', data.trendItems], ['7일 실측 표본', data.performance?.last7Days?.sampleSize]].forEach(([label, value]) => {
    const card = el('div', 'growth-kpi'); card.append(el('strong', '', String(value ?? 0)), el('span', '', label)); cards.append(card);
  });
  const guidance = $('#growth-guidance');
  guidance.textContent = data.performance?.last7Days?.sampleSize ? `최근 7일 Threads 실측 ${data.performance.last7Days.sampleSize}건을 바탕으로 표시합니다. 성과는 게시물별 주제·시점·표본에 따라 달라집니다.` : '아직 분석할 수 있는 최근 Threads 실측 지표가 없습니다. 기존 게시 기록에서 인사이트가 수집되면 여기에 반영됩니다.';
  const steps = $('#growth-next-steps'); steps.replaceChildren();
  const pending = Number(data.drafts?.draft || 0);
  steps.append(growthCompact('초안 검토', pending ? `검토할 초안 ${pending}개` : '초안을 만들거나 AI 제안을 요청할 수 있어요.', '초안으로 이동', () => setGrowthPage('drafts')));
  steps.append(growthCompact('성과 확인', data.performance?.last7Days?.sampleSize ? `최근 7일 표본 ${data.performance.last7Days.sampleSize}개` : 'Threads 실측 데이터 수집 대기 중', '성과 보기', () => setGrowthPage('performance')));
  steps.append(growthCompact('탐색', state.growthFlags?.radarEnabled ? '키워드를 직접 검색할 수 있습니다.' : '키워드 관리는 가능하며 검색 기능은 별도 활성화가 필요합니다.', '탐색 열기', () => setGrowthPage('explore')));
}
function growthCompact(title, detail, actionLabel, action) {
  const row = el('div', 'compact-item'); const copy = el('div'); copy.append(el('strong', '', title), el('p', '', detail));
  row.append(copy, button(actionLabel, action, 'secondary')); return row;
}
async function setGrowthPage(name) {
  document.querySelectorAll('.growth-tabs button').forEach(item => item.classList.toggle('active', item.dataset.growthTab === name));
  document.querySelectorAll('.growth-page').forEach(item => item.classList.toggle('active', item.dataset.growthPage === name));
  await loadGrowthPage(name);
}
async function loadGrowthPage(name) {
  if (name === 'today') { const data = await api('/api/growth/overview'); renderGrowthOverview(data); }
  if (name === 'explore') { await Promise.all([loadGrowthKeywords(), loadGrowthTrends(), loadGrowthPublicTrends()]); }
  if (name === 'drafts') await Promise.all([loadGrowthDrafts(), loadGrowthRecycleSources()]);
  if (name === 'performance') { const data = await api('/api/growth/overview'); renderGrowthPerformance(data.performance); }
  if (name === 'series') await loadGrowthSeries();
}
function renderGrowthPerformance(data) {
  for (const [key, selector, title] of [['last7Days', '#growth-performance-7', '최근 7일'], ['last28Days', '#growth-performance-28', '최근 28일']]) {
    const report = data?.[key] || {}; const target = $(selector); target.replaceChildren();
    const metrics = [['게시 표본', report.sampleSize], ['조회 평균 / 중앙값', `${report.averageViews ?? '—'} / ${report.medianViews ?? '—'}`], ['반응 평균 / 중앙값', `${report.averageInteractions ?? '—'} / ${report.medianInteractions ?? '—'}`], ['반응률 평균 / 중앙값', report.medianEngagementRatePercent == null ? '—' : `${report.averageEngagementRatePercent}% / ${report.medianEngagementRatePercent}%`]];
    const grid = el('div', 'growth-metrics'); metrics.forEach(([label, value]) => { const card = el('div', 'growth-metric'); card.append(el('span', '', label), el('strong', '', value == null ? '—' : String(value))); grid.append(card); }); target.append(grid);
    if (!report.sampleSize) target.append(el('p', 'muted', `${title}: 현재 표시할 실측 데이터가 없습니다.`));
    if (report.limitation) target.append(el('p', 'notice', report.limitation));
    [['주제', report.segments], ['콘텐츠 유형', report.byContentType], ['게시 시간대(KST)', report.byKstHour], ['첫 문장 유형', report.byOpeningType]].forEach(([heading, segments]) => {
      if (!segments?.length) return; target.append(el('h3', '', `${heading}별 실측`)); const list = el('div', 'compact-list');
      segments.forEach(segment => list.append(growthCompact(segment.name, `표본 ${segment.sampleSize} · 평균/중앙 조회 ${segment.averageViews ?? '—'} / ${segment.medianViews ?? '—'} · 평균/중앙 반응 ${segment.averageInteractions ?? '—'} / ${segment.medianInteractions ?? '—'}`, heading, () => {})));
      target.append(list);
    });
    if (report.comparisonWindowHours) target.append(el('p', 'muted', `게시 후 12~36시간 사이 첫 실측값만 비교합니다. (포함된 데이터 경과 ${report.metricAgeHours?.min ?? '—'}~${report.metricAgeHours?.max ?? '—'}시간)`));
  }
}
async function enableGrowth() { try { const result = await api('/api/growth/settings', { method: 'PUT', body: JSON.stringify({ enabled: true, autoReplyEnabled: false }) }); state.growthFlags = result.flags; await loadGrowth(); toast('Growth Studio를 켰습니다. 게시·AI는 자동 실행되지 않습니다.', 'success'); } catch (error) { toast(error.message, 'danger'); } }
async function saveGrowthSettings() { try { const result = await api('/api/growth/settings', { method: 'PUT', body: JSON.stringify({ enabled: true, radarEnabled: $('#growth-radar-enabled').checked, engagementDraftsEnabled: $('#growth-engagement-enabled').checked, autoReplyEnabled: false }) }); state.growthFlags = result.flags; await loadGrowth(); toast('Growth Studio 설정을 저장했습니다.', 'success'); } catch (error) { toast(error.message, 'danger'); } }
async function loadGrowthKeywords() {
  const data = await api('/api/growth/keywords'); state.growthKeywords = data.items || []; const target = $('#growth-keywords'); target.replaceChildren();
  if (!state.growthKeywords.length) target.append(el('p', 'muted', '등록된 키워드가 없습니다.'));
  state.growthKeywords.forEach(item => {
    const row = el('div', 'growth-keyword'); const label = el('strong', '', `#${item.keyword}`); const status = el('span', 'chip', item.enabled ? '사용 중' : '중지');
    const actions = el('div', 'growth-keyword-actions');
    if (item.enabled) {
      actions.append(button('TOP 검색', () => searchGrowthKeyword(item, 'TOP'), 'secondary'));
      actions.append(button('RECENT 검색', () => searchGrowthKeyword(item, 'RECENT'), 'secondary'));
    } else actions.append(button('켜기', async () => { await api(`/api/growth/keywords/${encodeURIComponent(item.id)}/enable`, { method: 'POST', body: '{}' }); await loadGrowthKeywords(); }, 'secondary'));
    if (item.enabled) actions.append(button('중지', async () => { await api(`/api/growth/keywords/${encodeURIComponent(item.id)}/disable`, { method: 'POST', body: '{}' }); await loadGrowthKeywords(); }, 'text-button'));
    actions.append(button('수정', async () => { const value = window.prompt('탐색 키워드를 수정하세요.', item.keyword); if (value === null || !value.trim()) return; try { await api(`/api/growth/keywords/${encodeURIComponent(item.id)}`, { method: 'PUT', body: JSON.stringify({ keyword: value.trim() }) }); await loadGrowthKeywords(); } catch (error) { toast(error.message, 'danger'); } }, 'text-button'));
    actions.append(button('삭제', async () => { if (!confirm(`키워드 “${item.keyword}”를 삭제할까요? 기존에 저장한 탐색 결과는 보존됩니다.`)) return; try { await api(`/api/growth/keywords/${encodeURIComponent(item.id)}`, { method: 'DELETE' }); await loadGrowthKeywords(); toast('키워드를 삭제했습니다. 기존 검색 결과는 남아 있습니다.', 'success'); } catch (error) { toast(error.message, 'danger'); } }, 'text-button'));
    row.append(label, status, actions); target.append(row);
  });
}
async function searchGrowthKeyword(item, searchType) {
  if (!state.growthFlags?.radarEnabled) return toast('Growth 설정에서 키워드 레이더를 먼저 켜주세요.', 'danger');
  if (!confirm(`Threads 공식 API에서 “${item.keyword}” 키워드의 ${searchType} 결과를 검색할까요?`)) return;
  try {
    const result = await api(`/api/growth/keywords/${encodeURIComponent(item.id)}/search`, { method: 'POST', body: JSON.stringify({ confirm: true, searchType }) });
    await loadGrowthTrends();
    if (result.resultCount === 0) toast('검색 요청은 성공했지만 결과가 없습니다. 키워드 범위·민감어 여부를 확인해주세요.');
    else if (result.count === 0) toast(`Meta가 ${result.resultCount}건을 반환했지만 유효한 Threads 게시물 링크를 찾지 못했습니다.`);
    else toast(`${searchType} 검색 결과 ${result.count}건을 저장했습니다.`, 'success');
  }
  catch (error) { const message = growthThreadsErrorMessage(error.data); $('#growth-threads-status').textContent = message; toast(message, 'danger'); }
}
function growthThreadsErrorMessage(data) {
  if (!data || typeof data !== 'object') return 'Threads 검색에 실패했습니다. 잠시 후 다시 시도해주세요.';
  const messages = {
    threads_account_not_connected: 'Threads 계정 미연결: Worker에 Threads 액세스 토큰이 설정되어 있지 않습니다.',
    threads_token_expired: '액세스 토큰 만료: Meta에서 Threads 계정을 다시 연결하거나 토큰을 갱신해주세요.',
    threads_token_invalid_or_expired: '액세스 토큰 무효/만료/철회: Meta Access Token Debugger에서 유효성과 만료일을 확인해주세요.',
    threads_token_permission_missing: `토큰 권한 없음: ${data.requiredPermission || 'threads_basic 또는 threads_keyword_search'} 권한이 토큰에 부여됐는지 확인해주세요.`,
    threads_app_review_required: '앱 권한/심사 확인 필요: Meta 개발자 콘솔에서 threads_keyword_search 접근 수준, App Review 승인, 앱 상태와 테스트 역할을 확인해주세요.',
    threads_permission_check_required: 'Meta 권한 거부: 응답만으로 토큰 권한과 앱 심사 중 어느 쪽인지 확정할 수 없습니다. 아래 Meta 오류 코드를 확인해주세요.',
    threads_api_unavailable: 'Meta API 일시 장애 또는 네트워크 연결 실패: 잠시 후 다시 시도해주세요.',
    threads_rate_limited: 'Meta API 요청 한도 초과: 재시도 전에 제한 시간이 지나기를 기다려주세요.',
    threads_search_failed: 'Threads 키워드 검색 실패: Meta 응답 코드와 요청 설정을 확인해주세요.'
  };
  const base = messages[data.error] || errorLabels[data.error] || 'Threads 검색에 실패했습니다.';
  const code = Number.isInteger(data.metaErrorCode) ? ` Meta code ${data.metaErrorCode}${Number.isInteger(data.metaErrorSubcode) ? ` / subcode ${data.metaErrorSubcode}` : ''}.` : '';
  const http = Number.isInteger(data.upstreamStatus) ? ` HTTP ${data.upstreamStatus}.` : '';
  return `${base}${http}${code}`;
}
async function checkGrowthThreadsConnection() {
  const target = $('#growth-threads-status'); target.textContent = 'Threads 연결을 확인하고 있습니다…';
  try {
    const result = await api('/api/growth/threads/connection');
    target.textContent = `연결 정상 · 토큰은 현재 유효 · threads_basic 확인됨 · threads_keyword_search는 아직 확인되지 않음 (${fmt(result.checkedAtUtc)})`;
    toast('Threads 계정 연결과 기본 권한을 확인했습니다. 검색 권한은 TOP/RECENT 검색에서 판별됩니다.', 'success');
  } catch (error) {
    const message = growthThreadsErrorMessage(error.data); target.textContent = message; toast(message, 'danger');
  }
}
async function addGrowthKeyword() { const input = $('#growth-keyword-input'); try { await api('/api/growth/keywords', { method: 'POST', body: JSON.stringify({ keyword: input.value.trim() }) }); input.value = ''; await loadGrowthKeywords(); toast('키워드를 저장했습니다.', 'success'); } catch (error) { toast(error.message, 'danger'); } }
async function loadGrowthPublicTrends() {
  const query = new URLSearchParams(); const category = $('#growth-public-trends-category').value; const source = $('#growth-public-trends-source').value;
  if (category) query.set('category', category); if (source) query.set('source', source);
  const queryString = query.toString();
  try { const data = await api(`/api/growth/public-trends${queryString ? `?${queryString}` : ''}`); state.growthPublicTrends = data.items || []; renderGrowthPublicTrends(); }
  catch (error) { $('#growth-public-trends-list').replaceChildren(el('p', 'muted', error.message)); }
}
function renderGrowthPublicTrends() {
  const target = $('#growth-public-trends-list'); target.replaceChildren();
  const sourceNames = { hackernews: 'Hacker News', arxiv: 'arXiv', cloudflare: 'Cloudflare' };
  const categoryNames = { AI: 'AI', DEVELOPMENT: '개발' };
  if (!state.growthPublicTrends.length) target.append(el('p', 'muted', '저장된 공식 트렌드가 없습니다. “최신 트렌드 가져오기”를 눌러 공개 소스에서 가져오세요.'));
  state.growthPublicTrends.forEach(item => {
    const card = el('article', `growth-trend-card growth-public-trend-card${state.growthPublicTrendSelectedId === item.id ? ' selected' : ''}`);
    card.append(el('div', 'growth-trend-meta', `${sourceNames[item.source_key] || item.source_key} · ${categoryNames[item.category] || item.category}`));
    card.append(el('h3', '', item.title));
    if (item.description) card.append(el('p', '', item.description));
    card.append(el('p', 'muted growth-public-trend-date', `게시/발표 ${item.published_at_utc ? fmt(item.published_at_utc) : '날짜 정보 없음'} · 수집 ${fmt(item.fetched_at_utc)}`));
    const link = el('a', 'link-button', '원문 보기'); link.href = item.permalink; link.target = '_blank'; link.rel = 'noopener noreferrer'; card.append(link);
    const select = document.createElement('input'); select.type = 'radio'; select.name = 'growth-public-trend'; select.value = item.id; select.checked = state.growthPublicTrendSelectedId === item.id; select.setAttribute('aria-label', `${item.title} 소재 선택`);
    select.addEventListener('change', () => { state.growthPublicTrendSelectedId = item.id; renderGrowthPublicTrends(); });
    const label = el('label', 'inline-check growth-public-trend-select'); label.append(select, el('span', '', '초안 소재로 선택')); card.append(label); target.append(card);
  });
  const selected = state.growthPublicTrends.find(item => item.id === state.growthPublicTrendSelectedId);
  $('#growth-public-trends-selected').textContent = selected ? `선택됨 · ${sourceNames[selected.source_key] || selected.source_key} · 초안 생성 시에만 AI 호출` : '초안 소재를 하나 선택하세요.';
  $('#growth-public-trends-draft').disabled = !selected;
}
async function refreshGrowthPublicTrends() {
  const target = $('#growth-public-trends-refresh'); const status = $('#growth-public-trends-status');
  if (target.disabled) return; target.disabled = true; status.textContent = '세 공식 공개 소스에서 목록을 가져오는 중입니다. AI는 호출하지 않습니다.';
  try {
    const result = await api('/api/growth/public-trends/refresh', { method: 'POST', body: '{}' });
    const summary = (result.sources || []).map(source => `${source.sourceName} ${source.ok ? `${source.count}건` : '연결 실패'}`).join(' · ');
    status.textContent = `${summary} · 저장/갱신 ${result.fetchedCount}건 · AI 미호출 · ${fmt(result.refreshedAtUtc)}`;
    await loadGrowthPublicTrends();
    toast(result.sources?.some(source => !source.ok) ? '일부 공식 소스만 갱신했습니다. 각 출처 상태를 확인해주세요.' : '공식 AI·개발 트렌드를 갱신했습니다. AI는 호출되지 않았습니다.', result.sources?.some(source => !source.ok) ? '' : 'success');
  } catch (error) { status.textContent = error.message; toast(error.message, 'danger'); }
  finally { target.disabled = false; }
}
async function deleteGrowthPublicTrends() {
  if (!confirm('D1에 저장된 Hacker News, arXiv, Cloudflare 트렌드 목록을 모두 삭제할까요? 이미 만든 초안·후보·예약·게시 이력은 유지됩니다.')) return;
  const target = $('#growth-public-trends-delete'); target.disabled = true;
  try { const result = await api('/api/growth/public-trends', { method: 'DELETE', body: JSON.stringify({ confirm: true }) }); state.growthPublicTrendSelectedId = ''; await loadGrowthPublicTrends(); $('#growth-public-trends-status').textContent = `공개 트렌드 ${result.deletedCount}건을 삭제했습니다. 초안과 후보는 유지됩니다.`; toast('공식 트렌드 저장 목록을 삭제했습니다.', 'success'); }
  catch (error) { toast(error.message, 'danger'); }
  finally { target.disabled = false; }
}
async function createGrowthPublicTrendDraft() {
  const id = state.growthPublicTrendSelectedId; const item = state.growthPublicTrends.find(row => row.id === id); const target = $('#growth-public-trends-draft');
  if (!item || target.disabled) return;
  if (!confirm(`“${item.title}”를 근거로 Threads 초안을 만들까요? 현재 선택된 AI Provider를 사용하며 실제 게시하지 않습니다.`)) return;
  target.disabled = true; $('#growth-public-trends-status').textContent = '선택한 소재만 AI로 초안 작성 중입니다. 완료 전까지 게시되지 않습니다.';
  try {
    const draft = await api(`/api/growth/public-trends/${encodeURIComponent(id)}/draft`, { method: 'POST', body: JSON.stringify({ confirm: true }) });
    state.growthDraftId = draft.id; state.growthPublicTrendSelectedId = '';
    $('#growth-draft-title').value = draft.title; $('#growth-draft-topic').value = draft.topic; $('#growth-draft-kind').value = 'POST';
    $('#growth-draft-content').value = draft.content; $('#growth-source-text').value = draft.sourceText; $('#growth-draft-permalink').value = draft.sourcePermalink;
    $('#growth-draft-status').textContent = `저장됨 · ${draft.id.slice(0, 8)} · 공개 트렌드 소재`;
    $('#growth-public-trends-status').textContent = `초안 저장됨 · ${draft.aiCalls ? 'AI 호출 1회' : '기존 결과 재사용'} · 검토 후 후보 등록 가능`;
    syncGrowthDraftActions(); await loadGrowthDrafts(); renderGrowthPublicTrends(); await setGrowthPage('drafts');
    toast('초안을 저장했습니다. 직접 수정하거나 기존 후보 관리에 등록할 수 있습니다. 게시되지는 않았습니다.', 'success');
  } catch (error) { $('#growth-public-trends-status').textContent = error.message; toast(error.message, 'danger'); }
  finally { target.disabled = false; }
}
async function loadGrowthTrends() { try { const data = await api(`/api/growth/trends${state.growthShowIgnored ? '?includeIgnored=true' : ''}`); renderGrowthTrends(data.items || []); $('#growth-toggle-ignored').textContent = state.growthShowIgnored ? '관심 없음 숨기기' : '관심 없음 보기'; } catch (error) { $('#growth-trends').replaceChildren(el('p', 'muted', error.message)); } }
async function deleteGrowthTrend(id) {
  if (!window.confirm('이 검색 결과를 D1에서 삭제할까요? 복사해 둔 초안·후보·예약·게시 기록은 유지됩니다.')) return;
  try { await api(`/api/growth/trends/${encodeURIComponent(id)}`, { method: 'DELETE', body: JSON.stringify({ confirm: true }) }); await loadGrowthTrends(); toast('검색 결과를 삭제했습니다.', 'success'); }
  catch (error) { toast(error.message, 'danger'); }
}
async function deleteAllGrowthTrends() {
  if (!window.confirm('저장된 모든 Growth Studio 검색 결과를 D1에서 삭제합니다. 초안·후보·예약·게시 기록은 유지됩니다. 이 작업은 되돌릴 수 없습니다. 계속할까요?')) return;
  const target = $('#growth-delete-all-trends'); target.disabled = true;
  try { const result = await api('/api/growth/trends', { method: 'DELETE', body: JSON.stringify({ confirm: true }) }); await loadGrowthTrends(); toast(`검색 결과 ${result.deletedCount || 0}건을 삭제했습니다.`, 'success'); }
  catch (error) { toast(error.message, 'danger'); }
  finally { target.disabled = false; }
}
function renderGrowthTrends(items) {
  const target = $('#growth-trends'); target.replaceChildren(); if (!items.length) return target.append(el('p', 'muted', '검색 결과가 없습니다.'));
  items.forEach(item => { const card = el('article', 'growth-trend-card'); const postText = item.postText || item.post_text || ''; const saved = Boolean(item.savedAtUtc || item.saved_at_utc); const seen = Boolean(item.seenAtUtc || item.seen_at_utc);
    const ignored = Boolean(item.ignored_at_utc); if (ignored) card.classList.add('growth-trend-ignored');
    card.append(el('div', 'growth-trend-meta', `#${item.keyword || ''} · ${item.username ? `@${item.username}` : 'Threads 공개 게시물'}${seen ? ' · 확인함' : ' · 새 글'}${ignored ? ' · 관심 없음' : ''}`), el('p', '', postText));
    const link = el('a', 'link-button', 'Threads에서 보기'); link.href = item.permalink; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.addEventListener('click', () => { api(`/api/growth/trends/${encodeURIComponent(item.id)}/state`, { method: 'PUT', body: JSON.stringify({ seen: true }) }).catch(() => {}); }); card.append(link);
    card.append(button(saved ? '관심 저장 해제' : '관심 글 저장', async () => { try { await api(`/api/growth/trends/${encodeURIComponent(item.id)}/state`, { method: 'PUT', body: JSON.stringify({ saved: !saved }) }); await loadGrowthTrends(); } catch (error) { toast(error.message, 'danger'); } }, 'text-button'));
    card.append(button(ignored ? '관심 있음으로 복원' : '관심 없음', async () => { try { await api(`/api/growth/trends/${encodeURIComponent(item.id)}/state`, { method: 'PUT', body: JSON.stringify({ ignored: !ignored }) }); await loadGrowthTrends(); } catch (error) { toast(error.message, 'danger'); } }, 'text-button'));
    card.append(button('검색 결과 삭제', () => deleteGrowthTrend(item.id), 'text-button danger-text'));
    card.append(button('내 콘텐츠 소재로', () => useTrendAsSource(item), 'secondary'), button('답글 초안 만들기', () => createGrowthEngagementDraft(item, 'REPLY'), 'secondary'), button('인용 초안 만들기', () => createGrowthEngagementDraft(item, 'QUOTE'), 'secondary')); target.append(card); });
}
function useTrendAsSource(item) { state.growthDraftId = null; $('#growth-source-text').value = item.postText || item.post_text || ''; $('#growth-draft-title').value = `Threads 소재 · ${item.keyword || '관심 글'}`; $('#growth-draft-topic').value = item.keyword || ''; $('#growth-draft-permalink').value = item.permalink || ''; $('#growth-draft-kind').value = 'POST'; syncGrowthDraftActions(); $('#growth-draft-status').textContent = '탐색 소재 불러옴 · 저장 전'; setGrowthPage('drafts'); }
function syncGrowthDraftActions() {
  const kind = $('#growth-draft-kind').value;
  $('#growth-draft-kind').disabled = Boolean(state.growthDraftId);
  $('#growth-promote-draft').disabled = kind !== 'POST';
  $('#growth-promote-draft').textContent = kind === 'POST' ? '기존 후보 관리에 등록' : '답글·인용은 초안 전용';
}
async function createGrowthEngagementDraft(item, kind) {
  if (!state.growthFlags?.engagementDraftsEnabled) return toast('Growth 설정에서 답글·인용 초안을 먼저 켜주세요. 자동 게시 기능은 없습니다.', 'danger');
  const point = window.prompt('이 게시물에 대해 내가 덧붙이고 싶은 관점이나 경험을 적어주세요. 이 내용은 AI 초안 작성에만 사용됩니다.');
  if (point === null) return;
  if (point.trim().length < 10) return toast('구체적인 관점을 10자 이상 적어주세요.', 'danger');
  try { const result = await api('/api/growth/engagement-drafts', { method: 'POST', body: JSON.stringify({ kind, sourceText: item.postText || item.post_text, sourcePermalink: item.permalink, point, title: kind === 'REPLY' ? 'Threads 답글 초안' : 'Threads 인용 초안' }) });
    state.growthDraftId = result.id; $('#growth-draft-title').value = result.title; $('#growth-draft-topic').value = result.topic; $('#growth-draft-kind').value = result.kind; syncGrowthDraftActions(); $('#growth-draft-content').value = result.content; $('#growth-draft-permalink').value = result.sourcePermalink; $('#growth-source-text').value = result.sourceText;
    $('#growth-draft-status').textContent = `저장됨 · ${result.id.slice(0, 8)}`; await loadGrowthDrafts(); await setGrowthPage('drafts'); toast('답글 초안만 저장했습니다. Threads에는 게시되지 않았습니다.', 'success');
  } catch (error) { toast(error.message, 'danger'); }
}
function currentGrowthDraftPayload() { return { title: $('#growth-draft-title').value.trim(), topic: $('#growth-draft-topic').value.trim(), kind: $('#growth-draft-kind').value, content: $('#growth-draft-content').value, sourceText: $('#growth-source-text').value, sourcePermalink: $('#growth-draft-permalink').value.trim() }; }
async function persistGrowthDraft() {
  const payload = currentGrowthDraftPayload(); if (!payload.content.trim()) throw new Error('초안 내용을 먼저 입력해주세요.');
  if (payload.kind !== 'POST' && !state.growthFlags?.engagementDraftsEnabled) throw new Error('답글·인용 초안 기능을 Growth 설정에서 먼저 켜주세요. 실제 자동 게시 기능은 제공하지 않습니다.');
  let result;
  if (state.growthDraftId) result = await api(`/api/growth/drafts/${encodeURIComponent(state.growthDraftId)}`, { method: 'PUT', body: JSON.stringify(payload) });
  else { result = await api('/api/growth/drafts', { method: 'POST', body: JSON.stringify(payload) }); state.growthDraftId = result.id; }
  syncGrowthDraftActions();
  $('#growth-draft-status').textContent = `저장됨 · ${result.id.slice(0, 8)}`; await loadGrowthDrafts(); return result;
}
async function loadGrowthDrafts() {
  const data = await api('/api/growth/drafts'); const target = $('#growth-draft-list'); target.replaceChildren();
  if (!data.items?.length) return target.append(el('p', 'muted', '저장된 초안이 없습니다.'));
  data.items.forEach(item => { const card = el('article', 'growth-saved-draft'); const head = el('div', 'growth-draft-head'); head.append(el('strong', '', item.title), el('span', 'chip', `${item.kind} · ${item.status}`)); card.append(head, el('p', '', item.content)); const actions = el('div', 'card-actions'); actions.append(button('편집', () => {
      state.growthDraftId = item.id; $('#growth-draft-title').value = item.title; $('#growth-draft-topic').value = item.topic || ''; $('#growth-draft-kind').value = item.kind; syncGrowthDraftActions(); $('#growth-draft-content').value = item.content; $('#growth-source-text').value = item.sourceText || ''; $('#growth-draft-permalink').value = item.sourcePermalink || ''; $('#growth-draft-status').textContent = `편집 중 · ${item.id.slice(0, 8)}`; $('#growth-review-result').hidden = true; $('#growth-version-result').hidden = true; window.scrollTo({ top: 0, behavior: 'smooth' });
    }, 'secondary'));
    if (item.review) actions.append(button(`검토 ${item.review.score}/100`, () => { $('#growth-review-result').replaceChildren(el('p', '', item.review.verdict || '이전 품질 검토 결과')); $('#growth-review-result').hidden = false; }, 'text-button'));
    actions.append(button('버전 이력', () => loadGrowthDraftVersions(item.id), 'text-button'));
    card.append(actions); target.append(card);
  });
}
async function loadGrowthDraftVersions(id) {
  try { const data = await api(`/api/growth/drafts/${encodeURIComponent(id)}/versions`); const target = $('#growth-version-result'); target.replaceChildren(el('strong', '', `저장된 버전 ${data.items.length}개`));
    if (!data.items.length) target.append(el('p', 'muted', '수정 전 버전이 없습니다.'));
    data.items.forEach(item => { const row = el('article', 'growth-version-item'); row.append(el('span', 'chip', `${item.action} · v${item.version} · ${fmt(item.created_at_utc)}`), el('p', '', item.content));
      row.append(button('이 버전 적용', async () => { try { const applied = await api(`/api/growth/drafts/${encodeURIComponent(id)}/apply-version`, { method: 'POST', body: JSON.stringify({ version: item.version }) }); state.growthDraftId = id; $('#growth-draft-content').value = applied.content; $('#growth-draft-status').textContent = `버전 복원 · ${id.slice(0, 8)}`; await loadGrowthDrafts(); target.hidden = true; toast('선택한 초안 버전을 복원했습니다.', 'success'); } catch (error) { toast(error.message, 'danger'); } }, 'secondary'));
      target.append(row);
    }); target.hidden = false; window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (error) { toast(error.message, 'danger'); }
}
async function loadGrowthRecycleSources() {
  const data = await api('/api/growth/recycle-sources'); const target = $('#growth-recycle-list'); target.replaceChildren();
  if (!data.items?.length) return target.append(el('p', 'muted', '재활용할 게시 이력이 없습니다.'));
  data.items.forEach(item => {
    const card = el('article', 'growth-saved-draft'); card.append(el('strong', '', item.title), el('p', '', item.content), el('span', 'chip', `게시 ${fmt(item.publishedAtUtc)}`));
    card.append(button('새 관점 초안 만들기', async () => {
      try {
        const draft = await api('/api/growth/drafts/from-candidate', { method: 'POST', body: JSON.stringify({ candidateId: item.id }) });
        state.growthDraftId = draft.id; $('#growth-draft-title').value = draft.title; $('#growth-draft-topic').value = draft.topic; $('#growth-draft-kind').value = 'POST'; syncGrowthDraftActions();
        $('#growth-draft-content').value = draft.content; $('#growth-source-text').value = draft.sourceText; $('#growth-draft-permalink').value = '';
        $('#growth-draft-status').textContent = `재활용 초안 · ${draft.id.slice(0, 8)}`; $('#growth-rewrite-action').value = 'recycle';
        await loadGrowthDrafts(); window.scrollTo({ top: 0, behavior: 'smooth' }); toast('초안을 복제했습니다. “새 버전 제안”을 눌러 다른 관점으로 다듬어주세요.', 'success');
      } catch (error) { toast(error.message, 'danger'); }
    }, 'secondary'));
    target.append(card);
  });
}
async function loadGrowthSources() {
  const buttonElement = $('#growth-load-sources'); buttonElement.disabled = true;
  try {
    const data = await api('/api/growth/sources'); const select = $('#growth-source-select'); select.replaceChildren(new Option('불러온 원재료에서 선택', ''));
    state.growthSources = data.items || [];
    state.growthSources.forEach(item => select.add(new Option(`${item.title} · ${item.sourceType} · ${fmt(item.createdAtUtc)}`, item.id)));
    $('#growth-source-note').textContent = `원재료 ${state.growthSources.length}건을 불러왔습니다.${data.withheldCount ? ` 민감정보가 포함된 ${data.withheldCount}건은 제외했습니다.` : ''} 선택 후 사용을 눌러주세요.`;
    if (!state.growthSources.length) toast('불러올 수 있는 원재료가 없습니다.', '');
  } catch (error) { toast(error.message, 'danger'); }
  finally { buttonElement.disabled = false; }
}
function importGrowthSource() {
  const source = state.growthSources?.find(item => item.id === $('#growth-source-select').value);
  if (!source) return toast('먼저 원재료를 선택해주세요.', 'danger');
  state.growthDraftId = null; $('#growth-source-text').value = source.content; $('#growth-draft-title').value = source.title; $('#growth-draft-topic').value = source.contentType || '';
  $('#growth-draft-kind').value = 'POST'; syncGrowthDraftActions(); $('#growth-draft-status').textContent = `원재료 선택 · ${source.sourceType}`;
  toast('원재료를 불러왔습니다. AI 추천은 버튼을 눌렀을 때만 실행됩니다.', 'success');
}
async function analyzeGrowthStrategy() {
  const buttonElement = $('#growth-strategy-button'); const target = $('#growth-strategy-result');
  if (buttonElement.disabled) return; buttonElement.disabled = true; target.hidden = false; target.replaceChildren(el('p', 'muted', '실측 지표를 바탕으로 다음 실험을 정리하고 있습니다.'));
  try { const data = await api('/api/growth/analytics/strategy', { method: 'POST', body: '{}' }); target.replaceChildren(el('strong', '', data.summary));
    [['관찰', data.observations], ['다음 실험', data.nextExperiments], ['주의', data.cautions]].forEach(([title, items]) => { if (!items?.length) return; const section = el('div'); section.append(el('strong', '', title)); const list = el('ul'); items.forEach(item => list.append(el('li', '', item))); section.append(list); target.append(section); });
    toast(`분석 완료 · AI 호출 ${data.aiCalls}회${data.cached ? ' (캐시)' : ''}`, 'success');
  } catch (error) { target.replaceChildren(el('p', 'danger', error.message)); }
  finally { buttonElement.disabled = false; }
}
async function generateGrowthRecommendations(regenerate = false) {
  const sourceText = $('#growth-source-text').value; if (sourceText.trim().length < 80) return toast('아이디어를 만들 원문을 80자 이상 입력해주세요.', 'danger');
  const target = $('#growth-ai-results'); target.hidden = false; target.replaceChildren(el('p', 'muted', 'AI가 독자 관점 3가지를 검토하고 있습니다.'));
  try { const result = await api('/api/growth/recommendations', { method: 'POST', body: JSON.stringify({ title: $('#growth-draft-title').value, topic: $('#growth-draft-topic').value, sourceText, regenerate }) }); state.growthRecommendations = result.items || []; target.replaceChildren();
    state.growthRecommendations.forEach((item, index) => { const card = el('article', 'growth-recommendation'); card.append(el('span', 'chip', `${index + 1} · ${item.type} · ${item.audience}`), el('h3', '', item.angle), el('p', 'growth-hook', item.hook), el('p', '', item.content), el('p', 'muted', item.rationale)); card.append(button('이 제안 편집하기', () => { state.growthDraftId = null; $('#growth-draft-kind').value = 'POST'; syncGrowthDraftActions(); $('#growth-draft-title').value = item.title || 'Growth 제안'; $('#growth-draft-content').value = item.content; $('#growth-draft-status').textContent = '추천 불러옴 · 저장 전'; }, 'secondary')); target.append(card); });
    if (regenerate) target.append(button('이전 결과로 되돌리기', () => generateGrowthRecommendations(false), 'text-button'));
    else target.append(button('새 관점으로 다시 생성 (AI 1회)', () => generateGrowthRecommendations(true), 'secondary'));
    toast(`추천 ${state.growthRecommendations.length}개를 만들었습니다. AI 호출 ${result.aiCalls}회 · 후보는 자동 생성되지 않았습니다.`, 'success');
  } catch (error) { target.replaceChildren(el('p', 'danger', error.message)); toast(error.message, 'danger'); }
}
async function reviewGrowthDraft() {
  try { const draft = await persistGrowthDraft(); const result = await api(`/api/growth/drafts/${encodeURIComponent(draft.id)}/review`, { method: 'POST', body: '{}' }); const review = result.review; const target = $('#growth-review-result'); target.replaceChildren(el('strong', '', `편집 참고 점수 ${review.score}/100 · 실제 조회수 예측 아님`), el('p', '', review.verdict || ''), el('p', '', `강점: ${(review.strengths || []).join(' · ') || '없음'}`), el('p', '', `개선점: ${(review.issues || []).join(' · ') || '없음'}`), el('p', '', `수정 제안: ${(review.fixes || []).join(' · ') || '없음'}`));
    if (review.revisedContent) target.append(button('개선안 초안에 적용', () => { $('#growth-draft-content').value = review.revisedContent; $('#growth-review-result').hidden = true; }, 'secondary'));
    target.hidden = false; toast(`품질 검토를 저장했습니다. AI 호출 ${result.aiCalls}회 · 후보는 생성하지 않았습니다.`, 'success'); await loadGrowthDrafts();
  } catch (error) { toast(error.message, 'danger'); }
}
async function rewriteGrowthDraft() {
  try { const draft = await persistGrowthDraft(); const action = $('#growth-rewrite-action').value; const result = await api(`/api/growth/drafts/${encodeURIComponent(draft.id)}/rewrite`, { method: 'POST', body: JSON.stringify({ action }) }); state.growthPendingVersion = result.version; const target = $('#growth-version-result'); target.replaceChildren(el('strong', '', `버전 ${result.version} 제안 · ${result.rationale || ''}`), el('p', '', result.content));
    if (result.duplicateWarnings?.length) target.append(el('p', 'warning', `기존 초안/게시물과 비슷한 부분이 있습니다. (${result.duplicateWarnings.map(item => `${Math.round(item.similarity * 100)}%`).join(', ')})`));
    target.append(button('이 버전을 초안에 적용', async () => {
      try { const applied = await api(`/api/growth/drafts/${encodeURIComponent(draft.id)}/apply-version`, { method: 'POST', body: JSON.stringify({ version: result.version }) }); $('#growth-draft-content').value = applied.content; target.hidden = true; await loadGrowthDrafts(); toast('새 버전을 적용했습니다. 원본은 버전 이력에 보존됩니다.', 'success'); } catch (error) { toast(error.message, 'danger'); }
    }, 'primary'));
    target.hidden = false; toast(`새 버전 제안 완료 · AI 호출 ${result.aiCalls}회 · 적용 전 초안은 보존됩니다.`, 'success');
  } catch (error) { toast(error.message, 'danger'); }
}
async function promoteGrowthDraft() {
  try {
    const payload = currentGrowthDraftPayload();
    if (payload.kind !== 'POST') throw new Error('답글·인용 초안은 게시 후보로 자동 등록할 수 없습니다. 게시글 유형 초안만 기존 후보 관리로 보낼 수 있습니다.');
    const draft = await persistGrowthDraft();
    const input = await api('/api/content-inputs', { method: 'POST', body: JSON.stringify({ title: payload.title || 'Growth Studio 초안', content: payload.content, sourceType: 'GrowthStudio', sourceId: `growth:${draft.id}`, contentType: payload.topic || 'Growth Studio', mode: 'Direct' }) });
    if (input.duplicate) throw new Error('동일한 원재료가 이미 Inbox에 있습니다. Inbox에서 상태를 확인해주세요.');
    const created = await api(`/api/inbox/${encodeURIComponent(input.id)}/direct-candidate`, { method: 'POST', body: '{}' });
    await api(`/api/growth/drafts/${encodeURIComponent(draft.id)}/promoted`, { method: 'POST', body: JSON.stringify({ contentInputId: input.id, candidateId: created.candidate.id }) });
    toast('기존 후보 관리에 Pending 후보로 등록했습니다. 승인 전에는 게시되지 않습니다.', 'success'); await loadGrowthDrafts();
  } catch (error) { toast(error.message, 'danger'); }
}
async function createGrowthSeries() { try { const result = await api('/api/growth/series', { method: 'POST', body: JSON.stringify({ title: $('#growth-series-title').value.trim(), description: $('#growth-series-description').value.trim() }) }); $('#growth-series-title').value = ''; $('#growth-series-description').value = ''; await loadGrowthSeries(); toast(`시리즈 “${result.title}”을 만들었습니다.`, 'success'); } catch (error) { toast(error.message, 'danger'); } }
async function loadGrowthSeries() {
  const data = await api('/api/growth/series'); state.growthSeries = data.items || []; const target = $('#growth-series-list'); target.replaceChildren();
  if (!state.growthSeries.length) return target.append(el('p', 'muted', '시리즈가 없습니다.'));
  state.growthSeries.forEach(item => { const card = el('article', 'growth-series-card'); const entries = el('div', 'growth-series-entries'); card.append(el('strong', '', item.title), el('p', '', item.description || '소개 없음'), el('span', 'chip', `${item.entry_count || 0}개 회차 · ${item.status}`));
    if (item.status === 'Active') card.append(button('다음 회차 아이디어 (AI 1회)', async () => {
      try { entries.replaceChildren(el('p', 'muted', '시리즈 흐름을 검토하고 있습니다.')); const idea = await api(`/api/growth/series/${encodeURIComponent(item.id)}/next-recommendation`, { method: 'POST', body: '{}' });
        entries.replaceChildren(el('strong', '', idea.title), el('span', 'chip', `${idea.topic || item.title} · ${idea.angle || '새 관점'}`), el('p', '', idea.content), button('이 소재로 초안 열기', () => {
          state.growthDraftId = null; $('#growth-draft-title').value = idea.title; $('#growth-draft-topic').value = idea.topic || item.title; $('#growth-draft-kind').value = 'POST'; syncGrowthDraftActions();
          $('#growth-draft-content').value = idea.content; $('#growth-source-text').value = `${item.title}\n${item.description || ''}`; $('#growth-draft-status').textContent = '시리즈 아이디어 · 저장 전'; setGrowthPage('drafts');
        }, 'secondary'));
        toast(`다음 회차 제안 완료 · AI 호출 ${idea.aiCalls}회${idea.cached ? ' (캐시)' : ''}`, 'success');
      } catch (error) { entries.replaceChildren(el('p', 'danger', error.message)); }
    }, 'secondary'));
    card.append(button(state.growthDraftId ? '현재 초안을 회차로 추가' : '빈 회차 추가', async () => { try { const body = state.growthDraftId ? { draftId: state.growthDraftId, title: $('#growth-draft-title').value || item.title } : { title: '새 회차' }; await api(`/api/growth/series/${encodeURIComponent(item.id)}/entries`, { method: 'POST', body: JSON.stringify(body) }); await loadGrowthSeries(); toast('시리즈에 회차를 추가했습니다.', 'success'); } catch (error) { toast(error.message, 'danger'); } }, 'secondary'));
    card.append(button('회차 보기', async () => { try { const result = await api(`/api/growth/series/${encodeURIComponent(item.id)}`); entries.replaceChildren(); if (!result.entries.length) entries.append(el('p', 'muted', '아직 회차가 없습니다.')); result.entries.forEach(entry => entries.append(el('div', 'growth-series-entry', `${entry.entry_order}. ${entry.title} · ${entry.status}`))); } catch (error) { toast(error.message, 'danger'); } }, 'text-button'));
    card.append(button(item.status === 'Paused' ? '시리즈 다시 켜기' : '시리즈 일시 중지', async () => { try { await api(`/api/growth/series/${encodeURIComponent(item.id)}`, { method: 'PUT', body: JSON.stringify({ title: item.title, description: item.description, status: item.status === 'Paused' ? 'Active' : 'Paused' }) }); await loadGrowthSeries(); } catch (error) { toast(error.message, 'danger'); } }, 'text-button'), entries);
    target.append(card);
  });
}

document.querySelectorAll('.bottom-nav button').forEach(item => item.addEventListener('click', () => switchTab(item.dataset.tab)));
document.querySelectorAll('.growth-tabs button').forEach(item => item.addEventListener('click', () => setGrowthPage(item.dataset.growthTab)));
$('#growth-enable').addEventListener('click', enableGrowth); $('#growth-save-settings').addEventListener('click', saveGrowthSettings); $('#growth-refresh').addEventListener('click', loadGrowth);
$('#growth-add-keyword').addEventListener('click', addGrowthKeyword); $('#growth-load-trends').addEventListener('click', loadGrowthTrends);
$('#growth-delete-all-trends').addEventListener('click', deleteAllGrowthTrends);
$('#growth-public-trends-refresh').addEventListener('click', refreshGrowthPublicTrends);
$('#growth-public-trends-delete').addEventListener('click', deleteGrowthPublicTrends);
$('#growth-public-trends-category').addEventListener('change', loadGrowthPublicTrends); $('#growth-public-trends-source').addEventListener('change', loadGrowthPublicTrends);
$('#growth-public-trends-draft').addEventListener('click', createGrowthPublicTrendDraft);
$('#growth-threads-check').addEventListener('click', checkGrowthThreadsConnection);
$('#growth-toggle-ignored').addEventListener('click', () => { state.growthShowIgnored = !state.growthShowIgnored; loadGrowthTrends(); });
$('#growth-load-sources').addEventListener('click', loadGrowthSources); $('#growth-import-source').addEventListener('click', importGrowthSource); $('#growth-strategy-button').addEventListener('click', analyzeGrowthStrategy);
$('#growth-generate-recommendations').addEventListener('click', generateGrowthRecommendations); $('#growth-save-draft').addEventListener('click', async () => { try { await persistGrowthDraft(); toast('초안을 저장했습니다. 자동 게시되지 않습니다.', 'success'); } catch (error) { toast(error.message, 'danger'); } });
$('#growth-review-draft').addEventListener('click', reviewGrowthDraft); $('#growth-rewrite-draft').addEventListener('click', rewriteGrowthDraft); $('#growth-promote-draft').addEventListener('click', promoteGrowthDraft);
$('#growth-draft-kind').addEventListener('change', syncGrowthDraftActions); syncGrowthDraftActions();
$('#growth-create-series').addEventListener('click', createGrowthSeries); $('#growth-load-drafts').addEventListener('click', loadGrowthDrafts); $('#growth-load-recycle').addEventListener('click', loadGrowthRecycleSources);
document.querySelectorAll('[data-action="refresh"]').forEach(item => item.addEventListener('click', () => switchTab(state.tab, false)));
$('#process-content').addEventListener('click', processContent); $('#direct-candidate-content').addEventListener('click', directCandidateContent); $('#process-inbox-ai').addEventListener('click', startInboxAi); $('#confirm-inbox-ai').addEventListener('click', confirmInboxAi); $('#ignore-inbox').addEventListener('click', ignoreInbox);
['#input-title','#input-content','#input-instruction','#input-source','#input-type'].forEach(selector => $(selector).addEventListener('input', () => { clearTimeout(saveDraft.timer); saveDraft.timer = setTimeout(saveDraft, 350); }));
$('#markdown-files').addEventListener('change', async event => { state.files = [...event.target.files]; const target = $('#upload-preview'); target.replaceChildren(); for (const file of state.files) { const text = await file.text(); const item = el('div', 'file-preview-item'); item.append(el('strong', '', file.name), el('p', '', text.slice(0, 180).replace(/\s+/g, ' '))); target.append(item); } target.hidden = !state.files.length; toast(`${state.files.length}개 파일을 선택했습니다. 등록 전 AI 호출은 없습니다.`); });
document.querySelectorAll('[data-inbox-source]').forEach(item => item.addEventListener('click', async () => { state.inboxSource = item.dataset.inboxSource; document.querySelectorAll('[data-inbox-source]').forEach(button => button.classList.toggle('active', button === item)); await loadContentHistory(); }));
$('#candidate-search').addEventListener('input', () => { clearTimeout(loadCandidates.timer); loadCandidates.timer = setTimeout(() => { state.candidatePage = 1; loadCandidates(); }, 350); }); $('#candidate-date').addEventListener('change', () => { state.candidatePage = 1; loadCandidates(); });
$('#select-all').addEventListener('change', event => { state.candidates.forEach(item => { if (item.status !== 'Published') event.target.checked ? state.selected.add(item.id) : state.selected.delete(item.id); }); renderCandidates(); });
$('#selection-clear').addEventListener('click', () => { state.selected.clear(); $('#bulk-result').hidden = true; renderCandidates(); }); $('#merge-button').addEventListener('click', openMerge); $('#regenerate-merge').addEventListener('click', regenerateMerge); $('#save-merge').addEventListener('click', saveMerge); $('#ai-test-connection').addEventListener('click', testAiConnection);
$('#ai-provider').addEventListener('change', refreshAiProviderControls);
$('#local-ai-provider-model').addEventListener('change', () => {
  state.aiProviderModel = $('#local-ai-provider-model').value;
  $('#local-ai-model').value = state.aiProviderModel;
});
$('#local-ai-model').addEventListener('change', () => {
  const model = $('#local-ai-model').value; if (!model) return;
  $('#local-ai-provider-model').value = model; state.aiProviderModel = model;
});
$('#local-ai-mode').addEventListener('change', updateLocalAiModeHelp);
$('#local-ai-agent').addEventListener('change', () => loadLocalAiPanel($('#local-ai-agent').value)
  .catch(error => { $('#local-ai-status').textContent = `Agent 모델 목록을 불러오지 못했습니다: ${error.message}`; }));
$('#local-ai-refresh').addEventListener('click', () => loadLocalAiPanel().catch(error => toast(error.message, 'danger')));
$('#local-ai-save').addEventListener('click', saveLocalAiSettings);
$('#local-ai-enabled').addEventListener('change', () => { const enabled = $('#local-ai-enabled').checked; $('#local-ai-growth-enabled').disabled = !enabled; $('#local-ai-fallback-enabled').disabled = !enabled; if (!enabled) { $('#local-ai-growth-enabled').checked = false; $('#local-ai-fallback-enabled').checked = false; } });
$('#local-ai-run-test').addEventListener('click', startLocalAiTest);
$('#local-ai-cancel-test').addEventListener('click', cancelLocalAiTest);
$('#local-ai-run-benchmark').addEventListener('click', startLocalAiBenchmark);
document.querySelectorAll('[data-bulk]').forEach(item => item.addEventListener('click', () => bulkAction(item.dataset.bulk))); $('#notification-button').addEventListener('click', openNotifications); $('#settings-button').addEventListener('click', openSettings); $('#save-settings').addEventListener('click', saveSettings); $('#enable-push').addEventListener('click', enablePush); $('#prompt-key').addEventListener('change', loadPromptEditor); $('#save-prompt-draft').addEventListener('click', savePromptDraft); $('#test-prompt').addEventListener('click', testPrompt); $('#activate-prompt').addEventListener('click', activatePrompt); $('#logout-button').addEventListener('click', logoutApp);
$('#emergency-stop-button').addEventListener('click', toggleEmergencyStop);
document.querySelectorAll('[data-write-page]').forEach(item => item.addEventListener('click', () => setWritePage(item.dataset.writePage)));
document.querySelectorAll('[data-goto]').forEach(item => item.addEventListener('click', () => { state.writePage = 'candidates'; switchTab(item.dataset.goto); }));
$('#growth-button').addEventListener('click', () => switchTab('growth'));
$('#flower-upload').addEventListener('click', uploadFlowers); $('#flower-make-post').addEventListener('click', makeFlowerPost); $('#flower-refresh').addEventListener('click', () => loadFlowers().catch(error => toast(error.message, 'danger')));
$('#xp-check').addEventListener('click', async () => { const target = $('#xp-check-result'); target.textContent = '확인 중…'; try { await api('/api/crosspost/settings', { method: 'PUT', body: JSON.stringify({ userId: $('#xp-user-id').value.trim() }) }); const r = await api('/api/crosspost/check'); target.textContent = `@${r.account.username} 연결됨 · 24시간 게시 ${r.limit.usage}/${r.limit.total}`; target.className = 'success'; } catch (error) { target.textContent = `연결 실패 · ${error.data?.detail || error.message}`; target.className = 'danger'; } });
$('#ig-check').addEventListener('click', async () => { const target = $('#ig-check-result'); target.textContent = '확인 중…'; try { if (!$('#ig-user-id').value.trim()) { const found = await api('/api/flower/instagram/discover', { method: 'POST', body: '{}' }); $('#ig-user-id').value = found.account.id; } else await api('/api/flower/settings', { method: 'PUT', body: JSON.stringify({ instagramUserId: $('#ig-user-id').value.trim() }) }); const r = await api('/api/flower/instagram/check'); target.textContent = `@${r.account.username} 연결됨 · 24시간 게시 ${r.limit.usage}/${r.limit.total}`; target.className = 'success'; } catch (error) { target.textContent = `연결 실패 · ${error.data?.detail || error.message}`; target.className = 'danger'; } });
$('#edit-content').addEventListener('input', updateEditMeta); $('#edit-save').addEventListener('click', saveEditDialog); $('#schedule-save').addEventListener('click', saveScheduleDialog);
window.addEventListener('hashchange', () => switchTab(location.hash.replace('#', '').split('/')[0], false));
window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js');
navigator.serviceWorker?.addEventListener('message', event => { if (event.data?.type === 'refresh') switchTab(state.tab, false); });
const shared = new URLSearchParams(location.search); if (shared.has('text') || shared.has('url')) { $('#input-title').value = shared.get('title') || ''; $('#input-content').value = [shared.get('text'), shared.get('url')].filter(Boolean).join('\n'); state.tab = 'write'; state.writePage = 'new'; }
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
$('#input-content').addEventListener('input', updateInputCounter);
$('#flower-caption-save').addEventListener('click', async () => { try { await api('/api/flower/settings', { method: 'PUT', body: JSON.stringify({ captionSections: { meaning: $('#cap-meaning').checked, care: $('#cap-care').checked, question: $('#cap-question').checked, hashtags: $('#cap-hashtags').checked }, captionExtra: $('#cap-extra').value, aiNoticeEnabled: $('#ai-notice-enabled').checked, aiNoticeText: $('#ai-notice-text').value }) }); toast('캡션 설정을 저장했어요.', 'success'); } catch (error) { toast(error.message, 'danger'); } });
$('#metrics-refresh').addEventListener('click', async () => { try { toast('팔로워·성과를 수집하는 중…'); const result = await api('/api/metrics/collect', { method: 'POST', body: '{}' }); const bad = Object.entries(result.followers || {}).filter(([, value]) => value !== 'ok'); toast(bad.length ? `일부 수집 실패: ${bad.map(([key, value]) => `${key} ${value}`).join(' · ').slice(0, 160)}` : '수집했어요.', bad.length ? 'danger' : 'success'); await loadMetrics(); await loadHome(); } catch (error) { toast(error.message, 'danger'); } });
async function loadComments() {
  const data = await api('/api/comments'); const list = $('#comment-list'); list.replaceChildren();
  $('#comment-unsupported').textContent = `API로 할 수 없는 것: ${data.unsupported.join(' · ')}`;
  if (!data.comments.length) { list.append(el('p', 'muted', '확인할 새 댓글이 없어요.')); return; }
  data.comments.forEach(item => {
    const card = el('div', 'compact-item'); card.append(el('strong', '', `${item.category === 'NOTIFY_ONLY' ? '⚠ 문의·구매·협업 · ' : ''}@${item.author || '?'} · ${item.postTitle || ''}`.slice(0, 80)), el('p', '', item.text));
    if (item.lastError) card.append(el('p', 'warning', item.lastError));
    const area = document.createElement('textarea'); area.rows = 2; area.maxLength = 300; area.value = item.draftReply || ''; area.placeholder = item.category === 'NOTIFY_ONLY' ? '문의성 댓글은 직접 쓴 답글만 보낼 수 있어요' : '답글을 쓰거나 초안을 고치세요'; card.append(area);
    const row = el('div', 'button-row'); const send = el('button', 'primary', '승인하고 답글 보내기'); const skip = el('button', 'secondary', '무시');
    send.type = skip.type = 'button';
    send.addEventListener('click', async () => { const text = area.value.trim(); if (!text) { toast('답글 내용을 입력하세요.', 'danger'); return; } if (!confirm(`@${item.author || ''}에게 이 답글을 보낼까요?\n\n${text}`)) return; try { await api(`/api/comments/${encodeURIComponent(item.id)}/approve`, { method: 'POST', body: JSON.stringify({ text }) }); toast('답글을 보냈어요.', 'success'); await loadComments(); } catch (error) { toast(error.message, 'danger'); await loadComments(); } });
    skip.addEventListener('click', async () => { await api(`/api/comments/${encodeURIComponent(item.id)}/ignore`, { method: 'POST', body: '{}' }); await loadComments(); });
    row.append(send, skip); card.append(row); list.append(card);
  });
}
$('#comments-refresh').addEventListener('click', async () => { try { toast('댓글을 확인하는 중…'); const result = await api('/api/comments/collect', { method: 'POST', body: '{}' }); const errors = Object.entries(result.errors || {}); toast(errors.length ? `일부 실패: ${errors.map(([key, value]) => `${key} ${value}`).join(' · ').slice(0, 160)}` : `새 댓글 ${result.newComments}건`, errors.length ? 'danger' : 'success'); await loadComments(); await loadHome(); } catch (error) { toast(error.message, 'danger'); } });
async function loadTokens() {
  const data = await api('/api/tokens'); const list = $('#token-list'); list.replaceChildren();
  if (!data.tokens.length) list.append(el('p', 'muted', '발급된 토큰이 없어요.'));
  data.tokens.forEach(token => {
    const dead = token.revokedAtUtc || Date.parse(token.expiresAtUtc) <= Date.now(); const card = el('div', 'compact-item');
    card.append(el('strong', '', `${token.name} · ${token.prefix}…${dead ? ' (폐기/만료)' : ''}`), el('p', 'muted', `범위 ${token.scopes.join(', ')} · 만료 ${fmt(token.expiresAtUtc)} · 마지막 사용 ${token.lastUsedAtUtc ? fmt(token.lastUsedAtUtc) : '없음'}${token.revokeAfterUtc ? ` · 교체됨(${fmt(token.revokeAfterUtc)}까지 유효)` : ''}`));
    if (!dead) { const row = el('div', 'button-row'); const rotate = el('button', 'secondary', '교체'); const revoke = el('button', 'secondary', '폐기'); rotate.type = revoke.type = 'button';
      rotate.addEventListener('click', async () => { const created = await api(`/api/tokens/${token.id}/rotate`, { method: 'POST', body: '{}' }); showNewToken(created.token); await loadTokens(); });
      revoke.addEventListener('click', async () => { if (!confirm('이 토큰을 폐기할까요? 바로 사용할 수 없게 돼요.')) return; await api(`/api/tokens/${token.id}/revoke`, { method: 'POST', body: '{}' }); await loadTokens(); });
      row.append(rotate, revoke); card.append(row); }
    list.append(card);
  });
  const sk = data.staticKey; const phaseText = { full: '정상 사용 중', read_only: '읽기 전용으로 전환됨', disabled: '차단됨' }[sk.phase];
  $('#static-key-note').textContent = sk.demoteAtUtc ? `기존 정적 키: ${phaseText} · 읽기 전용 ${fmt(sk.demoteAtUtc)} · 완전 차단 ${fmt(sk.sunsetAtUtc)}` : '기존 정적 키: 첫 토큰을 발급하면 14일 뒤 읽기 전용, 30일 뒤 차단 일정이 시작돼요.';
  const audit = $('#audit-list'); audit.replaceChildren(); data.audit.forEach(row => audit.append(el('p', 'tiny-status', `${fmt(row.t)} · ${row.actor} · ${row.method} ${row.path} → ${row.status}`)));
}
function showNewToken(value) { $('#token-new').hidden = false; $('#token-new-value').value = value; }
$('#token-issue').addEventListener('click', async () => {
  const scopes = [...document.querySelectorAll('.token-scope')].filter(box => box.checked).map(box => box.value); const name = $('#token-name').value.trim();
  if (!name || !scopes.length) { toast('이름과 범위를 하나 이상 선택하세요.', 'danger'); return; }
  if (scopes.some(scope => scope !== 'schedule:read') && !confirm(`쓰기 권한(${scopes.filter(scope => scope !== 'schedule:read').join(', ')})이 포함된 토큰을 발급할까요?`)) return;
  try { const created = await api('/api/tokens', { method: 'POST', body: JSON.stringify({ name, scopes, days: Number($('#token-days').value) || 90 }) }); showNewToken(created.token); $('#token-name').value = ''; await loadTokens(); } catch (error) { toast(error.message, 'danger'); }
});
$('#token-copy').addEventListener('click', async () => { try { await navigator.clipboard.writeText($('#token-new-value').value); toast('복사했어요.', 'success'); } catch { $('#token-new-value').select(); toast('직접 복사하세요.'); } });
document.getElementById('settings-dialog').addEventListener('close', () => { $('#token-new-value').value = ''; $('#token-new').hidden = true; });
$('#settings-button').addEventListener('click', () => { loadTokens().catch(() => {}); });
$('#metrics-diagnose').addEventListener('click', async () => { const out = $('#diag-output'); out.textContent = '진단 중…'; try { const data = await api('/api/metrics/diagnose', { method: 'POST', body: JSON.stringify({ objectId: $('#diag-object').value.trim() }) }); const lines = []; for (const [account, calls] of Object.entries(data)) { if (!Array.isArray(calls)) { lines.push(`${account}: ${JSON.stringify(calls)}`); continue; } lines.push(`[${account}]`); calls.forEach(call => lines.push(`${call.ok ? 'OK ' : 'ERR'} ${call.name}${call.ok ? '' : ` → ${call.status} code ${call.error?.code ?? '?'}${call.error?.subcode ? '/' + call.error.subcode : ''} ${call.error?.message ?? ''}`}`)); } out.textContent = lines.join('\n'); } catch (error) { out.textContent = error.message; } });
