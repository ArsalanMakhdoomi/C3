/* Intrivis Markup — Full implementation: fills, units, scale workflow, text+arrow draggable labels, properties panel, fixed rendering */
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@2.16.105/build/pdf.worker.min.js';

const els = {
  fileInput: document.getElementById('fileInput'),
  dropZone: document.getElementById('dropZone'),
  pages: document.getElementById('pages'),
  thumbs: document.getElementById('thumbs'),
  status: document.getElementById('status'),
  pageIndicator: document.getElementById('pageIndicator'),
  zoomRange: document.getElementById('zoomRange'),
  scaleIndicator: document.getElementById('scaleIndicator'),
  unitSelect: document.getElementById('unitSelect'),
  // properties panel elements
  propStrokeWidth: document.getElementById('propStrokeWidth'),
  propStrokeColor: document.getElementById('propStrokeColor'),
  propFillEnable: document.getElementById('propFillEnable'),
  propFillColor: document.getElementById('propFillColor'),
  propFillOpacity: document.getElementById('propFillOpacity'),
  propTextSize: document.getElementById('propTextSize'),
  propUnits: document.getElementById('propUnits'),
  resetProps: document.getElementById('resetProps')
};

function setStatus(t){ els.status.textContent = t; console.log('[status]', t); }

let pdfDoc = null;
let currentPage = 1;
let scale = parseInt(els.zoomRange.value || 150) / 100;
const pages = []; // {canvas, svg, viewport, wrap, pxPerUnit:null}

// Tools
const Tool = { PAN:'pan', PEN:'pen', RECT:'rect', ELLIPSE:'ellipse', HL:'hl', MEASURE:'measure', TEXT:'text', ARROWTEXT:'arrowtext', STAMP:'stamp', ERASER:'eraser' };
let activeTool = Tool.PAN;

let currentStamp = null; // omitted stamps for brevity

// defaults and reset behavior
const DEFAULTS = {
  strokeWidth: 2,
  strokeColor: '#ff0000',
  fillEnable: false,
  fillColor: '#ffff00',
  fillOpacity: 0.35,
  textSize: 14,
  units: 'mm'
};

function applyPropsToUI(){
  els.propStrokeWidth.value = DEFAULTS.strokeWidth;
  els.propStrokeColor.value = DEFAULTS.strokeColor;
  els.propFillEnable.checked = DEFAULTS.fillEnable;
  els.propFillColor.value = DEFAULTS.fillColor;
  els.propFillOpacity.value = DEFAULTS.fillOpacity;
  els.propTextSize.value = DEFAULTS.textSize;
  els.propUnits.value = DEFAULTS.units;
  els.unitSelect.value = DEFAULTS.units;
}
applyPropsToUI();

// sync unit selects
els.unitSelect.addEventListener('change', ()=> { els.propUnits.value = els.unitSelect.value; });
els.propUnits.addEventListener('change', ()=> { els.unitSelect.value = els.propUnits.value; });

// UI bindings
document.getElementById('btnOpen').addEventListener('click', ()=> els.fileInput.click());
document.getElementById('btnSavePdf').addEventListener('click', exportAnnotatedPdf);
document.getElementById('toggleThumbs').addEventListener('click', ()=> document.getElementById('thumbs').classList.toggle('hidden'));
document.getElementById('setScale').addEventListener('click', ()=> startScaleSelection(currentPage));

document.getElementById('penTool').addEventListener('click', ()=> setTool(Tool.PEN));
document.getElementById('rectTool').addEventListener('click', ()=> setTool(Tool.RECT));
document.getElementById('ellipseTool').addEventListener('click', ()=> setTool(Tool.ELLIPSE));
document.getElementById('hlTool').addEventListener('click', ()=> setTool(Tool.HL));
document.getElementById('measureTool').addEventListener('click', ()=> setTool(Tool.MEASURE));
document.getElementById('textTool').addEventListener('click', ()=> setTool(Tool.TEXT));
document.getElementById('arrowTextTool').addEventListener('click', ()=> setTool(Tool.ARROWTEXT));
document.getElementById('stampTool').addEventListener('click', ()=> setTool(Tool.STAMP));
document.getElementById('eraserTool').addEventListener('click', ()=> setTool(Tool.ERASER));
document.getElementById('panTool').addEventListener('click', ()=> setTool(Tool.PAN));

