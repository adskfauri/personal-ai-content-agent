-- Additive Local AI Agent queue. Existing AI provider defaults and content state are unchanged.
CREATE TABLE IF NOT EXISTS local_ai_agents (
  agent_id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  last_seen_utc TEXT NOT NULL,
  runtime_ready INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS local_ai_agent_models (
  agent_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  modified_at_utc TEXT,
  seen_at_utc TEXT NOT NULL,
  PRIMARY KEY(agent_id, model_id),
  FOREIGN KEY(agent_id) REFERENCES local_ai_agents(agent_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS local_ai_model_metadata (
  model_id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  grade TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  recommended_tasks_json TEXT NOT NULL DEFAULT '[]',
  caution TEXT NOT NULL DEFAULT '',
  generation_enabled INTEGER NOT NULL DEFAULT 1,
  auto_select INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 100,
  updated_at_utc TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS local_ai_jobs (
  id TEXT PRIMARY KEY,
  job_type TEXT NOT NULL,
  action TEXT NOT NULL,
  model_id TEXT NOT NULL,
  prompt TEXT NOT NULL,
  max_tokens INTEGER NOT NULL,
  temperature REAL NOT NULL DEFAULT 0.4,
  status TEXT NOT NULL CHECK(status IN ('PENDING','RUNNING','COMPLETED','FAILED','CANCELLED','EXPIRED')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  retryable INTEGER NOT NULL DEFAULT 0,
  available_at_utc TEXT NOT NULL,
  agent_id TEXT,
  lease_token TEXT,
  lease_expires_at_utc TEXT,
  result_text TEXT,
  result_metadata_json TEXT,
  error_code TEXT,
  error_message TEXT,
  idempotency_key TEXT,
  cache_key TEXT,
  created_at_utc TEXT NOT NULL,
  started_at_utc TEXT,
  completed_at_utc TEXT,
  updated_at_utc TEXT NOT NULL,
  FOREIGN KEY(agent_id) REFERENCES local_ai_agents(agent_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_local_ai_jobs_idempotency
  ON local_ai_jobs(idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_local_ai_jobs_queue
  ON local_ai_jobs(status, available_at_utc, created_at_utc);
CREATE INDEX IF NOT EXISTS ix_local_ai_jobs_agent_lease
  ON local_ai_jobs(agent_id, status, lease_expires_at_utc);

CREATE TABLE IF NOT EXISTS local_ai_benchmarks (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL UNIQUE,
  model_id TEXT NOT NULL,
  scenario TEXT NOT NULL,
  cold_start INTEGER NOT NULL DEFAULT 0,
  load_duration_ms INTEGER,
  total_duration_ms INTEGER NOT NULL,
  output_tokens INTEGER,
  tokens_per_second REAL,
  cpu_usage_percent REAL,
  working_set_bytes INTEGER,
  gpu_used INTEGER,
  result_status TEXT NOT NULL,
  created_at_utc TEXT NOT NULL,
  FOREIGN KEY(job_id) REFERENCES local_ai_jobs(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ix_local_ai_benchmarks_model_date
  ON local_ai_benchmarks(model_id, created_at_utc DESC);

ALTER TABLE ai_usage ADD COLUMN local_ai_job_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS ux_ai_usage_local_ai_job
  ON ai_usage(local_ai_job_id) WHERE local_ai_job_id IS NOT NULL;

INSERT OR IGNORE INTO system_settings(setting_key,setting_value,updated_at_utc)
VALUES
  ('local_ai_enabled','false',CURRENT_TIMESTAMP),
  ('local_ai_growth_enabled','false',CURRENT_TIMESTAMP),
  ('local_ai_mode','QUALITY',CURRENT_TIMESTAMP),
  ('local_ai_selected_model','gemma4:31b',CURRENT_TIMESTAMP),
  ('local_ai_fallback_enabled','false',CURRENT_TIMESTAMP);

INSERT OR IGNORE INTO local_ai_model_metadata
  (model_id,display_name,grade,category,description,recommended_tasks_json,caution,generation_enabled,auto_select,sort_order,updated_at_utc)
VALUES
  ('gemma4:31b','Gemma 4 31B','최고급','글쓰기','고품질 Threads 글쓰기 후보 모델. 등급은 초기 분류이며 실측 품질 순위가 아닙니다.','["CONTENT_GENERATION","CONTENT_REWRITE","CONTENT_REVIEW"]','CPU 추론은 응답이 느릴 수 있습니다. 설치 태그와 실행 가능 여부는 로컬에서 확인해야 합니다.',1,1,10,CURRENT_TIMESTAMP),
  ('qwen3.5:35b-a3b','Qwen3.5 35B-A3B','최고급','종합 분석','복합 분석과 콘텐츠 기획에 우선 테스트할 후보 모델. 등급은 초기 분류입니다.','["TECHNICAL_ANALYSIS","CONTENT_PLANNING","GROWTH_STRATEGY","CONTENT_SUMMARY"]','MoE 구조라도 CPU 속도와 메모리 사용은 실측이 필요합니다.',1,1,20,CURRENT_TIMESTAMP),
  ('gemma4:26b','Gemma 4 26B','고급','글쓰기','Threads 콘텐츠 생성과 한국어 표현 개선용 기존 후보 모델.','["CONTENT_GENERATION","CONTENT_REWRITE","CONTENT_REVIEW"]','실제 설치된 Ollama 태그와 동작은 에이전트 연결 후 확인합니다.',1,1,30,CURRENT_TIMESTAMP),
  ('qwen3-coder:30b','Qwen3-Coder 30B','고급','코딩','개발 기록 분석과 기술 문서 요약용 후보 모델.','["TECHNICAL_ANALYSIS","CODE_REVIEW","CONTENT_SUMMARY"]','코드 모델이 일반 콘텐츠 작성에 적합한지는 별도 검증이 필요합니다.',1,0,40,CURRENT_TIMESTAMP),
  ('llama3.1:8b','Llama 3.1 8B','중간','범용','비교적 가벼운 요약과 일반 초안용 후보 모델.','["CONTENT_SUMMARY","GENERAL_DRAFT"]','품질과 속도는 실제 프롬프트로 비교해야 합니다.',1,1,50,CURRENT_TIMESTAMP),
  ('qwen2.5-coder:1.5b-base','Qwen2.5-Coder 1.5B Base','경량','코드','가벼운 코드 관련 실험용 모델.','["CODE_EXPERIMENT"]','Base 모델의 지시 이행과 콘텐츠 생성 적합성은 검증되지 않았으며 자동 선택에서 제외합니다.',1,0,60,CURRENT_TIMESTAMP),
  ('nomic-embed-text:latest','Nomic Embed Text','전용','임베딩·검색','유사 문서 검색과 중복 탐지에 쓰는 임베딩 전용 모델.','["EMBEDDING","SIMILARITY_SEARCH"]','대화나 게시글 생성 모델이 아닙니다.',0,0,90,CURRENT_TIMESTAMP);
