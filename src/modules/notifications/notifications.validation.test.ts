import assert from "node:assert/strict";
import test from "node:test";
import { ObjectId } from "mongodb";
import {
  buildAdminNotificationFilter,
  buildOwnNotificationFilter,
  validateAdminNotificationQuery,
  validateNotificationListQuery,
} from "./notifications.validation.ts";

const userId = new ObjectId("0123456789abcdef01234567");
const otherId = "fedcba9876543210fedcba98";

test("own list defaults to all + first page of 20", () => {
  assert.deepEqual(validateNotificationListQuery({}), {
    ok: true,
    value: { filter: "all", page: 1, limit: 20 },
  });
  assert.deepEqual(
    validateNotificationListQuery({ filter: "unread", page: "2", limit: "10" }),
    { ok: true, value: { filter: "unread", page: 2, limit: 10 } },
  );
});

test("own list rejects unknown filters and out-of-range pagination", () => {
  assert.equal(validateNotificationListQuery({ filter: "mine" }).ok, false);
  assert.equal(validateNotificationListQuery({ page: "0" }).ok, false);
  assert.equal(validateNotificationListQuery({ limit: "51" }).ok, false);
  assert.equal(validateNotificationListQuery({ limit: "1.5" }).ok, false);
  assert.equal(validateNotificationListQuery({ page: ["1"] }).ok, false);
});

test("own filter is always scoped to the authenticated recipient", () => {
  // Even if a client smuggles recipient params into the query string, the
  // validated query carries no recipient fields at all.
  const parsed = validateNotificationListQuery({
    recipientId: otherId,
    userId: otherId,
    role: "admin",
  });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal("recipientId" in parsed.value, false);
  assert.equal("userId" in parsed.value, false);

  assert.deepEqual(buildOwnNotificationFilter(userId, "all"), {
    recipientId: userId,
  });
  assert.deepEqual(buildOwnNotificationFilter(userId, "unread"), {
    recipientId: userId,
    isRead: false,
  });
});

test("admin query parses every supported filter", () => {
  const parsed = validateAdminNotificationQuery({
    recipientId: otherId,
    recipientRole: "operator",
    type: "ORDER_PLACED",
    entityType: "order",
    isRead: "false",
    from: "2026-01-01T00:00:00.000Z",
    to: "2026-01-31T00:00:00.000Z",
    search: "  pulses  ",
    page: "3",
    limit: "5",
  });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  const filter = buildAdminNotificationFilter(parsed.value);
  assert.equal(filter.recipientId?.toString(), otherId);
  assert.equal(filter.recipientRole, "operator");
  assert.equal(filter.type, "ORDER_PLACED");
  assert.equal(filter.entityType, "order");
  assert.equal(filter.isRead, false);
  const range = filter.createdAt as { $gte?: Date; $lte?: Date };
  assert.ok(range.$gte instanceof Date);
  assert.ok(range.$lte instanceof Date);
  assert.ok(Array.isArray(filter.$or));
});

test("admin query rejects malformed filters", () => {
  const bad: Record<string, unknown>[] = [
    { recipientId: "not-an-id" },
    { recipientRole: "superuser" },
    { type: "SOMETHING_ELSE" },
    { entityType: "user" },
    { isRead: "yes" },
    { from: "not-a-date" },
    { from: "2026-02-01", to: "2026-01-01" },
    { search: "x".repeat(101) },
    { page: "0" },
    { limit: "99" },
  ];
  for (const query of bad) {
    assert.equal(
      validateAdminNotificationQuery(query).ok,
      false,
      JSON.stringify(query),
    );
  }
});

test("admin search is regex-escaped before it reaches MongoDB", () => {
  const parsed = validateAdminNotificationQuery({ search: "a.b(*)" });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const filter = buildAdminNotificationFilter(parsed.value);
  const titleFilter = filter.$or?.[0] as { title: RegExp };
  assert.equal(titleFilter.title.source, "a\\.b\\(\\*\\)");
});
