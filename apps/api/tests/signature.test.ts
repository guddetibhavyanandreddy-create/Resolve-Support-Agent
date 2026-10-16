import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifySignature } from "../src/whatsapp/signature.js";

const body = Buffer.from('{"hello":"world"}');
const sign = (secret: string) => "sha256=" + createHmac("sha256", secret).update(body).digest("hex");

describe("verifySignature", () => {
  it("accepts a valid signature", () => expect(verifySignature(body, sign("s3cret"), "s3cret")).toBe(true));
  it("rejects a wrong secret", () => expect(verifySignature(body, sign("other"), "s3cret")).toBe(false));
  it("rejects missing header or body", () => {
    expect(verifySignature(body, undefined, "s3cret")).toBe(false);
    expect(verifySignature(undefined, sign("s3cret"), "s3cret")).toBe(false);
  });
});
