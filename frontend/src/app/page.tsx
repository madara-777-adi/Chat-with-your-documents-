import Link from "next/link";

export default function Home() {
  return (
    <main className="flex min-h-screen items-center justify-center px-6 py-16">
      <section className="max-w-2xl text-center">
        <p className="mb-4 text-sm font-semibold uppercase tracking-[0.2em] text-blue-700">
          Chat With Your Documents
        </p>
        <h1 className="text-4xl font-bold tracking-tight sm:text-6xl">
          Your documents, ready for a conversation.
        </h1>
        <p className="mx-auto mt-6 max-w-xl text-lg leading-8 text-slate-600">
          A private place to ask questions and find answers grounded in your
          documents.
        </p>
        <div className="mt-10 flex items-center justify-center gap-3">
          <Link
            href="/signup"
            className="rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-medium text-white hover:bg-blue-800"
          >
            Create account
          </Link>
          <Link
            href="/login"
            className="rounded-lg border border-slate-300 px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-white"
          >
            Sign in
          </Link>
        </div>
        <p className="mt-6 text-sm text-slate-500">
          Document upload and chat are coming soon.
        </p>
      </section>
    </main>
  );
}
