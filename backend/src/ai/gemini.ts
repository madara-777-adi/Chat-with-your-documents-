import {
  getEmbeddingDimension,
  type AiProvider,
  type GenerateRequest,
} from "./provider.js";

type GeminiEmbeddingResponse = {
  embedding?: {
    values?: unknown;
  };
};

type GeminiBatchEmbedding = {
  values?: unknown;
};

type GeminiGenerationResponse = {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: unknown;
      }>;
    };
    finishReason?: string;
  }>;
  promptFeedback?: unknown;
};

function isValidVector(values: unknown, dimension: number): values is number[] {
  return (
    Array.isArray(values) &&
    values.length === dimension &&
    values.every(
      (value): value is number =>
        typeof value === "number" && Number.isFinite(value),
    )
  );
}

function hasValidVector(
  embedding: GeminiBatchEmbedding,
  dimension: number,
): embedding is { values: number[] } {
  return isValidVector(embedding.values, dimension);
}

function getApiKey(): string {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY must be configured to use Gemini.");
  }
  return apiKey;
}

function getModel(name: string, defaultValue: string): string {
  const model = process.env[name]?.trim() || defaultValue;
  if (!/^[A-Za-z0-9._-]+$/.test(model)) {
    throw new Error(`${name} contains invalid characters.`);
  }
  return model;
}

function geminiEndpoint(model: string, operation: string): URL {
  return new URL(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:${operation}`,
  );
}

async function postJson(url: URL, body: unknown): Promise<unknown> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": getApiKey(),
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`Gemini request failed with status ${response.status}.`);
  }
  return response.json() as Promise<unknown>;
}

export const geminiProvider: AiProvider = {
  async embed(text) {
    const dimension = getEmbeddingDimension();
    const model = getModel("GEMINI_EMBEDDING_MODEL", "gemini-embedding-001");
    const response = (await postJson(geminiEndpoint(model, "embedContent"), {
      model: `models/${model}`,
      content: { parts: [{ text }] },
      taskType: "RETRIEVAL_QUERY",
      outputDimensionality: dimension,
    })) as GeminiEmbeddingResponse;
    const values = response.embedding?.values;
    if (!isValidVector(values, dimension)) {
      throw new Error("Gemini returned an invalid question embedding.");
    }
    return values;
  },

  async embedMany(texts) {
    const dimension = getEmbeddingDimension();
    const model = getModel("GEMINI_EMBEDDING_MODEL", "gemini-embedding-001");
    const response = (await postJson(
      geminiEndpoint(model, "batchEmbedContents"),
      {
        requests: texts.map((text) => ({
          model: `models/${model}`,
          content: { parts: [{ text }] },
          taskType: "RETRIEVAL_DOCUMENT",
          outputDimensionality: dimension,
        })),
      },
    )) as { embeddings?: GeminiBatchEmbedding[] };
    const embeddings = response.embeddings;
    if (
      !Array.isArray(embeddings) ||
      embeddings.length !== texts.length ||
      !embeddings.every((embedding) => hasValidVector(embedding, dimension))
    ) {
      throw new Error("Gemini returned invalid document embeddings.");
    }
    return embeddings.map(({ values }) => values);
  },

  async generate(request) {
    const model = getModel("GEMINI_CHAT_MODEL", "gemini-3.5-flash");
    const requestBody = {
      systemInstruction: {
        parts: [{ text: request.systemInstruction }],
      },
      contents: [
        ...request.history.flatMap((turn) => [
          { role: "user", parts: [{ text: turn.question }] },
          { role: "model", parts: [{ text: turn.answer }] },
        ]),
        {
          role: "user",
          parts: [{ text: request.userPrompt }],
        },
      ],
      generationConfig: { temperature: 0.2 },
    };
    const response = (await postJson(
      geminiEndpoint(model, "generateContent"),
      requestBody,
    )) as GeminiGenerationResponse;
    const candidate = response.candidates?.[0];
    const text = candidate?.content?.parts
      ?.map((part) => part.text)
      .filter((part): part is string => typeof part === "string")
      .join("");
    if (process.env.CHAT_DEBUG_PROMPT === "true") {
      console.info("Gemini prompt debug", {
        systemInstruction: requestBody.systemInstruction,
        contents: requestBody.contents,
        generationConfig: requestBody.generationConfig,
        finishReason: candidate?.finishReason ?? null,
        promptFeedback: response.promptFeedback ?? null,
        rawAnswerText: text ?? "",
      });
    }
    if (!text?.trim()) {
      throw new Error("Gemini returned an empty chat response.");
    }
    return text;
  },
};

export function getAiProvider(): AiProvider {
  const provider = process.env.AI_PROVIDER?.trim().toLowerCase() || "gemini";
  if (provider !== "gemini") {
    throw new Error(`Unsupported AI_PROVIDER: ${provider}.`);
  }
  return geminiProvider;
}
