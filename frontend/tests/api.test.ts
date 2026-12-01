import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import {
  ApiError,
  getHealth,
  readSheetImage,
  scanKeyFromImage,
  templatePdfUrl,
} from "../src/lib/adapters/readerClient.ts";
import { getErrorMessage } from "../src/lib/domain/format.ts";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

test("ApiError parses string detail, Pydantic list detail, and network errors", async () => {
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ detail: "Template not found" }), {
      status: 422,
    })) as typeof fetch;

  await assert.rejects(
    () => getHealth(),
    (err: unknown) =>
      err instanceof ApiError &&
      err.status === 422 &&
      err.detail === "Template not found",
  );

  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ detail: [{ msg: "field required" }] }), {
      status: 422,
    })) as typeof fetch;

  await assert.rejects(
    () => getHealth(),
    (err: unknown) =>
      err instanceof ApiError &&
      err.status === 422 &&
      err.detail === "field required",
  );

  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({ detail: "Scanner is busy. Please retry in a moment." }),
      { status: 503 },
    )) as typeof fetch;

  await assert.rejects(
    () => getHealth(),
    (err: unknown) =>
      err instanceof ApiError &&
      err.status === 503 &&
      err.detail === "Scanner is busy. Please retry in a moment.",
  );

  globalThis.fetch = (async () => {
    throw new TypeError("fetch failed");
  }) as typeof fetch;

  await assert.rejects(
    () => getHealth(),
    (err: unknown) =>
      err instanceof ApiError &&
      err.status === 0 &&
      err.detail.includes("Cannot reach optical reader"),
  );
});

test("readerClient calls stateless /read-sheet and /scan-key endpoints", async () => {
  const urls: string[] = [];
  let lastFormData: FormData | null = null;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    urls.push(url);
    if (init?.body instanceof FormData) {
      lastFormData = init.body;
    }
    if (url.includes("/read-sheet?")) {
      return new Response(
        JSON.stringify({
          template_id: "20q_a4",
          template_version: 1,
          aligned_preview_jpeg_base64: "/9j/4AAQ",
          key_version: {
            result: "filled",
            marked_choices: ["A"],
            confidence: 0.99,
            bubbles: {},
          },
          questions: [],
          header_fields: { name: { text: "Ana Cruz", confidence: 0.98 } },
        }),
        { status: 200 },
      );
    }
    return new Response(
      JSON.stringify({
        template_id: "20q_a4",
        template_version: 1,
        answer_key: ["A", "B"],
        flagged_questions: [],
      }),
      { status: 200 },
    );
  }) as typeof fetch;

  const file = new File(["img"], "sheet.jpg", { type: "image/jpeg" });
  const readRes = await readSheetImage("20q_a4", file);
  assert.equal(readRes.header_fields.name.text, "Ana Cruz");

  const keyRes = await scanKeyFromImage("20q_a4", file);
  assert.deepEqual(keyRes.answer_key, ["A", "B"]);
  assert.ok(urls[0].endsWith("/read-sheet?template_id=20q_a4"));
  assert.ok(urls[1].endsWith("/scan-key?template_id=20q_a4"));
  assert.ok(lastFormData !== null);
  assert.ok((lastFormData as FormData).get("file") !== null);
  assert.ok(templatePdfUrl("20q_a4").endsWith("/templates/20q_a4"));
});

test("readerClient aborts slow requests with a timeout ApiError", async () => {
  globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        const err = new Error("Aborted");
        err.name = "AbortError";
        reject(err);
      });
    })) as typeof fetch;

  await assert.rejects(
    () => getHealth(15),
    (err: unknown) =>
      err instanceof ApiError &&
      err.status === 0 &&
      /timed out/i.test(err.detail),
  );
});

test("getErrorMessage extracts Error/ApiError messages and falls back when empty", () => {
  assert.equal(
    getErrorMessage(new ApiError(422, "Bad key"), "Fallback"),
    "Bad key",
  );
  assert.equal(getErrorMessage(new Error("Boom"), "Fallback"), "Boom");
  assert.equal(getErrorMessage(new Error(""), "Fallback"), "Fallback");
  assert.equal(getErrorMessage(null, "Fallback"), "Fallback");
});