function setTool(t){
  activeTool = t;
  document.querySelectorAll('.tool').forEach(b=>b.classList.remove('active'));
  const map = {pan:'panTool',pen:'penTool',rect:'rectTool',ellipse:'ellipseTool',hl:'hlTool',measure:'measureTool',text:'textTool',arrowtext:'arrowTextTool',stamp:'stampTool',eraser:'eraserTool'};
  const id = map[t.toLowerCase()] || map[t];
  if(id && document.getElementById(id)) document.getElementById(id).classList.add('active');
  setStatus('Tool: '+t);
}
setTool(Tool.PAN);

// paging & zoom
document.getElementById('prevPage').addEventListener('click', ()=> gotoPage(Math.max(1,currentPage-1)));
document.getElementById('nextPage').addEventListener('click', ()=> gotoPage(Math.min(pages.length,currentPage+1)));
els.zoomRange.addEventListener('input', ()=>{ scale = parseInt(els.zoomRange.value)/100; layoutPages(); });

document.getElementById('fitWidth').addEventListener('click', ()=> fit('width'));
document.getElementById('fitPage').addEventListener('click', ()=> fit('page'));

function clamp(v, a, b){ return Math.min(b, Math.max(a, v)); }

function fit(mode){
  if(!pages.length) return;
  const container = document.querySelector('.viewer-area');
  const p = pages[currentPage-1];
  const cs = container.clientWidth - 40; const ch = container.clientHeight - 100;
  if(mode==='width') scale = clamp(cs / p.viewport.width, 0.1, 4);
  else scale = clamp(Math.min(cs / p.viewport.width, ch / p.viewport.height), 0.1, 4);
  els.zoomRange.value = Math.round(scale*100);
  layoutPages();
}

// upload handlers
['dragenter','dragover'].forEach(ev=> els.dropZone.addEventListener(ev, e=>{ e.preventDefault(); els.dropZone.style.borderColor='#0b84ff'; }));
['dragleave','drop'].forEach(ev=> els.dropZone.addEventListener(ev, e=>{ e.preventDefault(); els.dropZone.style.borderColor='rgba(255,255,255,0.15)'; }));
els.dropZone.addEventListener('drop', async e=>{ const f = e.dataTransfer.files && e.dataTransfer.files[0]; if(f) await handleFile(f); });
els.fileInput.addEventListener('change', async e=>{ const f = e.target.files[0]; if(f) await handleFile(f); });

