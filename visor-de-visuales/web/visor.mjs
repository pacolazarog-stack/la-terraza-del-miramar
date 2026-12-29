const add = (a,b) => a.map((v,i)=>v+b[i]);
const sub = (a,b) => a.map((v,i)=>v-b[i]);
const mul = (a,n) => a.map(v=>v*n);
const dot = (a,b) => a.reduce((s,v,i)=>s+v*b[i],0);
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const norm = a=>Math.hypot(...a);
const unit = a=>mul(a,1/norm(a));
function shape(h) {
  const a=h.base_izquierda;
  const u=sub(h.base_derecha,a), v=h.tercer_vertice?sub(h.tercer_vertice,a):[0,0,h.altura];
  if (!(norm(u)>0 && norm(v)>0) || Math.abs(dot(unit(u),unit(v)))>1e-6) throw Error('Hueco inválido: '+h.id);
  return {a,u,v,corners:[a,add(a,u),add(add(a,u),v),add(a,v)]};
}
function firstHit(eye,direction,length,faces){
  let nearest=Infinity;
  for (const [a,ab,ac] of faces) {
    const p=cross(direction,ac), det=dot(p,ab);
    if(Math.abs(det)<=1e-10) continue;
    const t=sub(eye,a), u=dot(p,t)/det, q=cross(t,ab), v=dot(direction,q)/det, d=dot(ac,q)/det;
    if(u>=-1e-10 && v>=-1e-10 && u+v<=1+1e-10 && d>1e-7 && d<=length+1e-7) nearest=Math.min(nearest,d);
  }
  return nearest;
}
export function sphericalSweep(eye,triangles,radius,step){
  if(!(radius>=.1&&radius<=500&&step>=2&&step<=45))throw Error('Indica un radio de 0,1 a 500 m y un paso angular de 2° a 45°.');
  const faces=triangles.map(([a,b,c])=>[a,sub(b,a),sub(c,a)]);
  const azimuths=Math.ceil(360/step), elevations=Math.ceil(180/step);
  if((azimuths*(elevations-1)+2)*Math.max(1,faces.length)>3500000)throw Error('Aumenta el paso angular para reducir el número de intersecciones.');
  const rays=[];
  for(let i=0;i<=elevations;i++){
    const elevation=-90+180*i/elevations, pitch=elevation*Math.PI/180;
    const samples=i===0||i===elevations?1:azimuths;
    for(let j=0;j<samples;j++){
      const azimuth=360*j/azimuths, yaw=azimuth*Math.PI/180;
      const direction=[Math.cos(yaw)*Math.cos(pitch),Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch)];
      const hit=firstHit(eye,direction,radius,faces), blocked=Number.isFinite(hit);
      const distance=blocked?Math.min(hit,radius):radius;
      rays.push({azimut_deg:azimuth,elevacion_deg:elevation,impacto:blocked,distancia_m:distance,extremo:add(eye,mul(direction,distance))});
    }
  }
  const plan=[];
  for(let j=0;j<azimuths;j++){
    const azimuth=360*j/azimuths,yaw=azimuth*Math.PI/180,direction=[Math.cos(yaw),Math.sin(yaw),0];
    const hit=firstHit(eye,direction,radius,faces), blocked=Number.isFinite(hit);
    plan.push({impacto:blocked,extremo:add(eye,mul(direction,blocked?Math.min(hit,radius):radius))});
  }
  return {rays,plan};
}
export function measure(model,index,eye,step) {
  if(!(step>=.001)) throw Error('Introduce un paso de al menos 0,001 m.');
  const faces=model.escenarios[index].triangulos_opacos.map(([a,b,c])=>[a,sub(b,a),sub(c,a)]);
  let budget=0;
  return model.huecos.map(h=>{
    const {a,u,v}=shape(h), nx=Math.ceil(norm(u)/step), nz=Math.ceil(norm(v)/step);
    budget+=nx*nz*Math.max(1,faces.length);
    if(budget>3000000) throw Error('El modelo requiere demasiadas pruebas para el navegador. Aumenta el paso o reduce la geometría.');
    const free=[], mask=[];
    for(let j=0;j<nz;j++){
      const row=[];
      for(let i=0;i<nx;i++){
        const point=add(add(a,mul(u,(i+.5)/nx)),mul(v,(j+.5)/nz));
        const ray=sub(point,eye), length=norm(ray);
        if(length<1e-7) throw Error('El ojo coincide con una muestra del hueco.');
        const visible=!Number.isFinite(firstHit(eye,mul(ray,1/length),length,faces));
        if(visible) free.push(point);
        row.push(visible?'1':'0');
      }
      mask.push(row.join(''));
    }
    const ratio=free.length/(nx*nz);
    return {hueco:h.id, area_visible_m2:ratio*norm(u)*norm(v), porcentaje_visible:ratio*100,
      mapa_visible_de_abajo_arriba:mask, free};
  });
}
export function parseCloud(text){
  const points=[];
  for(const [index,line] of text.split(/\r?\n/).entries()){
    const raw=line.trim();
    if(!raw||raw.startsWith('#'))continue;
    const columns=raw.split(/[;,\s]+/);
    if(/^x$/i.test(columns[0])&&/^y$/i.test(columns[1]))continue;
    if(columns.length!==3&&columns.length!==6)throw Error('Fila '+(index+1)+': usa X Y Z o X Y Z R G B.');
    const values=columns.map(Number);
    if(!values.every(Number.isFinite)||values.slice(3).some(c=>c<0||c>255))throw Error('Fila '+(index+1)+': coordenadas o colores inválidos.');
    points.push({p:values.slice(0,3),rgb:values.length===6?values.slice(3):[117,143,161]});
    if(points.length>200000)throw Error('Hasta 200.000 puntos por archivo. Exporta una zona o aplica un submuestreo.');
  }
  if(!points.length)throw Error('El archivo no contiene puntos.');
  return points;
}
export function planarize(points,tolerance,cell){
  if(!(tolerance>=.001 && cell>=.01))throw Error('Introduce una tolerancia mínima de 0,001 m y una celda mínima de 0,01 m.');
  const minimum=Math.max(12,Math.ceil(points.length*.004));
  let seed=6721, remaining=points.slice(), assigned=0, planeCount=0;
  const patches=[];
  const randomIndex=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n;};
  for(let plane=0;plane<18 && remaining.length>=minimum;plane++){
    const stride=Math.max(1,Math.ceil(remaining.length/14000));
    const sample=remaining.filter((_,i)=>i%stride===0);
    let best;
    for(let i=0;i<64;i++){
      const a=sample[randomIndex(sample.length)].p, b=sample[randomIndex(sample.length)].p,c=sample[randomIndex(sample.length)].p;
      const n=cross(sub(b,a),sub(c,a));
      if(norm(n)<1e-8)continue;
      const normal=unit(n);
      let count=0;
      for(const point of sample)if(Math.abs(dot(sub(point.p,a),normal))<=tolerance)count++;
      if(!best||count>best.count)best={a,normal,count};
    }
    if(!best)break;
    const {a,normal}=best, along=unit(cross(Math.abs(normal[2])<.9?[0,0,1]:[0,1,0],normal)), vertical=cross(normal,along);
    const inliers=[], remainder=[];
    for(const point of remaining)(Math.abs(dot(sub(point.p,a),normal))<=tolerance?inliers:remainder).push(point);
    if(inliers.length<minimum)break;
    const shift=inliers.reduce((n,point)=>n+dot(sub(point.p,a),normal),0)/inliers.length;
    const origin=add(a,mul(normal,shift));
    const tiles=new Map();
    for(const {p,rgb} of inliers){
      const offset=sub(p,origin);
      const ix=Math.floor(dot(offset,along)/cell), iy=Math.floor(dot(offset,vertical)/cell), key=ix+':'+iy;
      const tile=tiles.get(key)||{ix,iy,total:[0,0,0],count:0};
      tile.total=add(tile.total,rgb);tile.count++;tiles.set(key,tile);
    }
    const before=patches.length;
    for(const {ix,iy,total,count} of tiles.values()){
      if(count<2)continue;
      const at=(x,y)=>add(origin,add(mul(along,x*cell),mul(vertical,y*cell)));
      patches.push({vertices:[at(ix,iy),at(ix+1,iy),at(ix+1,iy+1),at(ix,iy+1)],rgb:total.map(v=>Math.round(v/count))});
      assigned+=count;
      if(patches.length>24000)throw Error('Demasiadas celdas para dibujar. Aumenta el tamaño de celda.');
    }
    if(patches.length>before)planeCount++;
    remaining=remainder;
  }
  return {patches,assigned,planeCount};
}
export function rigid(point,origin,angle,inverse=false){
  const c=Math.cos(angle),s=Math.sin(angle);
  const [x,y,z]=inverse?sub(point,origin):point;
  return inverse?[c*x+s*y,c*y-s*x,z]:add([c*x-s*y,s*x+c*y,z],origin);
}
export function geoFrame(directory,keys,width,height){
  const {ModelTransformation:m,ModelPixelScale:scale,ModelTiepoint:tie}=directory;
  const pixels=[[0,0],[width,0],[0,height],[width,height]];
  let world=null;
  if(m)world=pixels.map(([x,y])=>[m[0]*x+m[1]*y+m[3],m[4]*x+m[5]*y+m[7],0]);
  else if(scale&&tie){
    const [sx,sy]=scale,[i,j,,e,n]=tie;
    world=pixels.map(([x,y])=>[e+(x-i)*sx,n-(y-j)*sy,0]);
  }
  return {world,epsg:keys.ProjectedCSTypeGeoKey,
    metric:keys.GTModelTypeGeoKey===1&&(!keys.ProjLinearUnitsGeoKey||keys.ProjLinearUnitsGeoKey===9001)};
}
export function estimateRigidity(pairs){
  if(pairs.length<2)throw Error('Introduce al menos dos correspondencias separadas.');
  const mean=i=>[0,1].map(j=>pairs.reduce((sum,p)=>sum+p[i][j],0)/pairs.length);
  const source=mean(0), target=mean(1);
  let real=0, imaginary=0, spread=0;
  for(const [a,b] of pairs){
    const u=sub(a,source), v=sub(b,target);
    real+=dot(u,v);imaginary+=u[0]*v[1]-u[1]*v[0];spread+=dot(u,u);
  }
  if(spread<1e-10||Math.hypot(real,imaginary)<1e-10)throw Error('Los puntos no permiten calcular un giro estable.');
  const angle=Math.atan2(imaginary,real), c=Math.cos(angle), s=Math.sin(angle);
  const rotate=([x,y])=>[c*x-s*y,s*x+c*y];
  const offset=sub(target,rotate(source));
  const errors=pairs.map(([a,b])=>norm(sub(add(rotate(a),offset),b)));
  return {angle,offset,rms:Math.sqrt(errors.reduce((sum,e)=>sum+e*e,0)/errors.length),max:Math.max(...errors)};
}
export function parsePTS(text){
  const first=text.search(/\r?\n/);
  const header=first<0?'':text.slice(0,first).trim();
  const data=/^\d+$/.test(header)?text.slice(first+1):text;
  const lines=data.split(/\r?\n/).filter(line=>line.trim()&&!line.trimStart().startsWith('#'));
  if(!lines.length)throw Error('El PTS no contiene puntos.');
  const stride=Math.max(1,Math.ceil(lines.length/200000));
  const samples=[];
  for(let i=0;i<lines.length;i+=stride){
    const v=lines[i].trim().split(/\s+/).map(Number);
    if(![3,4,6,7].includes(v.length)||!v.every(Number.isFinite))throw Error('Fila PTS inválida: '+(i+1));
    const rgb=v.length>=6?v.slice(-3):[117,143,161];
    if(rgb.some(c=>c<0||c>255))throw Error('El color PTS debe estar entre 0 y 255.');
    samples.push({p:v.slice(0,3),rgb});
  }
  return samples;
}
export function rcpReferences(xml){
  const paths=xml.match(/[^<>"'\r\n=]+?\.rcs(?=\s|[<>"']|$)/gi)||[];
  const byName=new Map();
  for(const path of paths){
    const value=path.trim().replace(/&amp;/g,'&');
    const name=value.split(/[\\/]/).at(-1).trim();
    if(name&&!byName.has(name.toLowerCase()))byName.set(name.toLowerCase(),name);
  }
  return [...byName.values()];
}
if(typeof document!=='undefined') main();
function main(){
const $=id=>document.getElementById(id);
const canvas=document.querySelector('canvas'), ctx=canvas.getContext('2d');
const views=[...document.querySelectorAll('[data-view]')];
const loadButtons=['demo','open','orthoOpen','openCloud','openLower','openScans','cloudDemo','ptsPrev','ptsLoad','ptsNext','ptsOverview','rcpOpen','rcsOpen'];
let currentLoad=null;
function beginLoad(name){
  currentLoad=name;
  $('loadPanel').hidden=false;
  $('loadPanel').dataset.state='busy';
  $('loadBadge').textContent='CARGANDO';
  $('loadDismiss').disabled=true;
  loadButtons.forEach(id=>{$(id).disabled=true;});
  stageLoad('Preparando la lectura');
}
function stageLoad(stage,percent){
  if(currentLoad===null)return;
  $('loadMessage').textContent=currentLoad+' · '+stage;
  $('loadPercent').textContent=percent===undefined?'':percent+' %';
  const bar=$('loadProgress');bar.hidden=percent===undefined;
  bar.value=percent??0;
}
function finishLoad(stage,error=false){
  stageLoad(stage,error?undefined:100);
  $('loadPanel').dataset.state=error?'error':'done';
  $('loadBadge').textContent=error?'CARGA DETENIDA':'CARGA COMPLETA';
  $('loadProgress').hidden=error;
  $('loadDismiss').disabled=false;
  loadButtons.forEach(id=>{$(id).disabled=false;});
  currentLoad=null;
}
$('loadDismiss').onclick=()=>{$('loadPanel').hidden=true;};
function readWithProgress(file,method){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onprogress=e=>{
      if(e.lengthComputable && e.total)stageLoad('Leyendo archivo',Math.min(99,Math.floor(100*e.loaded/e.total)));
    };
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(reader.error||Error('No se pudo leer el archivo.'));
    reader.onabort=()=>reject(Error('Lectura cancelada.'));
    stageLoad('Leyendo archivo',0);
    if(method==='text')reader.readAsText(file);
    else reader.readAsArrayBuffer(file);
  });
}
async function readLargePTS(file,limit=200000){
  const chunkSize=2*1024*1024, points=[];
  let carry='', count=0, row=0, seed=18341, seenHeader=false;
  const decoder=new TextDecoder();
  function take(line){
    row++;
    const text=line.trim();
    if(!text||text.startsWith('#'))return;
    if(!seenHeader && /^\d+$/.test(text)){seenHeader=true;return;}
    seenHeader=true;
    count++;
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    const slot=count<=limit?count-1:Math.floor(seed/4294967296*count);
    if(slot>=limit)return;
    const values=text.split(/\s+/).map(Number);
    if(![3,4,6,7].includes(values.length)||!values.every(Number.isFinite))throw Error('Fila PTS inválida: '+row);
    const rgb=values.length>=6?values.slice(-3):[117,143,161];
    if(rgb.some(c=>c<0||c>255))throw Error('Color PTS fuera del intervalo 0–255 en la fila '+row);
    points[slot]={p:values.slice(0,3),rgb};
  }
  stageLoad('Leyendo por bloques y seleccionando puntos',0);
  for(let offset=0;offset<file.size;offset+=chunkSize){
    const end=Math.min(offset+chunkSize,file.size);
    const part=await file.slice(offset,end).arrayBuffer();
    const lines=(carry+decoder.decode(part,{stream:end<file.size})).split('\n');
    carry=lines.pop();
    if(carry.length>16384)throw Error('El archivo no contiene filas PTS de texto válidas.');
    for(const line of lines)take(line);
    stageLoad('Leyendo por bloques · '+count.toLocaleString('es')+' filas de puntos',Math.min(99,Math.floor(100*end/file.size)));
    await new Promise(resolve=>setTimeout(resolve,0));
  }
  if(carry)take(carry);
  if(!points.length)throw Error('El PTS no contiene puntos.');
  return {points,count};
}
const ptsBlockBytes=512*1024;
async function readPTSBlock(file,index){
  const start=index*ptsBlockBytes, end=Math.min(start+ptsBlockBytes,file.size);
  if(start>=file.size||index<0||!Number.isInteger(index))throw Error('Número de bloque fuera de rango.');
  const bytes=new Uint8Array(await file.slice(Math.max(0,start-1),Math.min(file.size,end+16385)).arrayBuffer());
  let begin=0;
  if(start>0){
    // If the block starts mid-line, the previous block owns that line.
    begin=bytes[0]===10?1:bytes.indexOf(10,1)+1;
    if(!begin)throw Error('No se encontró el inicio de una fila PTS.');
  }
  const boundary=end-Math.max(0,start-1);
  let stop=boundary;
  if(end<file.size && bytes[boundary-1]!==10){
    const lf=bytes.indexOf(10,boundary);
    if(lf<0&&end+16385<file.size)throw Error('Una fila PTS excede el tamaño admitido.');
    stop=lf<0?bytes.length:lf+1;
  }
  if(begin>=stop)return [];
  const text=new TextDecoder().decode(bytes.subarray(begin,stop));
  // The text reader recognizes an optional count header in the first block.
  return text.trim()?parsePTS(text):[];
}
function nextPaint(){return new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));}
const help=$('controlHelp');
const helpText={
  loadDismiss:'Cierra el estado de la última carga.',
  orthoOpen:'Carga un GeoTIFF métrico o una imagen de colocación manual.',
  pickOrigin:'Pulsa y elige sobre la ortofoto dónde situar el origen local.',
  fitOrtho:'Encuadra toda la ortofoto en planta.',
  fitCloud:'Ajusta por mínimos cuadrados el giro horizontal y el desplazamiento de la nube y muestra los errores.',
  applyCloud:'Coloca la nube con el sistema y los ajustes indicados.',

  cloudDemo:'Carga una nube sintética coloreada con un hueco para probar la simplificación.',
  openCloud:'Carga el recorte de planta 2 y terraza en XYZ o PTS.',
  openScans:'Selecciona varios archivos. Cada archivo se incorpora como una toma independiente.',
  openLower:'Carga el recorte del exterior y la planta baja de Avenida del Mar en XYZ o PTS.',
  reduceCloud:'Busca superficies coplanares y dibuja celdas del color medio donde hay muestras.',

  saveView:'Guarda esta posición, altura, dirección, escenario y encuadre para volver a abrirlos.',
  zoomIn:'Acerca el encuadre. En el modo cono, la rueda cambia su apertura óptica.',
  zoomOut:'Aleja el dibujo.',
  zoomReset:'Vuelve a encuadrar todo el modelo.',
  grid:'Muestra u oculta la retícula de planta y alzado.',
  mode2d:'Vuelve a la vista en planta.',
  mode3d:'Abre la vista axonométrica.',

  demo:'Carga la matriz de prueba de nueve puntos y calcula el escenario inicial.',
  open:'Abre un archivo JSON del visor con puntos de observación, huecos y obstáculos.',
  aim:'Orienta la mirada hacia el centro del hueco elegido.',
  run:'Calcula los rayos libres desde la posición actual y la superficie visible de cada hueco.',
  export:'Guarda las coordenadas del observador, el escenario y los resultados del cálculo en JSON.',
  mouseLook:'Activa o desactiva el giro libre. En Desde el ojo también puedes hacer clic en el dibujo o pulsar Esc para salir.',
  flipCube:'Gira el cubo hasta el lado contrario para alcanzar las orientaciones ocultas.',
  compassRing:'Arrastra el anillo para cambiar el rumbo sin variar la inclinación. El norte corresponde al eje +Y.',
  plan:'Muestra la planta. Pulsa un punto violeta para mirar desde él.',
  elev:'Muestra el alzado. Pulsa en el dibujo para fijar la cota Z del ojo.',
  axon:'Muestra la axonometría. Arrastra para girar en tres ejes y haz doble clic para volver a la orientación inicial.',
  eye:'Mira desde el observador. Un clic activa o desactiva el giro libre y el doble clic recupera la dirección inicial.'
};
function helpTarget(element){
  return element?.closest?.('button, #cubeGeometry [role=button], #compassRing');
}
function helpMessage(target){
  if(!target)return '';
  if(target.closest('#cubeGeometry')){
    const name=target.getAttribute('aria-label');
    return 'Pulsa para abrir esta vista · '+name+'. Arrastra para girar el cubo.';
  }
  return target.dataset.help || helpText[target.dataset.view || target.id] || '';
}
function hideHelp(){
  help.hidden=true;
  const described=document.querySelector('[aria-describedby="controlHelp"]');
  described?.removeAttribute('aria-describedby');
}
function showHelp(target,x,y,custom){
  const message=custom || helpMessage(target);
  if(!message){hideHelp();return;}
  if(help.textContent!==message)help.textContent=message;
  help.hidden=false;
  help.style.left=Math.max(8,Math.min(x+14,document.documentElement.clientWidth-help.offsetWidth-8))+'px';
  const below=y+17;
  help.style.top=Math.max(8,below+help.offsetHeight<=innerHeight-8?below:y-help.offsetHeight-12)+'px';
}
document.addEventListener('pointermove',event=>{
  if(event.target===canvas && view==='plan')return;
  if(event.pointerType!=='touch'&&!event.buttons)showHelp(helpTarget(event.target),event.clientX,event.clientY);
  else hideHelp();
});
document.addEventListener('pointerdown',hideHelp);
document.addEventListener('pointerout',event=>{
  if(helpTarget(event.target)!==helpTarget(event.relatedTarget))hideHelp();
});
document.addEventListener('focusin',event=>{
  const target=helpTarget(event.target);
  if(!target?.matches(':focus-visible') || !helpMessage(target))return;
  const rect=target.getBoundingClientRect();
  target.setAttribute('aria-describedby','controlHelp');
  showHelp(target,rect.left,rect.bottom);
});
document.addEventListener('focusout',hideHelp);
document.addEventListener('keydown',event=>{if(event.key==='Escape')hideHelp();});
const names={plan:'Planta',elev:'Alzado X–Z',axon:'Axonometría',eye:'Perspectiva desde el ojo'};
let face='front', cubeOrientation='';
let cloud=[], simplified=[], cloudBounds=[], cloudAlone=false;
let ortho=null, fitRaster=false, pickOrigin=false, cloudSource=null;
const cloudLayers={upper:null,lower:null}, cloudSettings={upper:null,lower:null};
let nextScan=1;
function loadedPoints(){
  return Object.values(cloudLayers).reduce((sum,layer)=>sum+(layer?.points.length||0),0);
}
function removeCloudScan(key){
  if(key===activeLayer)selectCloudLayer('upper');
  if(detailedLayer===cloudLayers[key])detailedLayer=null;
  delete cloudLayers[key];delete cloudSettings[key];
  $('cloudActive').querySelector('[value="'+key+'"]')?.remove();
  refreshCloudLayers();
}
const adjustmentIds=['cloudRef','cloudX','cloudY','cloudZ','cloudAngle','cloudTie','tieRef'];
let activeLayer='upper';
function selectCloudLayer(key){
  cloudSettings[activeLayer]=Object.fromEntries(adjustmentIds.map(id=>[id,$(id).value]));
  activeLayer=key;
  $('cloudActive').value=key;
  const settings=cloudSettings[key]||{cloudRef:'relative',cloudX:'0',cloudY:'0',cloudZ:'0',cloudAngle:'0',cloudTie:'',tieRef:'local'};
  for(const id of adjustmentIds)$(id).value=settings[id];
  cloudSource=cloudLayers[key];
  updatePTSDetail();
  $('fitCloudStatus').textContent='';
}

