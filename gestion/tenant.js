// Enrutamiento multicentro. La autorización se comprueba en Firestore.
export const LEGACY_CENTER='ies-santa-eulalia';
export const centerId=v=>{if(typeof v!=='string'||!/^[a-z0-9][a-z0-9-]{1,63}$/.test(v))throw Error('Centro no válido');return v};
export const scopedPath=(center,...path)=>['centers',centerId(center),...path.map(v=>{if(typeof v!=='string'||!v||v.includes('/'))throw Error('Ruta no válida');return v})];
export const scopedLocal=(center,key)=>`tostada.center.${centerId(center)}.${key}`;
export function destination(profile,requested){if(!profile||profile.active!==true)return null;if(profile.role==='superadmin')return requested?centerId(requested):null;if(!['admin','prep','delivery'].includes(profile.role))return null;const own=centerId(profile.center);return requested&&requested!==own?null:own;}
export function centerLink(base,center,code){const url=new URL(base);if(url.protocol!=='https:')throw Error('Se requiere HTTPS');url.search='';url.hash='';if(center){const p=new URLSearchParams({centro:centerId(center)});if(code!==undefined){if(typeof code!=='string'||code.trim().length<10||code.length>128)throw Error('Código no válido');p.set('codigo',code.trim())}url.hash=p.toString()}return url.href;}
export function readCenterLink(hash){const p=new URLSearchParams(hash.replace(/^#/,'')),c=p.get('centro'),code=p.get('codigo');if(p.getAll('centro').length>1||p.getAll('codigo').length>1)throw Error('Enlace ambiguo');if(!c){if(code!==null)throw Error('Falta el centro');return null;}centerId(c);if(code!==null&&(code.trim().length<10||code.length>128))throw Error('Código no válido');return {center:c,code};}
export function orderQr(center,id){if(!/^[a-f0-9]{32}$/.test(id))throw Error('Pedido no válido');return `TOSTADA2:${centerId(center)}:${id}`;}
export function parseOrderQr(value,center,{allowLegacy=false}={}){centerId(center);const m=/^TOSTADA2:([a-z0-9][a-z0-9-]{1,63}):([a-f0-9]{32})$/.exec(value);if(m){if(m[1]!==center)throw Error('Pedido de otro centro');return m[2]}const legacy=/^TOSTADA:([a-f0-9]{32})$/.exec(value);if(legacy&&allowLegacy&&center===LEGACY_CENTER)return legacy[1];throw Error('QR no válido');}

export function staffEmail(v){const e=String(v??'').trim().toLowerCase();if(e.length>254||!(/^[^/@\s]+@[^/@\s]+\.[^/@\s]+$/.test(e)))throw Error('Correo electrónico no válido');return e;}

// Legacy local data must not replace an already pending submission.
export function migrateLegacyStorage(storage){
 const keys=['tostada.profile','tostada.orders','tostada.orderDates','tostada.pending.v104'];
 let pendingConflict=false;
 for(const k of keys){
  const old=storage.getItem(k);if(old===null)continue;const key=scopedLocal(LEGACY_CENTER,k),current=storage.getItem(key);let value=old;
  if(current!==null&&current!==old){
   if(k==='tostada.pending.v104'){if(current!=='null'&&old!=='null'){pendingConflict=true;continue;}value=current==='null'?old:current;}
   else if(k==='tostada.orders'||k==='tostada.orderDates'){try{const a=JSON.parse(old),b=JSON.parse(current);if(k==='tostada.orders'){if(!Array.isArray(a)||!Array.isArray(b))continue;value=JSON.stringify([...new Set([...b,...a])].slice(0,60));}else{if(!a||!b||Array.isArray(a)||Array.isArray(b)||typeof a!=='object'||typeof b!=='object')continue;value=JSON.stringify({...a,...b});}}catch{continue;}}
   else value=current;
  }
  storage.setItem(key,value);if(storage.getItem(key)!==value)throw Error('No se pudo conservar la información de este dispositivo.');storage.removeItem(k);
 }
 return {pendingConflict};
}
