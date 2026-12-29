// Group apps: turns a workspace's web page into an app with shared data (page: pages/AppPage.jsx,
// server: backend/controllers/appController.js). No Vite or React imports, so `npm run check` can
// test it under Node.
//
// The app runs in a sandboxed frame that can't act as you on DevSync or use other websites. It
// talks to `window.devsync`, which passes messages to the page around it:
//   devsync.me                          { id, name, admin }
//   const c = devsync.collection('x')   lowercase name; only admins can write to "admin-…" ones
//   c.subscribe(fn)                     fn(records) now and after every change; returns a stop function
//   await c.list() / c.add(obj) / c.update(id, changes) / c.remove(id)
//   devsync.dark                        true in dark mode; the page also gets <html data-theme="dark">
//   await devsync.calendar({ title, at, minutes, place })   offers it for the person's own calendar
// Reminders: put { remind: { at, text, to, field, first } } in an "admin-…" record; the server sends
// them a day and an hour before (backend/services/reminders.js).
// A record is your object plus id, by (user id), byName and at (when it was added).

// Nothing can be loaded from another site, and ordinary requests to one are blocked. Leaving the
// page by navigation is stopped by lockFrames() below; CSP can't do that from inside.
// Known gap: browsers don't let a page turn off WebRTC, so an app built to do it can still contact
// a server that way (tested in Chrome). It gains little: whoever makes an app can read all its data
// anyway, and the sandbox still keeps it away from people's DevSync accounts.
const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; form-action 'none'; base-uri 'none'";

const RUNTIME = `(function(cfg){
var SYSTEM=['id','by','byName','at'],groups=new Map(),subs=new Map(),waiting=new Map(),n=0,start,started=false;
var loaded=new Promise(function(r){start=r});
function clone(v){return JSON.parse(JSON.stringify(v))}
function flat(r){return Object.assign(clone(r.data),{id:r.id,by:r.by,byName:r.byName,at:r.at})}
function rows(name){return (groups.get(name)||[]).map(flat)}
function tell(name){(subs.get(name)||[]).slice().forEach(function(fn){try{fn(rows(name))}catch(e){setTimeout(function(){throw e})}})}
function take(records,changed){
groups=new Map();
records.forEach(function(r){if(!groups.has(r.collection))groups.set(r.collection,[]);groups.get(r.collection).push(r)});
if(!started){started=true;start();return}
(changed?[changed]:Array.from(subs.keys())).forEach(tell)}
function fields(o){
if(!o||typeof o!=='object'||Array.isArray(o))throw new Error('A record must be an object, like { name: "Ada" }');
var out=clone(o);SYSTEM.forEach(function(k){delete out[k]});return out}
var all=[];
var local={
add:function(m){var r={id:'preview-'+(++n),collection:m.collection,data:m.data,by:cfg.me.id,byName:cfg.me.name,at:new Date().toISOString()};all.push(r);take(all,r.collection);return r},
update:function(m){var r=all.find(function(x){return x.id===m.id});if(!r)throw new Error('That was already removed');Object.assign(r.data,m.data);take(all,r.collection);return r},
calendar:function(){console.info('In the published app, this offers a calendar file')},
remove:function(m){var r=all.find(function(x){return x.id===m.id});if(!r)throw new Error('That was already removed');all.splice(all.indexOf(r),1);take(all,r.collection);return {id:r.id}}};
function call(op,m){
if(cfg.local)return loaded.then(function(){return local[op](m)});
return new Promise(function(ok,no){var id=++n;waiting.set(id,{ok:ok,no:no});parent.postMessage({devsync:'app',op:op,call:id,args:m},'*')})}
if(cfg.dark)document.documentElement.dataset.theme='dark';
window.devsync=Object.freeze({me:Object.freeze(cfg.me),dark:!!cfg.dark,
calendar:async function(o){await call('calendar',clone(o||{}))},
collection:function(name){
if(!/^[a-z][a-z0-9_-]{0,39}$/.test(name))throw new Error('Collection names use lowercase letters, numbers, - and _, and start with a letter');
return Object.freeze({
list:function(){return loaded.then(function(){return rows(name)})},
subscribe:function(fn){var on=true;loaded.then(function(){if(!on)return;subs.set(name,(subs.get(name)||[]).concat(fn));fn(rows(name))});
return function(){on=false;subs.set(name,(subs.get(name)||[]).filter(function(f){return f!==fn}))}},
add:async function(o){return flat(await call('add',{collection:name,data:fields(o)}))},
update:async function(id,o){return flat(await call('update',{id:id,data:fields(o)}))},
remove:async function(id){await call('remove',{id:id})}})}});
addEventListener('securitypolicyviolation',function(e){console.error('Blocked: apps can only use their own files, not '+(e.blockedURI||e.violatedDirective))});
if(cfg.local){take([]);return}
addEventListener('message',function(e){
if(e.source!==parent||!e.data||e.data.devsync!=='app')return;
if(e.data.records)return take(e.data.records,e.data.changed);
var w=waiting.get(e.data.call);if(!w)return;waiting.delete(e.data.call);
if(e.data.error)w.no(new Error(e.data.error));else w.ok(e.data.result)});
parent.postMessage({devsync:'app',op:'ready'},'*');
})`;

// Goes before the page's own HTML, so the policy is in force before any of its code runs
const head = (config) => `<!DOCTYPE html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><script>${RUNTIME}(${JSON.stringify(config).replace(/</g, '\\u003c')})</script>`;

// The published app, for people using it. `html` already has its CSS and JS inlined.
export const appDocument = (html, me, dark = false) => head({ me, dark }) + html;

// The same page in the editor's preview: same rules, but the data is a throwaway copy in memory
export const appPreview = (html, dark = false) => head({ local: true, dark, me: { id: 'preview', name: 'You', admin: true } }) + html;

export const usesAppData = (html) => /\bdevsync\s*\.\s*(me|collection|dark|calendar)\b/.test(html);

// A frame may still send itself to another address (and take data along in the URL). Only a policy
// on the page around it stops that. It lasts until the page is reloaded, and srcdoc frames still work.
export function lockFrames(document) {
  if (document.getElementById('lock-frames')) return;
  document.head.append(Object.assign(document.createElement('meta'), { id: 'lock-frames', httpEquiv: 'Content-Security-Policy', content: "frame-src 'none'" }));
}

// The app's records in this tab. Changes can arrive twice or out of order (the reply to our own
// request, the live update, a full reload), so the highest version wins and removed ones stay removed.
export class Records {
  byId = new Map();
  gone = new Set();
  fresh = new Set(); // changed since startLoad, so newer than what the load returns

  put(record) {
    if (this.gone.has(record.id) || this.byId.get(record.id)?.version >= record.version) return false;
    this.byId.set(record.id, record);
    this.fresh.add(record.id);
    return true;
  }

  // Returns the removed record, or undefined if it wasn't here
  drop(id) {
    const record = this.byId.get(id);
    this.gone.add(id);
    this.byId.delete(id);
    return record;
  }

  startLoad() {
    this.fresh.clear();
  }

  finishLoad(rows) {
    const kept = new Set([...rows.map((r) => r.id), ...this.fresh]);
    for (const id of [...this.byId.keys()]) if (!kept.has(id)) this.drop(id);
    for (const r of rows) this.put(r);
  }

  // Oldest first
  list() {
    return [...this.byId.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.id < b.id ? -1 : 1));
  }
}
