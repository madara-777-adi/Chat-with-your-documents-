"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

export function DashboardContent({ email }: { email: string }) {
  const router = useRouter();
  const [error, setError] = useState("");

  async function logout() {
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok) {
        setError("Unable to sign out. Please try again.");
        return;
      }
      router.replace("/login");
    } catch {
      setError("Unable to sign out. Please try again.");
    }
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-4xl flex-col px-6 py-12">
      <header className="flex items-center justify-between border-b border-slate-200 pb-5">
        <Link href="/" className="font-semibold tracking-wide text-blue-700">
          CHAT WITH YOUR DOCUMENTS
        </Link>
        <button
          type="button"
          onClick={logout}
          className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          Sign out
        </button>
      </header>
      <section className="py-16">
        <p className="text-sm font-semibold uppercase tracking-wider text-blue-700">
          Your workspace
        </p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight text-slate-900">
          Dashboard
        </h1>
        <p className="mt-4 text-slate-600">
          Signed in as <span className="font-medium text-slate-900">{email}</span>
        </p>
        {error && (
          <p role="alert" className="mt-4 text-sm text-red-700">
            {error}
          </p>
        )}
        <p className="mt-8 text-sm text-slate-500">
          Document upload and parsing are coming soon.
        </p>
        <Link
          href="/chat"
          className="mt-6 inline-flex rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-800"
        >
          Open chat
        </Link>
      </section>
    </main>
  );
}
