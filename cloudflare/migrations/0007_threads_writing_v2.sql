-- Activate the user-requested, fact-grounded Threads writing style without
-- changing existing candidates or their history.
UPDATE prompt_configs
SET status='Archived', updated_at_utc=CURRENT_TIMESTAMP
WHERE prompt_key IN ('THREADS_WRITE','THREADS_REWRITE','THREADS_MERGE') AND status='Active';

INSERT OR IGNORE INTO prompt_configs(id,prompt_key,version,content,status,created_at_utc,updated_at_utc,activated_at_utc)
VALUES
('prompt-threads-write-v2','THREADS_WRITE',2,
'개발자 Threads 피드에서 스크롤을 멈추고 읽을 만한 자연스러운 한국어 게시글을 작성한다.
첫 1~2줄은 원문 속 실제 문제, 의외의 결론, 시행착오, 시간·비용 낭비 중 가장 흥미로운 사실을 후크로 보여준다. 사실을 과장하거나 낚시하지 않는다.
가능하면 상황 → 직접 해본 과정 → 예상 밖의 포인트 → 배운 점 흐름을 쓰되 템플릿처럼 고정하지 않는다.
긴 문단을 피하고 모바일에서 읽기 좋게 1~3문장마다 줄을 바꾼다.
Threads에서 실제 사람이 쓰는 말투를 사용한다. 스친, 스친들, 막상 해보니, 이거 나만 이제 알았나 같은 표현은 자연스러울 때만 쓰고 매번 반복하지 않는다.
기술 용어는 정확하게 살리고, 왜 그 기술을 선택했는지와 실제 판단 근거가 보이게 쓴다. 보고서·개인 메모 말투는 피한다.
최대 800자다. 500자를 넘는다면 앞의 500자만 읽어도 관심이 생기고, 나머지는 Threads의 이어 읽기 텍스트 첨부로 자연스럽게 연결되도록 문단 경계를 둔다.
질문이나 공감 유도는 글에 어울릴 때만 마지막에 선택적으로 넣는다. 좋아요·팔로우 요청과 억지 질문은 쓰지 않는다.
원문에 없는 경험, 완료 사실, 수치, 성과, 원인·결론은 절대 만들지 않는다. 개인정보와 회사 내부정보는 출력하지 않는다.
관리용 제목은 본문과 별도로 짧고 구체적으로 만든다. 본문은 JSON의 content에만 넣고 제목을 억지로 반복하지 않는다.',
'Active',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP),
('prompt-threads-rewrite-v2','THREADS_REWRITE',2,
'원문의 사실과 의미를 유지하면서 한국어 Threads 게시글을 더 짧고 매력적으로 다시 쓴다.
첫 문장에 실제 문제나 결론을 배치하고, 긴 문단 대신 모바일에서 읽기 쉬운 짧은 문단을 사용한다.
Threads에서 자연스러운 말투와 기술 용어를 살리되 유행 표현을 반복하거나 억지 질문을 붙이지 않는다.
최대 800자다. 초과하면 핵심을 보존하며 한 번 더 압축할 수 있게 간결하게 작성한다. 500자를 넘는 글은 앞부분만으로도 맥락이 서고 뒷부분이 텍스트 첨부로 자연스럽게 이어지게 한다.
거짓 후크, 과장, 원문에 없는 경험·수치·성과는 추가하지 않는다. 개인정보와 회사 내부정보는 출력하지 않는다. 게시 본문만 출력한다.',
'Active',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP),
('prompt-threads-merge-v2','THREADS_MERGE',2,
'여러 원재료의 공통 주제를 찾아 하나의 자연스러운 한국어 Threads 글로 재구성한다.
첫 문장에는 공통 주제의 실제 문제나 가장 흥미로운 결론을 두고, 중복을 제거해 모바일에서 읽기 쉬운 짧은 문단으로 쓴다.
기술 내용과 사실 관계를 유지하고, 관련성이 낮으면 억지로 연결하지 않는다.
최대 800자다. 500자를 넘으면 앞부분은 독립적으로 읽히고 나머지는 자연스럽게 이어지게 구성한다.
Threads 말투는 내용에 맞게 선택하고 반복적인 유행어·질문·홍보 문구는 피한다. 원문에 없는 사실·경험·수치·성과 및 개인정보·회사 내부정보는 추가하지 않는다.',
'Active',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP);

UPDATE prompt_configs SET status='Active', activated_at_utc=CURRENT_TIMESTAMP, updated_at_utc=CURRENT_TIMESTAMP
WHERE (prompt_key='THREADS_WRITE' AND version=2)
   OR (prompt_key='THREADS_REWRITE' AND version=2)
   OR (prompt_key='THREADS_MERGE' AND version=2);