let zoom=1, showGrid=true, pan=[0,0], saved=[], storageKey='', selectedSaved=null;
let model, results, panorama, view='plan', az=-.7, elev=.55, unproject, drag, stationMarks=[], mouseLook=false, lastPointer;
for(const [i,name] of ['Baja','Primera','Segunda','Cubierta'].entries()) $('level').add(new Option(name,i));
const value=id=>$(id).valueAsNumber;
const floor=()=>$('level').value===''?0:value('base')+Number($('level').value)*value('rise');
const eye=()=>[value('x'),value('y'),value('z')+floor()];
const scene=()=>$('scene').selectedIndex;
const optics=()=>Math.min(150,Math.max(10,value('aperture')||90))*Math.PI/360;
function gaze(){
  const yaw=(value('yaw')||0)*Math.PI/180, pitch=(value('pitch')||0)*Math.PI/180;
  const forward=[Math.cos(yaw)*Math.cos(pitch),Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch)];
  const right=[Math.sin(yaw),-Math.cos(yaw),0];
  return {forward,right,up:cross(right,forward)};
}
function coneRays(rays){
  const origin=eye(), {forward}=gaze(), limit=Math.cos(optics());
  return rays.filter(ray=>dot(unit(sub(ray.extremo,origin)),forward)>=limit-1e-10);
}
function reportCone(){
  if(!panorama)return;
  const visible=coneRays(panorama.rays), impacts=visible.filter(ray=>ray.impacto).length;
  if(model.escenarios[scene()].solo_referencia){
    $('summary').textContent=visible.length.toLocaleString('es')+' direcciones dentro del cono. Referencia geométrica sin comprobación de obstáculos.';
    return;
  }
  $('summary').textContent=visible.length.toLocaleString('es')+' rayos dentro del cono · '+impacts.toLocaleString('es')+
    ' con impacto · apertura '+Math.round(optics()*360/Math.PI)+'°.';
}

