// Only isolated test project. Never supply production data or credentials.
import fs from 'node:fs/promises';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {getAuth} from 'firebase-admin/auth';
import {requireDemo,exportGlobal,restoreGlobal,unpackGlobal,legacyBaseline,rollback} from '../docs/recovery-v127.mjs';
requireDemo();
const [mode,file,center]=process.argv.slice(2),password=process.env.TOSTADA_BACKUP_PASSPHRASE;
if(!['export','check','restore','rollback-check','rollback-apply'].includes(mode)||!file||typeof password!=='string'||password.length<16)throw Error('Uso: export|check|restore|rollback-check|rollback-apply ARCHIVO [CENTRO]. Frase de recuperación en entorno.');
const app=initializeApp({projectId:'demo-tostada'}),db=getFirestore(app),auth=getAuth(app),stamp=(s,n)=>new Timestamp(s,n);
try{
 if(mode==='export'){const bytes=await exportGlobal(db,auth,password);await fs.writeFile(file,bytes,{flag:'wx',mode:0o600});console.log(JSON.stringify({mode,bytes:bytes.length}));}
 else{const bytes=await fs.readFile(file);if(mode.startsWith('rollback')){const base=legacyBaseline(unpackGlobal(bytes,password,stamp).docs);console.log(JSON.stringify({mode,changes:await rollback(db,center,base,{apply:mode==='rollback-apply'})}));}
 else console.log(JSON.stringify({mode,...await restoreGlobal(db,auth,bytes,password,stamp,{apply:mode==='restore'})}));}
}finally{await deleteApp(app);}
