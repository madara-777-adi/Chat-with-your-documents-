import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { geminiProvider } from "../src/ai/gemini.js";
import { vectorLiteral } from "../src/ai/provider.js";

function embedding(dimension: number) {
  return Array.from({ length: dimension }, (_, index) => index / dimension);
}

function response(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Gemini embeddings", () => {
  let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

  beforeEach(() => {
    vi.stubEnv("GEMINI_API_KEY", "unit-test-key");
    vi.stubEnv("EMBEDDING_DIM", "");
    fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("uses the default 768 dimension for single and batch embeddings", async () => {
    const vector = embedding(768);
    fetchMock
      .mockResolvedValueOnce(response({ embedding: { values: vector } }))
      .mockResolvedValueOnce(
        response({
          embeddings: [{ values: vector }, { values: vector }],
        }),
      );

    expect(await geminiProvider.embed("question")).toHaveLength(768);
    expect(await geminiProvider.embedMany?.(["one", "two"])).toHaveLength(2);
    for (const [, init] of fetchMock.mock.calls) {
      const body = JSON.parse(String(init?.body)) as {
        taskType?: string;
        outputDimensionality?: number;
        requests?: Array<{ outputDimensionality: number; taskType: string }>;
      };
      if (body.requests) {
        expect(body.requests.map(({ taskType }) => taskType)).toEqual([
          "RETRIEVAL_DOCUMENT",
          "RETRIEVAL_DOCUMENT",
        ]);
        expect(body.requests.map(({ outputDimensionality }) => outputDimensionality))
          .toEqual([768, 768]);
      } else {
        expect(body.taskType).toBe("RETRIEVAL_QUERY");
        expect(body.outputDimensionality).toBe(768);
      }
    }
  });

  it("uses EMBEDDING_DIM and rejects vectors with the wrong dimension before serialization", async () => {
    vi.stubEnv("EMBEDDING_DIM", "4");
    const wrongVector = embedding(3);
    fetchMock
      .mockResolvedValueOnce(
        response({ embedding: { values: wrongVector } }),
      )
      .mockResolvedValueOnce(
        response({ embeddings: [{ values: wrongVector }] }),
      );

    await expect(geminiProvider.embed("question")).rejects.toThrow(
      "invalid question embedding",
    );
    await expect(geminiProvider.embedMany?.(["chunk"])).rejects.toThrow(
      "invalid document embeddings",
    );
    expect(() => vectorLiteral(wrongVector)).toThrow(
      "must return 4 finite values",
    );

    for (const [, init] of fetchMock.mock.calls) {
      const body = JSON.parse(String(init?.body)) as {
        outputDimensionality?: number;
        requests?: Array<{ outputDimensionality: number }>;
      };
      if (body.requests) {
        expect(body.requests[0].outputDimensionality).toBe(4);
      } else {
        expect(body.outputDimensionality).toBe(4);
      }
    }
  });
});
