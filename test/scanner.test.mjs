import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {normalize,parseArgs,selectPages,summarize,reportHtml,scan} from '../scan.mjs';
import {summarizeTree,keyboardWalk} from '../diagnostics.mjs';

test('URL and argument limits',()=>{
  assert.throws(()=>normalize('file:///etc/passwd'));
  assert.throws(()=>normalize('https://me:secret@example.com'));
  assert.throws(()=>normalize('https://example.com/?token=abc'));
  assert.equal(normalize('https://example.com/#hello').href,'https://example.com/');
  assert.throws(()=>parseArgs(['https://example.com','--pages','999']));
  assert.throws(()=>parseArgs(['https://example.com','--unknown']));
});
test('discovery stays same-origin and bounded',()=>{
  const base=new URL('https://example.com/');
  assert.deepEqual(selectPages(['/about','/about#top','/admin','/logout','/thing.pdf','https://other.example/','/contact?a=b','/contact'],base,2).map(u=>u.href),['https://example.com/about','https://example.com/contact']);
  assert.deepEqual(selectPages(['/about'],base,0),[]);
});
test('failed scan never claims clean result; strings escaped',()=>{
  const pages=[{url:'<script>',viewports:[{name:'desktop',status:'failed',error:'<img onerror=alert(1)>'}]}];
  const report={scannedAt:'2026-01-01',engine:'test',pages,summary:summarize(pages)};
  const rendered=reportHtml(report);
  assert.match(rendered,/No automated scan completed/);
  assert.doesNotMatch(rendered,/<script>|<img onerror/);
  assert.equal(report.summary.failed,1);
});
test('real Chromium catches missing alternatives and labels with local fixtures', {timeout:60000}, async()=>{
  const server=createServer((req,res)=>{
    res.setHeader('Content-Type','text/html');
    if(req.url==='/failed'){res.statusCode=503;res.end('<p>Unavailable</p>');return;}
    res.end('<!doctype html><html lang="en"><head><title>Fixture</title><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><main><h1>Fixture</h1><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"><input type="text"><button></button></main><nav><a href="/failed">Failed page</a></nav></body></html>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try {
    const url=new URL('http://127.0.0.1:'+server.address().port+'/');
    const report=await scan({url,pages:2,delay:0});
    assert.equal(report.summary.complete,3);
    assert.equal(report.summary.failed,3);
    for(const id of ['image-alt','label','button-name'])assert.ok(report.summary.findings.some(x=>x.id===id),id);
    assert.ok(reportHtml(report).includes('Partial scan'));
    const desktop=report.pages[0].viewports[0].diagnostics;
    assert.equal(desktop.tree.status,'captured');
    assert.ok(desktop.tree.headings.some(h=>h.name==='Fixture'&&h.level===1));
    assert.ok(desktop.tree.landmarks.some(l=>l.role==='main'));
    assert.ok(desktop.tree.unnamedControlCount>=2);
    assert.ok(desktop.tree.unnamedControls.some(c=>c.location));
    assert.equal(desktop.keyboard.status,'sampled');
    assert.ok(desktop.keyboard.steps.some(s=>s.tag==='input'));
    assert.ok(desktop.keyboard.steps.some(s=>s.tag==='button'));
    assert.equal(report.pages[0].viewports[1].diagnostics.keyboard.status,'not-run');
    assert.match(reportHtml(report),/Browser accessibility-tree and keyboard diagnostics/);
    assert.match(reportHtml(report),/not actual screen-reader announcements/);
  }finally{await new Promise(resolve=>server.close(resolve));}
});

test('tree diagnostics expose computed names and escape untrusted report text',()=>{
  const nodes=[{nodeId:'1',ignored:true,role:{value:'button'},name:{value:''}},{nodeId:'2',ignored:false,role:{value:'heading'},name:{value:'<script>alert(1)</script>'},properties:[{name:'level',value:{value:2}}]},{nodeId:'3',ignored:false,role:{value:'button'},name:{value:''}},{nodeId:'4',ignored:false,role:{value:'button'},name:{value:'Submit'}}];
  const tree=summarizeTree(nodes);assert.equal(tree.unnamedControlCount,1);assert.equal(tree.controlCount,2);assert.equal(tree.headings[0].level,2);
  const pages=[{url:'https://example.com',viewports:[{name:'desktop',status:'complete',violations:[],incomplete:[],passedRules:2,inapplicableRules:0,diagnostics:{tree:{status:'captured',scope:'test',...tree},keyboard:{status:'sampled',steps:[],notes:[],end:'limit'}}}]}];
  const report={scannedAt:'2026-01-01',engine:'test',pages,summary:summarize(pages)};
  assert.equal(report.summary.uniqueRules,0);
  const rendered=reportHtml(report); assert.doesNotMatch(rendered,/<script>/);assert.match(rendered,/&lt;script&gt;/);
});
test('keyboard sampling bounds and navigation stop; no activation',async()=>{
  let calls=0;
  const fake={url:()=> 'https://example.com',context:()=>({newCDPSession:async()=>{throw Error('not available')}}),waitForTimeout:async()=>{},keyboard:{async press(key){assert.equal(key,'Tab');calls++;}},evaluate:async()=>({identity:1,key:'button#same',tag:'button',role:'',label:'',outlineStyle:'none',outlineWidth:'0px',boxShadowPresent:false})};
  const result=await keyboardWalk(fake,{limit:1000});
  assert.equal(calls,2);assert.equal(result.end,'repeated-focus');assert.equal(result.limit,100);assert.match(result.notes.join(' '),/manually/);
});

test('real browser respects strict CSP, reports frames, and records computed label', {timeout:60000}, async()=>{
  const server=createServer((req,res)=>{
    res.setHeader('Content-Type','text/html');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'none'");
    if(req.url==='/frame'){res.end('<!doctype html><html lang="en"><head><title>Frame</title></head><body><button></button></body></html>');return;}
    res.end('<!doctype html><html lang="en"><head><title>Fixture</title></head><body><main><h1>Fixture</h1><label for="name">Your name</label><input id="name"><button>Continue</button><iframe title="Embedded" src="/frame"></iframe></main></body></html>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try {
    const url=new URL('http://127.0.0.1:'+server.address().port+'/');
    const report=await scan({url,delay:0});
    assert.equal(report.summary.complete,3);
    const desktop=report.pages[0].viewports[0];
    assert.equal(desktop.frameCoverage.sameOriginInjected,1);
    assert.ok(desktop.diagnostics.keyboard.steps.some(s=>s.computedName==='Your name'));
    assert.ok(desktop.diagnostics.keyboard.steps.some(s=>s.computedName==='Continue'));
    assert.equal(desktop.diagnostics.keyboard.end,'iframe-boundary');
    assert.ok(desktop.violations.some(v=>v.id==='button-name'));
  } finally{await new Promise(resolve=>server.close(resolve));}
});
test('failed report with missing error remains readable',()=>{
  const pages=[{url:'https://example.com',viewports:[{name:'desktop',status:'failed'}]}];
  assert.match(reportHtml({pages,summary:summarize(pages)}),/Unknown error/);
});
test('unsafe-looking navigation paths are never auto-discovered',()=>{
  assert.deepEqual(selectPages(['/logout.php','/log-out','/wp-admin','/wp-login.php','/unsubscribe/a'],new URL('https://example.com'),10),[]);
});

test('tree ordering follows child links and large samples are explicitly truncated',()=>{
  const root={nodeId:'root',role:{value:'RootWebArea'},childIds:['one','two']};
  const node=(id,label)=>({nodeId:id,parentId:'root',role:{value:'heading'},name:{value:label}});
  const result=summarizeTree([root,node('two','Second'),node('one','First'),...Array.from({length:150},(_,i)=>node('h'+i,'More'))]);
  assert.deepEqual(result.headings.slice(0,2).map(h=>h.name),['First','Second']);
  assert.equal(result.headingCount,152);assert.equal(result.headings.length,150);assert.equal(result.truncated,true);
});
test('viewport deadline stops further work and reports failure', {timeout:30000}, async()=>{
  const server=createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><html lang="en"><head><title>Fixture</title><script>while(true){}</script></head><body><h1>Fixture</h1></body></html>');});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
    const report=await scan({url:new URL('http://127.0.0.1:'+server.address().port+'/'),viewportTimeout:700});
    assert.equal(report.summary.failed,3);assert.ok(report.pages[0].viewports.every(v=>/deadline/.test(v.error)));
  }finally{await new Promise(resolve=>server.close(resolve));}
});
