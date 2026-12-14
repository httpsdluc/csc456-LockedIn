import type { CSSProperties, ReactNode } from "react";
import Link from "next/link";

// Fonts are loaded in app/layout.tsx with next/font.
const fonts: CSSProperties = {
  fontFamily: "var(--font-body), ui-sans-serif, system-ui, sans-serif",
};

const NAV = [
  { href: "/", label: "Dashboard" },
  { href: "/profile", label: "Profile" },
  { href: "/workouts", label: "Workouts" },
] as const;

// Public uptime page for the web app (UptimeRobot).
export const STATUS_URL = "https://stats.uptimerobot.com/jquU8yRRPp";

type PageShellProps = {
  // The page's nav tab. Leave it out on pages that aren't in the nav, like the 404 page.
  current?: (typeof NAV)[number]["href"];
  children: ReactNode;
};

// Header, navigation, footer and page background shared by every page.
export default function PageShell({ current, children }: PageShellProps) {
  return (
    <main className="min-h-screen bg-[#13122B] text-[#F1F0FA] [color-scheme:dark]" style={fonts}>
      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
        <header className="mb-8 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div>
            <h1 className="flex items-center gap-2 text-4xl font-extrabold tracking-tight [font-family:var(--font-display)]">
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                className="h-8 w-8 text-[#8B7CFF]"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect x="4" y="10.5" width="16" height="11" rx="3" />
                <path d="M8 10.5V7a4 4 0 0 1 8 0v3.5" />
                <path d="M9 16l2 2 4-4" />
              </svg>
              LockedIn
            </h1>
            <p className="mt-2 text-[#A9A7C9]">Your AI-powered health and fitness tracker</p>
          </div>

          <nav aria-label="Main" className="flex flex-wrap gap-1 rounded-xl bg-[#1B1A36] p-1 ring-1 ring-[#2E2B57]">
            {NAV.map((item) => {
              const active = item.href === current;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`rounded-lg px-4 py-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-[#8B7CFF] ${
                    active ? "bg-[#8B7CFF] text-[#13122B]" : "text-[#B9B6DA] hover:bg-[#23204A]"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </header>

        {children}

        <footer className="mt-12 flex flex-wrap items-center justify-between gap-3 border-t border-[#2E2B57] pt-6 text-xs text-[#A9A7C9]">
          <p>LockedIn gives general fitness guidance, not medical advice.</p>
          <a
            href={STATUS_URL}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="status-link"
            className="font-medium text-[#B9B6DA] underline-offset-4 hover:text-[#F1F0FA] hover:underline focus-visible:outline-2 focus-visible:outline-[#8B7CFF]"
          >
            Service status ↗<span className="sr-only"> (opens in a new tab)</span>
          </a>
        </footer>
      </div>
    </main>
  );
}