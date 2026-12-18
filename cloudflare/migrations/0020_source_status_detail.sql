-- 수집 소스 상태: 오류 원문, 오류 발생 시각, 연속 실패 횟수를 보존한다.
ALTER TABLE source_status ADD COLUMN last_error_detail TEXT;
ALTER TABLE source_status ADD COLUMN last_error_at_utc TEXT;
ALTER TABLE source_status ADD COLUMN consecutive_failures INTEGER NOT NULL DEFAULT 0;
