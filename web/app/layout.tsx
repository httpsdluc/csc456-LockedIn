import type { Metadata } from "next";
import { Bricolage_Grotesque, Figtree } from "next/font/google";
import "./globals.css";

// Bricolage Grotesque for the wordmark, headings and big numbers;
// Figtree for everything else. Loaded once here for every page.
const display = Bricolage_Grotesque({
  variable: "--font-display",
  subsets: ["latin"],
  axes: ["opsz"],
});

const body = Figtree({
  variable: "--font-body",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  // Pages set their own title, e.g. "Profile" becomes "Profile · LockedIn".
  title: {
    default: "LockedIn",
    template: "%s · LockedIn",
  },
  description: "Your AI-powered health and fitness tracker",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${display.variable} ${body.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}