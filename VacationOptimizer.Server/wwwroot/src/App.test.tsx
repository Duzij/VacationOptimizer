import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { getDefaultYear } from "./optimizerDefaults";

const optimizeState = {
  isPending: false,
  isError: false,
  error: null as Error | null,
};

const mutateAsync = vi.fn();

vi.mock("./api/vacationApi", () => ({
  useOptimize: () => ({
    mutateAsync,
    reset: vi.fn(),
    isPending: optimizeState.isPending,
    isError: optimizeState.isError,
    error: optimizeState.error,
  }),
  useDetectedCountry: () => ({
    data: null,
    isLoading: false,
  }),
}));

vi.mock("./components/OptimizerForm", () => ({
  default: ({
    isLoading,
    initialRequest,
    onResult,
  }: {
    isLoading: boolean;
    initialRequest?: { year?: number; country?: string; vacationDays?: number; minimumDaysPerRange?: number; maximumDaysPerRange?: number } | null;
    onResult: (request: { country: string; year: number; vacationDays: number; minimumDaysPerRange: number; maximumDaysPerRange: number }) => void;
  }) => {
    const [year, setYear] = useState(initialRequest?.year ?? getDefaultYear());

    return (
      <div>
        <div data-testid="optimizer-form-loading">{String(isLoading)}</div>
        <label htmlFor="mock-year">Year</label>
        <input
          id="mock-year"
          aria-label="Year"
          type="number"
          value={year}
          onChange={(event) => setYear(Number(event.target.value))}
        />
        <button
          type="button"
          onClick={() => onResult({
            country: initialRequest?.country ?? "US",
            year,
            vacationDays: initialRequest?.vacationDays ?? 25,
            minimumDaysPerRange: initialRequest?.minimumDaysPerRange ?? 4,
            maximumDaysPerRange: initialRequest?.maximumDaysPerRange ?? 14,
          })}
        >
          Apply year
        </button>
      </div>
    );
  },
}));

vi.mock("./components/CalendarView", () => ({
  default: ({ onDaySelect }: { onDaySelect?: (day: unknown) => void }) => (
    <div data-testid="calendar-view">
      <button
        type="button"
        data-testid="mock-select-day"
        onClick={() => onDaySelect?.({
          date: "2026-05-01",
          type: "PublicHoliday",
          holidayName: "Labour Day",
        })}
      >
        Select sample day
      </button>
    </div>
  ),
}));

vi.mock("./components/ResultsSummary", () => ({
  default: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="results-summary">
      {children}
    </div>
  ),
}));

vi.mock("./components/Legend", () => ({
  default: () => <div data-testid="legend" />,
}));

vi.mock("./components/FeedbackModal", () => ({
  default: () => null,
}));

vi.mock("./components/ConfirmCustomDayModal", () => ({
  default: ({ date, holidayName, mode, onCancel }: { date: string; holidayName?: string; mode: string; onCancel: () => void }) => (
    <div data-testid="confirm-custom-day-modal">
      <span>Modal for {date} ({holidayName}) mode: {mode}</span>
      <button type="button" onClick={onCancel}>Close modal</button>
    </div>
  ),
}));

function createSavedRequest() {
  return {
    country: "US",
    year: getDefaultYear(),
    vacationDays: 25,
    minimumDaysPerRange: 3,
    maximumDaysPerRange: 21,
  };
}

function createSavedResult(plannerSeed = "planner-seed-1") {
  return {
    calendar: { days: [] },
    selectedVacationDays: [],
    ranges: [],
    totalDaysOff: 0,
    vacationDaysUsed: 0,
    publicHolidaysCount: 0,
    resultToken: "result-token-1",
    plannerSeed,
  };
}

