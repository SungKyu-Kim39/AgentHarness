import { test } from "node:test";
import assert from "node:assert/strict";
import { MessageDelivery } from "../distribution/ned/message-delivery";
import { isChildSessionUpdate } from "../distribution/ned/acp-filter";

test("shared engine and ACP text merge once across unequal Korean chunks, history reload and isolated sessions", () => {
  const d = new MessageDelivery();
  assert.equal(d.chunk("a", "m", "가나다", "event"), "가나다");
  assert.equal(d.chunk("a", "m", "가", "acp"), "");
  assert.equal(d.chunk("a", "m", "나다라", "acp"), "라");
  assert.equal(d.chunk("a", "m", "라", "event"), "");
  assert.equal(d.chunk("a", "m", "마", "event"), "마");
  assert.equal(d.chunk("b", "m", "가나다", "acp"), "가나다");
  d.ignore("a", "old");
  assert.equal(d.chunk("a", "old", "history", "acp"), "history");
  assert.equal(d.chunk("a", "old", "late", "event"), "");
  d.reset("a");
  assert.equal(d.chunk("a", "m", "가나다라마", "acp"), "가나다라마");
  assert.equal(d.chunk("b", "m", "가나다", "event"), "");
});

test("isChildSessionUpdate filters projected subagent thought, text, and tool chunks while passing parent updates", () => {
  const childMeta = { "opencode/child-session": { id: "ses_child1", parentID: "ses_parent", depth: 1, title: "Investigate" } };
  assert.equal(isChildSessionUpdate({
    jsonrpc: "2.0",
    method: "session/update",
    params: {
      sessionId: "ses_parent",
      update: { sessionUpdate: "agent_thought_chunk", messageId: "msg_child:reasoning:0", content: { type: "text", text: "다섯 단어 남짓" }, _meta: childMeta },
    },
  }), true);
  assert.equal(isChildSessionUpdate({
    jsonrpc: "2.0",
    method: "session/update",
    params: {
      sessionId: "ses_parent",
      update: { sessionUpdate: "agent_message_chunk", messageId: "msg_child", content: { type: "text", text: "하위 답변" }, _meta: childMeta },
    },
  }), true);
  assert.equal(isChildSessionUpdate({
    jsonrpc: "2.0",
    method: "session/update",
    params: {
      sessionId: "ses_parent",
      update: { sessionUpdate: "tool_call", toolCallId: "ses_child1:call_1", title: "Investigate: read_file", _meta: childMeta },
    },
  }), true);
  assert.equal(isChildSessionUpdate({
    jsonrpc: "2.0",
    method: "session/update",
    params: {
      sessionId: "ses_parent",
      update: { sessionUpdate: "agent_thought_chunk", messageId: "msg_parent:reasoning:0", content: { type: "text", text: "메인 추론" } },
    },
  }), false);
  assert.equal(isChildSessionUpdate({
    jsonrpc: "2.0",
    method: "session/update",
    params: {
      sessionId: "ses_parent",
      update: { sessionUpdate: "agent_message_chunk", messageId: "msg_parent", content: { type: "text", text: "메인 답변" }, _meta: { other: true } },
    },
  }), false);
  assert.equal(isChildSessionUpdate({ jsonrpc: "2.0", id: 1, result: { stopReason: "end_turn" } }), false);
});
