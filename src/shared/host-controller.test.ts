import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHostController} from './host-controller.ts';
test('host resolves only approved provider IDs, not arbitrary fallback URLs', async()=>{
  const opened:string[]=[];
  const h=createHostController({cefReady:true,preview:false,openExternal:async url=>{opened.push(url)}});
  assert.deepEqual(await h.handle('openProvider',{id:'chatgpt'}),{ok:true});
  assert.deepEqual(opened,['https://chatgpt.com/dots']);
  for(const payload of [{id:'https://example.com'},{id:'grok',url:'https://evil.example'},{url:'https://grok.com/'},null]) assert.equal((await h.handle('openProvider',payload) as {ok:boolean}).ok,false);
  assert.deepEqual(opened,['https://chatgpt.com/dots']);
});
test('configured endpoints are host-owned, validated, session-only and removed with id',async()=>{
  const opened:string[]=[];
  const h=createHostController({cefReady:false,preview:false,openExternal:async url=>{opened.push(url)}});
  let s=await h.handle('configureProvider',{id:'buzz',name:'Buzz',url:'https://buzz.example/workspace'});
  assert.ok('providers' in s && s.providers.some(p=>p.id==='buzz'));
  assert.deepEqual(await h.handle('openProvider',{id:'buzz'}),{ok:true});
  s=await h.handle('configureProvider',{id:'buzz',name:'Buzz',url:'https://buzz.example/?token=secret'});
  assert.ok('providers' in s && s.error && s.providers.find(p=>p.id==='buzz')?.url==='https://buzz.example/workspace');
  await h.handle('removeProvider',{id:'buzz'});
  assert.equal((await h.handle('openProvider',{id:'buzz'}) as {ok:boolean}).ok,false);
  assert.deepEqual(opened,['https://buzz.example/workspace']);
});
test('preview never opens external providers or claims native CEF',async()=>{
  let opened=false;
  const h=createHostController({cefReady:false,preview:true,openExternal:async()=>{opened=true}});
  const s=await h.handle('getWorkspace',{});
  assert.ok('providers' in s && s.preview && !s.cefReady);
  assert.equal((await h.handle('openProvider',{id:'muse'}) as {ok:boolean}).ok,false);
  assert.equal(opened,false);
});