const coordinateFormat=new Intl.NumberFormat('es',{maximumFractionDigits:4});
function nearestStation(x,y){
  let nearest=null,distance=14;
  for(const mark of stationMarks){
    const d=Math.hypot(x-mark.x,y-mark.y);
    if(d<distance){nearest=mark;distance=d;}
  }
  return nearest;
}
function nearConeEdge(x,y){
  let nearest=null,distance=11;
  for(const [index,[a,b]] of coneEdges.entries()){
    const dx=b[0]-a[0],dy=b[1]-a[1], length=dx*dx+dy*dy;
    if(length<1)continue;
    const t=((x-a[0])*dx+(y-a[1])*dy)/length;
    if(t<.16||t>1.08)continue;
    const d=Math.hypot(x-a[0]-Math.min(t,1)*dx,y-a[1]-Math.min(t,1)*dy);
    if(d<distance){nearest=index;distance=d;}
  }
  return nearest;
}
function adjustCone(x,y){
  if(!unproject)return;
  const [xWorld,yProjected]=unproject(x,y), p=eye();
  const yWorld=face==='bottom'?-yProjected:yProjected;
  const dx=xWorld-p[0],dy=yWorld-p[1];
  if(Math.hypot(dx,dy)<1e-6)return;
  const {forward}=gaze();
  const cosine=(forward[0]*dx+forward[1]*dy)/Math.hypot(dx,dy);
  const angle=2*Math.acos(Math.max(-1,Math.min(1,cosine)))*180/Math.PI;
  $('aperture').value=Math.min(150,Math.max(10,angle)).toFixed(1);
  reportCone();draw();
}
function nearAim(x,y){
  return aimHandle && Math.hypot(x-aimHandle[0],y-aimHandle[1])<=13;
}
function handleLength(){
  const aperture=optics()*360/Math.PI;
  return value('radius')*(.63+(90-aperture)*.004);
}
function adjustDirection(x,y){
  if(!unproject)return;
  const [horizontal,vertical]=unproject(x,y), p=eye();
  let length;
  if(view==='plan'){
    const dx=horizontal-p[0],dy=(face==='bottom'?-vertical:vertical)-p[1];
    length=Math.hypot(dx,dy);
    if(length>1e-6)$('yaw').value=((Math.atan2(dy,dx)*180/Math.PI+360)%360).toFixed(2);
  }else if(view==='elev'){
    const axis=face==='right'||face==='left'?1:0;
    const sign=face==='back'||face==='left'?-1:1;
    const yaw=(value('yaw')||0)*Math.PI/180;
    const projection=axis===0?Math.cos(yaw):Math.sin(yaw);
    const dz=vertical-p[2];
    const along=Math.abs(projection)<.015?0:(horizontal*sign-p[axis])/projection;
    length=Math.hypot(along,dz);
    if(length>1e-6)$('pitch').value=(Math.atan2(dz,along)*180/Math.PI).toFixed(2);
  }
  if(Number.isFinite(length)){
    const aperture=90+(.63-length/value('radius'))/.004;
    $('aperture').value=Math.min(150,Math.max(10,aperture)).toFixed(1);
  }
  reportCone();draw();
}
function stationName(point,index){return point.id || 'Punto '+(index+1);}

