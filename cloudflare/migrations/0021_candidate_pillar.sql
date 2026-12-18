-- 새 글 등록 시 고른 주제 카테고리(홈 균형 지표의 pillar 이름). 비어 있으면 키워드로 자동 분류한다.
ALTER TABLE candidates ADD COLUMN pillar TEXT;
