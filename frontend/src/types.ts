export type Page =
  | "schedule"
  | "publication"
  | "proposed"
  | "account"
  | "guide"
  | "monthly"
  | "annual"
  | "personnel"
  | "settings"
  | "overtime"
  | "attendance"
  | "reports"
  | "history";
export type Workflow =
  | "annual"
  | "year_balance"
  | "replan"
  | "repair"
  | "tet_repair";
export type Code = "1" | "2" | "3" | "1,3" | "T" | "LD" | "CT" | "DT" | "P" | "BKD" | "OFF";
export type Roster = Record<string, Record<string, Code>>;
export interface User {
  access_email?: string;
  id: number;
  username: string;
  name: string;
  role: "admin" | "employee" | "viewer";
  employee_id: number | null;
}
export interface Person {
  profile_revision?: number | null;
  email?: string;
  job_title?: string;
  notify_all_swaps?: boolean;
  standalone?: boolean;
  id: number;
  employee_id?: number;
  name: string;
  role: "SHIFT" | "ADMIN" | "OTHER" | "INACTIVE";
  leader: boolean;
  can_night: boolean;
  can_morning: boolean;
  can_afternoon: boolean;
  admin_support: boolean;
  admin_holiday_support: boolean;
  starts_on?: string;
  ends_before?: string | null;
}
export interface Registration {
  abroad?: number | null;
  note: string;
  updated_by: string;
  updated_at: string;
  day: string;
  employee_id: number;
  code: Code | null;
}
export interface MonthState {
  operation_revision: number;
  first_published: boolean;
  can_withdraw: boolean;
  current: number | null;
  source_job: number | null;
  month: string;
  draft_id: number | null;
  draft_source_id: number | null;
  draft_job_id: number | null;
  published_id: number | null;
  visible_id: number | null;
  visible_kind: string;
  visible_status: string;
  repair_status: string;
  request_generation: number;
  planned?: boolean;
  registration_count?: number;
}
export interface Statistics {
  month?: string;
  employee_id: number;
  name: string;
  basic_work: number;
  standard_work: number | null;
  holiday_work: number;
  past_work: number;
  future_work: number;
  counts: Record<string, number>;
  shift_ot_minutes: number;
  task_ot_minutes: number;
  swap_count?: number;
  q: number;
  quota_complete?: boolean;
}
export interface MonthView {
  changed?: Record<
    string,
    { old: string; actor: string; stamp: string | null }
  >;
  checks?: Checks;
  draft_ready: boolean;
  repair_job_id?: number | null;
  registration_snapshot?: boolean;
  registrations_changed?: boolean;
  year: number;
  month: string;
  version_id: number | null;
  kind: string;
  status: string;
  demo: boolean;
  previous?: Roster[string];
  days: {
    leader_ids?: number[];
    date: string;
    day: number;
    weekday: number;
    holiday: string | null;
    staffing?: { minimum: number; exact: number | null; leaders: number; partners?: number }[];
  }[];
  employees: Person[];
  schedule: Roster;
  before: Roster;
  registrations: Registration[];
  statistics: Statistics[];
  before_statistics?: Statistics[];
  state: MonthState;
  generation: number;
  statistics_warning?: string;
}
export interface Revision {
  id: number;
  year: number;
  workflow: string;
  name: string;
  created_at: string;
  created_by: string;
}
export interface YearSummary {
  year: number;
  demo: boolean;
  generation: number;
  base_revision_id: number | null;
  current_revision_id: number | null;
  months: MonthState[];
  revisions: Revision[];
}
export interface Job {
  id: number;
  workflow: Workflow | "snapshot";
  year: number;
  month: string | null;
  status: string;
  actor: string;
  created_at: string;
  finished_at: string | null;
  result_id: number | null;
  applied: boolean;
  log?: string;
  report?: {
    validation?: { valid: boolean };
    changed_cells?: number;
    changed_months?: string[];
    solver_status?: string;
    message?: string;
    objective_order?: string[];
    target_status?: string;
    limits?: { edit_limit?: number | null };
    parameters?: Record<string, number | boolean>;
    solver_version?: string;
    selected_seed?: string;
    random_seed?: number;
    baseline_hash?: string;
    stages?: {
      name: string;
      label: string;
      scope: string;
      status: string;
      seconds: number;
      before?: number | null;
      after?: number | null;
    }[];
  };
}
export interface PersonnelData {
  order?: number[];
  directory?: { id: number; name: string; in_year: number; has_photo: number }[];
  year: number;
  month: string;
  generation: number;
  people: Person[];
  pending: {
    id: number;
    effective_from: string;
    person: Person & { employee_id: number };
  }[];
  accounts: (User & { active: number })[];
}
export interface ExtraTask {
  employee_name: string | null;
  id: number | null;
  employee_id: number;
  day: string;
  minutes: number;
  description: string;
  status: string;
  created_by?: string;
}
export interface WorkflowConfig {
  defaults: { order: string[]; parameters: Record<string, number | boolean> };
  parameters: Record<string, number | boolean>;
  order: string[];
  available: { id: string; name: string; description: string }[];
  limits: Record<string, [number, number] | null>;
}
export interface CalendarConfig {
  sheets?: { id?: string; last?: string; pending?: number; error?: string };
  generation?: number;
  holidays: { day: string; name: string }[];
  core_days: string[];
  rules: Record<string, unknown>;
}

