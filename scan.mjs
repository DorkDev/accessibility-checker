#!/usr/bin/env node
// Standalone adaptation of DorkDev's original accessibility scanning workflow.
// Only automated WCAG A/AA evidence is reported as a failure. No compliance score.
import { chromium } from 'playwright-core';
import { collectDiagnostics,clip } from './diagnostics.mjs';
import { createRequire } from 'node:module';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const require = createRequire(import.meta.url);
const axeSource = await readFile(require.resolve('axe-core/axe.min.js'), 'utf8');
const axeVersion = require('axe-core/package.json').version;
export const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];
const viewports = [{name:'desktop',width:1280,height:900},{name:'phone',width:375,height:812},{name:'narrow phone',width:320,height:720}];
const severity = {critical:4,serious:3,moderate:2,minor:1};
export function normalize(input) {
  if(!/^https?:\/\//i.test(input)) throw Error('Enter a complete http:// or https:// URL.');
  const url = new URL(input);
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password) throw Error('Use an HTTP(S) URL without credentials.');
  if(url.search) throw Error('Use a URL without query parameters; they can contain private information.');
  url.hash='';
  return url;
}
export function parseArgs(args) {
  let url, pages=1, out, chrome;
  for(let i=0;i<args.length;i++) {
    const a=args[i];
    if(a==='--pages') {
      const n=args[++i];
      if(!/^\d+$/.test(n||'')||Number(n)<1||Number(n)>12) throw Error('--pages must be an integer 1–12.');
      pages=Number(n);
    } else if(a==='--out'||a==='--chrome') {
      const v=args[++i];
      if(!v||v.startsWith('--')) throw Error(a+' requires a value.');
      if(a==='--out') out=v; else chrome=v;
    } else if(!url&&!a.startsWith('-')) url=normalize(a);
    else throw Error('Unknown argument: '+a);
  }
  if(!url) throw Error('Usage: npm run scan -- https://example.com --pages 3');
  return {url,pages,out,chrome};
}
// Use a clean context with no stored cookies, credentials or browser profile. No form submission, screenshots or analytics.
async function scanViewport(browser,url,vp,discover=false,viewportTimeout=60000) {
  const context=await browser.newContext({viewport:{width:vp.width,height:vp.height},userAgent:'DorkDev-Accessibility-Checker/0.2',acceptDownloads:false,serviceWorkers:'block'});
  const page=await context.newPage();
  await context.routeWebSocket('**/*',socket=>socket.close());
  await context.route('**/*',async route=>{
    const request=route.request();
    let target;
    try {target=new URL(request.url());}catch{return route.abort();}
    // Never initiate writes or follow off-site document navigation. Third-party read-only assets may be needed to render the page.
    if(!['GET','HEAD'].includes(request.method()) || !['http:','https:','data:','blob:'].includes(target.protocol) || (request.isNavigationRequest() && target.origin!==url.origin)) return route.abort();
    return route.continue();
  });
  try {
    const work=async()=>{
    const response=await page.goto(url.href,{waitUntil:'domcontentloaded',timeout:30000});
    if(new URL(page.url()).origin!==url.origin) throw Error('Cross-origin navigation is not included in the scan.');
    if(!response||!response.ok()) throw Error('Page returned HTTP '+(response?.status()||'unknown'));
    await page.waitForLoadState('load',{timeout:5000}).catch(()=>{});
    await page.evaluate(()=>Promise.race([document.fonts.ready,new Promise(resolve=>setTimeout(resolve,3000))])).catch(()=>{});
    await page.evaluate(axeSource);
    const frameCoverage={sameOriginInjected:0,skipped:0};
    for(const frame of page.frames().slice(1)){
      try{if(new URL(frame.url()).origin!==url.origin)throw Error('outside scan origin');await frame.evaluate(axeSource);frameCoverage.sameOriginInjected++;}catch{frameCoverage.skipped++;}
    }
    const result=await page.evaluate(async tags=>{
      const output=await window.axe.run(document,{runOnly:{type:'tag',values:tags},resultTypes:['violations','incomplete','passes','inapplicable']});
      const compact=rules=>rules.map(rule=>({id:rule.id,impact:rule.impact,help:rule.help,helpUrl:rule.helpUrl,tags:rule.tags,nodeCount:rule.nodes.length,
        examples:rule.nodes.slice(0,10).map(n=>({target:n.target.map(s=>Array.isArray(s)?s.join(' '):s).join(' > '),summary:(n.failureSummary||'').slice(0,500)}))}));
      return {violations:compact(output.violations),incomplete:compact(output.incomplete),passedRules:output.passes.length,inapplicableRules:output.inapplicable.length};
    },TAGS);
    const links=discover&&new URL(page.url()).origin===url.origin?await page.locator('header a[href], nav a[href], footer a[href]').evaluateAll(a=>a.map(x=>x.href)):[];
    const diagnostics=await collectDiagnostics(page,{keyboard:vp.name==='desktop'});
    return {name:vp.name,width:vp.width,height:vp.height,status:'complete',...result,links,diagnostics,frameCoverage};
    };
    let timer;
    try{return await Promise.race([work(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Viewport deadline exceeded')),viewportTimeout);})]);}
    finally{clearTimeout(timer);}
  }catch(e) {
    return {name:vp.name,width:vp.width,height:vp.height,status:'failed',error:clip(e?.message||String(e)||'Unknown error',240),links:[]};
  }finally {await context.close();}
}
export function selectPages(links,base,limit) {
  if(limit<=0) return [];
  const selected=new Map();
  for(const href of links) {
    try {
      const u=new URL(href,base);u.hash='';
      if(u.origin!==base.origin||u.username||u.password||u.search||u.href===base.href||/\.(pdf|png|jpe?g|gif|webp|svg|zip|mp4|docx?|xlsx?)$/i.test(u.pathname)||/\/(?:log[-_]?out|sign[-_]?out|delete|remove|checkout|cart|admin|wp-admin|wp-login|unsubscribe)(?:[/.]|$)/i.test(u.pathname))continue;
      selected.set(u.href,u);
    }catch{}
  }
  return [...selected.values()].slice(0,limit);
}
export function summarize(pages) {
  const findings=[];
  let complete=0,failed=0,manual=0,diagnosticsIncomplete=0,framesSkipped=0;
  for(const p of pages)for(const v of p.viewports) {
    if(v.status!=='complete'){failed++;continue;}
    complete++;manual+=v.incomplete.length;
    framesSkipped+=v.frameCoverage?.skipped||0;
    if(v.diagnostics&&(v.diagnostics.tree.status!=='captured'||v.diagnostics.keyboard.status==='partial'))diagnosticsIncomplete++;
    for(const issue of v.violations)findings.push({page:p.url,viewport:v.name,...issue});
  }
  findings.sort((a,b)=>(severity[b.impact]||0)-(severity[a.impact]||0)||a.id.localeCompare(b.id));
  return {complete,failed,manual,diagnosticsIncomplete,framesSkipped,uniqueRules:new Set(findings.map(x=>x.id)).size,findings};
}
const html=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const guidance=href=>{try{const u=new URL(href);if(u.protocol==='https:')return '<a href="'+html(u.href)+'">'+html(u.href)+'</a>';}catch{}return html(href);};
const wcag=tags=>tags.filter(t=>/^wcag\d{3,4}$/.test(t)).map(t=>t.slice(4,5)+'.'+t.slice(5,6)+'.'+t.slice(6)).join(', ');
const manualList=['Keyboard-only use, logical focus order and no traps.','Screen-reader navigation and meaningful names, headings and reading order.','Meaningful alt text and text alternatives for complex graphics.','Captions and transcripts, flashing content and motion.','Form instructions, errors and recovery, timing, accessible authentication.','Zoom/reflow, contrast over images and content not loaded by the scan.','PDFs, downloads, logged-in flows and dynamic states not exercised.'];
function diagnosticHtml(pages) {
  const rows = items => items.length ? '<ol>'+items.map(x=>'<li>'+html(x.role)+(x.level?' '+html(x.level):'')+': '+html(x.name||'(no accessible name)')+(x.location?' — <code>'+html(x.location)+'</code>':'')+'</li>').join('')+'</ol>' : '<p>None in captured sample.</p>';
  return '<h2>Browser accessibility-tree and keyboard diagnostics</h2><p>Browser accessibility-tree evidence and sampled Tab navigation. These are not actual screen-reader announcements, and are not counted as WCAG violations or proof of keyboard accessibility.</p>'+pages.map(p=>p.viewports.filter(v=>v.diagnostics).map(v=>{
    const {tree,keyboard}=v.diagnostics;
    const treeHtml=tree.status==='captured'?'<p>'+tree.nodeCount+' exposed nodes; '+tree.headingCount+' headings; '+tree.landmarkCount+' landmarks; '+tree.controlCount+' controls, '+tree.unnamedControlCount+' without a computed name. Unnamed controls require context review. '+(tree.truncated?'Lists limited to the first 150 entries. ':'')+html(tree.scope)+'</p><h4>Headings in exposed tree order</h4>'+rows(tree.headings)+'<h4>Landmarks</h4>'+rows(tree.landmarks)+'<h4>Controls without computed names</h4>'+rows(tree.unnamedControls)+'<details><summary>All sampled controls</summary>'+rows(tree.controls)+'</details>':'<p>Tree not captured: '+html(tree.reason)+'</p>';
    const keyboardHtml=keyboard.status==='not-run'?'<p>'+html(keyboard.reason)+'</p>':'<p>'+html(keyboard.status)+'; '+keyboard.steps.length+' Tab stops; stopped at '+html(keyboard.end)+'. '+html(keyboard.reason||'')+'</p>'+keyboard.notes.map(n=>'<p>'+html(n)+'</p>').join('')+'<ol>'+keyboard.steps.map(x=>'<li><code>'+html(x.key)+'</code> '+html(x.computedName||x.computedRole||x.tag)+' — outline '+html(x.outlineStyle)+' '+html(x.outlineWidth)+', shadow '+(x.boxShadowPresent?'present':'not present')+'</li>').join('')+'</ol><p>Focus style data is evidence only; inspect visibility, order, reachability and traps manually.</p>';
    return '<article><h3>'+html(p.url)+' · '+html(v.name)+'</h3>'+treeHtml+'<p>Same-origin frames with axe injected: '+(v.frameCoverage?.sameOriginInjected??0)+'; skipped frames: '+(v.frameCoverage?.skipped??0)+'. Frame coverage may be incomplete.</p><h4>Keyboard sample</h4>'+keyboardHtml+'</article>';
  }).join('')).join('');
}
export function reportHtml(report) {
  const s=report.summary;
  const status=s.complete===0?'No automated scan completed.':s.failed?'Partial scan: some checks could not complete.':s.findings.length?'Automated issues detected.':'No automated violations detected on the scanned states.';
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><title>Accessibility check</title><style>body{max-width:58rem;margin:2rem auto;padding:0 1rem;font:1rem/1.6 system-ui;color:#173438;background:#fff}h1,h2,h3{line-height:1.2}article{border:1px solid #999;padding:1rem;margin:1rem 0;border-radius:.5rem;break-inside:avoid}code{overflow-wrap:anywhere}a{color:#064d83}@media print{body{margin:0}article{break-inside:avoid}}</style><main><h1>Accessibility check</h1><p>'+html(status)+'</p><p>Generated '+html(report.scannedAt)+' · axe-core '+html(report.engine)+' · '+(report.requestedPages??report.pages.length)+' requested page(s), '+report.pages.length+' sampled; '+s.complete+' completed and '+s.failed+' failed viewport scans; '+s.uniqueRules+' distinct failure rules, '+s.manual+' manual-review rule occurrences. '+(s.diagnosticsIncomplete||0)+' incomplete diagnostic captures; '+(s.framesSkipped||0)+' skipped frame occurrences.</p><p><strong>Not a compliance certification.</strong> This is automated evidence against a subset of WCAG 2.0–2.2 A/AA criteria. It cannot establish ADA compliance or complete accessibility.</p><h2>Automated findings</h2>'+s.findings.map(x=>'<article><h3>'+html(x.help)+' ('+html(x.impact||'unknown')+')</h3><p>'+html(x.page)+' · '+html(x.viewport)+' · WCAG '+html(wcag(x.tags)||'A/AA')+' · '+x.nodeCount+' affected elements in this scan</p><p>Rule: '+html(x.id)+' · Guidance: '+html(x.helpUrl)+'</p><ul>'+x.examples.map(n=>'<li><code>'+html(n.target)+'</code> '+html(n.summary)+'</li>').join('')+'</ul></article>').join('')+'<h2>Scan coverage and unresolved checks</h2>'+report.pages.map(p=>'<article><h3>'+html(p.url)+'</h3><ul>'+p.viewports.map(v=>'<li>'+html(v.name)+': '+html(v.status)+(v.status!=='complete'?' — '+html(v.error||'Unknown error'):'; '+v.passedRules+' passed rules, '+v.inapplicableRules+' inapplicable; '+v.incomplete.length+' manual-review rule(s)')+(v.incomplete?.length?'<ul>'+v.incomplete.map(i=>'<li>'+html(i.help)+' ('+html(i.id)+') — '+i.nodeCount+' elements; '+guidance(i.helpUrl)+'</li>').join('')+'</ul>':'')+'</li>').join('')+'</ul></article>').join('')+diagnosticHtml(report.pages)+'<h2>Things to verify manually</h2><ul>'+manualList.map(x=>'<li>'+html(x)+'</li>').join('')+'</ul><p>Test with people with disabilities when possible. Resolve findings and re-run scans, then validate with a manual audit.</p></main></html>';
}
export async function scan({url,pages=1,chrome,delay=1000,viewportTimeout=60000}) {
  const executablePath=chrome||['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].find(existsSync);
  const browser=await chromium.launch({headless:true,...(executablePath?{executablePath}:{channel:'chrome'})});
  try {
    const results=[],queue=[url];
    for(let i=0;i<queue.length&&i<pages;i++){
      const target=queue[i], checks=[];
      for(const [j,vp] of viewports.entries()) {
        const data=await scanViewport(browser,target,vp,i===0&&j===0,viewportTimeout);
        const {links,...result}=data;
        checks.push(result);
        if(i===0&&j===0)queue.push(...selectPages(links,url,pages-1));
      }
      results.push({url:target.href,viewports:checks});
      if(i+1<queue.length)await new Promise(r=>setTimeout(r,delay));
    }
    return {schemaVersion:2,requestedPages:pages,scannedAt:new Date().toISOString(),engine:axeVersion,pages:results,summary:summarize(results)};
  }finally{await browser.close();}
}
async function main(){
  const args=parseArgs(process.argv.slice(2));
  const report=await scan(args);
  const dir=args.out||path.join('reports',args.url.hostname+'-'+Date.now());
  await mkdir(dir,{recursive:true});
  await writeFile(path.join(dir,'report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600});
  await writeFile(path.join(dir,'report.html'),reportHtml(report),{flag:'wx',mode:0o600});
  console.log('Report:',path.resolve(dir,'report.html'));
  console.log('Completed scans:',report.summary.complete,'failed:',report.summary.failed,'distinct failure rules:',report.summary.uniqueRules);
  if(report.summary.failed||report.summary.diagnosticsIncomplete)process.exitCode=2;
  else if(report.summary.findings.length)process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().catch(e=>{console.error(e.message);process.exitCode=2;});
