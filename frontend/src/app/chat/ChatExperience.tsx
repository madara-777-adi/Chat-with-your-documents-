"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";

type DocumentItem = {
  id: string;
  name: string;
  version: number;
  status: "processing" | "ready" | "failed";
};

type Citation = {
  id: string;
  documentName: string;
  version: number;
  page: number;
  excerpt: string;
};

type Turn = {
  question: string;
  answer: string;
  citations: Citation[];
};

type ChatResponse = {
  answer?: string;
  citations?: Citation[];
  error?: string;
};

function removeCitationMarkers(answer: string): string {
  return answer
    .replace(/\[S\d+\]/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+([,.;!?])/g, "$1")
    .trim();
}

export function ChatExperience() {
  const router = useRouter();
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [documentsLoading, setDocumentsLoading] = useState(true);
  const [documentsError, setDocumentsError] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [chatError, setChatError] = useState("");
  const [selectedCitation, setSelectedCitation] = useState<Citation | null>(
    null,
  );

  useEffect(() => {
    let active = true;
    fetch("/api/documents")
      .then(async (response) => {
        if (response.status === 401) {
          router.replace("/login");
          return;
        }
        if (!response.ok) {
          throw new Error("Unable to load your documents.");
        }
        const result = (await response.json()) as {
          documents: DocumentItem[];
        };
        if (active) {
          setDocuments(result.documents);
        }
      })
      .catch(() => {
        if (active) {
          setDocumentsError("Unable to load your documents. Please try again.");
        }
      })
      .finally(() => {
        if (active) {
          setDocumentsLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [router]);

  async function submitQuestion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submittedQuestion = question.trim();
    if (!submittedQuestion || isSending) {
      return;
    }

    setIsSending(true);
    setChatError("");
    setQuestion("");
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: submittedQuestion,
          history: turns
            .slice(-6)
            .map(({ question: previousQuestion, answer }) => ({
              question: previousQuestion,
              answer,
            })),
        }),
      });
      const result = (await response.json()) as ChatResponse;
      if (response.status === 401) {
        router.replace("/login");
        return;
      }
      if (!response.ok || !result.answer) {
        setChatError(result.error ?? "Unable to get an answer. Please try again.");
        setQuestion(submittedQuestion);
        return;
      }
      setTurns((previous) => [
        ...previous,
        {
          question: submittedQuestion,
          answer: result.answer!,
          citations: result.citations ?? [],
        },
      ]);
    } catch {
      setChatError("Unable to connect. Please try again.");
      setQuestion(submittedQuestion);
    } finally {
      setIsSending(false);
    }
  }

  const readyDocuments = documents.filter(
    (document) => document.status === "ready",
  );

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-6xl flex-col px-5 py-6 sm:px-8">
      <header className="flex items-center justify-between border-b border-slate-200 pb-4">
        <Link href="/dashboard" className="font-semibold text-blue-700">
          CHAT WITH YOUR DOCUMENTS
        </Link>
        <Link
          href="/dashboard"
          className="text-sm font-medium text-slate-600 hover:text-slate-900"
        >
          Dashboard
        </Link>
      </header>

      <div className="grid flex-1 gap-6 py-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section className="flex min-h-[70vh] flex-col rounded-2xl border border-slate-200 bg-white">
          <div className="border-b border-slate-100 px-5 py-4">
            <h1 className="text-lg font-semibold text-slate-900">
              Ask your documents
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              Answers are grounded in your ready documents and include page citations.
            </p>
          </div>

          <div className="flex-1 space-y-5 overflow-y-auto p-5">
            {documentsLoading ? (
              <p className="text-sm text-slate-500">Loading your documents...</p>
            ) : documentsError ? (
              <p role="alert" className="text-sm text-red-700">
                {documentsError}
              </p>
            ) : documents.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 px-6 py-12 text-center">
                <h2 className="font-medium text-slate-900">
                  No documents yet
                </h2>
                <p className="mt-2 text-sm text-slate-600">
                  Add a document before asking a question. Upload is not available yet.
                </p>
              </div>
            ) : readyDocuments.length === 0 ? (
              <p className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
                You have documents, but none are ready to search yet.
              </p>
            ) : turns.length === 0 ? (
              <div className="py-12 text-center">
                <p className="text-slate-700">Your documents are ready.</p>
                <p className="mt-2 text-sm text-slate-500">
                  Ask a question to get a sourced answer.
                </p>
              </div>
            ) : (
              turns.map((turn, index) => (
                <article key={`${index}-${turn.question}`} className="space-y-3">
                  <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-blue-700 px-4 py-3 text-white">
                    {turn.question}
                  </div>
                  <div className="max-w-[90%] rounded-2xl rounded-bl-sm bg-slate-100 px-4 py-3 text-slate-800">
                    <p className="whitespace-pre-wrap">
                      {removeCitationMarkers(turn.answer)}
                    </p>
                    {turn.citations.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {turn.citations.map((citation) => (
                          <button
                            key={citation.id}
                            type="button"
                            onClick={() => setSelectedCitation(citation)}
                            className="rounded-full border border-blue-200 bg-white px-3 py-1 text-xs font-medium text-blue-800 hover:bg-blue-50"
                          >
                            {citation.documentName} · p. {citation.page}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </article>
              ))
            )}
            {chatError && (
              <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
                {chatError}
              </p>
            )}
            {isSending && (
              <p role="status" className="text-sm text-slate-500">
                Searching your documents...
              </p>
            )}
          </div>

          <form
            onSubmit={submitQuestion}
            className="flex gap-3 border-t border-slate-100 p-4"
          >
            <label className="sr-only" htmlFor="question">
              Ask a question
            </label>
            <input
              id="question"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              maxLength={2000}
              disabled={
                documentsLoading ||
                documentsError !== "" ||
                readyDocuments.length === 0 ||
                isSending
              }
              placeholder="Ask a question..."
              className="min-w-0 flex-1 rounded-lg border border-slate-300 px-4 py-2.5 text-sm outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100 disabled:bg-slate-50"
            />
            <button
              type="submit"
              disabled={!question.trim() || isSending || readyDocuments.length === 0}
              className="rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Send
            </button>
          </form>
        </section>

        <aside className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="font-semibold text-slate-900">
            {selectedCitation ? "Cited excerpt" : "Your documents"}
          </h2>
          {selectedCitation ? (
            <div className="mt-4">
              <p className="text-sm font-medium text-slate-800">
                {selectedCitation.documentName}, page {selectedCitation.page}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Version {selectedCitation.version}
              </p>
              <blockquote className="mt-4 whitespace-pre-wrap border-l-2 border-blue-300 pl-3 text-sm leading-6 text-slate-700">
                {selectedCitation.excerpt}
              </blockquote>
              <button
                type="button"
                onClick={() => setSelectedCitation(null)}
                className="mt-5 text-sm font-medium text-blue-700 hover:text-blue-900"
              >
                Close excerpt
              </button>
            </div>
          ) : documentsLoading ? (
            <p className="mt-3 text-sm text-slate-500">Loading...</p>
          ) : documentsError ? (
            <p className="mt-3 text-sm text-red-700">{documentsError}</p>
          ) : documents.length === 0 ? (
            <p className="mt-3 text-sm text-slate-600">
              Your document list is empty.
            </p>
          ) : (
            <ul className="mt-3 space-y-3">
              {documents.map((document) => (
                <li key={document.id} className="text-sm">
                  <p className="font-medium text-slate-800">{document.name}</p>
                  <p className="mt-1 text-xs text-slate-500">
                    Version {document.version} · {document.status}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </main>
  );
}
