import assert from "node:assert/strict";
import test from "node:test";
import {
  resolveRegistrationRole,
  roleUpdateViolation,
} from "./role-policy.ts";

// Registration allowlist (KH-AUD-01). Live DB-persistence verification is
// BLOCKED in this environment (no isolated test DB; see QA-SECURITY-AUDIT.md
// KH-AUD-10) — these tests pin the pure policy the hooks enforce.

test("registration as user succeeds", () => {
  assert.deepEqual(resolveRegistrationRole("user", false), {
    ok: true,
    role: "user",
  });
});

test("registration as operator succeeds (verification still enforced elsewhere)", () => {
  assert.deepEqual(resolveRegistrationRole("operator", false), {
    ok: true,
    role: "operator",
  });
});

test("registration as admin is rejected, not coerced", () => {
  const result = resolveRegistrationRole("admin", false);
  assert.equal(result.ok, false);
});

test("registration with an unknown or unsupported role is rejected", () => {
  for (const bad of ["superadmin", "ADMIN", "", "buyer", 42, null, true, {}]) {
    assert.equal(
      resolveRegistrationRole(bad, false).ok,
      false,
      `expected rejection for ${JSON.stringify(bad)}`,
    );
  }
});

test("registration without a role preserves the user default", () => {
  assert.deepEqual(resolveRegistrationRole(undefined, false), {
    ok: true,
    role: "user",
  });
});

test("env-derived super administrator is always created as admin", () => {
  for (const requested of ["admin", "user", "operator", undefined, "junk"]) {
    assert.deepEqual(resolveRegistrationRole(requested, true), {
      ok: true,
      role: "admin",
    });
  }
});

test("a normal user cannot change their role to admin via update", () => {
  assert.equal(roleUpdateViolation({ role: "admin" }), "role");
});

test("a normal user cannot change their role to operator after registration", () => {
  assert.equal(roleUpdateViolation({ role: "operator" }), "role");
});

test("an operator cannot change their own role via update", () => {
  assert.equal(roleUpdateViolation({ name: "Farm", role: "user" }), "role");
});

test("resending the current role is still rejected (no self-service role writes)", () => {
  assert.equal(roleUpdateViolation({ role: "user" }), "role");
});

test("permitted profile fields pass the update guard untouched", () => {
  assert.equal(roleUpdateViolation({ name: "New Name" }), null);
  assert.equal(
    roleUpdateViolation({
      image: "https://example.com/a.jpg",
      phone: "01700000000",
      district: "Dhaka",
      address: "House 1, Road 2",
      farmName: "Green Valley Farm",
    }),
    null,
  );
  assert.equal(roleUpdateViolation({}), null);
  assert.equal(roleUpdateViolation(null), null);
  assert.equal(roleUpdateViolation(undefined), null);
});
