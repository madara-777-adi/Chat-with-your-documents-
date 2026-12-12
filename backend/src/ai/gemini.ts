import type { AiProvider, GenerateRequest } from "./provider.js";

type GeminiEmbeddingResponse = {
  embedding?: {
    values?: unknown;
  };
};

type GeminiGenerationResponse = {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: unknown;
      }>;
    };
  }>;
};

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
    const model = getModel("GEMINI_EMBEDDING_MODEL", "gemini-embedding-001");
    const response = (await postJson(geminiEndpoint(model, "embedContent"), {
      model: `models/${model}`,
      content: { parts: [{ text }] },
      outputDimensionality: 768,
    })) as GeminiEmbeddingResponse;
    const values = response.embedding?.values;
    if (
      !Array.isArray(values) ||
      values.length !== 768 ||
      !values.every(
        (value): value is number =>
          typeof value === "number" && Number.isFinite(value),
      )
    ) {
      throw new Error("Gemini returned an invalid question embedding.");
    }
    return values;
  },

  async generate(request) {
    const model = getModel("GEMINI_CHAT_MODEL", "gemini-2.5-flash");
    const response = (await postJson(
      geminiEndpoint(model, "generateContent"),
      {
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
      },
    )) as GeminiGenerationResponse;
    const text = response.candidates?.[0]?.content?.parts
      ?.map((part) => part.text)
      .filter((part): part is string => typeof part === "string")
      .join("");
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
