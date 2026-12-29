import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {normalize,parseArgs,selectPages,summarize,reportHtml,scan} from '../scan.mjs';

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
  }finally{await new Promise(resolve=>server.close(resolve));}
});
