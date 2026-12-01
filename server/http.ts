import { NextResponse } from "next/server";
import { HttpError } from "./common";
export function json(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store",
      Vary: "Authorization, Cookie",
    },
  });
}
export function problem(error: unknown) {
  if (error instanceof HttpError)
    return json(
      { error: { code: error.code, message: error.message } },
      error.status,
    );
  console.error(
    "UPBI request failed",
    error instanceof Error ? error.message : "unexpected failure",
  );
  return json(
    {
      error: {
        code: "internal_error",
        message: "Request could not be completed.",
      },
    },
    500,
  );
}
export async function input(req: Request) {
  try {
    return await req.json();
  } catch {
    throw new HttpError(400, "invalid_request", "Invalid JSON.");
  }
}
