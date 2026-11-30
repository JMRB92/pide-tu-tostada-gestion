/* Integrated, fail-closed confirmations. Never interpret Escape as approval. */
(()=>{'use strict';let active=false;
 function dialog(kind,message,initial=''){
  const fallback=kind==='prompt'?null:false;
  if(active)return Promise.resolve(fallback);active=true;
  return new Promise(resolve=>{
   const box=document.createElement('dialog'),title=document.createElement('h2'),text=document.createElement('p'),row=document.createElement('div'),yes=document.createElement('button'),no=document.createElement('button');
   box.className='staff-confirm';title.id='staffDialogTitle';text.id='staffDialogText';box.setAttribute('aria-labelledby',title.id);box.setAttribute('aria-describedby',text.id);title.textContent=kind==='alert'?'Aviso':kind==='prompt'?'Introducir datos':'Confirmar operación';text.textContent=String(message);row.className='row';yes.type=no.type='button';yes.textContent=kind==='alert'?'Cerrar':kind==='prompt'?'Guardar':'Confirmar';no.textContent='Volver';no.className='secondary';box.append(title,text);
   let field=null;if(kind==='prompt'){const label=document.createElement('label');label.textContent='Valor';field=document.createElement('input');field.type=/código común/i.test(message)?'password':'text';field.autocomplete='off';field.value=String(initial??'');label.append(field);box.append(label)}
   if(kind!=='alert')row.append(no);row.append(yes);box.append(row);document.body.append(box);const previous=document.activeElement;let settled=false;
   const finish=value=>{if(settled)return;settled=true;box.remove();active=false;if(previous?.isConnected)previous.focus();resolve(value)};
   no.onclick=()=>finish(fallback);yes.onclick=()=>finish(field?field.value:true);box.addEventListener('cancel',e=>{e.preventDefault();finish(fallback)});box.addEventListener('close',()=>finish(fallback));field?.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();finish(field.value)}});
   try{box.showModal();(field||(kind==='alert'?yes:no)).focus()}catch{finish(fallback)}
  });
 }
 window.tostadaDialogs=Object.freeze({confirm:m=>dialog('confirm',m),prompt:(m,v)=>dialog('prompt',m,v),alert:m=>dialog('alert',m),busy:()=>active});
})();
