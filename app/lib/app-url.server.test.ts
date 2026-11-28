import { describe, it, expect, afterEach } from "vitest";
import { absoluteUrl } from "./app-url.server";

const original = process.env.APP_URL;
afterEach(() => {
  if (original === undefined) delete process.env.APP_URL;
  else process.env.APP_URL = original;
});

describe("absoluteUrl", () => {
  it("builds from APP_URL, tolerating a trailing slash", () => {
    process.env.APP_URL = "https://cadence.example.com/";
    expect(absoluteUrl("/courses/ts/lessons/4")).toBe(
      "https://cadence.example.com/courses/ts/lessons/4"
    );
  });

  it("defaults to the local dev server", () => {
    delete process.env.APP_URL;
    expect(absoluteUrl("/dashboard")).toBe("http://localhost:5173/dashboard");
  });
});
