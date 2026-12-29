// Browser-exposed accessibility evidence, not actual screen-reader speech or a WCAG verdict.
export const clip=(value,max=180)=>String(value??'').replace(/\s+/g,' ').trim().slice(0,max);
const controls = new Set(['button','link','textbox','searchbox','combobox','checkbox','radio','switch','slider','spinbutton','menuitem','menuitemcheckbox','menuitemradio','tab','treeitem','listbox','DisclosureTriangle','date','dateTime','colorWell']);
const landmarks = new Set(['banner','main','navigation','contentinfo','complementary','search','form','region']);
const roleOf=n=>String(n.role?.value||'');
const nameOf=n=>clip(n.name?.value);
export function summarizeTree(nodes) {
  // Follow childIds from root nodes; the transport array order is not a reading order.
  const byId=new Map(nodes.map(n=>[n.nodeId,n]));
  const visited=new Set(), ordered=[];
  const walk=(root)=>{
    const stack=[root];
    while(stack.length){
      const n=stack.pop();
      if(!n||visited.has(n.nodeId))continue;
      visited.add(n.nodeId);ordered.push(n);
      for(const id of [...(n.childIds||[])].reverse())stack.push(byId.get(id));
    }
  };
  nodes.filter(n=>!n.parentId||!byId.has(n.parentId)).forEach(walk);
  nodes.forEach(walk);
  const visible=ordered.filter(n=>!n.ignored);
  const map=n=>({role:roleOf(n),name:nameOf(n),...(roleOf(n)==='heading'?{level:n.properties?.find(p=>p.name==='level')?.value?.value??null}:{}),...(n.backendDOMNodeId?{backendDOMNodeId:n.backendDOMNodeId}:{})});
  const headings=visible.filter(n=>roleOf(n)==='heading');
  const landmarksFound=visible.filter(n=>landmarks.has(roleOf(n)));
  const allControls=visible.filter(n=>controls.has(roleOf(n)));
  const unnamed=allControls.filter(n=>!nameOf(n));
  const limit=150;
  return {nodeCount:visible.length,headingCount:headings.length,landmarkCount:landmarksFound.length,controlCount:allControls.length,
    unnamedControlCount:unnamed.length,headings:headings.slice(0,limit).map(map),landmarks:landmarksFound.slice(0,limit).map(map),
    controls:allControls.slice(0,limit).map(map),unnamedControls:unnamed.slice(0,limit).map(map),truncated:[headings,landmarksFound,allControls,unnamed].some(x=>x.length>limit)};
}
async function selectorFor(session,backendNodeId) {
  if(!backendNodeId)return '';
  let objectId;
  try {
    const resolved=await session.send('DOM.resolveNode',{backendNodeId});
    objectId=resolved.object.objectId;
    if(!objectId)return '';
    const result=await session.send('Runtime.callFunctionOn',{objectId,returnByValue:true,functionDeclaration:`function(){
      const parts=[];
      for(let el=this;el&&el.nodeType===1&&parts.length<20;el=el.parentElement||el.getRootNode()?.host){
        const parent=el.parentElement, siblings=parent?.children||el.getRootNode()?.children;
        const nth=siblings?Array.from(siblings).indexOf(el)+1:1;
        parts.unshift(el.localName+':nth-child('+nth+')');
      }
      return parts.join(' > ');
    }`});
    return clip(result.result.value,300);
  } catch {return '';}
  finally{if(objectId)await session.send('Runtime.releaseObject',{objectId}).catch(()=>{});}
}
export async function accessibilityTree(page) {
  let session;
  try {
    session=await page.context().newCDPSession(page);
    const {nodes}=await session.send('Accessibility.getFullAXTree');
    const summary=summarizeTree(nodes);
    // Resolve bounded samples, leaving underlying IDs in JSON only as diagnostic identifiers.
    for(const n of summary.unnamedControls.slice(0,20))n.location=await selectorFor(session,n.backendDOMNodeId);
    return {status:'captured',scope:'Chromium main-frame accessibility tree only; embedded frames require separate review',...summary};
  } catch(e) { return {status:'unavailable',reason:clip(e.message)}; }
  finally { if(session)await session.detach().catch(()=>{}); }
}
async function focusState(page) {
  return page.evaluate(()=>{
    let el=document.activeElement;
    while(el?.shadowRoot?.activeElement) el=el.shadowRoot.activeElement;
    if(!el||el===document.body||el===document.documentElement)return {boundary:true};
    const state=window.__dorkdevFocusWalk;
    if(!state.ids.has(el))state.ids.set(el,++state.counter);
    const segments=[];
    for(let cur=el;cur&&segments.length<20;){
      const siblings=cur.parentElement?.children||cur.getRootNode()?.children;
      segments.unshift(cur.localName+':nth-child('+(siblings?Array.from(siblings).indexOf(cur)+1:1)+')');
      cur=cur.parentElement||cur.getRootNode()?.host;
    }
    const rect=el.getBoundingClientRect(), style=getComputedStyle(el);
    let hiddenByStyle=false,ariaHidden=false;
    for(let cur=el;cur;cur=cur.parentElement||cur.getRootNode()?.host){
      const css=getComputedStyle(cur);
      if(css.opacity==='0'||css.visibility==='hidden'||cur.hidden)hiddenByStyle=true;
      if(cur.getAttribute('aria-hidden')==='true')ariaHidden=true;
    }
    const centerX=rect.left+rect.width/2,centerY=rect.top+rect.height/2;
    const offscreen=rect.bottom<=0||rect.right<=0||rect.top>=innerHeight||rect.left>=innerWidth;
    const hit=!offscreen?document.elementFromPoint(centerX,centerY):null;
    const occluded=!!hit&&!el.contains(hit)&&!hit.contains(el);
    return {identity:state.ids.get(el),key:segments.join(' > '),tag:el.localName,frame:el.localName==='iframe',
      ariaHidden,zeroSize:rect.width===0||rect.height===0,tiny:rect.width<=1||rect.height<=1,
      offscreen,hiddenByStyle,clipped:style.clip!=='auto'||style.clipPath!=='none',occluded,
      outlineStyle:style.outlineStyle,outlineWidth:style.outlineWidth,boxShadowPresent:style.boxShadow!=='none'};
  });
}
async function focusedAX(session){
  if(!session)return {};
  let objectId;
  try{
    const result=await session.send('Runtime.evaluate',{expression:'(()=>{let e=document.activeElement;while(e?.shadowRoot?.activeElement)e=e.shadowRoot.activeElement;return e})()'});
    objectId=result.result.objectId;
    if(!objectId)return {};
    const {nodes}=await session.send('Accessibility.getPartialAXTree',{objectId,fetchRelatives:false});
    if(!nodes.length||nodes[0].ignored)return {axIgnored:true};
    return {computedRole:roleOf(nodes[0]),computedName:nameOf(nodes[0])};
  }catch{return {axUnavailable:true};}
  finally{if(objectId)await session.send('Runtime.releaseObject',{objectId}).catch(()=>{});}
}
export async function keyboardWalk(page,{limit=40}={}) {
  const steps=[],notes=[];
  const safeLimit=Math.max(1,Math.min(100,Math.floor(limit)||40));
  const samePage=page.url();
  let end='limit',session;
  try {
    await page.evaluate(()=>{window.__dorkdevFocusWalk={ids:new WeakMap(),counter:0};});
    session=await page.context().newCDPSession(page).catch(()=>null);
    const capture=async(focus,kind)=>{
      const entry={...focus,key:clip(focus.key,300),kind,...await focusedAX(session)};
      steps.push(entry);
      if(entry.ariaHidden||entry.hiddenByStyle||entry.zeroSize||entry.tiny||entry.clipped||entry.occluded||entry.offscreen||entry.axIgnored)
        notes.push('Review focus stop '+steps.length+': possible hidden, clipped, obscured, tiny, or offscreen focus. Verify manually.');
      return entry;
    };
    const initial=await focusState(page);
    if(initial.frame){return {status:'sampled',limit:safeLimit,end:'iframe-boundary',steps,notes:['Initial focus is inside a frame; test it separately.']};}
    if(!initial.boundary)await capture(initial,'initial');
    for(let i=0;i<safeLimit;i++){
      await page.keyboard.press('Tab');
      // Let the focused style update. This is not a full animation or visibility test.
      await page.waitForTimeout(100);
      if(page.url()!==samePage){end='navigation';break;}
      const focus=await focusState(page);
      if(focus.boundary){end='document-boundary';break;}
      if(focus.frame){end='iframe-boundary';notes.push('Stopped at a frame; its keyboard sequence needs separate testing.');break;}
      const entry=await capture(focus,'tab');
      if(steps.length>=3&&steps.slice(-3).every(s=>s.identity===entry.identity)){end='repeated-focus';notes.push('Focus stayed on the same element for three samples. Check for a trap manually.');break;}
      if(steps.slice(0,-1).some(s=>s.identity===entry.identity)&&steps.at(-2)?.identity!==entry.identity){end='revisited-focus';notes.push('Focus revisited a previous element; this may be normal wrapping or a trap. Check manually.');break;}
    }
    return {status:'sampled',limit:safeLimit,end,steps,notes};
  }catch(e){return {status:'partial',limit:safeLimit,end:'error',reason:clip(e.message),steps,notes};}
  finally{if(session)await session.detach().catch(()=>{});}
}
export async function collectDiagnostics(page,{keyboard=true}={}) {
  const tree=await accessibilityTree(page);
  const navigation=keyboard?await keyboardWalk(page):{status:'not-run',reason:'Keyboard sampling is desktop-only; mobile screen readers use different gestures.',steps:[],notes:[]};
  return {tree,keyboard:navigation};
}
