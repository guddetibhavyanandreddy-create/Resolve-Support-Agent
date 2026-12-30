import { describe, expect, it } from "vitest";
import { postgresSslOptions } from "../src/db/pgDb.js";

describe("Postgres TLS options", () => {
  it("keeps the existing SSL behavior when no CA certificate is supplied", () => {
    expect(postgresSslOptions(true)).toEqual({ rejectUnauthorized: false });
    expect(postgresSslOptions(false)).toBeUndefined();
  });

  it("normalizes escaped newlines and verifies a supplied CA certificate", () => {
    expect(postgresSslOptions(false, "-----BEGIN CERTIFICATE-----\\nexample\\n-----END CERTIFICATE-----")).toEqual({
      ca: "-----BEGIN CERTIFICATE-----\nexample\n-----END CERTIFICATE-----",
      rejectUnauthorized: true,
    });
  });

  it("preserves multiline CA certificate values", () => {
    expect(postgresSslOptions(true, "-----BEGIN CERTIFICATE-----\nexample\n-----END CERTIFICATE-----")).toEqual({
      ca: "-----BEGIN CERTIFICATE-----\nexample\n-----END CERTIFICATE-----",
      rejectUnauthorized: true,
    });
  });
});
