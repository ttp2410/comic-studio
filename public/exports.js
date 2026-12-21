import { t } from './i18n.js';
const enc = new TextEncoder();
export function zipStore(files) {
  const local=[],central=[]; let offset=0;
  const table=Uint32Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++) n=(n&1)?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
  for(const file of files) {
    const name=enc.encode(file.name),data=file.data;let crc=0xffffffff;for(const b of data)crc=table[(crc^b)&255]^(crc>>>8);crc=(crc^0xffffffff)>>>0;
    const header=new Uint8Array(30+name.length),v=new DataView(header.buffer);v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,2048,true);v.setUint32(14,crc,true);v.setUint32(18,data.length,true);v.setUint32(22,data.length,true);v.setUint16(26,name.length,true);header.set(name,30);
    const c=new Uint8Array(46+name.length),cv=new DataView(c.buffer);cv.setUint32(0,0x02014b50,true);cv.setUint16(4,20,true);cv.setUint16(6,20,true);cv.setUint16(8,2048,true);cv.setUint32(16,crc,true);cv.setUint32(20,data.length,true);cv.setUint32(24,data.length,true);cv.setUint16(28,name.length,true);cv.setUint32(42,offset,true);c.set(name,46);central.push(c);local.push(header,data);offset+=header.length+data.length;
  }
  const size=central.reduce((n,b)=>n+b.length,0),end=new Uint8Array(22),v=new DataView(end.buffer);v.setUint32(0,0x06054b50,true);v.setUint16(8,files.length,true);v.setUint16(10,files.length,true);v.setUint32(12,size,true);v.setUint32(16,offset,true);
  return new Blob([...local,...central,end],{type:'application/zip'});
}
export function videoClipRange(item, duration) {
  const start = Math.min(Math.max(0, Number(item.videoStart) || 0), Math.max(0, duration - .05));
  const end = Math.min(duration, Math.max(start + .05, Number(item.videoEnd) || duration));
  return { start, end };
}

export function pdfPageLayout(image, print) {
  if (!print) {
    const scale = 720 / Math.max(image.width, image.height);
    const width = image.width * scale, height = image.height * scale;
    return { width, height, art: [width, height, 0, 0] };
  }
  const points = 72 / 25.4;
  const landscape = print.followOrientation !== false && image.width > image.height;
  const trimWidth = (landscape ? print.height : print.width) * points;
  const trimHeight = (landscape ? print.width : print.height) * points;
  const bleed = print.bleed * points;
  const margin = print.safe * points;
  const width = trimWidth + 2 * bleed, height = trimHeight + 2 * bleed;
  const fit = print.fill ? Math.max(width / image.width, height / image.height)
    : Math.min((trimWidth - 2 * margin) / image.width, (trimHeight - 2 * margin) / image.height);
  const artWidth = image.width * fit, artHeight = image.height * fit;
  return { width, height, trim: [bleed, bleed, width - bleed, height - bleed],
    art: [artWidth, artHeight, (width - artWidth) / 2, (height - artHeight) / 2] };
}

export function rasterPdf(images, print) {
  const parts=[enc.encode('%PDF-1.4\n')],offsets=[0];let length=parts[0].length;
  const add=x=>{const b=typeof x==='string'?enc.encode(x):x;parts.push(b);length+=b.length;};
  const obj=(id,body,data)=>{offsets[id]=length;add(`${id} 0 obj\n${body}`);if(data){add('\nstream\n');add(data);add('\nendstream');}add('\nendobj\n');};
  obj(1,'<< /Type /Catalog /Pages 2 0 R >>');obj(2,`<< /Type /Pages /Count ${images.length} /Kids [${images.map((_,i)=>`${3+i*3} 0 R`).join(' ')}] >>`);
  images.forEach((image, index) => {
    const id = 3 + index * 3;
    const { width, height, trim, art } = pdfPageLayout(image, print);
    const numbers = values => values.map(value => +value.toFixed(3)).join(' ');
    const media = numbers([0, 0, width, height]);
    const printBoxes = trim ? ` /TrimBox [${numbers(trim)}] /BleedBox [${media}]` : '';
    obj(id, `<< /Type /Page /Parent 2 0 R /MediaBox [${media}]${printBoxes} /Resources << /XObject << /Img ${id+1} 0 R >> >> /Contents ${id+2} 0 R >>`);
    obj(id+1, `<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.data.length} >>`, image.data);
    const stream = enc.encode(`q ${numbers([art[0], 0, 0, ...art.slice(1)])} cm /Img Do Q`);
    obj(id+2, `<< /Length ${stream.length} >>`, stream);
  });
  const start=length;add(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);for(const offset of offsets.slice(1))add(`${String(offset).padStart(10,'0')} 00000 n \n`);add(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`);return new Blob(parts,{type:'application/pdf'});
}
export function download(blob,name) { const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000); }
export function selectedPageIndexes(expression,total) {
  if (!expression.trim()) return Array.from({length:total},(_,i)=>i);
  const result=new Set();for(const token of expression.split(',')){const m=/^\s*(\d+)(?:\s*-\s*(\d+))?\s*$/.exec(token);if(!m)throw Error(t("Nhập trang dạng 1,3-5."));const a=+m[1],b=+(m[2]||m[1]);if(a<1||b<a||b>total)throw Error(t("Phạm vi trang không hợp lệ."));for(let i=a;i<=b;i++)result.add(i-1);}return [...result].sort((a,b)=>a-b);
}
