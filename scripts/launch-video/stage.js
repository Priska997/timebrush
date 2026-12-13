'use strict';
const canvas = document.querySelector('canvas');
const g = canvas.getContext('2d', {alpha:false, willReadFrequently:true});
const W = 1920, H = 1080;
const black = '#101112', panel = '#1a1b1c', amber = '#e9aa53', ivory = '#f0ece5';
const sans = '"Helvetica Neue",Arial,sans-serif', serif = 'Georgia,serif', mono = 'Menlo,monospace';
let film, clean, proof, poses, clones, map, bridge, poster;

async function load(src) {
  const img = new Image();
  img.src = src;
  await img.decode();
  if (!src.endsWith('02-street-empty-hd.png') && (img.width !== W || img.height !== H)) throw Error('Wrong frame size: '+src);
  return img;
}

async function setup(data) {
  film = data;
  const images = await Promise.all(data.images.map(load));
  [clean] = images;
  proof = images.slice(1,4);
  poses = images.slice(4,9);
  [clones, map, bridge, poster] = images.slice(9);
}

const clamp = x => Math.max(0, Math.min(x,1));
const mix = (a,b,x) => a + (b-a)*x;
function ease(t,a,b) {
  const x = clamp((t-a)/(b-a));
  return x*x*(3-2*x);
}
function layer(opacity, paint) {
  if (opacity <= 0) return;
  g.save();
  g.globalAlpha *= opacity;
  paint();
  g.restore();
}
function clip(x,y,w,h,paint) {
  g.save();
  g.beginPath();
  g.rect(x,y,w,h);
  g.clip();
  paint();
  g.restore();
}
function box(x,y,w,h,color,r=0) {
  g.fillStyle=color;
  g.beginPath();
  g.roundRect(x,y,w,h,r);
  g.fill();
}
function line(x,y,x2,y2,color,width=2) {
  g.beginPath();
  g.moveTo(x,y);
  g.lineTo(x2,y2);
  g.strokeStyle=color;
  g.lineWidth=width;
  g.stroke();
}
function ring(x,y,r,color,width=3,arc=2*Math.PI) {
  g.beginPath();
  g.arc(x,y,r,-Math.PI/2,arc-Math.PI/2);
  g.strokeStyle=color;
  g.lineWidth=width;
  g.stroke();
}
function font(size,face,weight,spacing) {
  g.font = weight+' '+size+'px '+face;
  g.letterSpacing = spacing+'px';
}
function label(str,x,y,size,color=ivory,face=sans,weight='500',spacing=-1,align='left') {
  font(size,face,weight,spacing);
  g.fillStyle=color;
  g.textAlign=align;
  g.fillText(str,x,y);
}
function code(str,x,y,size,color=amber,align='left') {
  label(str,x,y,size,color,mono,'500',0,align);
}
function clock(x,y,r,turn=0) {
  g.save();
  g.translate(x,y);
  g.lineCap='round';
  ring(0,0,r,amber,r*.13);
  g.rotate(turn);
  line(0,0,0,-r*.62,ivory,r*.15);
  g.rotate(-turn*.87);
  line(0,0,r*.43,r*.29,ivory,r*.15);
  box(-r*.12,-r*.12,r*.24,r*.24,amber,r*.12);
  g.restore();
}
function split(x) {
  line(x,0,x,H,'#251a12a0',10);
  line(x,0,x,H,amber,5);
  box(x-37,503,74,74,black,37);
  ring(x,540,37,amber,3);
  for (const d of [-1,1]) {
    line(x+7*d,529,x+18*d,540,ivory,4);
    line(x+7*d,551,x+18*d,540,ivory,4);
  }
}
function timecode(k) {
  const ms=Math.round(k*1000/film.street.fps);
  return '00:'+String(Math.floor(ms/1000)).padStart(2,'0')+'.'+String(ms%1000).padStart(3,'0');
}
function headline(t,k) {
  const exit = ease(t,3.4,3.77);
  layer(1,()=>{
    g.translate(0,-248*exit);
    box(0,0,W,246,black);
    label('10 seconds of video.',70,104,82,ivory,sans,'500',-3.4);
    const in2=ease(t,.34,.78);
    layer(in2,()=>label('Not a single empty frame.',68,201+24*(1-in2),83,amber,serif,'italic',-3));
    line(1331,50,1331,196,'#484642');
    code(timecode(k),1848,108,70,ivory,'right');
    code('F '+String(k+1).padStart(3,'0')+' / '+film.street.frameCount,1848,184,32,amber,'right');
    for (let i=0;i<=20;i++) {
      const x=1417+i*9, h=i%5===0 ? 30 : 15;
      box(x,184-h,3,h,i/20 <= k/film.street.sampleIndices.at(-1) ? amber:'#575550');
    }
    box(0,242,W*k/film.street.sampleIndices.at(-1),4,amber);
  });
}
// Compensate the demo's known camera motion, retaining an overscan margin.
function streetFrame(img, offset) {
  g.drawImage(img,(img.width-1900)/2+2*offset.x,(img.height-1068.75)/2+2*offset.y,1900,1068.75,0,0,W,H);
}
async function streetScene(t) {
  if (t<3.4) {
    const f=film.clip[Math.round(t*30)];
    streetFrame(await load(f.url),f);
    headline(t,f.k);
    return;
  }
  const wipe=ease(t,3.83,5.19);
  if (wipe<1) streetFrame(poster,film.posterShift);
  const x=-48+wipe*(W+96);
  if (wipe>0) clip(0,0,x,H,()=>streetFrame(clean,{x:0,y:0}));
  if (wipe>0 && wipe<1) split(x);
  if (t<3.77) headline(t,film.street.posterFrame);
  const show=ease(t,4.72,5.01)*(1-ease(t,6.38,6.63));
  layer(show,()=>{
    g.translate(0,24*(1-show));
    const parts=[
      ['One empty street',43,ivory,'600'],
      ['Aligned & composited in '+film.ms+' ms',40,ivory,'400'],
      ['0 fake pixels',41,amber,'500']
    ];
    const widths=parts.map(([s,size,,weight])=>{
      font(size,sans,weight,-1);
      return g.measureText(s).width;
    });
    const width=widths.reduce((a,b)=>a+b)+238;
    let left=(W-width)/2;
    box(left,911,width,105,black,53);
    left+=46;
    parts.forEach(([s,size,color,weight],i)=>{
      label(s,left,978,size,color,sans,weight);
      left+=widths[i]+73;
      if(i<2) box(left-41,959,9,9,amber,5);
    });
  });
}

