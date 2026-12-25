import { test } from "node:test";
import assert from "node:assert/strict";
import { initialPane, updatePane, paneStatus, displayOrigin } from "./pane.ts";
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

test("unknown observed origins never fall back to the trusted launch origin",()=>{
  const state=updatePane(initialPane("chatgpt",1),{visit:1,type:"location",origin:null});
  assert.deepEqual(displayOrigin(state,"https://chatgpt.com"),{label:"Observed origin",value:"Unavailable"});
  assert.deepEqual(displayOrigin(initialPane("chatgpt",2),"https://chatgpt.com"),{label:"Launch origin",value:"https://chatgpt.com"});
});
test("load errors retain the off-origin or unknown-origin warning",()=>{
  const state=updatePane(initialPane("chatgpt",1),{visit:1,type:"location",origin:"https://different.example"});
  const errored=updatePane(state,{visit:1,type:"error"});
  assert.equal(paneStatus(errored,"https://chatgpt.com").tone,"warning");
  assert.match(paneStatus(errored,"https://chatgpt.com").detail,/load error/i);
  const unknown=updatePane(errored,{visit:1,type:"location",origin:null});
  assert.match(paneStatus(unknown,"https://chatgpt.com").detail,/load error/i);
  assert.match(paneStatus(unknown,"https://chatgpt.com").title,/unverified/i);
});
test("local notices are dismissible without clearing persistent origin state",()=>{
  const state=updatePane(initialPane("muse",1),{visit:1,type:"location",origin:"https://different.example"});
  const popup=updatePane(state,{visit:1,type:"popup"});
  const opened=updatePane(popup,{visit:1,type:"external",state:"opened"});
  const dismissed=updatePane(updatePane(opened,{visit:1,type:"dismiss-popup"}),{visit:1,type:"dismiss-external"});
  assert.equal(dismissed.popupRequested,false);
  assert.equal(dismissed.external,"idle");
  assert.equal(dismissed.origin,"https://different.example");
});