export type Channel = "official" | "proposed";
export type Mode = "block" | "warn" | "off";
export type OpRules = Record<string, Mode | number | null>;
export interface CheckRow {
  label: string;
  rule: string;
  shift: number;
}
export interface Policy {
  revision: number;
  official: OpRules;
  proposed: OpRules;
}
export interface Approval {
  exceptions: string[];
  reason: string;
}
export interface Checks {
  previous?: Roster[string];
  following?: Roster[string];
  rows: CheckRow[];
  issues: {
    day: string;
    shift: number;
    rule: string;
    level: "block" | "warn";
    key?: string;
    approved?: boolean;
    existing?: boolean;
    message: string;
  }[];
  counts: Record<string, number[]>;
  rules: OpRules;
}
export interface PickedCell {
  day: string;
  employee_id: number;
}
export interface Change extends PickedCell {
  old_abroad?: boolean | null;
  abroad?: boolean | null;
  old_note?: string;
  note?: string;
  old: string;
  code: string;
}
export interface Preview {
  changes: Change[];
  checks: Checks;
}
export interface OpEvent {
  id: number;
  epoch: number;
  actor: string;
  action: string;
  stamp: string;
  changes: Change[];
  filename?: string;
  exceptions?: { day: string; shift: number; message: string; actor: string; reason: string; stamp: string }[];
}
export interface Board extends MonthView {
  archives?: { id: number; recalled_at: string }[];
  archiveId?: number | null;
  shift_hours?: import("./dates").ShiftHours;
  swappable: string[];
  alternatives: Record<string, Record<string, string>>;
  notes?: Record<string, string>;
  abroad?: Record<string, boolean | null>;
  revision: number;
  epoch: number;
  phase: "registration" | "review" | "swap" | "final";
  temporary: boolean;
  imported: boolean;
  published: boolean;
  opened: boolean;
  stale: boolean;
  open_from?: string | null;
  deadline?: string | null;
  history: OpEvent[];
  today: string;
}
export interface Index {
  latest: string | null;
  stamp: number;
  today: string;
  months: {
    month: string;
    live: boolean;
    locked: boolean;
    opened: boolean;
    is_visible: number;
    is_open?: number;
    open_from?: string | null;
    deadline: string | null;
    revision: number;
  }[];
}

type Summary = { employee_id: number; name: string } & Record<
  string,
  number | string
>;
export interface Report {
  year: number;
  period: string;
  group: string|null;
  code: string|null;
  people: { id: number; name: string }[];
  months: string[];
  today: string;
  missing: string[];
  proposed: string[];
  past: Statistics[];
  future: Statistics[];
  annual: Statistics[];
  metrics: Record<string, string>;
  totals: Record<string, number>;
  summary: Summary[];
  details: {
    employee_id: number;
    name: string;
    start: string;
    end: string;
    days: number;
    code: string;
    note: string;
  }[];
}