function target(x,y,age) {
  const pulse=ease(age,0,.47);
  layer(1-pulse,()=>ring(x,y,34+38*pulse,amber,5));
  ring(x,y,30,black,8);
  ring(x,y,30,amber,4);
  for (let i=0;i<4;i++) {
    const a=i*Math.PI/2, dx=Math.cos(a), dy=Math.sin(a);
    for (const [c,w] of [[black,7],[ivory,3]])
      line(x+20*dx,y+20*dy,x+43*dx,y+43*dy,c,w);
  }
}
function inspection(t) {
  const zoom=ease(t,7.08,7.53);
  const clicks=[7.48,8.73,10.04];
  const i=t>=clicks[2]?2:t>=clicks[1]?1:0;
  const p=film.provenance[i], next=film.provenance[i+1]??p;
  const hop=i===2?0:ease(t,clicks[i+1]-.31,clicks[i+1]);
  const pic=proof[i];
  const entry=ease(t,6.63,6.96);
  if(zoom<1) g.drawImage(pic,0,0);
  if(entry<1) {
    g.drawImage(clean,mix(2,0,entry),mix(1.625,0,entry),mix(1900,clean.width,entry),mix(1068.75,clean.height,entry),
      134*entry,131*entry,mix(W,1317,entry),mix(H,742,entry));
    return;
  }
  if(zoom===0) return;
  // Zoom the real source and the tile grid together, eliding the RGB details.
  // Cover the old viewport before translating it to avoid duplicate windows
  // and a second reticle behind the moving frame.
  box(133,130,1319,744,black);
  box(1580,114,320,808,black);
  layer(ease(zoom,0,.67),()=>box(0,0,W,H,black));
  const x=mix(134,52,zoom), y=mix(131,213,zoom), w=mix(1317,1216,zoom), h=mix(742,684,zoom);
  g.drawImage(clean,x,y,w,h);
  const cx=x+(mix(p.x,next.x,hop)+.5-(W-clean.width)/4)*w*2/clean.width;
  const cy=y+(mix(p.y,next.y,hop)+.5-(H-clean.height)/4)*h*2/clean.height;
  target(cx,cy-64*Math.sin(Math.PI*hop),t-clicks[i]);
  layer(ease(zoom,.58,1),()=>{
    label('Click any pixel.',52,93,76,ivory,sans,'500',-3);
    label('Prove its exact millisecond source.',51,166,61,amber,serif,'italic',-2);
    code('0'+(i+1)+' / 03',x,1005,34);
    label(['Crosswalk','Walkway','Café sidewalk'][i],x+194,1008,47);
    line(602,988,880,988,'#5f5952');
    code(p.timeText,x+w,1013,62,amber,'right');
  });
  const scale=mix(1,1.72,zoom);
  const left=mix(1580,1344,zoom), top=mix(114,22,zoom);
  const tileY=mix(526,399,zoom);
  box(left,top,320*scale,(tileY-114+318)*scale,panel);
  g.drawImage(pic,1580,114,320,tileY-114,left,top,320*scale,(tileY-114)*scale);
  g.drawImage(pic,1580,526,320,318,left,top+(tileY-114)*scale,320*scale,318*scale);
  if(zoom===1) {
    const flash=1-ease(t,clicks[i],clicks[i]+.45);
    layer(flash,()=>box(left+16,top+374,184,54,'#e9aa5338',5));
  }
}
function paint(t) {
  const expand=ease(t,14.03,14.5);
  const sweep=ease(t,14.88,15.83);
  const starts=[11.62,12.21,12.8,13.39];
  // The captured bridge has ghost preview enabled. The final source frame
  // contains unobstructed background under that preview on the left.
  if (t<13.96) {
    g.drawImage(poses[0],133,131,1319,742,0,0,W,H);
    g.drawImage(bridge,0,0,496,H,0,0,496,H);
  } else g.drawImage(clones,0,0);

  let active=0;
  for (const [i,{points,time}] of film.strokes.entries()) {
    if (t<starts[i]) break;
    active=i+1;
    const u=ease(t,starts[i],starts[i]+.46);
    const x=points[0].x*2, y=mix(324,860,u);
    if (t<13.96) {
      const bounds=[0,480,968,1462,W];
      clip(bounds[i],0,bounds[i+1]-bounds[i],H,()=>{
        g.beginPath();
        g.roundRect(x-211,60,422,y+122,207);
        g.clip();
        g.drawImage(clones,0,0);
      });
      const down=ease(t,starts[i]-.03,starts[i]+.08)*(1-ease(t,starts[i]+.34,starts[i]+.51));
      layer(down,()=>{
        ring(x,y,188,black,8);
        ring(x,y,188,amber,5);
        g.setLineDash([8,7]);
        ring(x,y,150,ivory,2);
      });
    }
    layer((1-expand)*ease(t,starts[i],starts[i]+.16),()=>{
      box(x-81,220,162,72,black,36);
      code(time.toFixed(1)+'s',x,270,41,amber,'center');
    });
  }
  if (expand<1) {
    const y=expand*173;
    box(0,-y,W,161,black);
    label('Paint with time.',61,106-y,72,ivory,sans,'500',-3.3);
    label('Even feathered edges keep real pixels.',636,105-y,60,amber,serif,'italic',-2);
    g.drawImage(poses[active],0,936,W,144,0,936+y,W,144);
  }
  if (sweep>0) {
    const x=mix(-48,W+48,sweep);
    clip(0,0,x,H,()=>g.drawImage(map,0,0));
    if (sweep<1) split(x);
    layer(ease(t,14.88,15.2),()=>{
      label('Source time map',W/2,143,73,black,sans,'500',-3,'center');
    });
    for (const s of film.strokes) {
      const center=s.points[0].x*2;
      layer(ease(x,center+62,center+180),()=>code(s.time.toFixed(1)+'s',center,269,48,black,'center'));
    }
  }
}

