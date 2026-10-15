export type LocalAiMode = "QUALITY" | "SPEED" | "AUTO" | "DIRECT";

export interface LocalAiModelMetadata {
  modelId: string;
  displayName: string;
  grade: string;
  category: string;
  description: string;
  recommendedTasks: string[];
  caution: string;
  generationEnabled: boolean;
  autoSelect: boolean;
  sortOrder: number;
}

export interface InstalledLocalAiModel {
  modelId: string;
  sizeBytes: number;
  modifiedAtUtc: string | null;
}

export interface LocalAiModelView extends LocalAiModelMetadata, InstalledLocalAiModel {
  installed: boolean;
  benchmark: null;
}

export const DEFAULT_LOCAL_AI_MODE: LocalAiMode = "QUALITY";

export const LOCAL_AI_MODEL_CATALOG: LocalAiModelMetadata[] = [
  { modelId: "gemma4:31b", displayName: "Gemma 4 31B", grade: "최고급", category: "글쓰기",
    description: "고품질 Threads 글쓰기 후보 모델. 등급은 초기 분류이며 실측 품질 순위가 아닙니다.",
    recommendedTasks: ["CONTENT_GENERATION", "CONTENT_REWRITE", "CONTENT_REVIEW"],
    caution: "CPU 추론은 응답이 느릴 수 있습니다.", generationEnabled: true, autoSelect: true, sortOrder: 10 },
  { modelId: "qwen3.5:35b-a3b", displayName: "Qwen3.5 35B-A3B", grade: "최고급", category: "종합 분석",
    description: "복합 분석과 콘텐츠 기획에 우선 테스트할 후보 모델. 등급은 초기 분류입니다.",
    recommendedTasks: ["TECHNICAL_ANALYSIS", "CONTENT_PLANNING", "GROWTH_STRATEGY", "CONTENT_SUMMARY"],
    caution: "MoE 구조라도 CPU 속도와 메모리 사용은 실측이 필요합니다.", generationEnabled: true, autoSelect: true, sortOrder: 20 },
  { modelId: "qwen3.5:27b", displayName: "Qwen3.5 27B", grade: "최고급 · 미검증", category: "범용·분석",
    description: "로컬 Ollama 목록에 설치된 것으로 확인된 모델. 생성·분석 용도로 직접 선택할 수 있습니다.",
    recommendedTasks: ["TECHNICAL_ANALYSIS", "CODE_REVIEW", "CONTENT_SUMMARY", "CONTENT_GENERATION"],
    caution: "현재 성능·지시 이행·실행 메모리는 미측정입니다. 직접 선택 후 승인된 테스트로 확인하세요.", generationEnabled: true, autoSelect: false, sortOrder: 25 },
  { modelId: "gemma4:26b", displayName: "Gemma 4 26B", grade: "고급", category: "글쓰기",
    description: "Threads 콘텐츠 생성과 한국어 표현 개선용 기존 후보 모델.",
    recommendedTasks: ["CONTENT_GENERATION", "CONTENT_REWRITE", "CONTENT_REVIEW"],
    caution: "실제 설치된 Ollama 태그와 동작은 에이전트 연결 후 확인합니다.", generationEnabled: true, autoSelect: true, sortOrder: 30 },
  { modelId: "qwen3-coder:30b", displayName: "Qwen3-Coder 30B", grade: "고급", category: "코딩",
    description: "개발 기록 분석과 기술 문서 요약용 후보 모델.",
    recommendedTasks: ["TECHNICAL_ANALYSIS", "CODE_REVIEW", "CONTENT_SUMMARY"],
    caution: "코드 모델이 일반 콘텐츠 작성에 적합한지는 별도 검증이 필요합니다.", generationEnabled: true, autoSelect: false, sortOrder: 40 },
  { modelId: "llama3.1:8b", displayName: "Llama 3.1 8B", grade: "중간", category: "범용",
    description: "비교적 가벼운 요약과 일반 초안용 후보 모델.",
    recommendedTasks: ["CONTENT_SUMMARY", "GENERAL_DRAFT"],
    caution: "품질과 속도는 실제 프롬프트로 비교해야 합니다.", generationEnabled: true, autoSelect: true, sortOrder: 50 },
  { modelId: "gpt-oss:20b", displayName: "GPT-OSS 20B", grade: "고급 · 미검증", category: "범용·추론",
    description: "로컬 Ollama 목록에 설치된 것으로 확인된 모델. 직접 선택해 SocialAI·Growth Studio 작업에 사용할 수 있습니다.",
    recommendedTasks: ["TECHNICAL_ANALYSIS", "CONTENT_PLANNING", "CONTENT_SUMMARY", "GENERAL_DRAFT"],
    caution: "실제 태그는 확인됐지만 SocialAI 프롬프트 품질·속도·메모리 호환성은 아직 측정하지 않았습니다.", generationEnabled: true, autoSelect: false, sortOrder: 55 },
  { modelId: "qwen2.5-coder:1.5b-base", displayName: "Qwen2.5-Coder 1.5B Base", grade: "경량", category: "코드",
    description: "가벼운 코드 관련 실험용 후보 모델.", recommendedTasks: ["CODE_EXPERIMENT"],
    caution: "Base 모델의 지시 이행과 콘텐츠 생성 적합성은 검증되지 않았으며 자동 선택에서 제외합니다.",
    generationEnabled: true, autoSelect: false, sortOrder: 60 },
  { modelId: "nomic-embed-text:latest", displayName: "Nomic Embed Text", grade: "전용", category: "임베딩·검색",
    description: "유사 문서 검색과 중복 탐지에 쓰는 임베딩 전용 모델.", recommendedTasks: ["EMBEDDING", "SIMILARITY_SEARCH"],
    caution: "대화나 게시글 생성 모델이 아닙니다.", generationEnabled: false, autoSelect: false, sortOrder: 90 },
];

