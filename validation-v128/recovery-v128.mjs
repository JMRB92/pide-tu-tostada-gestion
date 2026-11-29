// ONLY synthetic demo-tostada data. Emulator password hashes are NOT production hashes.
import {isDeepStrictEqual} from 'node:util';
import {encodeValue,decodeValue,encryptBackup,decryptBackup} from './backup.mjs';
import {requireDemo,inventory,closed,pathOK,legacyBaseline,additive} from './recovery-v127.mjs';
const eq=(a,b)=>a===undefined||b===undefined?a===b:isDeepStrictEqual(encodeValue(a),encodeValue(b));
const rootOrder=/^orders\/([^/]+)$/;
const rootPrivate=/^privateOrders\/([^/]+)$/;
const rootRecovery=/^recovery\/([^/]+)$/;
const grant=/^orders\/([^/]+)\/grants\/([^/]+)$/;
const dateOK=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d);
const hex64=h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h);
const reserved=o=>o.cancelled?o.units.filter((_,i)=>Object.hasOwn(o.paid,String(i))):o.units;
function guard(db){requireDemo();if(db.projectId!=='demo-tostada')throw Error('Solo proyecto demo-tostada');}
async function authRequest(path,body){requireDemo();const url='http://'+process.env.FIREBASE_AUTH_EMULATOR_HOST+'/identitytoolkit.googleapis.com/v1/projects/demo-tostada/accounts:'+path;const r=await fetch(url,{headers:{Authorization:'Bearer owner','Content-Type':'application/json'},...(body?{method:'POST',body:JSON.stringify(body)}:{}),redirect:'error'});if(!r.ok)throw Error('Fallo de Auth emulada: '+r.status);return r.json();}
function account(u){
 if(typeof u.localId!=='string'||!u.localId||u.tenantId||u.phoneNumber||u.mfaInfo?.length||u.emailLinkSignin||u.providerUserInfo?.some(p=>p.providerId!=='password'))throw Error('Proveedor o cuenta no soportado');
 const out={localId:u.localId,disabled:u.disabled===true,emailVerified:u.emailVerified===true,customAttributes:JSON.stringify(JSON.parse(u.customAttributes||'{}'))};
 for(const k of ['email','displayName','photoUrl'])if(u[k])out[k]=u[k];
 if(u.email&&!/@[^@]+\.(invalid|test)$/.test(u.email))throw Error('Correo no ficticio');
 if(u.passwordHash){if(!u.email||typeof u.salt!=='string'||!u.passwordHash.startsWith('fakeHash:salt='+u.salt+':password='))throw Error('Hash no emulado');out.passwordHash=u.passwordHash;out.salt=u.salt;}
 return out;
}
export async function authInventory(){const out=new Map();let token='';do{const result=await authRequest('batchGet?maxResults=1000'+(token?'&nextPageToken='+encodeURIComponent(token):''));for(const u of result.users||[]){const a=account(u);if(out.has(a.localId))throw Error('UID repetido');out.set(a.localId,a);}const next=result.nextPageToken||'';if(next&&next===token)throw Error('Paginación repetida');token=next;}while(token);return out;}
function records(m){return [...m].sort(([a],[b])=>a.localeCompare(b)).map(([p,v])=>[p,encodeValue(v)]);}
function decodeRecords(rows,stamp){if(!Array.isArray(rows)||rows.length>200000)throw Error('Inventario inválido');const m=new Map();for(const r of rows){if(!Array.isArray(r)||r.length!==2||!pathOK(r[0])||m.has(r[0]))throw Error('Ruta inválida');const v=decodeValue(r[1],stamp);if(!v||Object.getPrototypeOf(v)!==Object.prototype)throw Error('Documento inválido');m.set(r[0],v);}return m;}
function same(a,b){if(additive(a,b).length)throw Error('Inventario incompleto');}
function legacyClosed(docs){const config=docs.get('config/main');if(config&&(config.enabled!==false&&config.base?.settings?.enabled!==false))throw Error('Configuración de legado no cerrada');if(config?.enabled===true||config?.base?.settings?.enabled===true)throw Error('Configuración de legado no cerrada');}
export async function exportGlobal128(db,password){guard(db);const docs=await inventory(db),users=await authInventory();closed(docs);legacyClosed(docs);same(docs,await inventory(db));same(users,await authInventory());for(const p of docs.keys())if(!pathOK(p))throw Error('Ruta desconocida');return encryptBackup({format:'tostada-global-demo-2',documents:records(docs),users:[...users.values()]},password);}
export function readGlobal128(bytes,password,stamp){const p=decryptBackup(bytes,password);if(p.format!=='tostada-global-demo-2'||!Array.isArray(p.users))throw Error('Formato global no válido');const docs=decodeRecords(p.documents,stamp),users=new Map();closed(docs);legacyClosed(docs);for(const row of p.users){const u=account(row);if(!eq(u,row)||users.has(u.localId))throw Error('Usuario no válido');users.set(u.localId,u);}return {docs,users};}
// Resume without a separate progress counter: every imported record must match
// exactly the encrypted immutable source. Never adopt a different record.
export async function restoreGlobal128(db,bytes,password,stamp,{apply=false,checkpoint=async()=>{}}={}){
 guard(db);const src=readGlobal128(bytes,password,stamp),dest=await inventory(db);closed(dest);legacyClosed(dest);
 const missing=additive(src.docs,dest),users=additive(src.users,await authInventory());
 if(apply){for(const [uid,u] of users){
   const existing=(await authInventory()).get(uid);if(existing){if(!eq(existing,u))throw Error('Conflicto de usuario');continue;}
   const r=await authRequest('batchCreate',{users:[u],allowOverwrite:false,sanityCheck:true});if(r.error?.length||r.errors?.length)throw Error('Importación de usuario rechazada');
   if(!eq((await authInventory()).get(uid),u))throw Error('Usuario no coincide');await checkpoint('auth');
 }
 const ordered=missing.sort(([a],[b])=>Number(!a.startsWith('centerDirectory/'))-Number(!b.startsWith('centerDirectory/'))||a.localeCompare(b));
 for(const [p,v] of ordered){await db.runTransaction(async tx=>{const ref=db.doc(p),s=await tx.get(ref);if(s.exists){if(!eq(s.data(),v))throw Error('Conflicto en documento');}else tx.create(ref,v);});await checkpoint('firestore');}
 const after=await inventory(db);closed(after);same(src.docs,after);same(src.users,await authInventory());
 }
 return {documents:missing.length,users:users.length};
}
function validOrder(p,o){return o.id===rootOrder.exec(p)[1]&&dateOK(o.date)&&['ESO','CAF'].includes(o.zone)&&Number.isInteger(o.seq)&&o.seq>0&&Number.isInteger(o.version)&&o.version>0&&typeof o.owner==='string'&&typeof o.identity==='string'&&hex64(o.identity)&&o.quotaKey===o.date+'_'+o.identity&&Array.isArray(o.units)&&o.units.length>0&&o.units.length<=5&&o.units.every(x=>typeof x==='string')&&o.paid&&Object.entries(o.paid).every(([i,n])=>/^(0|[1-9]\d*)$/.test(i)&&Number(i)<o.units.length&&Number.isInteger(n)&&n>=0);}
function orderMap(m){return [...m].filter(([p,o])=>rootOrder.test(p)&&!o.test);}
function validateDays(base,current,affected){
 for(const d of affected){const cfg=current.get('days/'+d);if(cfg?.archived||cfg?.archiving||base.get('days/'+d)?.archived||base.get('days/'+d)?.archiving)throw Error('Fecha archivada: '+d);
  const ledger=current.get('daily/'+d);if(!ledger||!ledger.products)throw Error('Falta contador diario');
  const t={ESO:0,CAF:0,seqESO:0,seqCAF:0,products:{}},quotas=new Map();
  for(const [p,o] of orderMap(current)){if(o.date!==d)continue;if(!validOrder(p,o))throw Error('Pedido inválido');const secret=current.get('privateOrders/'+o.id);if(!hex64(secret?.hash)||current.get('recovery/'+secret.hash)?.id!==o.id)throw Error('Recuperación sin correspondencia');const units=reserved(o);t[o.zone]+=units.length;t['seq'+o.zone]=Math.max(t['seq'+o.zone],o.seq);for(const id of units)t.products[id]=(t.products[id]||0)+1;quotas.set(o.quotaKey,(quotas.get(o.quotaKey)||0)+units.length);}
  for(const z of ['ESO','CAF'])if(ledger[z]!==t[z]||!Number.isInteger(ledger['seq'+z])||ledger['seq'+z]<Math.max(t['seq'+z],base.get('daily/'+d)?.['seq'+z]||0))throw Error('Contador diario incoherente');
  for(const p of new Set([...Object.keys(ledger.products),...Object.keys(t.products)]))if((ledger.products[p]||0)!==(t.products[p]||0))throw Error('Contador producto incoherente');
  const keys=new Set([...base.keys(),...current.keys()].filter(p=>p.startsWith('limits/'+d+'_')).map(p=>p.slice(7)));for(const k of quotas.keys())keys.add(k);
  for(const k of keys)if((current.get('limits/'+k)?.used??0)!==(quotas.get(k)||0))throw Error('Cuota incoherente');
 }
}
export function reconcilePlan(base,current,approvedDeletes=[]){
 if(!base.has('config/main')||!current.has('config/main'))throw Error('Falta configuración');legacyClosed(base);legacyClosed(current);if(!Array.isArray(approvedDeletes)||approvedDeletes.some(x=>typeof x!=='string')||new Set(approvedDeletes).size!==approvedDeletes.length)throw Error('Autorizaciones inválidas');
 for(const p of [...base.keys(),...current.keys()])if(!pathOK(p)||!legacyBaseline(new Map([[p,{}]])).has(p))throw Error('Ruta no operativa');
 const approved=new Set(approvedDeletes),used=new Set(),affected=new Set(),codes=new Set(),allowedRemoved=new Set();
 for(const [p,o] of orderMap(base)){
  if(!validOrder(p,o))throw Error('Pedido base inválido');const n=current.get(p);if(!eq(o,n)){affected.add(o.date);if(n)affected.add(n.date);}
  if(!n){if(!approved.has(o.id)||!o.cancelled||Object.keys(o.paid).length)throw Error('Borrado de pedido no autorizado o con cobros');used.add(o.id);allowedRemoved.add(p);allowedRemoved.add('privateOrders/'+o.id);const h=base.get('privateOrders/'+o.id)?.hash;if(h)allowedRemoved.add('recovery/'+h);for(const k of base.keys())if(k.startsWith(p+'/grants/'))allowedRemoved.add(k);
   if(current.has('privateOrders/'+o.id)||(h&&current.has('recovery/'+h))||[...current.keys()].some(k=>k.startsWith(p+'/grants/')))throw Error('Borrado incompleto');
  }else if(!eq(o,n)&&(n.version<=o.version||n.owner!==o.owner))throw Error('Versión o titular incompatible');
 }
 if(used.size!==approved.size)throw Error('Autorización de borrado no utilizada');
 for(const [p,o] of orderMap(current)){if(!validOrder(p,o))throw Error('Pedido inválido');const k=o.date+'|'+o.zone+'|'+o.seq;if(codes.has(k))throw Error('Código duplicado');codes.add(k);if(!base.has(p))affected.add(o.date);}
 for(const [p,v] of base){
  const m=rootPrivate.exec(p);if(m&&current.has(p)&&!eq(v,current.get(p))){const n=current.get(p);if(!hex64(n.hash)||current.get('recovery/'+n.hash)?.id!==m[1]||current.has('recovery/'+v.hash)||!current.has('orders/'+m[1]))throw Error('Rotación incoherente');allowedRemoved.add('recovery/'+v.hash);for(const [g,x] of base)if(g.startsWith('orders/'+m[1]+'/grants/')&&x.hash===v.hash)allowedRemoved.add(g);}
 }
 for(const p of base.keys())if(!current.has(p)&&!allowedRemoved.has(p)&&!grant.test(p))throw Error('Documento eliminado no autorizado: '+p);
 for(const [p,v] of current){const m=rootRecovery.exec(p);if(m&&current.get('privateOrders/'+v.id)?.hash!==m[1])throw Error('Referencia huérfana');const g=grant.exec(p);if(g&&!current.has('orders/'+g[1]))throw Error('Grant huérfano');if(!eq(base.get(p),v)&&p.startsWith('daily/'))affected.add(p.slice(6));if(!eq(base.get(p),v)&&p.startsWith('limits/'))affected.add(p.slice(7,17));}
 validateDays(base,current,affected);
 return [...new Set([...base.keys(),...current.keys()])].sort().filter(p=>!eq(base.get(p),current.get(p)));
}
function scoped(all,center){closed(all);if(all.get('centerDirectory/'+center)?.active!==false)throw Error('Centro no cerrado');const prefix='centers/'+center+'/';return {old:legacyBaseline(all),current:new Map([...all].filter(([p])=>p.startsWith(prefix)).map(([p,v])=>[p.slice(prefix.length),v])),prefix};}
export async function prepareReconcile(db,center,base,password,approvedDeletes=[]){guard(db);if(!/^[a-z0-9-]{2,64}$/.test(center))throw Error('Centro inválido');const {old,current}=scoped(await inventory(db),center);same(base,old);const changes=reconcilePlan(base,current,approvedDeletes);return {count:changes.length,bytes:encryptBackup({format:'tostada-reconcile-demo-1',center,base:records(base),current:records(current),approvedDeletes},password)};}
// Compare the complete inventory on every batch and require a contiguous
// applied prefix. The encrypted plan must be retained for resumption.
export async function applyReconcile(db,bytes,password,stamp,{apply=false,batchSize=80,checkpoint=async()=>{}}={}){
 guard(db);if(!Number.isInteger(batchSize)||batchSize<1||batchSize>100)throw Error('Lote inválido');
 const p=decryptBackup(bytes,password);if(p.format!=='tostada-reconcile-demo-1'||!/^[a-z0-9-]{2,64}$/.test(p.center))throw Error('Plan inválido');const base=decodeRecords(p.base,stamp),current=decodeRecords(p.current,stamp),changes=reconcilePlan(base,current,p.approvedDeletes);
 let done=0;
 for(;;){const all=await inventory(db),{old,current:live,prefix}=scoped(all,p.center);same(current,live);
  const changed=new Set(changes);for(const k of new Set([...base.keys(),...old.keys()]))if(!changed.has(k)&&!eq(base.get(k),old.get(k)))throw Error('Legado modificado fuera del plan');
  done=0;let pending=false;for(const k of changes){if(eq(old.get(k),current.get(k))){if(pending)throw Error('Legado no sigue el plan');done++;}else if(eq(old.get(k),base.get(k))){pending=true;}else throw Error('Conflicto de legado');}
  if(!apply||done===changes.length)return {total:changes.length,applied:done,pending:changes.length-done};
  const batch=changes.slice(done,done+batchSize);
  await db.runTransaction(async tx=>{const dir=await tx.get(db.doc('centerDirectory/'+p.center));if(dir.data()?.active!==false)throw Error('Centro abierto');for(const k of batch){const [a,b]=await Promise.all([tx.get(db.doc(k)),tx.get(db.doc(prefix+k))]);if(!eq(a.data(),base.get(k))||!eq(b.data(),current.get(k)))throw Error('Cambio concurrente');}for(const k of batch){if(current.has(k))tx.set(db.doc(k),current.get(k));else tx.delete(db.doc(k));}});
  await checkpoint('batch');
 }
}
