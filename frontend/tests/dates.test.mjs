import assert from "node:assert/strict";
import test from "node:test";
import { dayText, dateText, isoDay, periodText, shiftText } from "../src/dates.ts";
import { guideUi, windowsUi, monthStagesUi, jobPriorityUi, annualCandidateStatsUi, reportPeriodsUi, cellActionsUi, todayColumnUi, scheduleFlowUi } from "./planning.mjs";

test("Guide opens for every role and renders the bundled content", guideUi);

test("Registration visibility and opening switches", windowsUi);

test("Vietnam dates and day-first input", () => {
  assert.equal(dayText("2027-02-14"), "14/02/2027");
  assert.equal(isoDay("29/02/2028"), "2028-02-29");
  assert.equal(isoDay(" 14/02/2027 "), "2027-02-14");
  assert.equal(isoDay("29/02/2027"), "");
  assert.equal(isoDay("02/14/2027"), "");
  assert.match(dateText("2027-02-13T18:05:00Z"), /14\/02\/2027.*01:05/);
});
test("Configured shift times including double shift", () => {
  const hours = {
    1: {start:"22:30",end:"07:30",start_day_offset:-1},
    2: {start:"07:30",end:"14:30"},
    3: {start:"14:30",end:"22:30"},
  };
  assert.equal(shiftText("2", hours), "Ca ngày từ 7h30 - 14h30");
  assert.equal(shiftText("1,3", hours), "Ca đêm từ 22h30 (hôm trước) - 7h30\nCa chiều từ 14h30 - 22h30");
  assert.equal(shiftText("3"), "Ca chiều");
});
test("Cell popup", async () => cellActionsUi());
test("Today column", async () => todayColumnUi());

for (const flow of ["swap", "edit", "register-base", "register-temp", "register-T", "repair"]) {
  test("Grid date keys: " + flow, () => scheduleFlowUi(flow));
}

test("Work period tabs share one request", reportPeriodsUi);
test("Annual candidate statistics toggle and collapse on apply", annualCandidateStatsUi);

test("Monitor shows running job before oldest queued job", jobPriorityUi);

test("Monthly tabs keep the selected Repair input separate from live registrations", monthStagesUi);

test("Period text supports monthly work summary scope", () => {
  const report = {
    year: 2027,
    period: "2027-02",
    today: "2027-01-15",
    months: ["2027-01"],
    proposed: ["2027-02"],
    missing: [],
  };
  assert.equal(periodText(report, "past"), "Tháng 02/2027 chưa bắt đầu.");
  assert.equal(periodText(report, "future"), "01/02/2027 – 28/02/2027 · Dự kiến tháng 2");
  assert.equal(periodText(report, "annual"), "01/02/2027 – 28/02/2027 · Thực tế + Tương lai");
});
