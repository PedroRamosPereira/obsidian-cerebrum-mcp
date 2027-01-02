import { test } from "node:test";
import assert from "node:assert/strict";
import { authenticate, constantTimeEqual } from "../src/auth.ts";

test("constantTimeEqual compara strings exatamente", () => {
  assert.equal(constantTimeEqual("abc123", "abc123"), true);
  assert.equal(constantTimeEqual("abc123", "abc124"), false);
  assert.equal(constantTimeEqual("abc", "abcd"), false);
});

test("authenticate reconhece MCP_TOKEN (rw) e MCP_TOKEN_RO (ro)", () => {
  const tokens = { MCP_TOKEN: "secret-rw", MCP_TOKEN_RO: "secret-ro" };
  assert.equal(authenticate("Bearer secret-rw", tokens), "rw");
  assert.equal(authenticate("Bearer secret-ro", tokens), "ro");
  assert.equal(authenticate("Bearer wrong", tokens), null);
  assert.equal(authenticate("secret-rw", tokens), null);
  assert.equal(authenticate(null, tokens), null);
});

test("authenticate recusa tudo quando segredos estão vazios ou ausentes", () => {
  assert.equal(authenticate("Bearer undefined", {}), null);
  assert.equal(authenticate("Bearer ", { MCP_TOKEN: "", MCP_TOKEN_RO: "" }), null);
  assert.equal(authenticate("Bearer only-rw", { MCP_TOKEN: "only-rw" }), "rw");
  assert.equal(authenticate("Bearer undefined", { MCP_TOKEN: "only-rw" }), null);
  assert.equal(authenticate("Bearer only-ro", { MCP_TOKEN_RO: "only-ro" }), "ro");
});
