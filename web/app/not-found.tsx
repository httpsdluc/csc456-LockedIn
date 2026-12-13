import Link from "next/link";
import PageShell from "@/components/PageShell";

// Shown for any URL that doesn't match a page.
export default function NotFound() {
  return (
    <PageShell>
      <section
        data-testid="not-found"
        className="mx-auto max-w-xl rounded-3xl bg-[#1B1A36] p-8 text-center ring-1 ring-[#2E2B57] sm:p-10"
      >
        <p className="text-6xl font-extrabold text-[#8B7CFF] [font-family:var(--font-display)]">404</p>
        <h2 className="mt-4 text-2xl font-bold">Page not found</h2>
        <p className="mt-2 text-[#A9A7C9]">
          This page doesn&apos;t exist. The link might be wrong, or the page may have moved.
        </p>
        <Link
          href="/"
          className="mt-6 inline-block rounded-xl bg-[#8B7CFF] px-5 py-3 font-semibold text-[#13122B] hover:bg-[#A397FF] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8B7CFF]"
        >
          Back to dashboard
        </Link>
      </section>
    </PageShell>
  );
}