let hoverPoint=null, coneEdges=[], hoveredEdge=null, coneDrag=false, eyeMark=null, observerDrag=null, frameBounds=null, aimHandle=null, directionDrag=false;
function changes(){
  hoverPoint=null;hoveredEdge=null;hideHelp();
  results=null; panorama=null; $('export').disabled=true; $('summary').textContent='';
  $('zlabel').textContent=$('level').value===''?'Cota Z (m)':'Altura sobre la planta (m)';
  draw();
}
function load(data,name){
  const point=p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite);
  if(!Array.isArray(data.huecos) || (!data.huecos.length && !data.observadores?.length) || !data.escenarios?.length ||
      !data.huecos.every(h=>point(h.base_izquierda)&&point(h.base_derecha)&&
        (h.tercer_vertice?point(h.tercer_vertice):Number.isFinite(h.altura)&&h.altura>0)) ||
      !data.escenarios.every(s=>Array.isArray(s.triangulos_opacos)&&s.triangulos_opacos.every(t=>t.length===3&&t.every(point)))) throw Error('El modelo debe contener huecos y escenarios con coordenadas XYZ válidas.');
  data.huecos.forEach(shape);
  if(data.observadores && (!Array.isArray(data.observadores) || !data.observadores.every(o=>o && point(o.ojo)))) {
    throw Error('Cada punto de la matriz debe tener un campo ojo con tres coordenadas numéricas.');
  }
  model=data; cloudAlone=false; zoom=1; pan=[0,0]; loadSaved(data,name); $('model').textContent=name; $('modelBadge').textContent=name;
  for(const [id,items] of [['scene',data.escenarios],['target',data.huecos]]){
    $(id).replaceChildren(...items.map((item,i)=>new Option(item.id,i)));
  }
  $('level').value='';
  const candidate=data.observadores?.[0]?.ojo;
  const p=point(candidate)?candidate:[0,0,1.65];
  ['x','y','z'].forEach((id,i)=>{$(id).value=p[i];});
  $('station').replaceChildren(new Option('Posición libre',''),
    ...(data.observadores || []).map((o,i)=>new Option(o.id || 'Punto '+(i+1),i)));
  if(data.observadores?.length) $('station').value='0';
  aim();
  changes(); run();
}
function aim(){
  if(!model?.huecos.length || !eye().every(Number.isFinite)) return;
  const {a,u,v}=shape(model.huecos[$('target').selectedIndex]);
  const [dx,dy,dz]=sub(add(a,mul(add(u,v),.5)),eye());
  if(Math.hypot(dx,dy,dz)<1e-8) return;
  $('yaw').value=(Math.atan2(dy,dx)*180/Math.PI).toFixed(2);
  $('pitch').value=(Math.atan2(dz,Math.hypot(dx,dy))*180/Math.PI).toFixed(2);
  eyeStart=[value('yaw'),value('pitch')];
  reportCone();draw();
}
function selectStation(index){
  if(index==='') return;
  const p=model.observadores[Number(index)].ojo;
  $('station').value=index;
  selectedSaved=null;renderSaved();
  $('level').value='';
  ['x','y','z'].forEach((id,i)=>{$(id).value=p[i];});
  view='eye';
  aim();
  changes();
  run();
}
function run(){
  try{
    if(!model || !eye().every(Number.isFinite)) throw Error('Carga un modelo e indica la posición XYZ del ojo.');
    if($('beam').value==='sphere'){
      panorama=sphericalSweep(eye(),model.escenarios[scene()].triangulos_opacos,value('radius'),value('angleStep'));
      results=null;
      reportCone();
    }else{
      if(!model.huecos.length)throw Error('Carga un modelo de huecos para el haz dirigido.');
      panorama=null;
      results=measure(model,scene(),eye(),value('step'));
      const format=new Intl.NumberFormat('es',{maximumFractionDigits:2});
      $('summary').replaceChildren(...results.map(m=>{
        const line=document.createElement('p');line.textContent=m.hueco+' · '+format.format(m.porcentaje_visible)+' % · '+format.format(m.area_visible_m2)+' m²'; return line;
      }));
    }
    $('export').disabled=false;draw();
  } catch(e){$('summary').textContent=e.message;}
}
let orbitBasis=null, orbitStart=null, eyeStart=null, cubeClickTimer=null;
function rememberOrbit(){
  if(!orbitStart)orbitStart={az,elev,basis:orbitBasis,label:cubeOrientation};
}
function resetOrbit(){
  if(orbitStart){
    ({az,elev,basis:orbitBasis,label:cubeOrientation}=orbitStart);
    orbitStart=null;
  }else{
    orbitBasis=null;az=-.7;elev=.55;cubeOrientation='';
  }
  view='axon';draw();
}
function axesOfOrbit(){
  if(orbitBasis)return orbitBasis;
  const right=[Math.cos(az),Math.sin(az),0];
  const up=[-Math.sin(az)*Math.sin(elev),Math.cos(az)*Math.sin(elev),Math.cos(elev)];
  return [right,up,cross(right,up)];
}
function rotateVector(v, axis, angle){
  return add(add(mul(v,Math.cos(angle)),mul(cross(axis,v),Math.sin(angle))),
    mul(axis,dot(axis,v)*(1-Math.cos(angle))));
}
function spherePoint([x,y],rect){
  const radius=Math.min(rect.width,rect.height)*.48;
  const u=(x-rect.left-rect.width/2)/radius;
  const v=(rect.top+rect.height/2-y)/radius;
  const distance=u*u+v*v;
  return unit([u,v,distance<=.5?Math.sqrt(1-distance):.5/Math.sqrt(distance)]);
}
function sphericalDrag(previous,current,rect){
  rememberOrbit();
  const a=spherePoint(previous,rect), b=spherePoint(current,rect), axis=cross(a,b), length=norm(axis);
  if(length<1e-10)return;
  const axisUnit=mul(axis,1/length);
  const angle=-Math.atan2(length,dot(a,b));
  const basis=axesOfOrbit();
  const toWorld=v=>basis.reduce((sum,direction,i)=>add(sum,mul(direction,v[i])),[0,0,0]);
  orbitBasis=[[1,0,0],[0,1,0],[0,0,1]].map(v=>toWorld(rotateVector(v,axisUnit,angle)));
}
function draw(){
  const {width:w,height:h}=canvas.getBoundingClientRect(), dpr=devicePixelRatio;
  canvas.width=w*dpr; canvas.height=h*dpr; ctx.scale(dpr,dpr);
  views.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.view===view)));
  $('orientationName').textContent=view==='plan'?(face==='bottom'?'Vista inferior':'Vista superior'):
    view==='elev'?({front:'Alzado frontal',back:'Alzado posterior',right:'Alzado derecho',left:'Alzado izquierdo'}[face]||'Alzado frontal'):(view==='axon'&&cubeOrientation?cubeOrientation:names[view]);
  $('mouseLook').setAttribute('aria-pressed',String(mouseLook));
  renderCube();
  unproject=null;stationMarks=[];coneEdges=[];eyeMark=null;aimHandle=null;
  if(!model||!eye().every(Number.isFinite))return;
  const cloudMode=$('cloudMode').value;
  const p=eye(), panoramic=$('beam').value==='sphere', currentScene=model.escenarios[scene()], tri=currentScene.triangulos_opacos, holes=model.huecos.map(shape);
  let project, depth, camera;
  if(view==='eye'){
    const {forward:f,right:r,up}=gaze();
    const focal=w*zoom/(2*(panoramic?Math.tan(optics()):1));
    camera=q=>[dot(sub(q,p),r),dot(sub(q,p),up),dot(sub(q,p),f)];
    depth=q=>camera(q)[2];
    project=q=>{const [x,y,z]=camera(q);return z>=.009999?[w/2+focal*x/z,h/2-focal*y/z]:null;};
  }else{
    const [r,up,sight]=axesOfOrbit();
    const horizontal=face==='right'||face==='left'?1:0;
    const sign=face==='back'||face==='left'?-1:1;
    const axes=view==='plan'?q=>[q[0],face==='bottom'?-q[1]:q[1]]:
      view==='elev'?q=>[sign*q[horizontal],q[2]]:q=>[dot(q,r),dot(q,up)];
    depth=q=>dot(q,sight);
    const bounds=[Infinity,Infinity,-Infinity,-Infinity];
    const raster=view==='plan'&&ortho?orthoCorners():[];
    for(const q of [p,...(fitRaster?raster:[]),...(panorama?panorama.plan.map(r=>r.extremo):[]),...(panorama&&view!=='plan'?[[p[0],p[1],p[2]+value('radius')],[p[0],p[1],p[2]-value('radius')]]:[]),...(cloudMode==='off'?[]:cloudBounds),...(view==='plan'?(model.observadores||[]).map(o=>o.ojo):[]),...holes.flatMap(o=>o.corners),...tri.flat()]){
      const [x,y]=axes(q);
      bounds[0]=Math.min(bounds[0],x);bounds[1]=Math.min(bounds[1],y);
      bounds[2]=Math.max(bounds[2],x);bounds[3]=Math.max(bounds[3],y);
    }
    frameBounds=observerDrag?.bounds||bounds;
    const [x0,y0,x1,y1]=frameBounds, scale=zoom*Math.min((w-70)/Math.max(x1-x0,1),(h-65)/Math.max(y1-y0,1));
    const ox=w/2-scale*(x0+x1)/2+pan[0], oy=h/2+scale*(y0+y1)/2+pan[1];
    project=q=>{const [x,y]=axes(q);return [ox+x*scale,oy-y*scale];};
    unproject=(x,y)=>[(x-ox)/scale,(oy-y)/scale];
    if(raster.length){
      const [a,b,c]=raster.map(project),{width,height}=ortho.bitmap;
      ctx.save();ctx.globalAlpha=value('orthoOpacity');
      ctx.transform((b[0]-a[0])/width,(b[1]-a[1])/width,(c[0]-a[0])/height,(c[1]-a[1])/height,a[0],a[1]);
      ctx.drawImage(ortho.bitmap,0,0);ctx.restore();
    }
    if(view!=='axon'&&showGrid){
      ctx.strokeStyle='#dae2eb';ctx.fillStyle='#496478';ctx.font='12px system-ui';
      const inc=10**Math.ceil(Math.log10(30/scale));
      for(let x=Math.ceil(-ox/scale/inc)*inc;x<=(w-ox)/scale;x+=inc){
        const px=ox+x*scale;ctx.beginPath();ctx.moveTo(px,0);ctx.lineTo(px,h);ctx.stroke();ctx.fillText(Number(x.toPrecision(5)),px+3,h-7);
      }
      for(let y=Math.ceil((oy-h)/scale/inc)*inc;y<=oy/scale;y+=inc){
        const py=oy-y*scale;ctx.beginPath();ctx.moveTo(0,py);ctx.lineTo(w,py);ctx.stroke();ctx.fillText(Number(y.toPrecision(5)),5,py-3);
      }
    }
  }
  if(view==='plan'&&ortho){
    const [x,y]=project([0,0,0]);ctx.save();ctx.strokeStyle='#102f5a';ctx.fillStyle='#102f5a';ctx.lineWidth=2;
    ctx.beginPath();ctx.moveTo(x-9,y);ctx.lineTo(x+9,y);ctx.moveTo(x,y-9);ctx.lineTo(x,y+9);ctx.stroke();
    ctx.font='12px system-ui';ctx.fillText('Origen 0,0',x+11,y-8);ctx.restore();
  }
  function line(points,color,fill,dash=[]){
    if(camera) {
      const clipped=[];
      for(let i=0;i<points.length;i++){
        const a=points[(i+points.length-1)%points.length], b=points[i], za=depth(a), zb=depth(b);
        if((za>=.01)!==(zb>=.01))clipped.push(add(a,mul(sub(b,a),(.01-za)/(zb-za))));
        if(zb>=.01)clipped.push(b);
      }
      points=clipped;
    }
    const xy=points.map(project).filter(Boolean); if(xy.length<2)return;
    ctx.beginPath();ctx.moveTo(...xy[0]);for(const q of xy.slice(1))ctx.lineTo(...q);
    if(fill){ctx.closePath();ctx.fillStyle=fill;ctx.fill();}
    ctx.strokeStyle=color;ctx.setLineDash(dash);ctx.stroke();ctx.setLineDash([]);
  }
  const average=t=>t.reduce((s,q)=>s+depth(q),0)/3;
  const ordered=view==='axon'?[...tri].sort((a,b)=>average(a)-average(b)):[...tri].sort((a,b)=>average(b)-average(a));
  if(cloudMode==='planes'){
    const order=simplified.map(patch=>({patch,d:patch.vertices.reduce((sum,p)=>sum+depth(p),0)/4}));
    if(view==='axon'||view==='eye')order.sort((a,b)=>(view==='axon'?1:-1)*(a.d-b.d));
    for(const {patch} of order){
      const color='rgb('+patch.rgb.join(',')+')';
      line(patch.vertices,color,color);
    }
  }
  if(cloudMode==='points'){
    const density=$('cloudDensity').value==='all'?cloud.length:Number($('cloudDensity').value);
    const stride=Math.max(1,Math.ceil(cloud.length/Math.max(1,density)));
    for(let i=0;i<cloud.length;i+=stride){
      const {p,rgb}=cloud[i], xy=project(p);
      if(!xy)continue;
      ctx.fillStyle='rgb('+rgb.join(',')+')';ctx.fillRect(xy[0],xy[1],1.6,1.6);
    }
  }
  for(const t of ordered)line([...t,t[0]],'#8da4b4','#b4c3ceaa');
  for(const [i,{corners}] of holes.entries()){
    if(!panoramic&&view==='plan'){
      const ends=corners.map(v=>project(v));
      const [x,y]=project(p);
      const gradient=ctx.createRadialGradient(x,y,0,x,y,Math.max(1,...ends.map(v=>Math.hypot(v[0]-x,v[1]-y))));
      gradient.addColorStop(0,'#e28a373b');gradient.addColorStop(1,'#e28a370b');
      line([p,corners[0],corners[1]],'transparent',gradient);
    }
    if(!camera&&!panoramic)for(const q of corners)line([p,q],'#cb783e',null,[5,4]);
    const free=results?.[i].free??[], stride=Math.max(1,Math.ceil(free.length/100));
    for(let j=0;j<free.length;j+=stride){
      if(!camera)line([p,free[j]],'#0b876641');
      const xy=project(free[j]); if(xy){ctx.fillStyle='#008767';ctx.fillRect(xy[0]-1.5,xy[1]-1.5,3,3);}
    }
    if(!camera){
      ctx.lineWidth=view==='plan'?3:1.5;
      line([...corners,corners[0]],'#2277d8');
      ctx.lineWidth=1;
      if(view==='plan'){
        const [px,py]=project(mul(add(corners[0],corners[1]),.5));
        const name=model.huecos[i].id;
        ctx.font='12px system-ui';
        const textWidth=ctx.measureText(name).width;
        ctx.fillStyle='#e6f0fc';ctx.fillRect(px+8,py-11,textWidth+12,21);
        ctx.fillStyle='#25578e';ctx.fillText(name,px+14,py+4);
      }
    }
  }
  if((panorama||observerDrag&&panoramic) && !camera){
    const target=panorama?(view==='plan'?panorama.plan:panorama.rays):[];
    const fan=coneRays(target);
    const stride=view==='plan'?1:Math.max(1,Math.ceil(fan.length/700));
    for(let i=0;i<fan.length;i+=stride){
      const ray=fan[i];
      line([p,ray.extremo],currentScene.solo_referencia?'#3265aa65':ray.impacto?'#cc713797':'#14886655');
      if(ray.impacto){
        const q=project(ray.extremo);
        if(q){ctx.fillStyle='#bd6134';ctx.fillRect(q[0]-1,q[1]-1,2,2);}
      }
    }
    const {forward,right,up}=gaze(), radius=value('radius'), angle=optics();
    if(view==='plan'){
      const horizontal=Math.hypot(forward[0],forward[1]);
      if(horizontal>=Math.cos(angle)){
        const yaw=Math.atan2(forward[1],forward[0]), spread=Math.acos(Math.min(1,Math.cos(angle)/horizontal));
        const arc=Array.from({length:37},(_,i)=>{
          const a=yaw-spread+2*spread*i/36;
          return add(p,[radius*Math.cos(a),radius*Math.sin(a),0]);
        });
        line([p,...arc,p],'#ae662d','#dd811213',[5,4]);
        coneEdges=[arc[0],arc.at(-1)].map(q=>[project(p),project(q)]);
        for(const [i,[start,end]] of coneEdges.entries()){
          const handle=[start[0]+(end[0]-start[0])*.72,start[1]+(end[1]-start[1])*.72];
          if(hoveredEdge===i||coneDrag){
            ctx.beginPath();ctx.moveTo(...start);ctx.lineTo(...end);
            ctx.strokeStyle='#c45d17';ctx.lineWidth=2;ctx.stroke();ctx.lineWidth=1;
          }
          ctx.beginPath();ctx.arc(...handle,hoveredEdge===i?6:4,0,Math.PI*2);
          ctx.fillStyle='#fff';ctx.fill();ctx.strokeStyle='#c45d17';ctx.stroke();
        }

      }
    }else{
      const rim=Array.from({length:49},(_,i)=>{
        const t=2*Math.PI*i/48, side=add(mul(right,Math.cos(t)),mul(up,Math.sin(t)));
        return add(p,mul(add(mul(forward,Math.cos(angle)),mul(side,Math.sin(angle))),radius));
      });
      line(rim,'#ae662d',null,[5,4]);
      for(const i of [0,12,24,36])line([p,rim[i]],'#ae662d',null,[5,4]);
    }
  }
  if((panorama||observerDrag&&panoramic) && (view==='plan'||view==='elev')){
    const {forward}=gaze();
    const length=handleLength();
    const flat=Math.hypot(forward[0],forward[1]);
    const direction=view==='plan'?(flat>1e-7?[forward[0]/flat,forward[1]/flat,0]:null):forward;
    if(direction){
      const target=add(p,mul(direction,length));
      const origin=project(p), tip=project(target);
      if(Math.hypot(tip[0]-origin[0],tip[1]-origin[1])>20){
        line([p,target],'#1b67c1',null,[7,4]);
        aimHandle=tip;
        ctx.beginPath();ctx.arc(...tip,7,0,Math.PI*2);ctx.fillStyle='#1b67c1';ctx.fill();
        ctx.beginPath();ctx.arc(...tip,3,0,Math.PI*2);ctx.fillStyle='#fff';ctx.fill();
      }
    }
  }
  if(view==='plan'){
    const selected=$('station').value;
    for(const [index,point] of (model.observadores||[]).entries()){
      const [x,y]=project(point.ojo), snap=hoverPoint===index;
      stationMarks.push({x,y,index});
      if(snap){
        ctx.beginPath();ctx.arc(x,y,11,0,2*Math.PI);
        ctx.strokeStyle='#7233a0';ctx.lineWidth=2;ctx.stroke();ctx.lineWidth=1;
      }
      const dense=model.observadores.length>200;
      if(!dense||snap){ctx.beginPath();ctx.arc(x,y,9,0,2*Math.PI);ctx.fillStyle='#ad54c82f';ctx.fill();}
      ctx.beginPath();ctx.arc(x,y,snap?6:dense?2.3:5,0,2*Math.PI);
      ctx.fillStyle=String(index)===selected||snap?'#7233a0':'#a276c5';ctx.fill();
      ctx.strokeStyle='#fff';ctx.stroke();
    }
  }
  if(!camera){const q=project(p);if(view==='plan')eyeMark=q;ctx.beginPath();ctx.arc(...q,5,0,2*Math.PI);ctx.fillStyle='#d97129';ctx.fill();}
  $('message').textContent=names[view]+' · '+({plan:panorama?'Tirador azul: gira el cono. Acércalo para abrirlo o aléjalo para cerrarlo.':'Acerca el cursor a un punto para ver sus coordenadas. Pulsa para observar desde allí.',elev:'Arrastra el tirador azul para inclinar el cono. Pulsa fuera del tirador para fijar la cota Z.',axon:'Arrastra para girar en tres ejes. Doble clic para volver a la orientación inicial.',eye:mouseLook?'Mueve el ratón sobre el visor. Haz clic de nuevo o pulsa Esc para salir.':'Arrastra para girar o activa Orientar con el ratón.'}[view]);
}
views.forEach(b=>b.onclick=()=>{hoverPoint=null;hideHelp();view=b.dataset.view;face=view==='plan'?'top':'front';cubeOrientation='';mouseLook=false;lastPointer=null;draw();});
const cubeSvg=$('navigationCube');
const NS='http://www.w3.org/2000/svg';
const cubeFaces=[
  {name:'Superior',key:'top',axis:2,sign:1,normal:[0,0,1]},
  {name:'Inferior',key:'bottom',axis:2,sign:-1,normal:[0,0,-1]},
  {name:'Frente',key:'front',axis:0,sign:1,normal:[1,0,0]},
  {name:'Dorso',key:'back',axis:0,sign:-1,normal:[-1,0,0]},
  {name:'Derecha',key:'right',axis:1,sign:-1,normal:[0,-1,0]},
  {name:'Izquierda',key:'left',axis:1,sign:1,normal:[0,1,0]},
];
const cubeCorners=[-1,1].flatMap(x=>[-1,1].flatMap(y=>[-1,1].map(z=>[x,y,z])));
let cubeDrag;
function svgNode(kind,attrs){
  const node=document.createElementNS(NS,kind);
  for(const [key,value] of Object.entries(attrs)) node.setAttribute(key,value);
  return node;
}
function cubeDirectionLabel([x,y,z]){
  return [z>0?'superior':z<0?'inferior':'',x>0?'frontal':'posterior',y<0?'derecho':'izquierdo'].filter(Boolean).join(' ');
}
function selectCube(item){
  orbitBasis=null;orbitStart=null;
  if(item.key){
    face=item.key;
    view=item.axis===2?'plan':'elev';
    cubeOrientation='';
    // La imagen del cubo conserva una inclinación para que las otras caras sigan accesibles.
    az=item.axis===2?-.7:Math.atan2(item.normal[0],-item.normal[1])+.35;
    elev=item.key==='bottom'?-.62:.48;
  }else{
    const [x,y,z]=item.direction;
    az=Math.atan2(x,-y);elev=Math.atan2(z,Math.hypot(x,y));
    view='axon';cubeOrientation=item.label;
  }
  mouseLook=false;lastPointer=null;drag=null;draw();
}
function renderCube(){
  const [right,up,sight]=axesOfOrbit();
  const position=q=>[82+26*dot(q,right),82-26*dot(q,up)];
  const compass=$('compassLabels');compass.replaceChildren();
  for(const [x,y,label] of [[0,1,'N'],[1,0,'E'],[0,-1,'S'],[-1,0,'O']]){
    const heading=norm(sight.slice(0,2))>1e-6?sight:right;
    const horizontalRight=unit([-heading[1],heading[0],0]);
    const angle=Math.atan2(dot([x,y,0],horizontalRight),-dot([x,y,0],heading));
    const mark=svgNode('text',{x:82+68*Math.sin(angle),y:85-68*Math.cos(angle),'text-anchor':'middle'});
    mark.textContent=label;compass.append(mark);
  }
  const geo=$('cubeGeometry');geo.replaceChildren();
  const visible=cubeFaces.filter(f=>dot(f.normal,sight)>1e-5);
  function put(shape,item,label){
    const group=svgNode('g',{role:'button',tabindex:'0','aria-label':label});
    const title=svgNode('title',{}); title.textContent=label;
    group.append(title,shape);geo.append(group);
    group.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();selectCube(item);}});
    group.addEventListener('click',()=>selectCube(item));
    group.cubeItem=item;
    return group;
  }
  for(const f of visible){
    const corners=cubeCorners.filter(q=>q[f.axis]===f.sign).map(position);
    const center=position(f.normal);
    corners.sort((a,b)=>Math.atan2(a[1]-center[1],a[0]-center[0])-Math.atan2(b[1]-center[1],b[0]-center[0]));
    const group=put(svgNode('polygon',{points:corners.map(q=>q.join(',')).join(' '),
      fill:['#bed7e5','#a8c9da','#d9eaf4'][f.axis]}),f,'Cara '+f.name.toLowerCase());
    const caption=svgNode('text',{x:center[0],y:center[1]+3,'text-anchor':'middle'});
    caption.textContent=f.name.toUpperCase();group.append(caption);
  }
  for(const [x,y,z] of cubeCorners){
    if(z<0 || !visible.some(f=>f.axis<2 && [x,y,z][f.axis]===f.sign)) continue;
    const a=position([x,y,-1]),b=position([x,y,1]);
    const q=t=>add(a,mul(sub(b,a),t));
    const from=q(.20),to=q(.80), direction=[x,y,0], label='Arista '+cubeDirectionLabel(direction);
    put(svgNode('line',{x1:from[0],y1:from[1],x2:to[0],y2:to[1],stroke:'#126d83','stroke-width':6}),{direction,label},label);
  }
  for(const direction of cubeCorners){
    if(!visible.some(f=>direction[f.axis]===f.sign)) continue;
    const [cx,cy]=position(direction), label='Vértice '+cubeDirectionLabel(direction);
    put(svgNode('circle',{cx,cy,r:4.7,fill:'#007c73',stroke:'white'}),{direction,label},label);
  }
}
cubeSvg.onpointerdown=e=>{
  if(e.button!==0)return;
  const item=e.target.closest('g[role=button]')?.cubeItem;
  cubeDrag={x:e.clientX,y:e.clientY,changed:false,item};
  cubeSvg.setPointerCapture(e.pointerId);
};
cubeSvg.onpointermove=e=>{
  if(!cubeDrag)return;
  const dx=e.clientX-cubeDrag.x,dy=e.clientY-cubeDrag.y;
  if(!cubeDrag.changed && Math.hypot(dx,dy)<4)return;
  const ring=!cubeDrag.item;
  const previous=[cubeDrag.x,cubeDrag.y];
  cubeDrag={...cubeDrag,x:e.clientX,y:e.clientY,changed:true};
  rememberOrbit();
  if(ring)orbitBasis=axesOfOrbit().map(v=>rotateVector(v,[0,0,1],dx*.016));
  else sphericalDrag(previous,[e.clientX,e.clientY],cubeSvg.getBoundingClientRect());
  view='axon';mouseLook=false;cubeOrientation='';draw();
};
cubeSvg.onpointerup=()=>{
  const item=cubeDrag?.changed?null:cubeDrag?.item;
  cubeDrag=null;
  if(item){
    clearTimeout(cubeClickTimer);
    cubeClickTimer=setTimeout(()=>{cubeClickTimer=null;selectCube(item);},240);
  }
};
cubeSvg.ondblclick=e=>{
  e.preventDefault();clearTimeout(cubeClickTimer);cubeClickTimer=null;resetOrbit();
};
cubeSvg.onpointercancel=()=>{cubeDrag=null;};
$('flipCube').onclick=()=>{
  rememberOrbit();
  const [right,up,sight]=axesOfOrbit();
  orbitBasis=[mul(right,-1),up,mul(sight,-1)];view='axon';mouseLook=false;cubeOrientation='';draw();
};
$('mouseLook').onclick=()=>{
  view='eye';mouseLook=!mouseLook;lastPointer=null;drag=null;draw();
};
document.addEventListener('keydown',e=>{
  if(e.key==='Escape' && mouseLook){mouseLook=false;lastPointer=null;draw();}
});
canvas.onpointerleave=()=>{
  lastPointer=null;
  if(coneDrag||observerDrag||directionDrag)return;
  if(view==='plan'){hoverPoint=null;hoveredEdge=null;canvas.style.cursor='';hideHelp();draw();}
};
for(const id of ['scene','level','z','base','rise','step','radius','angleStep']) $(id).oninput=changes;
for(const id of ['x','y']) $(id).oninput=()=>{$('station').value='';changes();};
for(const id of ['yaw','pitch','aperture']) $(id).oninput=()=>{reportCone();draw();};
$('station').onchange=()=>selectStation($('station').value);
$('target').onchange=aim;
$('aim').onclick=()=>{view='eye';aim();};
function loadSaved(data,name){
  // Identifies this model across visits, even when another upload shares its filename.
  const source=JSON.stringify(data);
  let hash=2166136261;
  for(let i=0;i<source.length;i++)hash=Math.imul(hash^source.charCodeAt(i),16777619);
  storageKey='miramar:views:'+name+':'+(hash>>>0).toString(16);
  try{
    const previous=JSON.parse(localStorage.getItem(storageKey)||'[]');
    saved=Array.isArray(previous)?previous:[];
  }catch{saved=[];}
  selectedSaved=null;renderSaved();
}
function persistSaved(){
  try{
    localStorage.setItem(storageKey,JSON.stringify(saved));
    return true;
  }catch{return false;}
}
function renderSaved(){
  $('savedCount').textContent=saved.length?'('+saved.length+')':'';
  $('savedEmpty').hidden=saved.length>0;
  $('savedViews').replaceChildren(...saved.map((item,i)=>{
    const row=document.createElement('li'), open=document.createElement('button'), remove=document.createElement('button');
    open.textContent=item.name;
    open.dataset.help='Recupera '+item.name+' con su punto, altura, dirección y escenario.';
    open.setAttribute('aria-current',String(i===selectedSaved));
    open.onclick=()=>loadView(i);
    remove.textContent='×';remove.setAttribute('aria-label','Quitar '+item.name);
    remove.dataset.help='Quita esta vista del grupo de vistas guardadas.';
    remove.onclick=()=>{
      saved.splice(i,1);
      if(selectedSaved===i)selectedSaved=null;
      else if(selectedSaved!==null && selectedSaved>i)selectedSaved--;
      persistSaved();renderSaved();
    };
    row.append(open,remove);return row;
  }));
}
function saveView(){
  if(!model || !eye().every(Number.isFinite)){
    $('saveStatus').textContent='Selecciona un punto o introduce coordenadas válidas.';
    return;
  }
  const station=$('station').value, baseName=station===''?'Vista libre':stationName(model.observadores[Number(station)],Number(station));
  const supplied=$('savedName').value.trim();
  let name=supplied||baseName, suffix=2;
  while(saved.some(item=>item.name===name))name=(supplied||baseName)+' · '+suffix++;
  const fields={};
  for(const id of ['scene','target','station','x','y','z','yaw','pitch','level','rise','base','step','beam','radius','angleStep','aperture'])fields[id]=$(id).value;
  saved.push({name,fields,view,face,az,elev,orbitBasis,zoom,pan:[...pan]});
  selectedSaved=saved.length-1;
  const persisted=persistSaved();
  renderSaved();$('savedName').value='';
  $('saveStatus').textContent=persisted?'Guardada en este navegador.':'Guardada para esta sesión.';
}
function loadView(index){
  const item=saved[index];
  for(const [id,value] of Object.entries(item.fields))$(id).value=value;
  ({view,face,az,elev,orbitBasis,zoom,pan}=item);
  pan=[...pan];orbitStart=null;cubeOrientation='';mouseLook=false;drag=null;lastPointer=null;
  eyeStart=[value('yaw'),value('pitch')];selectedSaved=index;
  changes();run();renderSaved();$('saveStatus').textContent='Vista recuperada: '+item.name;
}
$('saveView').onclick=saveView;
$('savedName').addEventListener('keydown',e=>{if(e.key==='Enter')saveView();});
const degrees=n=>n*Math.PI/180;
const read=id=>value(id)||0;
const origin=()=>['originE','originN','originZ'].map(read);
const heading=()=>degrees(read('originAngle'));
function orthoCorners(){
  if($('orthoRef').value==='absolute' && ortho.world){
    return ortho.world.map(p=>rigid(p,origin(),heading(),true));
  }
  const corner=[read('orthoX'),read('orthoY'),0], angle=degrees(read('orthoAngle'));
  const step=Math.max(.000001,read('orthoScale'));
  return [[0,0,0],[ortho.width*step,0,0],[0,-ortho.height*step,0],[ortho.width*step,-ortho.height*step,0]]
    .map(p=>rigid(p,corner,angle));
}
async function decodeOrtho(file){
  const bytesIn=await readWithProgress(file,'buffer');
  stageLoad('Decodificando imagen');
  await nextPaint();
  if(!/\.tiff?$/i.test(file.name)){
    const bitmap=await createImageBitmap(new Blob([bytesIn],{type:file.type}));
    return {bitmap,width:bitmap.width,height:bitmap.height};
  }
  const {fromArrayBuffer}=await import('https://cdn.jsdelivr.net/npm/geotiff@2.1.3/+esm');
  const tiff=await fromArrayBuffer(bytesIn), image=await tiff.getImage();
  const width=image.getWidth(),height=image.getHeight();
  const reference=geoFrame(image.getFileDirectory(),image.getGeoKeys(),width,height);
  const scale=Math.min(1,2400/Math.max(width,height)), outW=Math.round(width*scale),outH=Math.round(height*scale);
  const bytes=await image.readRGB({width:outW,height:outH,interleave:true,enableAlpha:true});
  const channels=bytes.length/(outW*outH);
  if(channels!==3&&channels!==4)throw Error('Formato de color del GeoTIFF no admitido.');
  const rgba=new Uint8ClampedArray(outW*outH*4);
  for(let i=0;i<outW*outH;i++){
    rgba.set(bytes.subarray(i*channels,i*channels+3),i*4);
    rgba[i*4+3]=channels===4?bytes[i*channels+3]:255;
  }
  const bitmap=await createImageBitmap(new ImageData(rgba,outW,outH));
  return {bitmap,width,height,...reference};
}
function fitOrtho(){
  if(!ortho)return;
  view='plan';face='top';fitRaster=true;zoom=1;pan=[0,0];draw();
}
$('orthoOpen').onclick=()=>$('orthoFile').click();
$('orthoFile').onchange=async e=>{
  const file=e.target.files[0];if(!file)return;
  beginLoad(file.name);
  $('orthoStatus').textContent='Leyendo la ortofoto…';
  try{
    const next=await decodeOrtho(file);
    ortho?.bitmap.close?.();ortho=next;
    const valid=!!(ortho.world&&ortho.metric);
    $('orthoRef').options[0].disabled=!valid;
    $('orthoRef').value=valid?'absolute':'relative';
    if(valid){
      const [a,b,,d]=ortho.world;
      $('originE').value=((a[0]+d[0])/2).toFixed(4);
      $('originN').value=((a[1]+d[1])/2).toFixed(4);
      $('orthoScale').value=(norm(sub(b,a))/ortho.width).toFixed(8);
    }
    $('orthoX').value=-ortho.width*read('orthoScale')/2;
    $('orthoY').value=ortho.height*read('orthoScale')/2;
    $('orthoStatus').textContent=file.name+' · '+(valid?(ortho.epsg?'EPSG:'+ortho.epsg:'proyección métrica')+' · origen inicial en el centro.':'Indica el origen, escala y giro relativos.');
    reprojectCloudLayers();
    fitOrtho();finishLoad('Ortofoto lista');
  }catch(err){$('orthoStatus').textContent='No se pudo leer la imagen: '+err.message;finishLoad(err.message,true);}
  finally{e.target.value='';}
};
$('fitOrtho').onclick=fitOrtho;
$('pickOrigin').onclick=()=>{
  if(!ortho?.metric||$('orthoRef').value!=='absolute'){$('orthoStatus').textContent='Carga un GeoTIFF métrico.';return;}
  pickOrigin=!pickOrigin;$('pickOrigin').setAttribute('aria-pressed',String(pickOrigin));
  if(pickOrigin){fitOrtho();$('orthoStatus').textContent='Pulsa sobre la imagen para fijar el origen local.';}
};
for(const id of ['orthoRef','originE','originN','originAngle','originZ','orthoX','orthoY','orthoScale','orthoAngle','orthoOpacity']){
  $(id).oninput=()=>{if(id.startsWith('origin'))reprojectCloudLayers();draw();};
}
function transformedCloud(raw){
  const absolute=$('cloudRef').value==='absolute';
  if(absolute&&!(ortho?.metric&&ortho.world))throw Error('Para usar coordenadas absolutas, carga una ortofoto métrica de la misma proyección.');
  const offset=['cloudX','cloudY','cloudZ'].map(read), angle=degrees(read('cloudAngle'));
  if(!absolute&&angle===0&&offset.every(v=>v===0))return raw;
  return raw.map(({p,rgb})=>({p:rigid(absolute?rigid(p,origin(),heading(),true):p,offset,angle),rgb}));
}
function placeCloud(){
  if(!cloudSource)return;
  try{cloudSource.placed=transformedCloud(cloudSource.points);
    if(cloudSource.block!=null)cloudSource.overviewPlaced=transformedCloud(cloudSource.overview);
    refreshCloudLayers();return true;}
  catch(err){$('cloudStatus').textContent=err.message;return false;}
}
$('fitCloud').onclick=()=>{
  const status=$('fitCloudStatus');
  try{
    if(!cloudSource)throw Error('Carga primero una nube de puntos.');
    const utm=$('tieRef').value==='utm', absolute=$('cloudRef').value==='absolute';
    if((utm||absolute)&&!(ortho?.metric&&ortho.world))throw Error('Carga primero una ortofoto con proyección métrica.');
    const rows=$('cloudTie').value.trim().split(/\r?\n/).filter(line=>line.trim());
    if(rows.length>1000)throw Error('Usa un máximo de 1.000 correspondencias de control.');
    const pairs=rows.map((line,i)=>{
      const parts=line.includes(';')?line.split(';'):line.trim().split(/\s+/);
      const n=parts.map(v=>v.trim()?Number(v.trim().replace(',','.')):NaN);
      if(n.length!==4||!n.every(Number.isFinite))throw Error('Fila '+(i+1)+': introduce cuatro coordenadas.');
      const asLocal=(x,y)=>rigid([x,y,origin()[2]],origin(),heading(),true).slice(0,2);
      return [absolute?asLocal(n[0],n[1]):n.slice(0,2),utm?asLocal(n[2],n[3]):n.slice(2)];
    });
    const fit=estimateRigidity(pairs);
    $('cloudX').value=fit.offset[0].toFixed(6);$('cloudY').value=fit.offset[1].toFixed(6);
    $('cloudAngle').value=(fit.angle*180/Math.PI).toFixed(7);
    placeCloud();
    status.textContent=pairs.length+' pares · error medio cuadrático '+fit.rms.toFixed(3)+' m · error máximo '+fit.max.toFixed(3)+' m. Cota Z sin modificar.';
  }catch(err){status.textContent=err.message;}
};
$('applyCloud').onclick=placeCloud;
$('cloudRef').onchange=placeCloud;
function refreshCloudLayers(){
  const visible=[];
  for(const [key,box,status] of [['upper','showUpper','upperCount'],['lower','showLower','lowerCount']]){
    const layer=cloudLayers[key];
    $(status).textContent=layer?layer.name+' · '+layer.points.length.toLocaleString('es')+
      ' conservados de '+layer.count.toLocaleString('es')+' leídos':'Sin cargar';
    if(layer?.placed && $(box).checked)visible.push(layer.placed);
  }
  const scanRows=[];
  for(const [key,layer] of Object.entries(cloudLayers)){
    if(key==='upper'||key==='lower'||!layer)continue;
    if(layer.placed&&layer.visible)visible.push(layer.placed);
    const row=document.createElement('li'), label=document.createElement('label');
    label.style.flex='1';label.style.overflowWrap='anywhere';
    const box=document.createElement('input');box.type='checkbox';box.checked=layer.visible;box.style.width='auto';
    box.onchange=()=>{layer.visible=box.checked;refreshCloudLayers();};
    label.append(box,' '+layer.name+' · '+layer.points.length.toLocaleString('es')+'/'+layer.count.toLocaleString('es')+' puntos'+(layer.points.length===layer.count?' · completa':' · muestra'));
    const remove=document.createElement('button');remove.textContent='×';remove.setAttribute('aria-label','Quitar '+layer.name);
    remove.onclick=()=>removeCloudScan(key);row.append(label,remove);scanRows.push(row);
  }
  $('scanLayers').replaceChildren(...scanRows);
  $('cloudBudget').textContent=loadedPoints().toLocaleString('es')+' puntos en memoria entre las capas cargadas.';
  updatePTSDetail();
  cloud=visible.length===1?visible[0]:visible.flat();
  simplified=[];
  const min=[Infinity,Infinity,Infinity], max=[-Infinity,-Infinity,-Infinity];
  for(const {p} of cloud)for(let i=0;i<3;i++){min[i]=Math.min(min[i],p[i]);max[i]=Math.max(max[i],p[i]);}
  cloudBounds=cloud.length?[min[0],max[0]].flatMap(x=>[min[1],max[1]].flatMap(y=>[min[2],max[2]].map(z=>[x,y,z]))):[];
  if(!model && cloud.length){
    model={huecos:[],escenarios:[{id:'Nube de puntos',triangulos_opacos:[],solo_referencia:true}],observadores:[]};
    cloudAlone=true;
    $('model').textContent='Nube de puntos';$('modelBadge').textContent='Nube de puntos';
    $('scene').replaceChildren(new Option('Nube de puntos',0));$('target').replaceChildren();$('station').replaceChildren(new Option('Posición libre',''));
    $('level').value='';
    ['x','y','z'].forEach((id,i)=>{$(id).value=(min[i]+max[i])/2;});
    view='axon';changes();
  }
  $('cloudMode').value=cloud.length?'points':'off';
  $('cloudStatus').textContent=cloud.length.toLocaleString('es')+' puntos disponibles en las capas visibles.';
  draw();
}
function reprojectCloudLayers(){
  const prior=activeLayer;
  for(const key of Object.keys(cloudLayers)){
    if(!cloudLayers[key])continue;
    if(key!==activeLayer)selectCloudLayer(key);
    if($('cloudRef').value==='absolute')placeCloud();
  }
  if(activeLayer!==prior)selectCloudLayer(prior);
}
$('cloudActive').onchange=()=>selectCloudLayer($('cloudActive').value);
$('showUpper').onchange=refreshCloudLayers;
$('showLower').onchange=refreshCloudLayers;
$('cloudDensity').onchange=draw;
let recapProject=null, scanFiles=new Set();
function reportRecap(){
  if(!recapProject)return;
  const {name,refs}=recapProject, found=refs.filter(ref=>scanFiles.has(ref.toLowerCase())).length;
  $('rcpStatus').textContent=name+' · '+refs.length+' referencias RCS únicas'+
    (scanFiles.size?' · '+found+' cotejadas por nombre en la carpeta seleccionada.':'.');
  $('rcpScans').replaceChildren(...refs.map(ref=>{
    const item=document.createElement('li');
    item.textContent=ref+(scanFiles.size?(scanFiles.has(ref.toLowerCase())?' · localizado':' · pendiente'):'');return item;
  }));
}
$('rcpOpen').onclick=()=>$('rcpFile').click();
$('rcsOpen').onclick=()=>$('rcsFiles').click();
$('rcpFile').onchange=async e=>{
  const file=e.target.files[0];if(!file)return;
  beginLoad(file.name);
  try{
    if(file.size>32*1024*1024)throw Error('El archivo maestro supera el límite de lectura de metadatos.');
    const bytes=await readWithProgress(file,'buffer');
    stageLoad('Identificando referencias RCS');await nextPaint();
    const xml=new TextDecoder(new Uint8Array(bytes)[0]===255?'utf-16le':new Uint8Array(bytes)[0]===254?'utf-16be':'utf-8').decode(bytes);
    const parsed=new DOMParser().parseFromString(xml,'application/xml');
    if(parsed.querySelector('parsererror'))throw Error('Esta variante del RCP no se reconoce como proyecto XML.');
    const refs=rcpReferences(xml);
    if(!refs.length)throw Error('No se encontraron referencias RCS legibles en el proyecto.');
    recapProject={name:file.name,refs};reportRecap();
    finishLoad('Proyecto leído · '+refs.length+' referencias · metadatos');
  }catch(err){
    recapProject=null;$('rcpScans').replaceChildren();
    $('rcpStatus').textContent=err.message;finishLoad(err.message,true);
  }finally{e.target.value='';}
};
$('rcsFiles').onchange=e=>{
  if(!e.target.files.length)return;
  beginLoad('Carpeta de escaneos');
  scanFiles=new Set(Array.from(e.target.files).filter(f=>/\.rcs$/i.test(f.name)).map(f=>f.name.toLowerCase()));
  if(recapProject)reportRecap();
  else $('rcpStatus').textContent=scanFiles.size+' archivos RCS seleccionados. Abre el proyecto RCP para cotejarlos.';
  finishLoad(scanFiles.size+' archivos RCS identificados por nombre');
  e.target.value='';
};
$('openCloud').onclick=()=>$('cloudFile').click();
$('openLower').onclick=()=>$('lowerFile').click();
$('cloudDemo').onclick=()=>{
  beginLoad('Nubes sintéticas');
  view='axon';
  for(const key of ['upper','lower']){
    const upper=key==='upper', points=[];
    for(let i=0;i<100;i++)for(let j=0;j<90;j++){
      const y=i*.04-2,z=j*.035+(upper?5:0);
      if(Math.abs(y)<.8 && j>15 && j<65)continue;
      points.push({p:[4.3+.008*Math.sin(i+j),y,z],rgb:upper?[120+i,145,200-j]:[185,155,100+j]});
    }
    cloudLayers[key]={points,placed:points,name:upper?'Ejemplo planta 2':'Ejemplo planta baja',count:points.length};
  }
  selectCloudLayer('upper');$('showUpper').checked=$('showLower').checked=true;refreshCloudLayers();
  finishLoad(cloud.length.toLocaleString('es')+' puntos preparados en dos capas');
};
async function loadCloudSelection(files,fixedKey){
  if(!files.length)return;
  beginLoad(files.length===1?files[0].name:files.length+' tomas');
  const failures=[];
  let loaded=0;
  for(const file of files){
    const key=fixedKey||'scan'+nextScan++;
    try{
      stageLoad(file.name+' · Preparando lectura');
      const pts=/\.pts$/i.test(file.name);
      if(!pts&&file.size>32*1024*1024)throw Error('Para archivos de más de 32 MB, utiliza PTS.');
      const limit=Number($('cloudCapacity').value);
      let points,count;
      if(pts){
        ({points,count}=await readLargePTS(file,limit));
      }else{
        const contents=await readWithProgress(file,'text');
        stageLoad('Preparando puntos y colores');await nextPaint();
        points=parseCloud(contents);count=points.length;
        }
      stageLoad('Preparando '+file.name);await nextPaint();
      if(!fixedKey){
        $('cloudActive').add(new Option(file.name,key));
      }
      if(key!==activeLayer)selectCloudLayer(key);
      try{
        const next={points,name:file.name,count,visible:true,placed:transformedCloud(points),file:pts?file:null,overview:points,block:null};
        if(detailedLayer===cloudLayers[key])detailedLayer=null;
        cloudLayers[key]=cloudSource=next;
      }catch(err){
        if(!fixedKey)removeCloudScan(key);
        throw err;
      }
      if(fixedKey)$(key==='upper'?'showUpper':'showLower').checked=true;
      refreshCloudLayers();loaded++;
    }catch(err){failures.push(file.name+' · '+err.message);}
  }
  if(failures.length)$('cloudStatus').textContent=failures.join(' | ');
  finishLoad(loaded+' de '+files.length+' capas cargadas'+
    (failures.length?' · '+failures.join(' | '):' · '+loadedPoints().toLocaleString('es')+' puntos conservados en total'),!!failures.length);
}
$('openScans').onclick=()=>$('scanFilesInput').click();
for(const [id,key] of [['cloudFile','upper'],['lowerFile','lower'],['scanFilesInput',null]]){
  $(id).onchange=e=>{
    const files=Array.from(e.target.files);e.target.value='';
    loadCloudSelection(files,key);
  };
}
function updatePTSDetail(){
  const layer=cloudSource;
  $('ptsDetail').hidden=!layer?.file;
  if(!layer?.file)return;
  const total=Math.ceil(layer.file.size/ptsBlockBytes);
  $('ptsBlock').max=total;
  $('ptsBlock').value=(layer.block??0)+1;
  $('ptsStatus').textContent=layer.block===null?
    'Vista general · '+layer.points.length.toLocaleString('es')+' puntos en memoria · '+total.toLocaleString('es')+' bloques accesibles.':
    'Bloque '+(layer.block+1).toLocaleString('es')+' de '+total.toLocaleString('es')+' · '+layer.points.length.toLocaleString('es')+' puntos sin muestreo.';
}
let detailedLayer=null;
function restoreOverview(layer){
  if(!layer||layer.block===null)return;
  layer.points=layer.overview;layer.block=null;layer.placed=layer.overviewPlaced;
  if(detailedLayer===layer)detailedLayer=null;
}
async function showPTSBlock(index){
  const layer=cloudSource;
  if(!layer?.file)return;
  beginLoad(layer.name);
  try{
    stageLoad('Leyendo bloque a resolución completa');await nextPaint();
    const points=await readPTSBlock(layer.file,index);
    const placed=transformedCloud(points);
    if(detailedLayer!==layer){
      restoreOverview(detailedLayer);
      layer.overviewPlaced=layer.placed;
    }
    const previousMode=$('cloudMode').value;
    layer.points=points;layer.placed=placed;layer.block=index;detailedLayer=layer;
    if(activeLayer==='upper')$('showUpper').checked=true;
    else if(activeLayer==='lower')$('showLower').checked=true;
    else layer.visible=true;
    refreshCloudLayers();
    if(previousMode==='off')draw();
    finishLoad('Bloque '+(index+1)+' · '+points.length.toLocaleString('es')+' puntos leídos');
  }catch(err){finishLoad(err.message,true);}
}
$('ptsLoad').onclick=()=>showPTSBlock(value('ptsBlock')-1);
$('ptsPrev').onclick=()=>showPTSBlock(Math.max(0,(cloudSource?.block??1)-1));
$('ptsNext').onclick=()=>{if(cloudSource?.file)showPTSBlock(Math.min(Math.ceil(cloudSource.file.size/ptsBlockBytes)-1,(cloudSource.block??-1)+1));};
$('ptsOverview').onclick=()=>{restoreOverview(cloudSource);refreshCloudLayers();};
$('cloudMode').onchange=()=>{
  if($('cloudMode').value==='planes'&&!simplified.length){
    $('cloudMode').value=cloud.length?'points':'off';
    $('cloudStatus').textContent='Pulsa Reducir a planos para generar las superficies.';
  }
  draw();
};
$('reduceCloud').onclick=()=>{
  try{
    if(!cloud.length)throw Error('Abre primero una nube XYZ.');
    const result=planarize(cloud,value('planeTolerance'),value('planeCell'));
    if(!result.patches.length)throw Error('No se detectaron superficies con suficiente apoyo. Ajusta la tolerancia o el tamaño de celda.');
    simplified=result.patches;
    $('cloudMode').value='planes';
    $('cloudStatus').textContent=result.planeCount+' planos · '+result.patches.length.toLocaleString('es')+' celdas de color · '+Math.round(100*result.assigned/cloud.length)+' % de puntos representados. Uso visual.';
    draw();
  }catch(err){$('cloudStatus').textContent=err.message;}
};
$('run').onclick=run;
$('beam').onchange=()=>{changes();run();};
function zoomBy(factor,anchor){
  const next=Math.max(.35,Math.min(8,zoom*factor));
  if(anchor && view!=='eye'){
    const [x,y,w,h]=anchor, ratio=next/zoom;
    pan=[x-w/2+ratio*(pan[0]-x+w/2),y-h/2+ratio*(pan[1]-y+h/2)];
  }
  zoom=next;hoverPoint=null;hideHelp();draw();
}
$('zoomIn').onclick=()=>zoomBy(1.25);
$('zoomOut').onclick=()=>zoomBy(1/1.25);
$('zoomReset').onclick=()=>{zoom=1;pan=[0,0];draw();};
canvas.addEventListener('wheel',event=>{
  if(!model || !eye().every(Number.isFinite))return;
  event.preventDefault();
  const r=canvas.getBoundingClientRect();
  const delta=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?r.height:1);
  if($('beam').value==='sphere'){
    $('aperture').value=Math.round(Math.min(150,Math.max(10,value('aperture')*Math.exp(Math.max(-200,Math.min(200,delta))*.004))));
    reportCone();draw();return;
  }
  zoomBy(Math.exp(-Math.max(-200,Math.min(200,delta))*.008),
    [event.clientX-r.left,event.clientY-r.top,r.width,r.height]);
},{passive:false});
$('grid').onclick=()=>{showGrid=!showGrid;$('grid').setAttribute('aria-pressed',String(showGrid));draw();};
$('mode2d').onclick=()=>document.querySelector('[data-view=plan]').click();
$('mode3d').onclick=()=>document.querySelector('[data-view=axon]').click();
$('open').onclick=()=>$('file').click();
$('file').onchange=async e=>{
  const file=e.target.files[0];if(!file)return;
  beginLoad(file.name);
  try{
    const contents=await readWithProgress(file,'text');
    stageLoad('Preparando modelo');await nextPaint();
    load(JSON.parse(contents),file.name);finishLoad('Modelo listo');
  }catch(err){$('summary').textContent=err.message;finishLoad(err.message,true);}
  finally{e.target.value='';}
};
$('demo').onclick=async ()=>{try{const res=await fetch('./ejemplo.json');if(!res.ok)throw Error('No se pudo cargar el ejemplo.');load(await res.json(),'Modelo de prueba');}catch(e){$('summary').textContent=e.message;}};
$('export').onclick=()=>{
  const data={modelo:$('model').textContent, escenario:model.escenarios[scene()].id, punto_matriz:$('station').selectedOptions[0]?.value ? $('station').selectedOptions[0].textContent : null, ojo:eye(),
    ...(panorama?{tipo:'cono_orientable',radio_m:value('radius'),paso_angular_max_deg:value('angleStep'),apertura_deg:optics()*360/Math.PI,giro_horizontal_deg:value('yaw'),giro_vertical_deg:value('pitch'),solo_referencia:!!model.escenarios[scene()].solo_referencia,rayos:coneRays(panorama.rays).map(ray=>model.escenarios[scene()].solo_referencia?{...ray,impacto:null}:ray)}:
      {tipo:'dirigido',paso_m:value('step'),medidas:results.map(({free,...m})=>m)})};
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'})), a=document.createElement('a');
  a.href=url;a.download='miramar-visibilidad.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
};
canvas.onpointerdown=e=>{
  const rect=canvas.getBoundingClientRect();
  const px=e.clientX-rect.left,py=e.clientY-rect.top;
  if(pickOrigin&&view==='plan'&&unproject&&e.button===0){
    const [x,y]=unproject(px,py);
    const [east,north]=rigid([x,face==='bottom'?-y:y,0],origin(),heading());
    $('originE').value=east.toFixed(4);$('originN').value=north.toFixed(4);
    pickOrigin=false;$('pickOrigin').setAttribute('aria-pressed','false');
    $('orthoStatus').textContent='Origen local: E '+east.toFixed(3)+' m · N '+north.toFixed(3)+' m.';
    reprojectCloudLayers();
    draw();return;
  }
  if(e.button===0&&nearAim(px,py)){
    directionDrag=true;hideHelp();canvas.style.cursor='grabbing';canvas.setPointerCapture(e.pointerId);return;
  }
  if(view==='plan'&&e.button===0){
    const x=px,y=py;
    if(unproject && eyeMark && Math.hypot(x-eyeMark[0],y-eyeMark[1])<=11){
      observerDrag={x,y,inverse:unproject,marks:stationMarks.slice(),moved:false,point:null,bounds:frameBounds};
      canvas.style.cursor='grabbing';hideHelp();canvas.setPointerCapture(e.pointerId);return;
    }
    if(!nearestStation(x,y)&&nearConeEdge(x,y)!==null){
      coneDrag=true;hideHelp();canvas.style.cursor='ew-resize';canvas.setPointerCapture(e.pointerId);return;
    }
  }
  if(view==='eye' && e.button===0){
    mouseLook=!mouseLook;lastPointer=null;drag=null;draw();return;
  }
  if(view==='axon'){drag=[e.clientX,e.clientY];canvas.setPointerCapture(e.pointerId);}
  if(unproject && (view==='plan'||view==='elev')){
    const px=e.clientX-rect.left, py=e.clientY-rect.top;
    const [x,y]=unproject(px,py);
    if(view==='plan'){
      const nearest=nearestStation(px,py);
      if(nearest){selectStation(String(nearest.index));return;}
      $('station').value='';$('x').value=x.toFixed(4);$('y').value=(face==='bottom'?-y:y).toFixed(4);
    }else {$('level').value='';$('z').value=y.toFixed(4);}
    changes();
  }
};
canvas.onpointermove=e=>{
  if(directionDrag){
    const rect=canvas.getBoundingClientRect();
    adjustDirection(e.clientX-rect.left,e.clientY-rect.top);return;
  }
  if(!e.buttons && (view==='plan'||view==='elev')){
    const rect=canvas.getBoundingClientRect();
    if(nearAim(e.clientX-rect.left,e.clientY-rect.top)){
      canvas.style.cursor='grab';
      showHelp(null,e.clientX,e.clientY,view==='plan'?
        'Tirador del cono · Desplázalo de lado para girar, acércalo para abrir o aléjalo para cerrar.':
        'Tirador del cono · Sube o baja para inclinar. Acércalo para abrir o aléjalo para cerrar.');
      return;
    }
  }
  if(observerDrag){
    const rect=canvas.getBoundingClientRect();
    const x=e.clientX-rect.left,y=e.clientY-rect.top;
    if(!observerDrag.moved && Math.hypot(x-observerDrag.x,y-observerDrag.y)<4)return;
    observerDrag.moved=true;
    const mark=observerDrag.marks.reduce((best,p)=>{
      const d=Math.hypot(x-p.x,y-p.y);
      return d<best.d?{d,index:p.index}:best;
    },{d:14,index:null});
    observerDrag.point=mark.index;
    const [wx,wy]=observerDrag.inverse(x,y);
    const chosen=mark.index===null?null:model.observadores[mark.index];
    $('station').value=chosen?String(mark.index):'';
    $('x').value=chosen?chosen.ojo[0]:wx.toFixed(4);
    $('y').value=chosen?chosen.ojo[1]:(face==='bottom'?-wy:wy).toFixed(4);
    results=null;panorama=null;$('export').disabled=true;
    draw();
    return;
  }
  if(coneDrag){
    const rect=canvas.getBoundingClientRect();
    adjustCone(e.clientX-rect.left,e.clientY-rect.top);
    return;
  }
  if(view==='plan' && model && unproject && !e.buttons){
    const rect=canvas.getBoundingClientRect();
    const px=e.clientX-rect.left,py=e.clientY-rect.top;
    const onEye=eyeMark && Math.hypot(px-eyeMark[0],py-eyeMark[1])<=11;
    if(onEye){
      canvas.style.cursor='grab';
      showHelp(null,e.clientX,e.clientY,'Arrastra el punto de mira. Suéltalo en una posición libre o cerca de un punto de la matriz.');
      return;
    }
    const mark=nearestStation(px,py);
    const index=mark?.index??null;
    const edge=mark?null:nearConeEdge(px,py);
    if(index!==hoverPoint||edge!==hoveredEdge){hoverPoint=index;hoveredEdge=edge;draw();}
    canvas.style.cursor=mark?'pointer':edge===null?'crosshair':'ew-resize';
    if(mark){
      const station=model.observadores[index];
      const [x,y,z]=station.ojo.map(v=>coordinateFormat.format(v));
      showHelp(null,rect.left+mark.x,rect.top+mark.y,
        stationName(station,index)+' · X '+x+' m · Y '+y+' m · Z '+z+' m');
    }else if(edge!==null){
      showHelp(null,e.clientX,e.clientY,'Apertura '+$('aperture').value+'° · Arrastra el borde para ajustar el cono.');
    }else{
      const [x,y]=unproject(px,py);
      const Y=face==='bottom'?-y:y;
      const mapped=ortho?.metric&&$('orthoRef').value==='absolute'?rigid([x,Y,0],origin(),heading()):null;
      showHelp(null,e.clientX,e.clientY,'X '+coordinateFormat.format(x)+' m · Y '+coordinateFormat.format(Y)+' m'+
        (mapped?' · E '+coordinateFormat.format(mapped[0])+' m · N '+coordinateFormat.format(mapped[1])+' m':''));

    }
    return;
  }
  canvas.style.cursor='';
  const previous=mouseLook ? lastPointer : drag;
  const position=[e.clientX,e.clientY];
  if(mouseLook) lastPointer=position;
  if(!previous) return;
  const dx=position[0]-previous[0], dy=position[1]-previous[1];
  if(view==='eye'){
    const wrap=n=>((n%360)+360)%360;
    $('yaw').value=wrap((value('yaw')||0)+dx*.35).toFixed(2);
    $('pitch').value=wrap((value('pitch')||0)+dy*.35).toFixed(2);
  }else{
    rememberOrbit();cubeOrientation='';sphericalDrag(previous,position,canvas.getBoundingClientRect());
  }
  if(!mouseLook) drag=position;
  reportCone();draw();
};
canvas.onlostpointercapture=()=>{
  if(directionDrag){directionDrag=false;canvas.style.cursor='';}
  if(observerDrag){
    const {moved,point}=observerDrag;
    observerDrag=null;canvas.style.cursor='';
    if(moved){
      selectedSaved=null;renderSaved();
      if(point!==null){
        const position=model.observadores[point].ojo;
        $('level').value='';$('z').value=position[2];
      }
      changes();run();
    }
  }
  drag=null;if(coneDrag){coneDrag=false;hoveredEdge=null;draw();}};
canvas.ondblclick=e=>{
  if(view==='axon'){e.preventDefault();resetOrbit();}
  if(view==='eye' && eyeStart){
    e.preventDefault();[$('yaw').value,$('pitch').value]=eyeStart;
    lastPointer=null;reportCone();draw();
  }
};
new ResizeObserver(draw).observe(canvas);
$('demo').click();
}

