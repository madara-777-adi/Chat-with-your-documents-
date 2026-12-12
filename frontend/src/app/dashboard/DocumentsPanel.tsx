"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";

type DocumentItem = {
  id: string;
  name: string;
  version: number;
  status: "processing" | "ready" | "failed";
  errorMessage: string | null;
};

type DocumentsResponse = {
  documents?: DocumentItem[];
  document?: DocumentItem;
  error?: string;
};

function statusStyle(status: DocumentItem["status"]): string {
  if (status === "ready") {
    return "bg-emerald-100 text-emerald-800";
  }
  if (status === "failed") {
    return "bg-red-100 text-red-800";
  }
  return "bg-amber-100 text-amber-900";
}

export function DocumentsPanel() {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [isUploading, setIsUploading] = useState(false);
  const [pollingId, setPollingId] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/documents")
      .then(async (response) => {
        if (response.status === 401) {
          router.replace("/login");
          return;
        }
        const result = (await response.json()) as DocumentsResponse;
        if (!response.ok || !result.documents) {
          throw new Error(result.error ?? "Unable to load documents.");
        }
        if (active) {
          setDocuments(result.documents);
        }
      })
      .catch(() => {
        if (active) {
          setError("Unable to load documents. Please try again.");
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [router]);

  useEffect(() => {
    if (!pollingId) {
      return;
    }

    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const response = await fetch(`/api/documents/${pollingId}`);
        if (response.status === 401) {
          router.replace("/login");
          return;
        }
        const result = (await response.json()) as DocumentsResponse;
        if (!response.ok || !result.document) {
          throw new Error(result.error ?? "Unable to check document status.");
        }

        const document = result.document;
        if (!active) {
          return;
        }
        setDocuments((current) => [
          document,
          ...current.filter(
            (item) =>
              item.id !== document.id &&
              !(
                item.name === document.name &&
                item.version < document.version &&
                document.status === "ready"
              ),
          ),
        ]);
        setError("");
        if (document.status !== "processing") {
          setPollingId(null);
          return;
        }
      } catch {
        if (active) {
          setError("Status check failed; retrying...");
        }
      }

      if (active) {
        timer = setTimeout(poll, 1200);
      }
    };

    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [pollingId, router]);

  async function uploadDocument(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = new FormData(form).get("file");
    if (!(file instanceof File) || file.size === 0) {
      setError("Choose a non-empty PDF, TXT, or MD file.");
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setError("Files must be 20 MB or smaller.");
      return;
    }

    setError("");
    setIsUploading(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const response = await fetch("/api/documents", {
        method: "POST",
        body,
      });
      const result = (await response.json()) as DocumentsResponse;
      if (!response.ok || !result.document) {
        setError(result.error ?? "Unable to upload this document.");
        return;
      }
      setDocuments((current) => [result.document!, ...current]);
      setPollingId(result.document.id);
      formRef.current?.reset();
    } catch {
      setError("Unable to connect. Please try again.");
    } finally {
      setIsUploading(false);
    }
  }

  async function deleteDocument(document: DocumentItem) {
    if (
      !window.confirm(
        `Permanently delete "${document.name}" and all of its versions?`,
      )
    ) {
      return;
    }

    setError("");
    try {
      const response = await fetch(`/api/documents/${document.id}`, {
        method: "DELETE",
      });
      if (response.status === 401) {
        router.replace("/login");
        return;
      }
      if (!response.ok) {
        const result = (await response.json()) as DocumentsResponse;
        setError(result.error ?? "Unable to delete this document.");
        return;
      }
      setDocuments((current) =>
        current.filter((item) => item.name !== document.name),
      );
      if (pollingId === document.id) {
        setPollingId(null);
      }
    } catch {
      setError("Unable to connect. Please try again.");
    }
  }

  return (
    <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">Documents</h2>
          <p className="mt-1 text-sm text-slate-600">
            Upload PDF, TXT, or Markdown files up to 20 MB.
          </p>
        </div>
      </div>

      <form
        ref={formRef}
        onSubmit={uploadDocument}
        className="mt-5 flex flex-wrap items-center gap-3"
      >
        <label className="sr-only" htmlFor="document-file">
          Select a document
        </label>
        <input
          id="document-file"
          name="file"
          type="file"
          accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
          disabled={isUploading || pollingId !== null}
          className="max-w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-4 file:py-2 file:font-medium file:text-slate-700 hover:file:bg-slate-200"
        />
        <button
          type="submit"
          disabled={isUploading || pollingId !== null}
          className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isUploading
            ? "Uploading..."
            : pollingId
              ? "Processing..."
              : "Upload document"}
        </button>
      </form>

      {error && (
        <p role="alert" className="mt-4 text-sm text-red-700">
          {error}
        </p>
      )}

      <div className="mt-6">
        {loading ? (
          <p className="text-sm text-slate-500">Loading documents...</p>
        ) : documents.length === 0 ? (
          <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">
            No documents yet. Upload a file to get started.
          </p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {documents.map((document) => (
              <li
                key={document.id}
                className="flex flex-wrap items-center justify-between gap-3 py-4 first:pt-0 last:pb-0"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-slate-900">
                    {document.name}
                    <span className="ml-2 text-sm font-normal text-slate-500">
                      v{document.version}
                    </span>
                  </p>
                  {document.errorMessage && (
                    <p className="mt-1 text-sm text-red-700">
                      {document.errorMessage}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-medium ${statusStyle(document.status)}`}
                  >
                    {document.status}
                  </span>
                  <button
                    type="button"
                    onClick={() => void deleteDocument(document)}
                    className="text-sm font-medium text-red-700 hover:text-red-900"
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
