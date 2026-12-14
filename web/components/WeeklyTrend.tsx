import type { WeeklyDay, WeeklySummary } from "@/lib/api";

type BarStatus = "on-track" | "over" | "under" | "empty";

// On track, over 110% of the goal, logged but under 90%, or nothing logged.
const BAR_COLOR: Record<BarStatus, string> = {
  "on-track": "#8B7CFF",
  over: "#FF9DB0",
  under: "#A9A7C9",
  empty: "#2E2B57",
};

const LEGEND: { status: BarStatus; label: string }[] = [
  { status: "on-track", label: "On track" },
  { status: "under", label: "Under" },
  { status: "over", label: "Over" },
];

const CHART_HEIGHT = 160;
// An empty day still shows a short stub so all 7 days are visible.
const MIN_BAR_HEIGHT = 4;

const number = new Intl.NumberFormat("en-US");
const weekday = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" });
const monthDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

const asDate = (date: string) => new Date(`${date}T00:00:00Z`);

export function barStatus(day: WeeklyDay, goalCalories: number): BarStatus {
  if (day.mealCount === 0) return "empty";
  if (day.onTrack) return "on-track";
  return goalCalories > 0 && day.calories > goalCalories * 1.1 ? "over" : "under";
}

// "Mon Dec 7: 1,830 of 2,500 calories"
export function barLabel(day: WeeklyDay, goalCalories: number): string {
  const d = asDate(day.date);
  return `${weekday.format(d)} ${monthDay.format(d)}: ${number.format(day.calories)} of ${number.format(goalCalories)} calories`;
}

type Props = {
  week: WeeklySummary | null;
  error?: string | null;
};

export default function WeeklyTrend({ week, error }: Props) {
  const hasMeals = week?.days.some((day) => day.mealCount > 0) ?? false;
  const goal = week?.goalCalories ?? 0;
  // Leave headroom above the goal line so over-goal days still fit.
  const scale = week ? Math.max(goal * 1.25, ...week.days.map((day) => day.calories), 1) : 1;

  return (
    <section
      aria-labelledby="week-heading"
      data-testid="weekly-trend"
      className="mb-6 rounded-[28px] bg-[#1B1A36] p-6 ring-1 ring-[#2E2B57] sm:p-8"
    >
      <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="week-heading" className="text-xl font-semibold [font-family:var(--font-display)]">
          This week
        </h2>
        {week && hasMeals && (
          <p data-testid="week-on-track" className="text-sm text-[#A9A7C9]">
            On track {week.daysOnTrack} of 7 days
          </p>
        )}
      </div>

      {error ? (
        <p data-testid="week-error" className="py-6 text-center text-sm text-[#A9A7C9]">
          {error}
        </p>
      ) : !week ? (
        <p role="status" className="py-6 text-center text-sm text-[#A9A7C9]">
          Loading this week…
        </p>
      ) : !hasMeals ? (
        <p data-testid="week-empty" className="py-6 text-center text-[#A9A7C9]">
          Log meals to see your week.
        </p>
      ) : (
        <>
          <div className="relative" style={{ height: CHART_HEIGHT }}>
            {goal > 0 && (
              <div
                data-testid="week-goal-line"
                aria-hidden="true"
                className="absolute inset-x-0 border-t-2 border-dashed border-[#A9A7C9]/60"
                style={{ bottom: `${(goal / scale) * 100}%` }}
              >
                <span className="absolute -top-5 right-0 text-xs text-[#A9A7C9]">
                  Goal {number.format(goal)}
                </span>
              </div>
            )}
            <ol aria-label="Calories per day" className="flex h-full items-end gap-2 sm:gap-4">
              {week.days.map((day) => {
                const status = barStatus(day, goal);
                const height = Math.max((day.calories / scale) * CHART_HEIGHT, MIN_BAR_HEIGHT);
                return (
                  <li key={day.date} className="flex h-full flex-1 items-end justify-center">
                    <div
                      role="img"
                      data-testid="week-bar"
                      data-status={status}
                      aria-label={barLabel(day, goal)}
                      className="w-full max-w-12 rounded-t-lg"
                      style={{ height, backgroundColor: BAR_COLOR[status] }}
                    />
                  </li>
                );
              })}
            </ol>
          </div>
          <div aria-hidden="true" data-testid="week-days" className="mt-2 flex gap-2 sm:gap-4">
            {week.days.map((day) => (
              <span key={day.date} className="flex-1 text-center text-xs text-[#A9A7C9]">
                {weekday.format(asDate(day.date)).charAt(0)}
              </span>
            ))}
          </div>
          <ul className="mt-4 flex flex-wrap gap-4 text-xs text-[#A9A7C9]">
            {LEGEND.map(({ status, label }) => (
              <li key={status} className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: BAR_COLOR[status] }}
                />
                {label}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
