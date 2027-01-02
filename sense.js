import {PNG} from 'pngjs'
const sat=x=>Math.min(1,Math.max(0,x))
const mix=(a,b,x)=>a+(b-a)*sat(x)
const tint=(a,b,x)=>a.map((v,i)=>mix(v,b[i],x))
const sq=x=>x*x
const sin=Math.sin
// A translation convention, not a universal colour/emotion mapping.
function colour(f){
  const rose=18*f.nostalgia
  const calm=tint([70+rose,123,232],[90,231,200],(.5+f.v)*1.2+f.soft*.55)
  const warm=tint([250,162,68],[255,232,144],f.light-.55*(f.play??0))
  const intense=tint([136,78,229],[255,64,81],(f.t-.02)*2+f.power*.32)
  const cold=tint(calm,[104,103,242],f.shade*.9)
  return tint(tint(cold,intense,(f.t+.08)*1.8+f.power*.17),warm,(f.v+.08)*1.8+f.light*.4)
}
// The compact alphabet cannot encode every simultaneous response. Reserve
// the strongest signal for high tension, or corroboration by a second axis.
const tense=f=>f.t>.36||f.t>.18&&(f.power>.35||f.a>.1)
const active=f=>f.a>.12||f.play>.32&&f.light>.4
function emotionalColour(f){
  if(f.level<.04)return '⬛'
  if(tense(f)&&f.v<.1 || f.power>.58 && f.v<0)return '🟥'
  if(f.v>.07 || f.light>.5)return active(f)||f.a>.02?'🟧':'🟨'
  if(f.t>.02 || f.shade>.52)return '🟪'
  if(f.soft>.34&&f.v>-.18)return '🟩'
  return '🟦'
}
// Long reviews keep their own cadence. A row break always continues the prior row.
const framesPerSymbol=count=>Math.max(10,Math.ceil(count/Math.min(180,Math.max(42,Math.ceil(count/50)))))
const symbolsPerLine=12

// Only requested in full detail. The requested window can be much longer
// than the audio, and line breaks do not denote fixed time intervals.
export function musicScale(frames,start,duration,shared,image,rows=1){
  const at=fraction=>+(start+duration*fraction).toFixed(3)+'s'
  const lines=[
    '时间刻度 · '+(shared?'共享':'文件')+'中实际选区 '+at(0)+'–'+at(1)+'，时长 '+(+duration.toFixed(3))+' 秒。',
    '前、中、后三段的分界约为 '+at(1/3)+' 和 '+at(2/3)+'。仅在实际选区内估计位置。'
  ]
  const step=framesPerSymbol(frames.length)*symbolsPerLine
  if(image&&rows>1){
    lines.push(Array.from({length:rows},(_,i)=>'第'+(i+1)+'行约 '+at(i/rows)+'–'+at((i+1)/rows)).join('，')+'。')
  }
  if(!image&&frames.length>step){
    const rows=[]
    for(let i=0;i<frames.length;i+=step){
      rows.push('第'+(rows.length+1)+'行约 '+at(i/frames.length)+'–'+at(Math.min(1,(i+step)/frames.length)))
    }
    lines.push(rows.join('，')+'。')
  }
  return lines.join('\n')
}
// Short symbolic phrases for text-only routes. The full legend belongs in the tool definition.
export function pulses(frames,rhythm=false){
  const out=[], step=framesPerSymbol(frames.length)
  for(let i=0;i<frames.length;i+=step){
    const group=frames.slice(i,i+step)
    if(group.some(f=>f.gap)){out.push('⬜⋯');continue}
    const peak=group.reduce((a,b)=>a.level>b.level?a:b)
    const level=group.reduce((s,x)=>s+x.level,0)/group.length
    const f=group[Math.floor(group.length/2)]
    const weight=sat(.6*level+.4*peak.level)
    const hue=emotionalColour({...f,level:peak.level})
    // Estimate attacks independently of the affect head. This indicates
    // changes in intensity, not exact beat counts or a transcribed rhythm.
    let starts=0
    for(let j=i;j<i+group.length;j++){
      const hit=frames[j].hit
      if(hit>.16 && hit>(frames[j-1]?.hit??0) && hit>=(frames[j+1]?.hit??0))starts++
    }
    const dots=!rhythm||peak.level<.04?0:Math.min(3,Math.ceil(starts/Math.max(1,group.length/10)))
    const mark=peak.level<.04?'·':tense(f)?'!':active(f)?'+':f.soft>.13?'~':'○'
    out.push(hue+mark.repeat(1+Math.floor(Math.min(.999,weight)*4))+'•'.repeat(dots))
  }
  return '⟦ '+out.map((s,i)=>!i?s:(i%symbolsPerLine?' ':'\n')+s).join('')+' ⟧'
}

