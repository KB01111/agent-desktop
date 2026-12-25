import { test } from "node:test";
import assert from "node:assert/strict";
import { initialPane, updatePane, paneStatus } from "./pane.ts";
test("load completion is not a sign-in or connection guarantee",()=>{
  const state=updatePane(initialPane("chatgpt",1),{visit:1,type:"loaded"});
  assert.equal(state.phase,"loaded");
  assert.equal(state.origin,null);
  assert.match(paneStatus(state,"https://chatgpt.com").detail,/not verified/i);
});
test("stale provider or retry events cannot change the current pane",()=>{
  const current=initialPane("grok",5);
  assert.equal(updatePane(current,{visit:4,type:"location",origin:"https://chatgpt.com"}),current);
  assert.equal(updatePane(current,{visit:4,type:"error"}),current);
  assert.equal(updatePane(current,{visit:4,type:"external",state:"opened"}),current);
});
test("origin changes disclose off-provider destinations without claiming a navigation veto",()=>{
  const initial=initialPane("chatgpt",1);
  const state=updatePane(initial,{visit:1,type:"location",origin:"https://example.org"});
  assert.equal(state.origin,"https://example.org");
  const status=paneStatus(state,"https://chatgpt.com");
  assert.equal(status.tone,"warning");
  assert.match(status.detail,/different origin/i);
  assert.doesNotMatch(status.detail,/blocked|verified safe/i);
  const unknown=updatePane(state,{visit:1,type:"location",origin:null});
  assert.equal(unknown.origin,null);
  assert.match(paneStatus(unknown,"https://chatgpt.com").detail,/unverified/i);
});
test("load errors and popup requests are presented as local observations, not fake agent responses",()=>{
  const state=updatePane(initialPane("muse",1),{visit:1,type:"error"});
  assert.equal(paneStatus(state,"https://example.org").tone,"error");
  const popup=updatePane(state,{visit:1,type:"popup"});
  assert.equal(popup.popupRequested,true);
  assert.equal(popup.external,"idle");
});
