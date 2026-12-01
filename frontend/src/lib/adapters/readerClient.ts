import type {
  ReadSheetResponse,
  ScanKeyResponse,
} from "../domain/readerContract.ts";
import type { TemplateId } from "../domain/schema.ts";

export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:8000"
).replace(/\/+$/, "");

const HEALTH_TIMEOUT_MS = 10_000;
const SCAN_TIMEOUT_MS = 60_000;

export class ApiError extends Error {
  readonly status: number;
  readonly detail: string;

  constructor(status: number, detail: string) {
    super(detail);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

async function extractErrorDetail(response: Response): Promise<string> {
  if (response.status >= 500 && response.status !== 503) {
    return "The optical reader server had an error. Check the backend terminal.";
  }

  const fallback =
    response.status === 503
      ? "Scanner is busy. Please retry in a moment."
      : `Request failed (${response.status})`;
  const text = await response.text().catch(() => "");
  if (!text) {
    return fallback;
  }

  try {
    const body = JSON.parse(text) as { detail?: unknown };
    if (typeof body.detail === "string" && body.detail.trim()) {
      return body.detail;
    }
    if (Array.isArray(body.detail) && body.detail.length > 0) {
      const first = body.detail[0] as { msg?: unknown };
      if (typeof first?.msg === "string" && first.msg.trim()) {
        return first.msg;
      }
    }
  } catch {
    return text;
  }

  return fallback;
}

async function rawFetch(
  path: string,
  init?: RequestInit,
  timeoutMs = SCAN_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new ApiError(0, "Optical reader request timed out. Try again.");
    }
    throw new ApiError(0, `Cannot reach optical reader at ${API_BASE_URL}`);
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    throw new ApiError(response.status, await extractErrorDetail(response));
  }
  return response;
}

async function request<T>(
  path: string,
  init?: RequestInit,
  timeoutMs = SCAN_TIMEOUT_MS,
): Promise<T> {
  const response = await rawFetch(path, init, timeoutMs);
  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

export function templatePdfUrl(templateId: string): string {
  return `${API_BASE_URL}/templates/${encodeURIComponent(templateId)}`;
}

export function getHealth(
  timeoutMs = HEALTH_TIMEOUT_MS,
): Promise<{ status: string }> {
  return request<{ status: string }>("/health", undefined, timeoutMs);
}

export function readSheetImage(
  templateId: TemplateId,
  file: File,
  timeoutMs = SCAN_TIMEOUT_MS,
): Promise<ReadSheetResponse> {
  const formData = new FormData();
  formData.append("file", file);
  return request<ReadSheetResponse>(
    `/read-sheet?template_id=${encodeURIComponent(templateId)}`,
    {
      method: "POST",
      body: formData,
    },
    timeoutMs,
  );
}

export function scanKeyFromImage(
  templateId: TemplateId,
  file: File,
  timeoutMs = SCAN_TIMEOUT_MS,
): Promise<ScanKeyResponse> {
  const formData = new FormData();
  formData.append("file", file);
  return request<ScanKeyResponse>(
    `/scan-key?template_id=${encodeURIComponent(templateId)}`,
    {
      method: "POST",
      body: formData,
    },
    timeoutMs,
  );
}