async function handleFile(file){
  try{
    if(!file) return;
    if(file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')){ alert('Please provide a PDF file'); return; }
    setStatus('Reading file: '+file.name+' ('+Math.round(file.size/1024/1024)+' MB)');
    if(file.size > 200*1024*1024) if(!confirm('File is large (>200MB). Continue?')) return;
    const ab = await file.arrayBuffer();
    await loadPdf(ab, file.name);
  }catch(err){ console.error(err); alert('Failed to read file: '+err.message); setStatus('File read failed'); }
}

async function loadPdf(arrayBuffer, filename){
  try{
    setStatus('Loading PDF...');
    const loading = pdfjsLib.getDocument({data: arrayBuffer, nativeImageDecoderSupport: 'display'});
    pdfDoc = await loading.promise;
    document.getElementById('title').textContent = filename || 'Intrivis Markup';
    els.pages.innerHTML = ''; els.thumbs.innerHTML = ''; pages.length = 0;

    const inner = document.createElement('div'); inner.className = 'pages-inner';
    els.pages.appendChild(inner);

    for(let i=1;i<=pdfDoc.numPages;i++){
      const page = await pdfDoc.getPage(i);
      const viewport = page.getViewport({scale:1});
      const wrap = document.createElement('div'); wrap.className='page-wrap';
      const canvas = document.createElement('canvas'); canvas.className='pdf-canvas';
      // ensure backing store
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      canvas.style.width = viewport.width + 'px';
      canvas.style.height = viewport.height + 'px';
      const ctx = canvas.getContext('2d');
      await page.render({canvasContext: ctx, viewport}).promise;
      const svg = document.createElementNS('http://www.w3.org/2000/svg','svg'); svg.classList.add('overlay');
      svg.setAttribute('width', viewport.width); svg.setAttribute('height', viewport.height);
      svg.setAttribute('viewBox', `0 0 ${viewport.width} ${viewport.height}`);
      svg.style.width = viewport.width + 'px'; svg.style.height = viewport.height + 'px';
      // add defs for arrow marker
      const defs = document.createElementNS('http://www.w3.org/2000/svg','defs');
      defs.innerHTML = '<marker id="arrowhead" markerWidth="10" markerHeight="7" refX="0" refY="3.5" orient="auto"><path d="M0,0 L0,7 L10,3.5 z" fill="#000"/></marker>';
      svg.appendChild(defs);

      wrap.appendChild(canvas); wrap.appendChild(svg);
      inner.appendChild(wrap);
      const th = document.createElement('div'); th.className='thumb'; th.textContent = 'Page '+i; th.addEventListener('click', ()=> scrollToPage(i));
      els.thumbs.appendChild(th);
      pages.push({canvas, svg, viewport, wrap, pxPerUnit: null});
      attachToolHandlers(pages[i-1]);
    }
    layoutPages(); gotoPage(1); setStatus('Loaded '+pdfDoc.numPages+' pages');
  }catch(err){ console.error(err); alert('Could not open PDF: '+err.message); setStatus('Load failed'); }
}

function layoutPages(){ 
  for(const p of pages){ 
    const w = p.viewport.width * scale, h = p.viewport.height * scale; 
    p.wrap.style.width = (w) + 'px'; p.wrap.style.height = (h) + 'px'; 
    p.canvas.style.width = (w) + 'px'; p.canvas.style.height = (h) + 'px'; 
    p.svg.style.width = (w) + 'px'; p.svg.style.height = (h) + 'px'; 
  } 
}

function scrollToPage(n){ const p = pages[n-1]; if(!p) return; p.wrap.scrollIntoView({behavior:'smooth', block:'center'}); gotoPage(n); }
function gotoPage(n){ if(!pages.length) return; currentPage = n; els.pageIndicator.textContent = n+' / '+pages.length; Array.from(els.thumbs.children).forEach((t,idx)=> t.style.outline = (idx+1===n)?'2px solid var(--accent)':''); updateScaleIndicator(); }
function updateScaleIndicator(){ const p = pages[currentPage-1]; if(!p) { els.scaleIndicator.textContent='Scale: -'; return; } els.scaleIndicator.textContent = 'Scale: ' + (p.pxPerUnit? (p.pxPerUnit.toFixed(4)+' px/unit') : 'not set'); }

// coordinate mapping using getScreenCTM
function clientToSvgPoint(svg, ev){
  const pt = svg.createSVGPoint();
  pt.x = ev.clientX; pt.y = ev.clientY;
  const inv = svg.getScreenCTM().inverse();
  return pt.matrixTransform(inv);
}

// attach drawing handlers
function attachToolHandlers(page){
  const svg = page.svg;
  let drawing=false, start=null, current=null;

  svg.addEventListener('pointerdown', ev=>{
    if(activeTool === Tool.PAN) return;
    ev.preventDefault(); svg.setPointerCapture(ev.pointerId);
    const p = clientToSvgPoint(svg, ev); start = p; drawing = true;
    const stroke = els.propStrokeColor.value || DEFAULTS.strokeColor;
    const sw = parseFloat(els.propStrokeWidth.value || DEFAULTS.strokeWidth);
    const fillEnabled = els.propFillEnable.checked;
    const fillColor = els.propFillColor.value;
    const fillOpacity = parseFloat(els.propFillOpacity.value || DEFAULTS.fillOpacity);
    const textSize = parseFloat(els.propTextSize.value || DEFAULTS.textSize);

    if(activeTool === Tool.PEN){
      current = create('path',{d:`M ${p.x} ${p.y}`, fill:'none', stroke:stroke, 'stroke-width':sw, 'stroke-linecap':'round','stroke-linejoin':'round'});
      current.setAttribute('data-annot','pen'); svg.appendChild(current);
    } else if(activeTool === Tool.RECT || activeTool === Tool.HL){
      const fill = (fillEnabled? fillColor : 'none');
      const fillAttr = (fillEnabled? `rgba(0,0,0,0)` : 'none');
      current = create('rect',{x:p.x,y:p.y,width:1,height:1,stroke:stroke,'stroke-width':sw, fill:fill});
      if(fillEnabled) current.setAttribute('fill-opacity', fillOpacity);
      current.setAttribute('data-annot', activeTool==='hl'?'highlight':'rect');
      svg.appendChild(current);
    } else if(activeTool === Tool.ELLIPSE){
      current = create('ellipse',{cx:p.x,cy:p.y,rx:1,ry:1,stroke:stroke,'stroke-width':sw,fill:(els.propFillEnable.checked? els.propFillColor.value:'none')});
      if(els.propFillEnable.checked) current.setAttribute('fill-opacity', els.propFillOpacity.value);
      current.setAttribute('data-annot','ellipse'); svg.appendChild(current);
    } else if(activeTool === Tool.MEASURE){
      current = create('line',{x1:p.x,y1:p.y,x2:p.x,y2:p.y,stroke:els.propStrokeColor.value,'stroke-width':sw});
      current.setAttribute('data-annot','measure'); svg.appendChild(current);
    } else if(activeTool === Tool.TEXT){
      const txt = prompt('Enter text'); if(txt){
        const t = create('text',{x:p.x+4,y:p.y+4,fill:els.propStrokeColor.value,'font-size':els.propTextSize.value});
        t.textContent = txt; t.setAttribute('data-annot','text'); t.style.cursor='move';
        makeTextDraggable(svg, t, null);
        svg.appendChild(t);
      }
      drawing=false;
    } else if(activeTool === Tool.ARROWTEXT){
      const txt = prompt('Enter text for arrow'); if(txt){
        // create group: line (arrow) and text
        const g = document.createElementNS('http://www.w3.org/2000/svg','g');
        const textEl = create('text',{x:p.x+20,y:p.y-10,fill:els.propStrokeColor.value,'font-size':els.propTextSize.value});
        textEl.textContent = txt; textEl.setAttribute('data-annot','arrowtext');
        const line = create('line',{x1:textEl.getAttribute('x'),y1:textEl.getAttribute('y'),x2:p.x,y2:p.y,stroke:els.propStrokeColor.value,'stroke-width':sw});
        line.setAttribute('marker-end','url(#arrowhead)');
        g.appendChild(line); g.appendChild(textEl);
        svg.appendChild(g);
        makeTextDraggable(svg, textEl, {line: line, anchor: {x:p.x, y:p.y}});
      }
      drawing=false;
    } else if(activeTool === Tool.STAMP){
      // simple stamp centre
      const img = create('image',{x:p.x-60,y:p.y-20,width:120,height:40});
      img.setAttributeNS('http://www.w3.org/1999/xlink','href', '');
      img.setAttribute('data-annot','stamp'); svg.appendChild(img);
      drawing=false;
    } else if(activeTool === Tool.ERASER){
      const t = ev.target; if(t && t !== svg) t.remove();
      drawing=false;
    }
  });

  svg.addEventListener('pointermove', ev=>{
    if(!drawing || !current) return;
    const p = clientToSvgPoint(svg, ev);
    if(current.tagName === 'path'){
      current.setAttribute('d', current.getAttribute('d') + ` L ${p.x} ${p.y}`);
    } else if(current.tagName === 'rect'){
      const x = Math.min(start.x,p.x), y = Math.min(start.y,p.y);
      const w = Math.abs(p.x-start.x), h = Math.abs(p.y-start.y);
      current.setAttribute('x',x); current.setAttribute('y',y); current.setAttribute('width',w); current.setAttribute('height',h);
    } else if(current.tagName === 'ellipse'){
      const rx = Math.abs(p.x - start.x), ry = Math.abs(p.y - start.y);
      current.setAttribute('cx', start.x); current.setAttribute('cy', start.y); current.setAttribute('rx', rx); current.setAttribute('ry', ry);
    } else if(current.tagName === 'line'){
      current.setAttribute('x2', p.x); current.setAttribute('y2', p.y);
    }
  });

  svg.addEventListener('pointerup', ev=>{
    if(!drawing) return;
    drawing=false; try{ svg.releasePointerCapture(ev.pointerId); }catch(e){}
    if(current && current.getAttribute('data-annot') === 'measure'){
      const x1 = parseFloat(current.getAttribute('x1')), y1 = parseFloat(current.getAttribute('y1'));
      const x2 = parseFloat(current.getAttribute('x2')), y2 = parseFloat(current.getAttribute('y2'));
      const px = Math.hypot(x2-x1,y2-y1);
      const pObj = pageForSvg(svg);
      if(pObj && pObj.pxPerUnit){
        const value = px / pObj.pxPerUnit;
        const label = create('text',{class:'measure-label', x:(x1+x2)/2, y:(y1+y2)/2 - 6, fill:'#111','font-size':12});
        label.textContent = value.toFixed(2) + ' ' + (els.propUnits.value || DEFAULTS.units);
        svg.appendChild(label);
      } else {
        const label = create('text',{class:'measure-label', x:(x1+x2)/2, y:(y1+y2)/2 - 6, fill:'#111','font-size':12});
        label.textContent = px.toFixed(0) + ' px';
        svg.appendChild(label);
      }
    }
    current = null; start = null;
  });
}

// helper to create svg elements
function create(tag, attrs){
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for(const k in attrs){
    if(k === 'href') el.setAttributeNS('http://www.w3.org/1999/xlink','href', attrs[k]);
    else el.setAttribute(k, attrs[k]);
  }
  return el;
}

// find page object for a given svg
function pageForSvg(svg){
  return pages.find(p=>p.svg === svg);
}

// make text draggable; if attachment provided, line should update
function makeTextDraggable(svg, textEl, attach){
  let dragging=false, offset={x:0,y:0};
  textEl.style.cursor='move';
  textEl.addEventListener('pointerdown', ev=>{
    ev.stopPropagation();
    dragging = true; textEl.setPointerCapture(ev.pointerId);
    const pt = clientToSvgPoint(svg, ev);
    const tx = parseFloat(textEl.getAttribute('x')), ty = parseFloat(textEl.getAttribute('y'));
    offset.x = pt.x - tx; offset.y = pt.y - ty;
  });
  svg.addEventListener('pointermove', ev=>{
    if(!dragging) return;
    const pt = clientToSvgPoint(svg, ev);
    const nx = pt.x - offset.x, ny = pt.y - offset.y;
    textEl.setAttribute('x', nx); textEl.setAttribute('y', ny);
    if(attach && attach.line){
      attach.line.setAttribute('x1', nx);
      attach.line.setAttribute('y1', ny);
    }
  });
  textEl.addEventListener('pointerup', ev=>{ dragging=false; try{textEl.releasePointerCapture(ev.pointerId);}catch(e){} });
}

// Set scale workflow: pick 2 points then enter real world length
function startScaleSelection(pageNum){
  const p = pages[pageNum-1]; if(!p) return alert('Load a page first');
  setStatus('Click two points on the page to set scale');
  let first = null;
  const handler = (ev)=>{
    ev.preventDefault();
    const pt = clientToSvgPoint(p.svg, ev);
    if(!first){ first = pt; setStatus('Click second point...'); }
    else {
      p.svg.removeEventListener('click', handler);
      const distPx = Math.hypot(pt.x - first.x, pt.y - first.y);
      const real = prompt('Enter real-world distance between the selected points in ' + (els.propUnits.value || DEFAULTS.units));
      if(real === null) { setStatus('Scale cancelled'); return; }
      const realNum = parseFloat(real);
      if(!(realNum>0)) { alert('Invalid number'); setStatus('Scale failed'); return; }
      // px per unit
      p.pxPerUnit = distPx / realNum;
      setStatus('Scale set for page '+pageNum);
      updateScaleIndicator();
      alert('Scale set: '+p.pxPerUnit.toFixed(4)+' px per '+(els.propUnits.value||DEFAULTS.units));
    }
  };
  p.svg.addEventListener('click', handler);
}

// Export annotated PDF
async function exportAnnotatedPdf(){
  if(!pages.length){ alert('Load a PDF first'); return; }
  setStatus('Preparing export...');
  const { jsPDF } = window.jspdf;
  const first = pages[0];
  const ptW = first.canvas.width * 72 / 96;
  const ptH = first.canvas.height * 72 / 96;
  const doc = new jsPDF({unit:'pt', format:[ptW, ptH]});
  for(let i=0;i<pages.length;i++){
    const p = pages[i];
    const composed = await composeCanvasAndSvg(p.canvas, p.svg);
    const data = composed.toDataURL('image/png');
    if(i>0) doc.addPage([p.canvas.width * 72 / 96, p.canvas.height * 72 / 96]);
    doc.addImage(data, 'PNG', 0, 0, p.canvas.width * 72 / 96, p.canvas.height * 72 / 96);
  }
  const blob = doc.output('blob');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'intrivis-annotated.pdf'; a.click(); URL.revokeObjectURL(url);
  setStatus('Export complete');
}

async function composeCanvasAndSvg(canvas, svg){
  const w = canvas.width, h = canvas.height;
  const out = document.createElement('canvas'); out.width = w; out.height = h;
  const ctx = out.getContext('2d');
  ctx.drawImage(canvas, 0, 0);
  const clone = svg.cloneNode(true);
  // remove interactive attributes that cause errors
  clone.querySelectorAll('[pointer-events]').forEach(n=>n.removeAttribute('pointer-events'));
  if(!clone.getAttribute('xmlns')) clone.setAttribute('xmlns','http://www.w3.org/2000/svg');
  const xml = new XMLSerializer().serializeToString(clone);
  const img = await svgToImage(xml);
  ctx.drawImage(img, 0, 0, w, h);
  return out;
}
function svgToImage(xml){
  return new Promise((res, rej)=>{
    const src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml);
    const img = new Image();
    img.onload = ()=> res(img);
    img.onerror = (e)=> rej(e);
    img.src = src;
  });
}