function endCard(t) {
  const open=ease(t,16.39,16.76);
  const caption=ease(t,16.52,16.91);
  box(0,0,W,H,black);
  layer(.7+.3*open,()=>{
    g.translate(0,(1-open)*35);
    font(168,sans,'600',-8);
    const x=(W-g.measureText('TimeBrush').width-216)/2;
    clock(x+81,416,79,-Math.PI*2*(1-ease(t,16.43,17.2)));
    label('TimeBrush',x+216,475,168,ivory,sans,'600',-8);
  });
  layer(caption,()=>{
    const a='Turn 10 seconds of video into ', b='one impossible photo.';
    font(60,sans,'400',-1.8);
    const w=g.measureText(a).width;
    font(61,serif,'italic',-1.9);
    const x=(W-w-g.measureText(b).width)/2;
    label(a,x,615,60,ivory,sans,'400',-1.8);
    label(b,x+w,615,61,amber,serif,'italic',-1.9);
  });
  const features=['100% In Browser','Zero Uploads','No Generative Fill','MIT Open Source'];
  font(34,sans,'500',-.5);
  const widths=features.map(s=>Math.ceil(g.measureText(s).width)+64);
  let x=(W-widths.reduce((a,b)=>a+b)-3*22)/2;
  for (const [i,s] of features.entries()) {
    const a=ease(t,16.66+.05*i,16.99+.05*i);
    layer(a,()=>{
      const y=714+18*(1-a);
      box(x,y,widths[i],80,'#655845',40);
      box(x+2,y+2,widths[i]-4,76,panel,39);
      label(s,x+widths[i]/2,y+52,34,ivory,sans,'500',-.5,'center');
    });
    x+=widths[i]+22;
  }
}

async function renderFrame(t) {
  g.reset();
  g.imageSmoothingQuality='high';
  if(t<6.63) await streetScene(t);
  else if(t<11.4) inspection(t);
  else if(t<16.4) paint(t);
  else endCard(t);
  return canvas.toDataURL('image/png').split(',')[1];
}
