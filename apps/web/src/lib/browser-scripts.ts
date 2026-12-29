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

/**
 * What the person sees while the chat uses the page: Nexus's own cursor gliding
 * to what it clicks, a ripple where it clicks, the field it types in outlined,
 * a sweep while it reads, and a soft glow round the page with a "Nexus" badge.
 * Drawn in a shadow root that takes no pointer events (the person's own mouse
 * still works) and whose words are CSS, never page text a snapshot would read.
 * Gone a few seconds after the last action; reduced motion skips the gliding.
 * Never what makes an action slow: when macOS throttles the page's timers (its
 * window covered or hidden — nobody is watching) a pause that overruns ends the
 * show for that action, and no action animates for more than 3.5 s.
 */
const GHOST = `
const ghost=(()=>{
  const ID='__nexus_ghost',w=window;
  const st=w.__nexusGhost||(w.__nexusGhost={x:innerWidth*0.72,y:innerHeight*0.78,timer:0});
  st.until=Date.now()+3500;st.fast=false;
  const sleep=(ms)=>st.fast||Date.now()>st.until?Promise.resolve():new Promise(r=>{const t0=Date.now();setTimeout(()=>{if(Date.now()-t0>ms*4+100)st.fast=true;r();},ms);});
  const css=':host{all:initial}*{box-sizing:border-box}'
    +'.frame{position:fixed;inset:0;border-radius:6px;box-shadow:inset 0 0 0 2px rgba(99,102,241,.85),inset 0 0 28px rgba(99,102,241,.35);opacity:0;transition:opacity .3s}'
    +'.on .frame,.on .badge,.on .cursor{opacity:1}'
    +'.badge{position:fixed;top:10px;right:10px;display:flex;align-items:center;gap:6px;padding:4px 10px 4px 8px;border-radius:999px;background:rgba(79,70,229,.92);color:#fff;font:600 12px/1.2 -apple-system,system-ui,sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.25);opacity:0;transition:opacity .3s}'
    +'.badge:before{content:"";width:7px;height:7px;border-radius:50%;background:#a5f3fc;animation:pulse 1.2s ease-in-out infinite}'
    +'.badge:after{content:"Nexus"}'
    +'.cursor{position:fixed;left:0;top:0;opacity:0;transition:transform .45s cubic-bezier(.22,.8,.3,1),opacity .3s;will-change:transform}'
    +'.cursor svg{display:block;filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))}'
    +'.cursor:after{content:"Nexus";position:absolute;left:18px;top:20px;padding:2px 7px;border-radius:6px;background:#4f46e5;color:#fff;font:600 11px/1.3 -apple-system,system-ui,sans-serif;white-space:nowrap}'
    +'.ripple{position:fixed;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;border:2px solid #6366f1;animation:ripple .55s ease-out forwards}'
    +'.mark{position:fixed;border-radius:6px;box-shadow:0 0 0 2px #6366f1,0 0 0 6px rgba(99,102,241,.25);transition:opacity .4s}'
    +'.scan{position:fixed;left:0;right:0;top:0;height:80px;background:linear-gradient(rgba(99,102,241,0),rgba(99,102,241,.16),rgba(99,102,241,0));animation:scan .9s ease-in-out forwards}'
    +'@keyframes pulse{50%{opacity:.35}}'
    +'@keyframes ripple{to{width:46px;height:46px;margin:-23px 0 0 -23px;opacity:0}}'
    +'@keyframes scan{from{transform:translateY(-80px)}to{transform:translateY(100vh)}}'
    +'@media (prefers-reduced-motion:reduce){.cursor{transition:opacity .3s}.scan{display:none}}';
  const arrow='<svg width="22" height="26" viewBox="0 0 22 26"><path d="M2 2l17 10.5-7.6 1.6L15.5 23l-3.4 1.5-4.1-8.9L2 20.5z" fill="#4f46e5" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  const parts=()=>{
    let host=document.getElementById(ID);
    if(!host||!host.shadowRoot){
      host=document.createElement('div');host.id=ID;
      host.style.cssText='position:fixed;inset:0;pointer-events:none;z-index:2147483647';
      const root=host.attachShadow({mode:'open'});
      root.innerHTML='<style>'+css+'</style><div class="wrap"><div class="frame"></div><div class="badge"></div><div class="cursor">'+arrow+'</div></div>';
      (document.body||document.documentElement).appendChild(host);
    }
    const root=host.shadowRoot;
    return {host,root,wrap:root.querySelector('.wrap'),cursor:root.querySelector('.cursor')};
  };
  const place=(c)=>{c.style.transform='translate('+st.x+'px,'+st.y+'px)';};
  const show=()=>{
    try{
      const p=parts();place(p.cursor);
      requestAnimationFrame(()=>p.wrap.classList.add('on'));
      clearTimeout(st.timer);
      st.timer=setTimeout(()=>{p.wrap.classList.remove('on');st.timer=setTimeout(()=>p.host.remove(),400);},4000);
      return p;
    }catch(_){return null;}
  };
  const center=(e)=>{const r=e.getBoundingClientRect();return {x:r.left+Math.min(r.width/2,r.width-4),y:r.top+Math.min(r.height/2,r.height-4),r};};
  return {
    show,
    async move(e){
      const p=show();if(!p)return;
      await sleep(30);
      const c=center(e);st.x=Math.max(0,c.x);st.y=Math.max(0,c.y);place(p.cursor);
      await sleep(matchMedia('(prefers-reduced-motion: reduce)').matches?60:480);
    },
    ripple(){
      const p=show();if(!p)return;
      const d=document.createElement('div');d.className='ripple';d.style.left=st.x+'px';d.style.top=st.y+'px';
      p.root.appendChild(d);setTimeout(()=>d.remove(),600);
    },
    mark(e){
      const p=show();if(!p)return ()=>{};
      const r=e.getBoundingClientRect(),d=document.createElement('div');d.className='mark';
      d.style.cssText='left:'+(r.left-2)+'px;top:'+(r.top-2)+'px;width:'+(r.width+4)+'px;height:'+(r.height+4)+'px';
      p.root.appendChild(d);
      return ()=>{d.style.opacity='0';setTimeout(()=>d.remove(),450);};
    },
    scan(){
      const p=show();if(!p)return;
      const d=document.createElement('div');d.className='scan';p.root.appendChild(d);setTimeout(()=>d.remove(),950);
    },
    sleep,
  };
})();`;