export function isLocalAiMode(value: unknown): value is LocalAiMode {
  return value === "QUALITY" || value === "SPEED" || value === "AUTO" || value === "DIRECT";
}

export function mergeLocalAiModels(
  metadata: LocalAiModelMetadata[],
  installed: InstalledLocalAiModel[],
): LocalAiModelView[] {
  const metadataById = new Map(metadata.map((model) => [model.modelId, model]));
  const installedById = new Map(installed.map((model) => [model.modelId, model]));
  const ids = new Set([...metadataById.keys(), ...installedById.keys()]);
  return [...ids].map((modelId) => {
    const known = metadataById.get(modelId);
    const found = installedById.get(modelId);
    return {
      modelId,
      displayName: known?.displayName ?? modelId,
      grade: known?.grade ?? "미분류",
      category: known?.category ?? "기타",
      description: known?.description ?? "Ollama에서 발견된 미등록 모델입니다. 용도를 확인한 뒤 직접 선택할 수 있습니다.",
      recommendedTasks: known?.recommendedTasks ?? [],
      caution: known?.caution ?? "실측·안전 검증이 없어 자동 선택 대상에서 제외됩니다.",
      generationEnabled: known?.generationEnabled ?? !/embed|embedding/i.test(modelId),
      autoSelect: known?.autoSelect ?? false,
      sortOrder: known?.sortOrder ?? 1000,
      sizeBytes: found?.sizeBytes ?? 0,
      modifiedAtUtc: found?.modifiedAtUtc ?? null,
      installed: Boolean(found),
      benchmark: null,
    };
  }).sort((left, right) => left.sortOrder - right.sortOrder || left.displayName.localeCompare(right.displayName));
}

