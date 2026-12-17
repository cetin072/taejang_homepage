// Input is the local, text-only Word preview. No customer data is sent for conversion.
import { PDFDocument, PDFName } from './vendor/pdf-lib-1.17.1.mjs';

function tag(pdf, key, title){
  pdf.setTitle(title);
  pdf.setSubject('taejang-monthly/'+key);
}

// Print individual DOM lines at 288 dpi. Use their measured positions so a
// different browser font cannot wrap a line differently during export.
function paintSheet(sheet){
  const doc=sheet.ownerDocument, view=doc.defaultView, page=sheet.getBoundingClientRect();
  if(!page.width || page.height>1124 || sheet.scrollWidth>sheet.clientWidth+1)
    throw new Error('A4 한 쪽에 맞게 내용을 줄인 후 다시 확인해 주세요.');
  const canvas=document.createElement('canvas'), scale=3;
  canvas.width=Math.ceil(page.width*scale);
  canvas.height=Math.ceil(page.height*scale);
  const ctx=canvas.getContext('2d',{alpha:false});
  ctx.scale(scale,scale);
  ctx.fillStyle='white';ctx.fillRect(0,0,page.width,page.height);
  ctx.translate(-page.left,-page.top);
  for(const box of sheet.querySelectorAll('td,p')){
    const r=box.getBoundingClientRect(), s=view.getComputedStyle(box);
    if(s.backgroundColor!=='rgba(0, 0, 0, 0)'){
      ctx.fillStyle=s.backgroundColor;
      ctx.fillRect(r.x,r.y,r.width,r.height);
    }
    if(parseFloat(s.borderBottomWidth)){
      ctx.strokeStyle=s.borderBottomColor;
      ctx.lineWidth=parseFloat(s.borderBottomWidth);
      if(box.tagName==='TD')ctx.strokeRect(r.x,r.y,r.width,r.height);
      else {ctx.beginPath();ctx.moveTo(r.x,r.bottom);ctx.lineTo(r.right,r.bottom);ctx.stroke();}
    }
  }
  const range=doc.createRange();
  let printed=0;
  for(const span of sheet.querySelectorAll('span')){
    const node=span.firstChild;
    if(!node?.length)continue;
    const s=view.getComputedStyle(span);
    ctx.font=s.fontWeight+' '+s.fontSize+' '+s.fontFamily;
    ctx.fillStyle=s.color;
    ctx.textBaseline='middle';
    let line='', start;
    const flush=()=>{
      if(line.trim()){
        ctx.fillText(line,start.x,start.y+start.height/2);
        printed++;
      }
      line='';start=null;
    };
    let index=0;
    for(const ch of node.data){
      range.setStart(node,index);index+=ch.length;range.setEnd(node,index);
      const r=range.getBoundingClientRect();
      if(ch==='\n'||(start && Math.abs(start.top-r.top)>1))flush();
      if(ch==='\n'||!r.height)continue;
      start ||= r;
      line+=ch;
    }
    flush();
  }
  if(!printed)throw new Error('출력할 내용이 없습니다.');
  return canvas;
}

export async function previewPdf(frame,key,title){
  const sheets=[...frame.contentDocument.querySelectorAll('.sheet')];
  if(!sheets.length)throw new Error('미리보기를 먼저 확인해 주세요.');
  const pdf=await PDFDocument.create();
  tag(pdf,key,title);
  for(const sheet of sheets){
    const canvas=paintSheet(sheet);
    const image=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    canvas.width=canvas.height=0;
    if(!image)throw new Error('PDF 생성에 실패했습니다. 인쇄에서 PDF로 저장해 주세요.');
    const png=await pdf.embedPng(await image.arrayBuffer());
    const page=pdf.addPage([595.28,841.89]);
    page.drawImage(png,{x:0,y:0,width:page.getWidth(),height:page.getHeight()});
    await pdf.flush();
  }
  return new Blob([await pdf.save()],{type:'application/pdf'});
}

// Reuse previously dispatched sheets, including scanned paper originals.
// Do not regenerate their dates, content or stamp from the current month.
export async function mergeSent(files,key,title,{quoteFirst=false,reportSecond=false}={}){
  if(files.length!==2||files.some(f=>!f))throw new Error('1차와 2차 PDF를 모두 선택해 주세요.');
  if(files.some(f=>f.size>25*1024*1024))throw new Error('파일당 25MB 이내의 PDF를 선택해 주세요.');
  const pdf=await PDFDocument.create();
  tag(pdf,key,title);
  for(const [i,file] of files.entries()){
    const source=await PDFDocument.load(await file.arrayBuffer(),{updateMetadata:false});
    const subject=source.getSubject()||'';
    if(subject.startsWith('taejang-monthly/') && subject!=='taejang-monthly/'+key)
      throw new Error('선택한 회사나 기준 월이 다른 PDF입니다.');
    if(source.getPageCount()!==(i===0 || reportSecond ? 2 : 1))
      throw new Error('선택한 파일의 쪽수와 서류 구성이 맞지 않습니다. 1차 순서와 2차 구성을 확인해 주세요.');
    if(source.catalog.has(PDFName.of('AcroForm')))throw new Error('전자서명이나 양식이 있는 PDF는 원본을 따로 첨부해 주세요.');
    const indexes=i===0 ? (quoteFirst?[1,0]:[0,1]) : [reportSecond?1:0];
    for(const index of indexes){
      const node=source.getPage(index).node, annotations=node.Annots();
      if(node.has(PDFName.of('AA')))throw new Error('동작이 있는 PDF는 인쇄용으로 저장한 뒤 선택해 주세요.');
      // Scanner watermarks sometimes include an external hyperlink. Retain the
      // printed page only. Never silently remove non-link annotations or stamps.
      if(annotations){
        for(let j=0;j<annotations.size();j++){
          const item=annotations.lookup(j);
          if(item.get(PDFName.of('Subtype'))?.toString()!=='/Link'||item.has(PDFName.of('AP')))
            throw new Error('주석이 있는 PDF는 인쇄용으로 저장한 뒤 선택해 주세요.');
        }
        node.delete(PDFName.of('Annots'));
      }
    }
    for(const page of await pdf.copyPages(source,indexes))pdf.addPage(page);
  }
  return new Blob([await pdf.save()],{type:'application/pdf'});
}