describe("App loading state", () => {
  beforeEach(() => {
    Object.defineProperty(window, "scrollTo", {
      writable: true,
      value: vi.fn(),
    });
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockReturnValue({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    });
  });

  afterEach(() => {
    cleanup();
    optimizeState.isPending = false;
    optimizeState.isError = false;
    optimizeState.error = null;
    mutateAsync.mockReset();
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState({}, "", "/app");
  });

  it("does not keep the form loading when a cached restore result is already visible", () => {
    optimizeState.isPending = true;
    mutateAsync.mockReturnValue(new Promise(() => undefined));

    window.localStorage.setItem("vacationOptimizer.v2.savedRequest", JSON.stringify(createSavedRequest()));
    window.localStorage.setItem("vacationOptimizer.v2.savedResult", JSON.stringify(createSavedResult()));
    window.history.replaceState({}, "", "/app?country=US");

    render(<App />);

    expect(screen.getByTestId("results-summary")).toBeTruthy();
    expect(screen.getByTestId("optimizer-form-loading").textContent).toBe("false");
  });

  it("shows the error and disables shuffle when restore gets a 409", async () => {
    const error = Object.assign(new Error("No new optimization result is available."), { status: 409 });
    mutateAsync.mockImplementation(() => {
      optimizeState.isError = true;
      optimizeState.error = error;
      return Promise.reject(error);
    });

    window.localStorage.setItem("vacationOptimizer.v2.savedRequest", JSON.stringify(createSavedRequest()));
    window.localStorage.setItem("vacationOptimizer.v2.savedResult", JSON.stringify(createSavedResult()));
    window.history.replaceState({}, "", "/app?country=US");

    render(<App />);

    await waitFor(() => {
      expect(screen.getAllByText("No new optimization result is available.").length).toBeGreaterThan(0);
    });

    expect(screen.queryByText("Shuffle limit reached")).toBeNull();
    expect((screen.getByRole("button", { name: "Shuffle" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("raises monthly caps to fit locked vacation days on restore", async () => {
    mutateAsync.mockResolvedValue(createSavedResult());

    window.history.replaceState({}, "", "/app?country=US&year=2027&monthlyCaps=7:1&lockedVacationDays=2027-07-01,2027-07-02");

    render(<App />);

    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalled();
    });

    const request = mutateAsync.mock.calls[0]![0] as { maxNumberOfVacationsPerMonth?: Record<string, number>; lockedVacationDates?: string[] };
    expect(request.maxNumberOfVacationsPerMonth).toEqual({ July: 2 });
    expect(request.lockedVacationDates).toEqual(["2027-07-01", "2027-07-02"]);
    expect(window.location.search).toContain("monthlyCaps=7%3A2");
    expect(screen.getByTestId("calendar-view")).toBeTruthy();
  });

  it("does not adjust monthly caps when they already fit locked days", async () => {
    mutateAsync.mockResolvedValue(createSavedResult());

    window.history.replaceState({}, "", "/app?country=US&year=2027&monthlyCaps=7:2&lockedVacationDays=2027-07-01,2027-07-02");

    render(<App />);

    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalled();
    });

    const request = mutateAsync.mock.calls[0]![0] as { maxNumberOfVacationsPerMonth?: Record<string, number> };
    expect(request.maxNumberOfVacationsPerMonth).toEqual({ July: 2 });
  });

  it("redirects /connect to /app, persists the connected token, and updates the URL", async () => {
    mutateAsync.mockResolvedValue(createSavedResult("planner-seed-1"));
    window.localStorage.setItem("vacationOptimizer.v2.savedRequest", JSON.stringify(createSavedRequest()));
    window.localStorage.setItem("vacationOptimizer.v2.savedResult", JSON.stringify(createSavedResult("planner-seed-1")));
    window.history.replaceState({}, "", "/connect?token=partner-seed&connectedCalendarName=Friends");

    render(<App />);

    await waitFor(() => {
      expect(window.location.pathname).toBe("/app");
      expect(window.location.search).toContain("connectedToken=partner-seed");
      expect(window.location.search).toContain("connectedCalendarName=Friends");
    });

    expect(window.localStorage.getItem("vacationOptimizer.v2.connectedToken")).toBe("partner-seed");
    expect(window.localStorage.getItem("vacationOptimizer.v2.connectedCalendarName")).toBe("Friends");
    expect(screen.getAllByText(/Connected to/i)[0]?.textContent).toContain("Friends");
  });

  it("shows the first-time connect warning and clears the connection when no planner state exists", async () => {
    window.history.replaceState({}, "", "/connect?token=partner-seed&connectedCalendarName=Friends");

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Looks like it’s your first time using a website. You can start by building your own calendar or ask a friend to share a connect link.")).toBeTruthy();
    });

    expect(window.localStorage.getItem("vacationOptimizer.v2.connectedToken")).toBeNull();
    expect(window.location.pathname).toBe("/app");
    expect(window.location.search).toBe("");
  });

  it("allows connecting even when the shared token matches the current planner seed", async () => {
    mutateAsync.mockResolvedValue(createSavedResult("same-seed"));
    window.localStorage.setItem("vacationOptimizer.v2.savedRequest", JSON.stringify(createSavedRequest()));
    window.localStorage.setItem("vacationOptimizer.v2.savedResult", JSON.stringify(createSavedResult("same-seed")));
    window.history.replaceState({}, "", "/connect?token=same-seed&connectedCalendarName=SomeoneElse");

    render(<App />);

    await waitFor(() => {
      expect(window.location.pathname).toBe("/app");
    });

    expect(window.localStorage.getItem("vacationOptimizer.v2.connectedToken")).toBe("same-seed");
    expect(window.location.search).toContain("connectedToken=same-seed");
    expect(screen.getAllByText(/Connected to/i)[0]?.textContent).toContain("SomeoneElse");
  });

  it("retains the connected token on the initial /connect redirect when the shared year differs", async () => {
    const defaultYear = getDefaultYear();
    mutateAsync.mockResolvedValue(createSavedResult("same-seed"));
    window.localStorage.setItem("vacationOptimizer.v2.savedRequest", JSON.stringify(createSavedRequest()));
    window.localStorage.setItem("vacationOptimizer.v2.savedResult", JSON.stringify(createSavedResult("same-seed")));
    // connected link targets the following year
    window.history.replaceState({}, "", `/connect?token=same-seed&connectedCalendarName=SomeoneElse&connectedCalendarYear=${Number(defaultYear) + 1}`);

    render(<App />);

    await waitFor(() => {
      expect(window.location.pathname).toBe("/app");
    });

    // No calendar is shown because there is no saved data for the target year,
    // but the token is preserved so the connection applies once the user
    // switches to the matching year or optimizes for it.
    expect(screen.queryByText(/Connected to/i)).toBeNull();
    expect(screen.queryByRole("button", { name: "Disconnect" })).toBeNull();
    expect(window.localStorage.getItem("vacationOptimizer.v2.connectedToken")).toBe("same-seed");
    expect(window.localStorage.getItem("vacationOptimizer.v2.connectedCalendarName")).toBe("SomeoneElse");
    expect(window.localStorage.getItem("vacationOptimizer.v2.connectedCalendarYear")).toBe(String(Number(defaultYear) + 1));
    // The redirect now carries ?year= for the connected calendar year so the
    // planner loads the right year-scoped data; connected params are added to
    // the URL only after an optimization runs.
    expect(window.location.search).toContain(`year=${Number(defaultYear) + 1}`);
  });

  it("connects without year mismatch when saved data exists for the same non-default year", async () => {
    const targetYear = getDefaultYear() + 1;
    const yearScopedRequest = { ...createSavedRequest(), year: targetYear, country: "DE", stateCode: "DE-BY" };
    mutateAsync.mockResolvedValue(createSavedResult("de-seed"));

    window.localStorage.setItem(
      `vacationOptimizer.v2.savedRequest.${targetYear}`,
      JSON.stringify(yearScopedRequest),
    );
    window.localStorage.setItem(
      `vacationOptimizer.v2.savedResult.${targetYear}`,
      JSON.stringify(createSavedResult("de-seed")),
    );
    // Connect link from an earlier session, same year but originally a different country
    window.history.replaceState(
      {},
      "",
      `/connect?token=old-partner-seed&connectedCalendarName=OldFriend&connectedCalendarYear=${targetYear}`,
    );

    render(<App />);

    await waitFor(() => {
      expect(window.location.pathname).toBe("/app");
    });

    // The year forwarded on the redirect matches the stored data's year, so
    // no year mismatch should occur.
    expect(screen.queryByText(/different year/i)).toBeNull();
    expect(screen.queryByText(/disconnected/i)).toBeNull();
    expect(window.localStorage.getItem("vacationOptimizer.v2.connectedToken")).toBe("old-partner-seed");
    expect(window.localStorage.getItem("vacationOptimizer.v2.connectedCalendarYear")).toBe(String(targetYear));
    expect(window.location.search).toContain(`year=${targetYear}`);
  });

  it("disconnects when the user later changes the planner year into a mismatch", async () => {
    const defaultYear = getDefaultYear();
    mutateAsync.mockResolvedValue(createSavedResult("planner-seed-1"));
    window.localStorage.setItem("vacationOptimizer.v2.savedRequest", JSON.stringify(createSavedRequest()));
    window.localStorage.setItem("vacationOptimizer.v2.savedResult", JSON.stringify(createSavedResult("planner-seed-1")));
    window.localStorage.setItem("vacationOptimizer.v2.connectedToken", "partner-seed");
    window.localStorage.setItem("vacationOptimizer.v2.connectedCalendarName", "Friends");
    window.localStorage.setItem("vacationOptimizer.v2.connectedCalendarYear", String(defaultYear));
    window.history.replaceState({}, "", `/app?country=US&connectedToken=partner-seed&connectedCalendarName=Friends&connectedCalendarYear=${defaultYear}`);

    render(<App />);

    await userEvent.clear(screen.getByLabelText("Year"));
    await userEvent.type(screen.getByLabelText("Year"), String(defaultYear + 1));
    await userEvent.click(screen.getByRole("button", { name: "Apply year" }));

    await waitFor(() => {
      expect(screen.getByText("This shared calendar was disconnected because you changed the planner year.")).toBeTruthy();
    });

    expect(window.localStorage.getItem("vacationOptimizer.v2.connectedToken")).toBeNull();
    expect(window.localStorage.getItem("vacationOptimizer.v2.connectedCalendarName")).toBeNull();
    expect(window.localStorage.getItem("vacationOptimizer.v2.connectedCalendarYear")).toBeNull();
    expect(window.location.search).not.toContain("connectedToken=");
    expect(window.location.search).not.toContain("connectedCalendarName=");
    expect(window.location.search).not.toContain("connectedCalendarYear=");
  });

  it("reuses the saved calendar name in the share modal", async () => {
    window.localStorage.setItem("vacationOptimizer.v2.savedRequest", JSON.stringify(createSavedRequest()));
    window.localStorage.setItem("vacationOptimizer.v2.savedResult", JSON.stringify(createSavedResult("planner-seed-1")));
    window.localStorage.setItem("vacationOptimizer.v2.calendarName", "Friends");
    window.history.replaceState({}, "", "/app?country=US");

    render(<App />);

    await userEvent.click(screen.getAllByRole("button", { name: "Share" })[0]!);

    expect((screen.getByLabelText("Calendar name") as HTMLInputElement).value).toBe("Friends");
    expect(screen.getByText(/connect\?token=planner-seed-1&connectedCalendarName=Friends/)).toBeTruthy();
  });

  it("does not generate a share link from a stale cached result without planner seed", async () => {
    window.localStorage.setItem("vacationOptimizer.v2.savedRequest", JSON.stringify({
      country: "ES",
      stateCode: "ES-CT",
      year: getDefaultYear(),
      vacationDays: 25,
      minimumDaysPerRange: 4,
      maximumDaysPerRange: 14,
    }));
    window.localStorage.setItem("vacationOptimizer.v2.savedResult", JSON.stringify({
      countryCode: "ES",
      scope: {
        type: "state",
        stateCode: "ES-CT",
        stateName: "Catalonia",
        cityCode: null,
        cityName: null,
      },
      calendar: { days: [] },
      selectedVacationDays: [],
      ranges: [],
      totalDaysOff: 0,
      vacationDaysUsed: 0,
      publicHolidaysCount: 0,
      resultToken: "result-token-1",
    }));
    window.localStorage.setItem("vacationOptimizer.v2.calendarName", "Friends");
    window.history.replaceState({}, "", "/app?country=ES&stateCode=ES-CT");

    render(<App />);

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Share" })).toBeNull();
    });
  });

  it("hides share when the cached result has no usable planner seed", async () => {
    window.localStorage.setItem("vacationOptimizer.v2.savedRequest", JSON.stringify(createSavedRequest()));
    window.localStorage.setItem("vacationOptimizer.v2.savedResult", JSON.stringify({
      ...createSavedResult(),
      plannerSeed: "undefined",
    }));
    window.history.replaceState({}, "", "/app?country=US");

    render(<App />);

    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Share" })).toBeNull();
    });
  });

  it("disconnects a connected calendar and clears the URL params", async () => {
    window.localStorage.setItem("vacationOptimizer.v2.savedRequest", JSON.stringify(createSavedRequest()));
    window.localStorage.setItem("vacationOptimizer.v2.savedResult", JSON.stringify(createSavedResult("planner-seed-1")));
    window.localStorage.setItem("vacationOptimizer.v2.connectedToken", "partner-seed");
    window.localStorage.setItem("vacationOptimizer.v2.connectedCalendarName", "Friends");
    window.history.replaceState({}, "", "/app?country=US&connectedToken=partner-seed&connectedCalendarName=Friends");

    render(<App />);

    await userEvent.click(screen.getAllByRole("button", { name: "Disconnect" })[0]!);

    await waitFor(() => {
      expect(window.location.search).not.toContain("connectedToken=");
      expect(window.location.search).not.toContain("connectedCalendarName=");
    });

    expect(window.localStorage.getItem("vacationOptimizer.v2.connectedToken")).toBeNull();
    expect(window.localStorage.getItem("vacationOptimizer.v2.connectedCalendarName")).toBeNull();
  });

  it("opens day settings modal when day lip settings button is clicked on day select", async () => {
    window.localStorage.setItem("vacationOptimizer.v2.savedRequest", JSON.stringify(createSavedRequest()));
    window.localStorage.setItem("vacationOptimizer.v2.savedResult", JSON.stringify(createSavedResult("planner-seed-1")));
    window.history.replaceState({}, "", "/app?country=US");

    render(<App />);

    // Select sample day via calendar mock
    await userEvent.click(screen.getByTestId("mock-select-day"));

    // Verify day details and settings button in day lip
    expect(screen.getAllByText("May 1, 2026").length).toBeGreaterThan(0);
    const settingsButtons = screen.getAllByRole("button", { name: "Day settings" });
    expect(settingsButtons.length).toBeGreaterThan(0);

    // Click settings button
    await userEvent.click(settingsButtons[0]!);

    // Verify day settings modal opened
    expect(screen.getByTestId("confirm-custom-day-modal")).toBeTruthy();
    expect(screen.getByText(/Modal for 2026-05-01 \(Labour Day\) mode: holidayActions/)).toBeTruthy();
  });
});
