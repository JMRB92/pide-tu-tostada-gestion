import {test,before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {getAuth} from 'firebase-admin/auth';
import {exportGlobal128,restoreGlobal128,authInventory,readGlobal128,reconcilePlan,prepareReconcile,applyReconcile} from '../docs/recovery-v128.mjs';
import {inventory,requireDemo} from '../docs/recovery-v127.mjs';
const password='frase de ensayo exclusiva 128',center='ies-santa-eulalia',prefix='centers/'+center+'/',stamp=(s,n)=>new Timestamp(s,n);
let app,db,auth;
before(()=>{requireDemo();app=initializeApp({projectId:'demo-tostada'});db=getFirestore(app);auth=getAuth(app);});
after(async()=>{if(app)await deleteApp(app);});
async function clean(){for(const p of (await inventory(db)).keys())await db.doc(p).delete();for(const u of (await auth.listUsers()).users)await auth.deleteUser(u.uid);}
beforeEach(clean);
async function login(email,password){const r=await fetch('http://'+process.env.FIREBASE_AUTH_EMULATOR_HOST+'/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})});return {ok:r.ok,data:await r.json()};}
test('restaurar contraseña ficticia, UID, claims y cuenta bloqueada; reanudar tras Auth y Firestore',async()=>{
 const email='alumno128@ensayo.invalid',secret='Demo-only-Pass-128!',uid='demo-pw-128';
 await auth.createUser({uid,email,password:secret,emailVerified:true});await auth.setCustomUserClaims(uid,{role:'demo'});await auth.createUser({uid:'demo-disabled',email:'disabled@ensayo.invalid',password:'Demo-disabled-128!',disabled:true});await auth.createUser({uid:'demo-anon'});
 assert.equal((await login(email,secret)).data.localId,uid);
 const docs=new Map([['centerDirectory/'+center,{active:false}],['centerBranding/'+center,{name:'Prueba'}],['config/main',{enabled:false}],['staffEmails/alumno128@ensayo.invalid',{role:'admin',center}],[prefix+'config/main',{enabled:false}]]);
 for(const [p,v] of docs)await db.doc(p).set(v);
 const original=await authInventory(),blob=await exportGlobal128(db,password);assert.equal(blob.includes(Buffer.from(secret)),false);
 const decoded=readGlobal128(blob,password,stamp);assert.equal(decoded.users.size,3);assert.equal(decoded.docs.size,5);
 await clean();let authSteps=0;await assert.rejects(restoreGlobal128(db,blob,password,stamp,{apply:true,checkpoint:async phase=>{if(phase==='auth'&&++authSteps===1)throw Error('corte Auth');}}),/corte Auth/);assert.equal((await authInventory()).size,1);assert.equal((await inventory(db)).size,0);
 let fireSteps=0;await assert.rejects(restoreGlobal128(db,blob,password,stamp,{apply:true,checkpoint:async phase=>{if(phase==='firestore'&&++fireSteps===2)throw Error('corte Firestore');}}),/corte Firestore/);assert.equal((await authInventory()).size,3);assert.equal((await inventory(db)).size,2);
 assert.deepEqual(await restoreGlobal128(db,blob,password,stamp,{apply:true}),{documents:3,users:0});assert.deepEqual(await authInventory(),original);
 const good=await login(email,secret);assert.equal(good.ok,true);assert.equal(good.data.localId,uid);assert.equal((await login(email,'incorrecta')).ok,false);assert.equal((await login('disabled@ensayo.invalid','Demo-disabled-128!')).ok,false);assert.deepEqual((await auth.getUser(uid)).customClaims,{role:'demo'});
 assert.deepEqual(await restoreGlobal128(db,blob,password,stamp,{apply:true}),{documents:0,users:0});
 await auth.updateUser(uid,{password:'Otro-demo-128!'});await assert.rejects(restoreGlobal128(db,blob,password,stamp,{apply:true}),/Conflicto/);
});
test('rechaza correo no ficticio, cifrado alterado, proyecto ajeno y emulador ausente',async()=>{
 await auth.createUser({uid:'not-demo',email:'example@example.com',password:'Ficticio128!'});await assert.rejects(exportGlobal128(db,password),/Correo no ficticio/);await auth.deleteUser('not-demo');
 const blob=await exportGlobal128(db,password);const altered=Buffer.from(blob);altered[altered.length-1]^=1;assert.throws(()=>readGlobal128(altered,password,stamp),/alterada/);
 await assert.rejects(exportGlobal128({projectId:'real'},password),/Solo proyecto/);
 const host=process.env.FIREBASE_AUTH_EMULATOR_HOST;delete process.env.FIREBASE_AUTH_EMULATOR_HOST;try{await assert.rejects(exportGlobal128(db,password),/Solo emuladores/);}finally{process.env.FIREBASE_AUTH_EMULATOR_HOST=host;}
});
const d1='2030-01-10',d2='2030-01-11',hex=n=>n.toString(16).padStart(64,'0'),id=n=>n.toString(16).padStart(32,'0');
function order(n,date=d1,seq=n,patch={}){return {id:id(n),owner:'demo-u'+n,date,zone:'ESO',seq,version:1,identity:hex(n),quotaKey:date+'_'+hex(n),units:['T001'],paid:{},cancelled:false,...patch};}
function add(m,o){m.set('orders/'+o.id,o);m.set('privateOrders/'+o.id,{hash:hex(parseInt(o.id,16)+10000)});m.set('recovery/'+hex(parseInt(o.id,16)+10000),{id:o.id});m.set('limits/'+o.quotaKey,{used:o.cancelled?0:o.units.length});}
function led(n,seq){return {ESO:n,CAF:0,seqESO:seq,seqCAF:0,products:{T001:n}};}
const baseMap=()=>new Map([['config/main',{enabled:false}],['daily/'+d1,led(0,0)],['daily/'+d2,led(0,0)]]);
test('traslado, cancelación, edición, borrado autorizado sin cobro y rotación: origen y destino reconciliados',async()=>{
 const base=baseMap();const a=order(1),b=order(2,d1,2,{cancelled:true}),c=order(3),e=order(4,d1,4,{paid:{0:120}});for(const o of [a,b,c,e])add(base,o);base.set('daily/'+d1,led(3,4));
 base.set('orders/'+c.id+'/grants/demo',{hash:hex(10003)});
 const cur=new Map(base);const moved={...a,date:d2,quotaKey:d2+'_'+a.identity,seq:1,version:2};cur.set('orders/'+a.id,moved);cur.set('limits/'+a.quotaKey,{used:0});cur.set('limits/'+moved.quotaKey,{used:1});cur.set('orders/'+c.id,{...c,version:2,cancelled:true});cur.set('limits/'+c.quotaKey,{used:0});
 cur.delete('orders/'+b.id);cur.delete('privateOrders/'+b.id);cur.delete('recovery/'+hex(10002));
 cur.set('privateOrders/'+c.id,{hash:hex(20003)});cur.delete('recovery/'+hex(10003));cur.set('recovery/'+hex(20003),{id:c.id});cur.delete('orders/'+c.id+'/grants/demo');
 cur.set('daily/'+d1,led(1,4));cur.set('daily/'+d2,led(1,1));
 const bad=new Map(cur);bad.set('limits/'+a.quotaKey,{used:1});assert.throws(()=>reconcilePlan(base,bad,[b.id]),/Cuota/);assert.throws(()=>reconcilePlan(base,cur),/Borrado/);
 const paid=new Map(cur);paid.delete('orders/'+e.id);assert.throws(()=>reconcilePlan(base,paid,[b.id,e.id]),/Borrado/);
 for(const [p,v] of base)await db.doc(p).set(v);for(const [p,v] of cur)await db.doc(prefix+p).set(v);await db.doc('centerDirectory/'+center).set({active:false});
 const plan=await prepareReconcile(db,center,base,password,[b.id]);assert.ok(plan.count>=10);assert.equal((await applyReconcile(db,plan.bytes,password,stamp)).applied,0);
 const result=await applyReconcile(db,plan.bytes,password,stamp,{apply:true,batchSize:3});assert.equal(result.pending,0);assert.equal((await db.doc('orders/'+a.id).get()).data().date,d2);assert.equal((await db.doc('orders/'+b.id).get()).exists,false);assert.equal((await db.doc('recovery/'+hex(10003)).get()).exists,false);assert.deepEqual((await db.doc('orders/'+e.id).get()).data().paid,{0:120});
});
test('reversión de 241 cambios: interrupción, detección de conflicto, reanudación e idempotencia',async()=>{
 const base=baseMap(),cur=new Map(base);for(let n=1;n<=60;n++)add(cur,order(n));cur.set('daily/'+d1,led(60,60));
 for(const [p,v] of base)await db.doc(p).set(v);const batch=db.batch();for(const [p,v] of cur)batch.set(db.doc(prefix+p),v);await batch.commit();await db.doc('centerDirectory/'+center).set({active:false});
 const plan=await prepareReconcile(db,center,base,password);assert.equal(plan.count,241);
 await assert.rejects(applyReconcile(db,plan.bytes,password,stamp,{apply:true,batchSize:80,checkpoint:async()=>{throw Error('corte lote');}}),/corte lote/);
 assert.deepEqual(await applyReconcile(db,plan.bytes,password,stamp),{total:241,applied:80,pending:161});
 await db.doc('config/main').set({enabled:false,conflict:true});await assert.rejects(applyReconcile(db,plan.bytes,password,stamp,{apply:true}),/Legado modificado/);await db.doc('config/main').set(base.get('config/main'));
 await db.doc(prefix+'config/main').set({enabled:false,conflict:true});await assert.rejects(applyReconcile(db,plan.bytes,password,stamp,{apply:true}),/Conflicto/);await db.doc(prefix+'config/main').set(base.get('config/main'));
 assert.deepEqual(await applyReconcile(db,plan.bytes,password,stamp,{apply:true}),{total:241,applied:241,pending:0});assert.deepEqual(await applyReconcile(db,plan.bytes,password,stamp,{apply:true}),{total:241,applied:241,pending:0});assert.equal((await db.collection('orders').get()).size,60);
});

test('configuración cerrada, edición de cantidades y rotación sin dependencia del orden del inventario',async()=>{
 const base=baseMap();const a=order(1);add(base,a);base.set('daily/'+d1,led(1,1));
 const shuffled=new Map([...base].reverse());const cur=new Map(shuffled);cur.set('orders/'+a.id,{...a,units:['T001','T001'],version:2});cur.set('limits/'+a.quotaKey,{used:2});cur.set('daily/'+d1,led(2,1));cur.set('privateOrders/'+a.id,{hash:hex(20001)});cur.delete('recovery/'+hex(10001));cur.set('recovery/'+hex(20001),{id:a.id});
 assert.ok(reconcilePlan(shuffled,cur).length>=5);
 const opened=new Map(cur);opened.set('config/main',{base:{settings:{enabled:true}}});assert.throws(()=>reconcilePlan(shuffled,opened),/legado no cerrada/);
 assert.throws(()=>reconcilePlan(shuffled,cur,[a.id,a.id]),/Autorizaciones inválidas/);
 await db.doc('config/main').set({base:{settings:{enabled:true}}});await assert.rejects(exportGlobal128(db,password),/legado no cerrada/);
});

test('CLI exige exclusividad, exporta sin sobrescribir y restaura con comprobación previa',async()=>{
 const fs=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path'),{execFile}=await import('node:child_process'),{promisify}=await import('node:util');const exec=promisify(execFile),dir=await fs.mkdtemp(path.join(os.tmpdir(),'tostada-v128-')),file=path.join(dir,'demo.enc');const env={...process.env,TOSTADA_BACKUP_PASSPHRASE:password,TOSTADA_DEMO_EXCLUSIVE:'YES'};const invoke=(mode,opts=env)=>exec(process.execPath,['tools/recovery-cli-v128.mjs',mode,file],{env:opts});
 try{await db.doc('config/main').set({enabled:false});await auth.createUser({uid:'cli-demo'});await assert.rejects(invoke('export',{...env,TOSTADA_DEMO_EXCLUSIVE:'NO'}),/confirme exclusividad/);await invoke('export');assert.equal((await fs.stat(file)).mode&0o777,0o600);await assert.rejects(invoke('export'),/EEXIST/);await clean();assert.deepEqual(JSON.parse((await invoke('check')).stdout),{mode:'check',documents:1,users:1});assert.equal((await inventory(db)).size,0);assert.deepEqual(JSON.parse((await invoke('restore')).stdout),{mode:'restore',documents:1,users:1});assert.equal((await auth.getUser('cli-demo')).uid,'cli-demo');}finally{await fs.rm(dir,{recursive:true,force:true});}
});
