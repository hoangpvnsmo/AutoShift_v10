import { datesInText } from "./dates";
let csrf = "";

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export function setCsrf(value: string) {
  csrf = value;
}

export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    credentials: "same-origin",
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(csrf ? { "X-CSRF-Token": csrf } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return readResponse<T>(response, path);
}

async function readResponse<T>(response: Response, path: string): Promise<T> {
  if (!response.ok) {
    if (response.status === 401 && path !== "/auth/me") {
      window.dispatchEvent(new Event("autoshift:session-expired"));
    }
    const error = await response
      .json()
      .catch(() => ({ detail: "Không kết nối được tới backend." }));
    const detail = Array.isArray(error.detail)
      ? error.detail.map((e: { msg: string }) => e.msg).join("; ")
      : error.detail;
    throw new ApiError(
      datesInText(String(detail || "Không thực hiện được thao tác.")),
      response.status,
    );
  }
  return response.json() as Promise<T>;
}

export async function uploadFile<T>(path: string, file: File): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method: "POST",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/octet-stream",
      "X-CSRF-Token": csrf,
    },
    body: file,
  });
  return readResponse<T>(response, path);
}

export async function downloadExcel(view: import("./types").MonthView) {
  const { writeSchedule, scheduleTitle } = await import("./excel");
  saveExcel(await writeSchedule(view), scheduleTitle(view.kind, view.month).replace(" · ", " - ") + ".xlsx");
}
export async function downloadApprovalExcel(view: import("./types").MonthView) {
  const { writeApprovalSchedule } = await import("./excel");
  saveExcel(await writeApprovalSchedule(view), `Lịch trình ký - ${view.month.slice(5)}-${view.month.slice(0, 4)}.xlsx`);
}

export function saveExcel(bytes:BlobPart,name:string){
  const url = URL.createObjectURL(new Blob([bytes], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
