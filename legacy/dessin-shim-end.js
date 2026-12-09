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
parent.postMessage({trame:'inkReady'},location.origin);