// utilities
function updateScaleIndicator(){ const p = pages[currentPage-1]; if(!p) els.scaleIndicator.textContent = 'Scale: -'; else els.scaleIndicator.textContent = 'Scale: ' + (p.pxPerUnit? p.pxPerUnit.toFixed(4)+' px/unit':'not set'); }

// ctrl + wheel zoom centered at cursor
(function enableCtrlWheelZoom(){
  const container = document.querySelector('.viewer-area');
  container.addEventListener('wheel', function(e){
    if(!pages.length) return;
    if(!e.ctrlKey) return; // only when ctrl is pressed
    e.preventDefault();
    const delta = -e.deltaY;
    const factor = Math.exp(delta * 0.0015); // smooth exponential zoom
    const oldScale = scale;
    scale = clamp(scale * factor, 0.25, 4);
    els.zoomRange.value = Math.round(scale*100);

    // find the page under the cursor
    let targetIndex = pages.findIndex(p=>{
      const r = p.wrap.getBoundingClientRect();
      return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    });
    if(targetIndex < 0) targetIndex = currentPage - 1;
    const p = pages[targetIndex];
    const svg = p.svg;
    // map client point -> svg coordinate (before zoom)
    const beforeSvg = clientToSvgPoint(svg, e);

    layoutPages(); // apply new scale (this will change screen CTM)

    // compute where that same svg point is on screen now
    const afterPt = svg.createSVGPoint();
    afterPt.x = beforeSvg.x; afterPt.y = beforeSvg.y;
    const screenAfter = afterPt.matrixTransform(svg.getScreenCTM());

    // adjust scroll to keep the point under the cursor
    const containerRect = container.getBoundingClientRect();
    const dx = screenAfter.x - e.clientX;
    const dy = screenAfter.y - e.clientY;
    container.scrollLeft += dx;
    container.scrollTop += dy;

    gotoPage(targetIndex+1);
  }, {passive:false});
})();

// keyboard
document.addEventListener('keydown', e=>{ if(e.ctrlKey && e.key==='o'){ e.preventDefault(); document.getElementById('btnOpen').click(); } if(e.key==='Escape') setTool(Tool.PAN); });

// reset props
els.resetProps.addEventListener('click', ()=>{ Object.assign(DEFAULTS, {strokeWidth:2, strokeColor:'#ff0000', fillEnable:false, fillColor:'#ffff00', fillOpacity:0.35, textSize:14, units:'mm'}); applyPropsToUI(); setStatus('Properties reset'); });

// error reporting
window.addEventListener('error', e=> setStatus('Error: '+e.message));
