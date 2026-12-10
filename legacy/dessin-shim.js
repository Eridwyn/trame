/* ===== Cales Trame (avant le module de dessin) =====
   Le module de dessin de l'ancien carnet est copié tel quel. Il croit travailler dans l'ancien éditeur :
   ces petites fonctions jouent ce rôle, dans un éditeur invisible (#editor) d'où Trame relit le résultat. */
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
let notes=[],current={id:'__trame',title:''},readOnlyTab=false;
const titleEl={value:''};
const editor=document.getElementById('editor');
const imgTools=document.createElement('div');let selImg=null;
const paper=document.createElement('div');paper.hidden=true;document.body.append(paper);const scrollEl=paper;
const Hist={cut(){},push(){},mark(){},snap(){}};
function afterEdit(){} function afterObj(){} function scheduleSave(){}
function setSaveStatus(t){if(window.__trameBeat)window.__trameBeat(t)}
function insertObject(h){editor.insertAdjacentHTML('beforeend',h)}
function insertBlock(h){editor.insertAdjacentHTML('beforeend',h);if(window.__trameBlock)window.__trameBlock(h);return []}
function saveSel(){} function restoreSel(){} function selInEditor(){return false} function setCaret(){} function hideImgTools(){}
function buildObjTools(){}
function insertFiles(){toast('Glisse plutôt le fichier dans la note')}
function openNote(id){try{parent.postMessage({trame:'openNote',id},location.origin)}catch(_){}}
/* réglages du dessin (bibliothèque d'icônes perso…) : rangés dans la base de Trame, magasin « meta », clé « ink:… » */
const DB=(()=>{
  let p=null;const open=()=>p||(p=new Promise((res,rej)=>{const r=indexedDB.open('trame');r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)}));
  const st=async m=>{const d=await open();if(!d.objectStoreNames.contains('meta'))throw new Error('base Trame absente');return d.transaction('meta',m).objectStore('meta')};
  return {
    metaGet:k=>st('readonly').then(s=>new Promise(res=>{const r=s.get('ink:'+k);r.onsuccess=()=>res(r.result);r.onerror=()=>res(null)})).catch(()=>null),
    metaSet:(k,v)=>st('readwrite').then(s=>new Promise(res=>{const r=s.put(v,'ink:'+k);r.onsuccess=()=>res();r.onerror=()=>res()})).catch(()=>{}),
  };
})();
