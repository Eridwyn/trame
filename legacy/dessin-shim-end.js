/* ===== API pour Trame (après le module de dessin) =====
   TrameInk.open(src, notes, theme) ouvre le dessin ; la promesse rend { src, plan } quand on clique
   « Terminer », ou null si on ferme sans rien changer. */
window.TrameInk={
  open(src,list,theme){
    notes=Array.isArray(list)?list:[];
    document.documentElement.dataset.theme=theme||'light';
    editor.innerHTML='';
    let img=null;
    if(src){img=document.createElement('img');img.src=src;if(/^data:image\/svg\+xml/.test(src))img.className='ink';editor.append(img)}
    const ov=document.getElementById('inkOv');
    return new Promise(res=>{
      const mo=new MutationObserver(()=>{
        if(ov.classList.contains('open'))return;
        mo.disconnect();
        const im=editor.querySelector('img.ink')||editor.querySelector('img');
        const out=im?im.getAttribute('src'):null;
        const tb=editor.querySelector('table.inkplan');
        const plan=tb?((tb.previousElementSibling&&tb.previousElementSibling.matches('.inkplan-h')?tb.previousElementSibling.outerHTML:'')+tb.outerHTML):null;
        editor.innerHTML='';
        res(out&&(out!==src||plan)?{src:out,plan}:null);
      });
      mo.observe(ov,{attributes:true,attributeFilter:['class']});
      Promise.resolve(window.openInk(img)).then(()=>{if(!ov.classList.contains('open')){mo.disconnect();res(null)}});
    });
  }
};
/* Import d'un PDF avec le code de l'ancien carnet (pages en images annotables, texte, ou pièce jointe).
   Rend le HTML produit, ou null si l'utilisateur annule. */
window.TrameInk.importPdf=function(file,theme){
  document.documentElement.dataset.theme=theme||'light';
  editor.innerHTML='';
  return new Promise(res=>{
    let done=false,idle=null,seenDlg=false;
    const dlg=document.getElementById('dlg');
    const finish=v=>{if(done)return;done=true;mo.disconnect();clearTimeout(idle);clearTimeout(boot);window.__trameBlock=null;window.__trameBeat=null;editor.innerHTML='';res(v)};
    const arm=ms=>{clearTimeout(idle);idle=setTimeout(()=>{if(!dlg.classList.contains('open'))finish(null)},ms)};
    window.__trameBlock=h=>finish(h);
    window.__trameBeat=()=>arm(8000);
    const mo=new MutationObserver(()=>{if(dlg.classList.contains('open')){seenDlg=true;clearTimeout(idle)}else if(seenDlg)arm(4000)});
    mo.observe(dlg,{attributes:true,attributeFilter:['class']});
    const boot=setTimeout(()=>{if(!seenDlg)finish(null)},60000); // PDF illisible, lecteur indisponible…
    // pdf.js est fourni avec Trame (dossier pdfjs/) : pas de téléchargement, marche hors ligne
    const local=window.pdfjsLib?Promise.resolve():new Promise((ok,ko)=>{const s=document.createElement('script');s.src='pdfjs/pdf.min.js';
      s.onload=()=>{window.pdfjsLib.GlobalWorkerOptions.workerSrc=new URL('pdfjs/pdf.worker.min.js',location.href).href;ok()};s.onerror=ko;document.head.append(s)});
    local.catch(()=>{}).then(()=>{
      const inp=document.getElementById('filePdf');const dt=new DataTransfer();dt.items.add(file);inp.files=dt.files;
      inp.dispatchEvent(new Event('change'));
    });
  });
};
parent.postMessage({trame:'inkReady'},location.origin);
