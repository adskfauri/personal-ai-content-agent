import { describe, expect, it } from "vitest";
import { LOCAL_AI_MODEL_CATALOG, mergeLocalAiModels, selectLocalAiModel } from "../src/local-ai-catalog";

describe("Local AI model catalog and routing", () => {
  it("keeps embeddings out of generation and marks requested high-grade models as unmeasured candidates", () => {
    expect(LOCAL_AI_MODEL_CATALOG.find((model) => model.modelId === "nomic-embed-text:latest")?.generationEnabled).toBe(false);
    expect(LOCAL_AI_MODEL_CATALOG.find((model) => model.modelId === "gemma4:31b")?.grade).toBe("최고급");
    expect(LOCAL_AI_MODEL_CATALOG.find((model) => model.modelId === "qwen3.5:35b-a3b")?.autoSelect).toBe(true);
  });

  it("merges runtime-discovered unknown models without claiming they are verified", () => {
    const models = mergeLocalAiModels(LOCAL_AI_MODEL_CATALOG, [
      { modelId: "new-model:latest", sizeBytes: 1024, modifiedAtUtc: null },
      { modelId: "nomic-embed-text:latest", sizeBytes: 2048, modifiedAtUtc: null },
    ]);
    expect(models.find((model) => model.modelId === "new-model:latest")).toMatchObject({ installed: true, grade: "미분류", autoSelect: false });
    expect(models.find((model) => model.modelId === "nomic-embed-text:latest")).toMatchObject({ installed: true, generationEnabled: false });
  });

  it("chooses task-appropriate installed models and never auto-selects the unverified base or unknown models", () => {
    const installed = [
      { modelId: "qwen2.5-coder:1.5b-base", sizeBytes: 900, modifiedAtUtc: null },
      { modelId: "llama3.1:8b", sizeBytes: 4900, modifiedAtUtc: null },
      { modelId: "gemma4:26b", sizeBytes: 18_000, modifiedAtUtc: null },
      { modelId: "nomic-embed-text:latest", sizeBytes: 274, modifiedAtUtc: null },
      { modelId: "unknown:latest", sizeBytes: 500, modifiedAtUtc: null },
    ];
    expect(selectLocalAiModel("QUALITY", "gemma4:31b", "GROWTH_REWRITE", LOCAL_AI_MODEL_CATALOG, installed)).toBe("gemma4:26b");
    expect(selectLocalAiModel("SPEED", "", "SUMMARY", LOCAL_AI_MODEL_CATALOG, installed)).toBe("llama3.1:8b");
    expect(selectLocalAiModel("AUTO", "", "TECHNICAL_ANALYSIS", LOCAL_AI_MODEL_CATALOG, installed)).toBe("llama3.1:8b");
    expect(selectLocalAiModel("DIRECT", "unknown:latest", "TEST", LOCAL_AI_MODEL_CATALOG, installed)).toBe("unknown:latest");
    expect(selectLocalAiModel("DIRECT", "nomic-embed-text:latest", "TEST", LOCAL_AI_MODEL_CATALOG, installed)).toBeNull();
  });

  it("prefers measured throughput over model size in speed mode", () => {
    const installed = [
      { modelId: "gemma4:31b", sizeBytes: 20_000_000_000, modifiedAtUtc: null },
      { modelId: "llama3.1:8b", sizeBytes: 5_000_000_000, modifiedAtUtc: null },
    ];
    expect(selectLocalAiModel("SPEED", "", "GENERAL_DRAFT", LOCAL_AI_MODEL_CATALOG, installed,
      [{ modelId: "gemma4:31b", tokensPerSecond: 8 }, { modelId: "llama3.1:8b", tokensPerSecond: 3 }]))
      .toBe("gemma4:31b");
  });

  it("keeps quality-first and task-auto routing distinct", () => {
    const metadata = [
      { modelId: "high:latest", displayName: "High", grade: "최고급", category: "general", description: "", recommendedTasks: ["CONTENT_GENERATION"], caution: "", generationEnabled: true, autoSelect: true, sortOrder: 1 },
      { modelId: "summary:latest", displayName: "Summary", grade: "중간", category: "summary", description: "", recommendedTasks: ["CONTENT_SUMMARY"], caution: "", generationEnabled: true, autoSelect: true, sortOrder: 2 },
    ];
    const installed = metadata.map((model) => ({ modelId: model.modelId, sizeBytes: 1000, modifiedAtUtc: null }));
    expect(selectLocalAiModel("QUALITY", "", "CONTENT_SUMMARY", metadata, installed)).toBe("high:latest");
    expect(selectLocalAiModel("AUTO", "", "CONTENT_SUMMARY", metadata, installed)).toBe("summary:latest");
  });
});
