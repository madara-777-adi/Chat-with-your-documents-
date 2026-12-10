export default function Home() {
  return (
    <main className="flex min-h-screen items-center justify-center px-6 py-16">
      <section className="max-w-2xl text-center">
        <p className="mb-4 text-sm font-semibold uppercase tracking-[0.2em] text-blue-700">
          Chat With Your Documents
        </p>
        <h1 className="text-4xl font-bold tracking-tight sm:text-6xl">
          Your documents, ready to answer.
        </h1>
        <p className="mt-6 text-lg leading-8 text-slate-600">
          Upload and explore your documents with answers grounded in what you
          provide.
        </p>
        <p className="mt-8 text-sm text-slate-500">
          A simple, private document assistant is coming soon.
        </p>
      </section>
    </main>
  );
}
