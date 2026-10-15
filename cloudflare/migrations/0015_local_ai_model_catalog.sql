-- Adds models currently present in the user's local Ollama inventory.
-- INSERT OR IGNORE preserves any labels the user has already customized.
INSERT OR IGNORE INTO local_ai_model_metadata
  (model_id,display_name,grade,category,description,recommended_tasks_json,caution,generation_enabled,auto_select,sort_order,updated_at_utc)
VALUES
  ('qwen3.5:27b','Qwen3.5 27B','최고급 · 미검증','범용·분석',
    '로컬 Ollama 목록에 설치된 것으로 확인된 모델. 생성·분석 용도로 직접 선택할 수 있습니다.',
    '["TECHNICAL_ANALYSIS","CODE_REVIEW","CONTENT_SUMMARY","CONTENT_GENERATION"]',
    'SocialAI 프롬프트 품질·속도·실행 메모리는 미측정입니다. 직접 선택 후 승인된 테스트로 확인하세요.',1,0,25,CURRENT_TIMESTAMP),
  ('gpt-oss:20b','GPT-OSS 20B','고급 · 미검증','범용·추론',
    '로컬 Ollama 목록에 설치된 것으로 확인된 모델. 직접 선택해 SocialAI·Growth Studio 작업에 사용할 수 있습니다.',
    '["TECHNICAL_ANALYSIS","CONTENT_PLANNING","CONTENT_SUMMARY","GENERAL_DRAFT"]',
    'SocialAI 프롬프트 품질·속도·실행 메모리는 미측정입니다. 직접 선택 후 승인된 테스트로 확인하세요.',1,0,55,CURRENT_TIMESTAMP);