function interpolate(fs,t) {
  const i=Math.min(fs.length-1,Math.floor(t)), j=Math.min(fs.length-1,i+1)
  if(fs[i].gap||fs[j].gap)return fs[t-i<.5?i:j]
  const f={}
  for(const key of Object.keys(fs[i]))f[key]=mix(fs[i][key],fs[j][key]??fs[i][key],t-i)
  return f
}
// A left-to-right field of ribbons. The geometry, texture and colour all come
// from the current recording. There is no font or metadata in the image.
export function paint(frames,rows=1){
  if(rows===1)return PNG.sync.write(ribbon(frames),{colorType:2})
  const image=new PNG({width:1200,height:408*rows})
  for(let i=0;i<rows;i++){
    const slice=frames.slice(Math.floor(i*frames.length/rows),Math.floor((i+1)*frames.length/rows))
    PNG.bitblt(ribbon(slice),image,0,0,1200,408,0,408*i)
  }
  return PNG.sync.write(image,{colorType:2})
}
function ribbon(frames){
  const w=1200,h=408, image=new PNG({width:w,height:h})
  const pix=new Float32Array(w*h*3)
  function add(x,y,c,a) {
    if(x<0||y<0||x>=w||y>=h||a<=0)return
    const off=3*(y*w+x)
    for(let k=0;k<3;k++)pix[off+k]+=c[k]*a
  }
  function point(x,y,c,a,r=1.4) {
    const ymin=Math.max(0,Math.floor(y-r)), ymax=Math.min(h-1,Math.ceil(y+r))
    for(let z=ymin;z<=ymax;z++)add(x,z,c,a*sat(1-Math.abs(z-y)/r))
  }
  let phase=0, glide=0, amp=0, last=0,seed=79
  function rand(){seed=(1664525*seed+1013904223)>>>0;return seed/4294967296}
  for(let x=0;x<w;x++){
    const u=sat((x-32)/(w-64)),t=u*(frames.length-1), f=interpolate(frames,t)
    if(f.gap>.1){
      for(let y=154;y<254;y++)if((x+y)%13<3)add(x,y,[155,164,182],.42)
      amp=glide=last=0
      continue
    }
    const edge=sat(Math.min(x,w-1-x)/38)
    const sharp=sat(.42+f.t*.76+f.power*.27),energy=sat(.5+.5*f.a)
    const rgb=colour(f),halo=tint(rgb,[196,128,249],.18+f.nostalgia*.25)
    const light=tint(rgb,[255,245,236],.3+.25*f.brightness+.19*f.soft)
    amp=mix(amp,f.level, .19+.43*sharp)
    glide=mix(glide,Math.sqrt(amp),.12)
    const strength=sat(amp*2.8+glide*.24)
    const lift=42*f.v+f.light*10
    phase+=.013+.025*energy+.02*f.brightness+.037*f.hit+.042*(f.play??0)
    const spike=2*Math.abs(2*(phase*1.15/Math.PI-Math.floor(phase*1.15/Math.PI+.5)))-1
    const middle=202-lift+strength*(15*sin(phase*.71)+10*sin(phase*1.23+1)+18*sharp*spike)
    const width=edge*(.2+glide*(41+65*energy+16*f.soft)+24*f.hit)
    const width2=width+20
    for(let y=0;y<h;y++){
      const r=(y-middle)/width2
      add(x,y,halo,edge*strength*(.14*Math.exp(-r*r*.5)+.18*Math.exp(-r*r*3.5)))
    }
    for(let line=0;line<55;line++){
      const a=line/54, beta=phase*(1+.047*sin(a*3))
      const arcs=sin(beta+a*3.8)*.52+sin(beta*.45+3.2*a)*.34+sin(phase*1.24+1)*.08
      const folds=mix(arcs,spike*.53+sin(a*6.4+phase)*.28+sin(beta+1.1)*.38,sharp*.71)
      const y=middle+width*(folds+.53*(a-.5)+.08*sin(12*a+phase*.65))
      const ink=.042+.07*sq(sin(a*6.1+phase*.37))
      point(x,y,a>.56?light:rgb,ink*strength,line%8?1.45:2.8)
      if(line%9===0)point(x,y,light,.49*strength,1.35)
    }
    const shimmer=width*(.31+.59*sharp)*(.55+.45*Math.sin(phase*1.7))
    for(let line=0;line<4;line++){
      const y=middle+shimmer*sin(phase*1.62+line*.67)
      point(x,y,light,.8*strength*edge/(1+line*.45),1.7)
    }
    const wave=width*(.16+.7*sharp)*(.35+f.hit)*(.85+.35*sin(phase*1.3))
    if(x%3===0)for(let p=-1;p<=1;p+=1/Math.max(1,wave)){
      point(x,middle+p*wave,rgb,sq(1-Math.abs(p))*.43*strength,1.2)
    }
    const vent=Math.max(f.hit,Math.abs(f.level-last))*(1+.35*(f.novelty??0))
    if(vent>.12)for(let j=0;j<12;j++)point(x,middle+width*(rand()-.5)*2.3,light,rand()*.95*vent,1.4)
    last=f.level
    point(x,202-lift,rgb,(.13+.21*strength)*edge,1.3)
  }
  for(let i=0;i<w*h;i++){
    const y=Math.floor(i/w)/h
    const band=1-sq(2*y-1)
    for(let k=0;k<3;k++){
      const bg=[5,9,19][k]+band*[3,5,9][k]
      image.data[4*i+k]=Math.round(bg+(255-bg)*(1-Math.exp(-pix[i*3+k]/198)))
    }
    image.data[4*i+3]=255
  }
  return image
}