/** How a text is typed for the person to watch: chunk size and pause, about 2.5 s at most. Pure. */
export function typingPace(length: number): { step: number; delay: number } {
  const step = Math.max(1, Math.ceil(length / 80));
  const steps = Math.max(1, Math.ceil(length / step));
  return { step, delay: Math.max(8, Math.min(45, Math.floor(2500 / steps))) };
}


/** What is on the page: where it is, its text, and the things that can be clicked or typed in, each with a ref. */
export function snapshotScript(maxText = 6000): string {
  return `(async()=>{${GHOST}
  ghost.scan();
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
  return `(async()=>{${FIND}${GHOST}
  const e=find(${lit(t)});
  if(!e)return {ok:false,error:'no element matches '+${lit(JSON.stringify(t))}};
  e.scrollIntoView({block:'center'});
  await ghost.move(e);ghost.ripple();
  for(const type of ['pointerdown','mousedown','pointerup','mouseup'])e.dispatchEvent(new MouseEvent(type,{bubbles:true,cancelable:true,view:window}));
  e.click();
  return {ok:true,clicked:((e.innerText||e.value||e.tagName)+'').slice(0,80),url:location.href};
})()`;
}

export function typeScript(t: Target, text: string, submit: boolean): string {
  const { step, delay } = typingPace(text.length);
  return `(async()=>{${FIND}${GHOST}
  const e=find(${lit(t)});
  if(!e)return {ok:false,error:'no element matches '+${lit(JSON.stringify(t))}};
  e.scrollIntoView({block:'center'});
  await ghost.move(e);ghost.ripple();const unmark=ghost.mark(e);
  e.focus();
  const proto=e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:e.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype;
  const set=Object.getOwnPropertyDescriptor(proto,'value');
  const put=(v)=>{if(set&&set.set)set.set.call(e,v);else e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));};
  const full=${lit(text)};
  if(e.tagName==='SELECT'||!full)put(full);
  else for(let i=${step};i<full.length+${step};i+=${step}){put(full.slice(0,i));ghost.show();await ghost.sleep(${delay});}
  e.dispatchEvent(new Event('change',{bubbles:true}));
  unmark();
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
  return `(async()=>{ try{${GHOST}ghost.show();}catch(_){}\n${statements ? body : `return (${expression});`}\n})()`;
}

export const reloadScript = () => `(async()=>{location.reload();return {ok:true};})()`;
export const backScript = () => `(async()=>{${GHOST}ghost.show();history.back();return {ok:true};})()`;
