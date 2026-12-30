import { describe, expect, it } from "vitest";
import { missingProductionVariables } from "../src/config.js";

describe("production environment validation", () => {
  it("does not add production requirements in development", () => {
    expect(missingProductionVariables({ NODE_ENV: "development" }, "anthropic")).toEqual([]);
  });

  it("reports missing production variable names without their values", () => {
    const missing = missingProductionVariables({ NODE_ENV: "production" }, "gemini");
    expect(missing).toEqual([
      "WA_APP_SECRET",
      "WA_ACCESS_TOKEN",
      "WA_PHONE_NUMBER_ID",
      "ADMIN_API_KEY",
      "WA_VERIFY_TOKEN",
      "GOOGLE_API_KEY",
    ]);
  });

  it("rejects the development verification token and requires the selected model key", () => {
    const missing = missingProductionVariables(
      {
        NODE_ENV: "production",
        WA_APP_SECRET: "configured",
        WA_ACCESS_TOKEN: "configured",
        WA_PHONE_NUMBER_ID: "configured",
        ADMIN_API_KEY: "configured",
        WA_VERIFY_TOKEN: "dev-verify-token",
        GOOGLE_API_KEY: "configured",
      },
      "nvidia",
    );
    expect(missing).toEqual(["WA_VERIFY_TOKEN", "NVIDIA_API_KEY"]);
  });

  it("accepts a complete production environment for the selected provider", () => {
    expect(
      missingProductionVariables(
        {
          NODE_ENV: "production",
          WA_APP_SECRET: "configured",
          WA_ACCESS_TOKEN: "configured",
          WA_PHONE_NUMBER_ID: "configured",
          ADMIN_API_KEY: "configured",
          WA_VERIFY_TOKEN: "configured",
          ANTHROPIC_API_KEY: "configured",
        },
        "anthropic",
      ),
    ).toEqual([]);
  });
});
