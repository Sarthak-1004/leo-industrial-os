import { afterEach, describe, expect, it, vi } from "vitest";
import { derivedPassword, loginMethod } from "./email-login";

afterEach(() => vi.unstubAllEnvs());

describe("email-only sign-in", () => {
  it("is off unless LOGIN_METHOD=email is set explicitly", () => {
    vi.stubEnv("LOGIN_METHOD", "");
    expect(loginMethod()).toBe("otp");
    vi.stubEnv("LOGIN_METHOD", "otp");
    expect(loginMethod()).toBe("otp");
    vi.stubEnv("LOGIN_METHOD", "EMAIL");
    expect(loginMethod()).toBe("otp");
    vi.stubEnv("LOGIN_METHOD", "email");
    expect(loginMethod()).toBe("email");
  });

  it("derives no password while OTP is the method, even with a secret set", () => {
    vi.stubEnv("EMAIL_LOGIN_SECRET", "a-long-enough-secret-value-123");
    vi.stubEnv("CRON_SECRET", "another-long-enough-secret-456");
    vi.stubEnv("LOGIN_METHOD", "");
    expect(derivedPassword("owner@example.com")).toBeNull();
    vi.stubEnv("LOGIN_METHOD", "email");
    expect(derivedPassword("Owner@Example.com ")).toBe(derivedPassword("owner@example.com"));
  });
});
