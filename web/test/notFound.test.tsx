import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import NotFound from "../app/not-found";
import { STATUS_URL } from "../components/PageShell";

afterEach(() => {
  cleanup();
});

describe("NotFound page", () => {
  it("explains the page is missing and links back to the dashboard", () => {
    render(<NotFound />);

    expect(screen.getByTestId("not-found")).toHaveTextContent("Page not found");
    expect(screen.getByRole("link", { name: "Back to dashboard" })).toHaveAttribute("href", "/");
  });

  it("doesn't mark any nav tab as the current page", () => {
    render(<NotFound />);

    expect(screen.queryByRole("link", { current: "page" })).not.toBeInTheDocument();
  });

  it("shows the status link and the disclaimer in the footer", () => {
    render(<NotFound />);

    const status = screen.getByTestId("status-link");
    expect(status).toHaveAttribute("href", STATUS_URL);
    expect(status).toHaveAttribute("target", "_blank");
    expect(status).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByText(/not medical advice/)).toBeInTheDocument();
  });
});