export function selectLocalAiModel(
  mode: LocalAiMode,
  selectedModelId: string,
  action: string,
  metadata: LocalAiModelMetadata[],
  installed: InstalledLocalAiModel[],
  measuredSpeed: Array<{ modelId: string; tokensPerSecond: number | null }> = [],
): string | null {
  const installedIds = new Set(installed.map((model) => model.modelId));
  const byId = new Map(metadata.map((model) => [model.modelId, model]));
  if (mode === "DIRECT") {
    const selected = byId.get(selectedModelId);
    if (!installedIds.has(selectedModelId) || selected?.generationEnabled === false || /embed|embedding/i.test(selectedModelId)) return null;
    return selectedModelId;
  }
  const candidates = [...installedIds].map((id) => byId.get(id)).filter((item): item is LocalAiModelMetadata =>
    Boolean(item?.generationEnabled && item.autoSelect));
  if (!candidates.length) return null;
  if (mode === "SPEED") {
    const sizes = new Map(installed.map((model) => [model.modelId, model.sizeBytes]));
    const measured = new Map(measuredSpeed.filter((item) => Number.isFinite(item.tokensPerSecond) && Number(item.tokensPerSecond) > 0)
      .map((item) => [item.modelId, Number(item.tokensPerSecond)]));
    if ([...measured.keys()].some((id) => installedIds.has(id))) {
      return candidates.sort((left, right) => (measured.get(right.modelId) ?? -1) - (measured.get(left.modelId) ?? -1)
        || (sizes.get(left.modelId) ?? Number.MAX_SAFE_INTEGER) - (sizes.get(right.modelId) ?? Number.MAX_SAFE_INTEGER))[0]?.modelId ?? null;
    }
    return candidates.sort((left, right) => (sizes.get(left.modelId) ?? Number.MAX_SAFE_INTEGER)
      - (sizes.get(right.modelId) ?? Number.MAX_SAFE_INTEGER))[0]?.modelId ?? null;
  }
  const taskPriority = taskPriorityFor(action);
  const taskFit = (model: LocalAiModelMetadata): number => {
    const index = taskPriority.findIndex((task) => model.recommendedTasks.includes(task));
    return index < 0 ? 0 : taskPriority.length - index;
  };
  const grade = (model: LocalAiModelMetadata): number => {
    if (model.grade.startsWith("최고급")) return 3;
    if (model.grade.startsWith("고급")) return 2;
    if (model.grade.startsWith("중간")) return 1;
    return 0;
  };
  // QUALITY makes the grade-based quality tier the primary choice; AUTO makes task fit primary.
  const ranked = [...candidates].sort((left, right) => mode === "QUALITY"
    ? grade(right) - grade(left) || taskFit(right) - taskFit(left) || left.sortOrder - right.sortOrder
    : taskFit(right) - taskFit(left) || grade(right) - grade(left) || left.sortOrder - right.sortOrder);
  return ranked[0]?.modelId ?? null;
}

function taskPriorityFor(action: string): string[] {
  const normalized = action.toUpperCase();
  if (normalized.includes("CODE") || normalized.includes("TECHNICAL"))
    return ["CODE_REVIEW", "TECHNICAL_ANALYSIS", "CONTENT_PLANNING", "CONTENT_SUMMARY", "GENERAL_DRAFT"];
  if (normalized.includes("STRATEGY") || normalized.includes("GROWTH") || normalized.includes("PLAN"))
    return ["GROWTH_STRATEGY", "CONTENT_PLANNING", "CONTENT_REVIEW", "CONTENT_GENERATION", "GENERAL_DRAFT"];
  if (normalized.includes("SUMMARY") || normalized.includes("CURATION"))
    return ["CONTENT_SUMMARY", "GENERAL_DRAFT", "TECHNICAL_ANALYSIS", "CONTENT_REWRITE"];
  if (normalized.includes("REVIEW")) return ["CONTENT_REVIEW", "CONTENT_REWRITE", "TECHNICAL_ANALYSIS"];
  if (normalized.includes("REWRITE")) return ["CONTENT_REWRITE", "CONTENT_GENERATION", "GENERAL_DRAFT"];
  return ["CONTENT_GENERATION", "CONTENT_REWRITE", "GENERAL_DRAFT", "CONTENT_PLANNING"];
}
