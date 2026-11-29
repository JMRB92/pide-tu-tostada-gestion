// Exclusively synthetic local emulator. Keep all clients and operators stopped.
import fs from 'node:fs/promises';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {requireDemo,legacyBaseline} from '../docs/recovery-v127.mjs';
import {exportGlobal128,restoreGlobal128,readGlobal128,prepareReconcile,applyReconcile} from '../docs/recovery-v128.mjs';
requireDemo();
const [mode,file,center,planFile,approvalFile]=process.argv.slice(2);
const password=process.env.TOSTADA_BACKUP_PASSPHRASE;
if(typeof password!=='string'||password.length<16||!file||!['export','check','restore','plan','plan-check','plan-apply'].includes(mode))throw Error('Modo o frase inválidos');
if(process.env.TOSTADA_DEMO_EXCLUSIVE!=='YES')throw Error('Detenga todos los clientes de ensayo y confirme exclusividad');
const app=initializeApp({projectId:'demo-tostada'}),db=getFirestore(app),stamp=(s,n)=>new Timestamp(s,n);
try{
 if(mode==='export'){const bytes=await exportGlobal128(db,password);await fs.writeFile(file,bytes,{flag:'wx',mode:0o600});console.log(JSON.stringify({mode,bytes:bytes.length}));}
 else{const bytes=await fs.readFile(file);if(mode==='plan'){if(!center||!planFile)throw Error('Indique centro y archivo de plan');const approved=approvalFile?JSON.parse(await fs.readFile(approvalFile,'utf8')):[];if(!Array.isArray(approved)||approved.some(x=>typeof x!=='string'))throw Error('Lista de borrados inválida');const plan=await prepareReconcile(db,center,legacyBaseline(readGlobal128(bytes,password,stamp).docs),password,approved);await fs.writeFile(planFile,plan.bytes,{flag:'wx',mode:0o600});console.log(JSON.stringify({mode,changes:plan.count}));}
 else if(mode.startsWith('plan-'))console.log(JSON.stringify({mode,...await applyReconcile(db,bytes,password,stamp,{apply:mode==='plan-apply'})}));
 else console.log(JSON.stringify({mode,...await restoreGlobal128(db,bytes,password,stamp,{apply:mode==='restore'})}));}
}finally{await deleteApp(app);}
