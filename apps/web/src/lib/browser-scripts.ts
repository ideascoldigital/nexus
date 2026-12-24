// The scripts the chat's `nexux_browser` tool runs in the integrated browser's
// page (D-142). Each is one JavaScript expression that returns a promise of a
// JSON value; the shell runs it and sends the value back. Built here, on the
// server, so the tool's arguments are only ever data inside a JSON string —
// never spliced into code. Pure, and tested.

const lit = (v: unknown) => JSON.stringify(v);

/** Finds an element the way the chat named it: a ref from a snapshot, a CSS selector, or its visible text. */
const FIND = `
const find=(t)=>{
  if(t.ref!=null){const e=document.querySelector('[data-nexus-ref="'+t.ref+'"]');if(e)return e;}
  if(t.selector){try{const e=document.querySelector(t.selector);if(e)return e;}catch(_){}}
  if(t.text){
    const want=String(t.text).trim().toLowerCase();
    const all=[...document.querySelectorAll('a,button,input,select,textarea,summary,label,[role=button],[role=link],[role=tab],[role=menuitem],[onclick]')];
    const label=(e)=>((e.innerText||e.value||e.getAttribute('aria-label')||e.placeholder||e.title||'')+'').trim().toLowerCase();
    return all.find(e=>label(e)===want)||all.find(e=>label(e).includes(want))||null;
  }
  return null;
};`;

export type Target = { ref?: number; selector?: string; text?: string };

/** What is on the page: where it is, its text, and the things that can be clicked or typed in, each with a ref. */
export function snapshotScript(maxText = 6000): string {
  return `(async()=>{
  const vis=(e)=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none';};
  const els=[...document.querySelectorAll('a[href],button,input,select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[onclick]')].filter(vis).slice(0,120);
  const elements=els.map((e)=>{
    const ref=e.getAttribute('data-nexus-ref')||String(window.__nexusRefs=(window.__nexusRefs||0)+1);
    e.setAttribute('data-nexus-ref',ref);
    const o={ref:Number(ref),tag:e.tagName.toLowerCase()};
    const text=((e.innerText||e.value||e.getAttribute('aria-label')||'')+'').trim().replace(/\\s+/g,' ').slice(0,80);
    if(text)o.text=text;
    if(e.id)o.id=e.id;
    if(e.name)o.name=e.name;
    if(e.type&&e.tagName==='INPUT')o.type=e.type;
    if(e.placeholder)o.placeholder=e.placeholder;
    if(e.href)o.href=e.href;
    if(e.tagName==='INPUT'||e.tagName==='TEXTAREA'||e.tagName==='SELECT'){if(e.type!=='password')o.value=String(e.value).slice(0,80);if(e.type==='checkbox'||e.type==='radio')o.checked=e.checked;}
    if(e.disabled)o.disabled=true;
    return o;
  });
  return {url:location.href,title:document.title,text:(document.body?document.body.innerText:'').replace(/\\n{3,}/g,'\\n\\n').slice(0,${Math.max(500, Math.min(maxText, 20000))}),elements};
})()`;
}

export function clickScript(t: Target): string {
  return `(async()=>{${FIND}
  const e=find(${lit(t)});
  if(!e)return {ok:false,error:'no element matches '+${lit(JSON.stringify(t))}};
  e.scrollIntoView({block:'center'});
  for(const type of ['pointerdown','mousedown','pointerup','mouseup'])e.dispatchEvent(new MouseEvent(type,{bubbles:true,cancelable:true,view:window}));
  e.click();
  return {ok:true,clicked:((e.innerText||e.value||e.tagName)+'').slice(0,80),url:location.href};
})()`;
}

export function typeScript(t: Target, text: string, submit: boolean): string {
  return `(async()=>{${FIND}
  const e=find(${lit(t)});
  if(!e)return {ok:false,error:'no element matches '+${lit(JSON.stringify(t))}};
  e.scrollIntoView({block:'center'});e.focus();
  const proto=e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:e.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype;
  const set=Object.getOwnPropertyDescriptor(proto,'value');
  if(set&&set.set)set.set.call(e,${lit(text)});else e.value=${lit(text)};
  e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));
  ${
    submit
      ? `for(const type of ['keydown','keypress','keyup'])e.dispatchEvent(new KeyboardEvent(type,{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true}));
  if(e.form&&typeof e.form.requestSubmit==='function')e.form.requestSubmit();`
      : ""
  }
  return {ok:true};
})()`;
}

/**
 * The chat's own script. A single expression (`document.title`) answers with its
 * value; anything with statements is a function body and answers with what it
 * `return`s. Spliced as code, not eval'd: a site's CSP can forbid eval but not
 * a script the shell runs.
 */
export function evalScript(code: string): string {
  const body = code.trim();
  const expression = body.replace(/;\s*$/, "");
  const statements = /\breturn\b|;|\n/.test(expression);
  return `(async()=>{ ${statements ? body : `return (${expression});`}\n})()`;
}

export const reloadScript = () => `(async()=>{location.reload();return {ok:true};})()`;
export const backScript = () => `(async()=>{history.back();return {ok:true};})()`;
