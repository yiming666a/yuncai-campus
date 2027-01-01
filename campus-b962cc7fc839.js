'use strict';
// The packed payload is built directly from Blender Mesh.loop_triangles.
// Restore Blender's original vertex bits, triangle indices and material slots.
async function unpack(data) {
  const body=data.stream()
  const stream = body.pipeThrough(new DecompressionStream('gzip'))
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer())
  const n = new DataView(bytes.buffer).getUint32(0,true)
  const meta = JSON.parse(new TextDecoder().decode(bytes.subarray(4,n+4)))
  const offset = n+4
  const last = meta.groups[meta.groups.length-1]
  const size = offset+last.offsets[2]+last.t
  const bin = new ArrayBuffer(size)
  const dest = new Uint8Array(bin)
  dest.set(bytes.subarray(0,offset))
  let pos = offset
  function restore(view,stride,grid=1) {
    const width = view.BYTES_PER_ELEMENT
    const count = view.length / stride
    for(let axis=0;axis<stride;axis++){
      let prev = 0
      for(let j=0,k=axis;j<count;j++,k+=stride){
        let change = bytes[pos+j] | bytes[pos+count+j]<<8
        if(width===4)change |= bytes[pos+2*count+j]<<16 | bytes[pos+3*count+j]<<24
        prev = prev+change|0
        view[k] = prev/grid
      }
      pos+=width*count
    }
  }
  for(const g of meta.groups){
    const [v,t,m] = g.offsets
    restore(new (g.grid?Float32Array:Uint32Array)(bin,offset+v,g.v*3),3,g.grid)
    const Index = g.v>65535 ? Uint32Array : Uint16Array
    restore(new Index(bin,offset+t,g.t*3),1)
    dest.set(bytes.subarray(pos,pos+g.t),offset+m)
    pos+=g.t
  }
  if (pos!==bytes.length) throw Error('校园模型数据不完整')
  return {meta,bin,offset}
}

const vert=`
attribute vec4 paint;
uniform mat4 sunMatrix;
uniform mat4 actorMatrix;
uniform mat4 topMatrix;
varying vec3 vPosition;
varying vec3 vNormal;
varying vec4 vPaint;
varying vec3 vSun;
varying vec3 vCast;
varying vec3 vTop;
void main(){
    mat4 model=modelMatrix;
    #ifdef USE_INSTANCING
      model=model*instanceMatrix;
    #endif
    vec4 world=model*vec4(position,1.);
    vPosition=world.xyz;
    vNormal=normalize(mat3(model)*normal);
    vPaint=paint;
    #ifdef USE_INSTANCING_COLOR
      if(vPaint.a>.048&&vPaint.a<.054)vPaint.rgb=instanceColor;
    #endif
    vSun=(sunMatrix*world).xyz*.5+.5;
    vCast=(actorMatrix*world).xyz*.5+.5;
    vTop=(topMatrix*world).xyz*.5+.5;
    gl_Position=projectionMatrix*viewMatrix*world;
}`

const frag=`
uniform sampler2D sunDepth;
uniform sampler2D actorDepth;
uniform float actorPx;
uniform sampler2D topDepth;
uniform float night;
uniform float season;
uniform float blossom;
uniform float focus;
uniform float onFoot;
uniform float aerial;
uniform float dynamicPart;
uniform float leaves;
uniform vec3 nearest[8];
uniform vec3 flood;
uniform vec4 squareAxes;
uniform float px;
uniform float lampTime;
uniform vec3 lightPosition;
uniform vec3 sight;
varying vec3 vPosition;
varying vec3 vNormal;
varying vec4 vPaint;
varying vec3 vSun;
varying vec3 vCast;
varying vec3 vTop;
float grain(vec2 p){
  vec3 p3=fract(vec3(p.xyx)*.1031);
  p3+=dot(p3,p3.yzx+33.33);
  return fract((p3.x+p3.y)*p3.z);
}
float grainField(vec2 uv){
  vec2 xy=floor(uv),f=fract(uv);
  f=f*f*(3.-2.*f);
  return mix(mix(grain(xy),grain(xy+vec2(1.,0.)),f.x),
             mix(grain(xy+vec2(0.,1.)),grain(xy+1.),f.x),f.y);
}
float occ(vec2 p) {
  float diff=(vTop.z-texture2D(topDepth,vTop.xy+p).x)*300.;
  return smoothstep(0.8,7.,diff);
}
float pcfs(vec2 off,float bias){
    vec2 uv = vSun.xy + off*px;
    return step(texture2D(sunDepth,uv).x+bias,vSun.z);
}
void main(){
  vec3 n=normalize(vNormal)*(gl_FrontFacing?1.:-1.);
  float up=clamp(n.y,0.,1.);
  float lambert=max(0.,dot(n,lightPosition));
  float ambient=.0;
  float role=floor(vPaint.a*255.+.5);
  vec3 b=vPaint.rgb;
  if(season==1. && blossom>.5 && vPosition.y>3.42){
    float petal=grainField(vPosition.xz*1.9+vPosition.y*.6);
    float clusters=grainField(vPosition.xz*.36+vPosition.y*.13);
    vec3 flower=mix(vec3(.415,.32,.708),vec3(.894,.754,1.),.23*clusters+.57*petal+.20*up);
    b=mix(b,flower,smoothstep(.115,.53,clusters+.22*up)*.97);
  }
  float bias=.00020+.00033*(1.-lambert);
  float sh=pcfs(vec2(0.),bias)*2.;
  sh+=pcfs(vec2(-1.24,-.42),bias)+pcfs(vec2(.95,.63),bias)+pcfs(vec2(-.42,.94),bias);
  sh+=pcfs(vec2(.43,-1.29),bias)+pcfs(vec2(1.72,-.58),bias)+pcfs(vec2(-.67,-1.73),bias);
  sh+=pcfs(vec2(-1.5,.82),bias)+pcfs(vec2(.63,1.65),bias);
  sh=sh*.10;
  if(onFoot>.5&&night<.98&&dynamicPart<.5&&vPosition.y<3.2){
    float edge=max(abs(vCast.x-.5),abs(vCast.y-.5));
    if(edge<.5){
      float test=vCast.z-.00038;
      vec2 s=vec2(1.04,.46)*actorPx;
      float moving=step(texture2D(actorDepth,vCast.xy).x,test)*2.;
      moving+=step(texture2D(actorDepth,vCast.xy+s).x,test)+step(texture2D(actorDepth,vCast.xy-s).x,test);
      moving+=step(texture2D(actorDepth,vCast.xy+vec2(-s.y,s.x)).x,test)+step(texture2D(actorDepth,vCast.xy+vec2(s.y,-s.x)).x,test);
      sh=max(sh,moving*.156*(1.-smoothstep(.415,.499,edge))*(1.-night));
    }
  }
  vec2 p=vec2(.00145,.00197);
  if(vPosition.y>-.6){
    ambient=occ(vec2(p.x,0.))+occ(vec2(-p.x,0.))+occ(vec2(0.,p.y))+occ(vec2(0.,-p.y));
    ambient=ambient*.144+.106*(occ(p*2.4)+occ(-p*2.4)+occ(vec2(p.x,-p.y)*2.4)+occ(vec2(-p.x,p.y)*2.4));
    ambient*=.43+.57*up;
  }
  if(season==3.)sh*=.28;
  vec3 color=b*(vec3(.743,.812,.863)+.06*up+vec3(.353,.29,.192)*lambert*(1.-sh));
  color*=vec3(1.)-vec3(.30,.25,.21)*ambient;
  color*=1.+.042*max(dot(n,vec3(-.33,.36,-.7)),0.);
  // A restrained teal shadow and blue-hour tint keep the roads legible.
  color=mix(color,color*vec3(.29,.407,.595)+vec3(.012,.028,.066)*(.76+up*.24),night);
  if(role>0.5 && role<6.5){
    float reflection=pow(1.-abs(dot(onFoot==1.?normalize(cameraPosition-vPosition):sight,n)),2.);
    color+=vec3(.04,.098,.115)*reflection*(1.-.56*night);
    if(role<4.5) {
        float lit=step(2.5,role);
        color=mix(color,role>3.5?vec3(1.,.876,.58):vec3(.98,.625,.28),night*.85*lit);
    }
  }
  if(role==21.){
    float facing=abs(dot(n,normalize(cameraPosition-vPosition)));
    float ribs=.92+.08*cos(vPosition.y*69.);
    color=mix(color,b*(.81+.28*facing)*ribs+vec3(.17,.119,.044)*facing,night);
  }
  if(role==18.)color=mix(color,vec3(1.,.9,.62),night*.95);
  if(role==19.)color=mix(color,vec3(1.,.22,.078),night*.91);
  if(role==7.){
      color=mix(vec3(1.,.92,.70),vec3(1.,.78,.33),night);
  }
  if(role==8.) {
      vec2 uv=vPosition.xz;
      float rip=sin(uv.x*.86+uv.y*1.6+.8*lampTime)*sin(uv.x*.38-uv.y*1.37+.42*lampTime);
      color=mix(color,vec3(.51,.846,.861)*(1.-night*.71),.12+.056*rip);
      color+=.055*smoothstep(.71,.98,rip)*(1.-night*.75);
  }
  if(role==9.){
      color=mix(color,vec3(.17,.25,.30),night*.36);
  }
  color=mix(color,vec3(1.,.69,.39),focus*.112);
  color+=vec3(.039,.015,.001)*focus;
  if(aerial>.5){
    vec3 ray=cameraPosition-vPosition;
    float d=length(ray);
    vec2 uv=vPosition.xz;
    float grainy=grainField(uv*.29+vPosition.y*.27)-.5;
    float detail=grainField(uv*1.3+vPosition.y*.81)-.5;
    if(leaves>.5||role==12.){
      float canopy=grainField(uv*.088);
      color*=vec3(.715,.859,.853)*(.895+canopy*.163+.293*grainy+.184*detail);
      if(leaves>.5)color+=vec3(.142,.13,.046)*up*canopy*(1.-sh)*(1.-night);
    }else if(role==9.){
      color*=.813+.113*grainy+.065*detail;
    }else if(role==8.){
      color=mix(color,vec3(.093,.371,.402)*(.93+.125*grainy),.53*(1.-night));
    }else if(role>0.&&role<7.){
      float glint=pow(max(0.,dot(reflect(-normalize(ray),n),lightPosition)),14.);
      color+=vec3(.43,.37,.24)*glint*(1.-night);
    }else color*=.951+.079*grainy+.051*detail;
    float cloud=smoothstep(.32,.91,grainField(uv*.003+lampTime*.002));
    color*=1.-.178*cloud*(1.-night);
    color*=1.036-.24*sh*(1.-night)-ambient*.149;
    color+=vec3(.064,.021,-.018)*lambert*(1.-sh)*(1.-night);
    color=mix(color,mix(vec3(.8,.864,.892),vec3(.084,.137,.221),night),
      1.-exp(-pow(max(0.,d-114.)/1204.,1.55)));
    color+=.021*(grain(gl_FragCoord.xy)-.5);
  }
  if(onFoot>.5){
    vec3 ray=vPosition-cameraPosition;
    float d=length(ray),close=1.-smoothstep(28.,121.,d);
    vec3 unitRay=ray/max(d,.0001);
    if(leaves>.5 && d<6.6 && (leaves>1.5 || vPosition.y>1.75)){
      // A low bough between the chase camera and the player should not hide the action.
      float coverage=smoothstep(4.27,6.52,d);
      if(grain(gl_FragCoord.xy)>coverage)discard;
    }
    if(dynamicPart<.5){
      float sun=max(0.,dot(unitRay,lightPosition));
      color*=vec3(.93,.923,.915)+.109*lambert-.122*sh;
      if(season==3. && up>.78 && (role==9.||role==11.) && d<98.){
        vec2 uv=vPosition.xz;
        float wet=smoothstep(.41,.612,grainField(uv*.36)+.13*grainField(uv*2.4));
        vec2 tile=uv*1.34;
        float h=grain(floor(tile)),age=fract(h+lampTime*1.26);
        float ring=length(fract(tile)-vec2(.32+h*.36,.68-h*.36));
        float ripple=(1.-smoothstep(.0,.023,abs(ring-age*.28)))*(1.-age);
        vec3 sky=mix(vec3(.76,.87,.92),vec3(.19,.29,.401),night);
        float grazing=pow(1.-abs(unitRay.y),3.);
        color=mix(color*.78,sky,.064+wet*(.105+grazing*.458)*(1.-ambient*.53));
        color+=vec3(.18,.23,.24)*ripple*wet*(1.-smoothstep(8.,18.,d));
      }
      if(d<120.){
        vec2 uv=up>.62?vPosition.xz:vec2(dot(vPosition.xz,vec2(n.z,-n.x)),vPosition.y);
        float sand=grain(floor(uv*22.6))-.5;
        color+=sand*.024*close*(1.-.64*night);
        if(role==14.){
          vec2 stone=vec2(vPosition.x+vPosition.y*.42+vPosition.z*.14,vPosition.y*.56+vPosition.z*.17);
          float strata=grainField(stone*1.8)+.39*grainField(stone*6.3)+.23*grainField(stone*15.5);
          float veins=1.-smoothstep(.02,.066,abs(strata-.72));
          color*=1.+close*((strata-.81)*.51+veins*.31+sand*.12);
        }
        if(role==15.||role==16.||role==17.){
          vec3 reflected=reflect(unitRay,n);
          float highlight=pow(max(dot(reflected,lightPosition),0.),26.);
          float rim=smoothstep(-.25,.7,reflected.y);
          color+=close*(.32*highlight+.109*rim)*(1.-night*.77);
          if(role==15.)color+=vec3(.05,.055,.06)+night*vec3(.32,.26,.19);
          if(role==16.)color+=vec3(.13,.012,.007)+night*vec3(.25,.047,.008);
          if(role==17.)color+=close*(.065*sand+.033*(grainField(uv*2.7)-.5))*(1.-night*.5);
        }
        if(role==10.&&up<.25){
          vec2 bUV=uv*vec2(2.46,5.77);
          bUV.x+=mod(floor(bUV.y),2.)*.5;
          vec2 gUV=abs(fract(bUV)-.5);
          float seam=max(smoothstep(.46,.5,gUV.x),smoothstep(.42,.5,gUV.y));
          color+=close*(.076*seam+.063*(grain(floor(bUV))-.5))*(1.-night*.61);
        }
        if(role==11.&&up>.6){
          vec2 p=abs(fract(uv*.94)-.5);
          float line=smoothstep(.481,.497,max(p.x,p.y));
          color*=1.+close*((grain(floor(uv*.94))-.5)*.047-line*.118);
        }
        if(role==12.&&up>.53){
          float patches=.46*sin(uv.x*.83+uv.y*.25)+.32*sin(uv.x*.18-uv.y*.51);
          color*=1.+close*(patches*.071+.115*(grain(floor(uv*7.))-.5));
        }
        if(role>=1.&&role<=6.&&up<.24){
          float skyRef=clamp(-unitRay.y*.61+.54,.0,.95);
          vec3 glaze=mix(vec3(.27,.49,.57),vec3(.62,.83,.89),skyRef);
          color=mix(color,glaze,.41*close*(1.-night));
          color+=vec3(.036,.048,.075)*sin(uv.y*2.05+uv.x*.26)*.5*close;
        }
      }
      if(role==8.){
        float r=pow(1.-abs(unitRay.y),3.);
        color=mix(color,vec3(.72,.87,.96)*(1.-night*.72),r*.55);
      }
      color+=vec3(.08,.055,.022)*pow(sun,8.)*(1.-night);
    }else color*=(1.04+.041*up)*(1.+.32*night);
    if(night>.025&&d<58.&&vPosition.y<8.){
      float fade=(1.-smoothstep(26.,58.,d))*night;
      float field=1.-smoothstep(.65,1.16,length((vPosition.xz-flood.xy)/flood.z));
      color+=fade*field*(b*vec3(.21,.214,.18)+vec3(.016,.028,.034));
      vec2 q=vPosition.xz-squareAxes.xy;
      if(abs(q.x)<31.&&abs(q.y)<36.){
        vec2 a=squareAxes.zw;
        vec2 uv=vec2(dot(q,a),dot(q,vec2(-a.y,a.x)));
        float fair=(1.-smoothstep(14.,19.,abs(uv.x)))*(1.-smoothstep(19.,28.,abs(uv.y+2.)));
        float wave=.5+.5*cos(uv.x*.649+uv.y*.354+lampTime*.37);
        vec3 tint=mix(vec3(.23,.125,.263),vec3(.72,.322,.132),wave);
        float silk=.77+.23*cos((uv.y+3.)*1.25);
        color+=fair*silk*tint*night*(.144+b*.788);
      }
      float warm=0.;
      for(int i=0;i<8;i++){
        vec3 diff=nearest[i]-vPosition;
        float pool=clamp(1.-dot(diff,diff)/167.,0.,1.);
        warm+=pool*pool*(.41+.64*up);
      }
      color+=fade*min(1.,warm)*vec3(.76,.46,.184)*(.16+b);
    }
    // Warm fill and a soft edge light on the cat's coat at portrait distance.
    if(role==20.){
      float rim=pow(1.-clamp(dot(n,-unitRay),0.,1.),3.);
      color=mix(color,b*(.78+.22*up)*vec3(1.,.93,.88),night*.56);
      color+=vec3(.112,.086,.056)*rim*(.5+.5*up);
    }
    float mist=1.-exp(-pow(max(0.,d-20.)/232.,1.47));
    vec3 air=mix(vec3(.921,.933,.87),vec3(.135,.211,.325),night);
    color=mix(color,air,mist);
  }
  if(season==2.){
    float beam=(1.-sh)*(.34*up+lambert*.66);
    vec3 warm=color*(vec3(.91,.708,.731)+beam*vec3(.475,.233,.034))+vec3(.054,.009,.047);
    if(aerial>.5||onFoot>.5){
      float d=distance(vPosition,cameraPosition);
      float haze=1.-exp(-d*(aerial>.5?.00094:.0034));
      warm=mix(warm,vec3(1.,.65,.459),haze*.79);
    }
    color=mix(warm,color,night);
  }else if(season==3.){
    float haze=(aerial>.5||onFoot>.5)?1.-exp(-distance(vPosition,cameraPosition)*(aerial>.5?.0017:.0061)):0.;
    vec3 dim=mix(vec3(.69,.791,.875),vec3(.128,.186,.27),night);
    color=mix(color*vec3(.76,.874,.944)+.012,dim,haze*.86);
  }
  gl_FragColor=vec4(color,1.);
}`
const season={value:0}
const role={ember:21,citrine:21,blossomPink:21,lagoon:21,scriptCream:18,lampRed:19,boulder:14,boulderD:14,boulderL:14,schist:14,gateChrome:15,gateFlame:16,polished:17,polished2:17,masonry:10,clay:10,terracotta:10,glassWing:5,jacket:13,brick:10,oxide:10,rose:10,coral:10,tile:11,paving:11,curb:11,alley:11,lawn:12,lawn2:12,lawn3:12,jade:5,jade2:6,window:1,win2:2,win3:3,window4:4,glass:5,aqua:6,blue:6,light:7,water:8,road:9,asphalt:9}
const touchScreen=matchMedia('(pointer: coarse)').matches||navigator.maxTouchPoints>0
function depthPass(renderer,scene,origin,sun) {
  const size=Math.min(renderer.capabilities.maxTextureSize,touchScreen?(sun?2048:1024):sun?(innerWidth<740?2048:4096):2048)
  const rt= new T.WebGLRenderTarget(size,size,{format:T.RedFormat,minFilter:T.NearestFilter,magFilter:T.NearestFilter,generateMipmaps:false})
  rt.depthTexture=new T.DepthTexture(size,size,T.UnsignedIntType)
  const w=sun?1950:1560,h=sun?1740:1120
  const camera=new T.OrthographicCamera(-w/2,w/2,h/2,-h/2,sun?100:0,sun?3200:300)
  if(sun)camera.position.copy(origin).addScaledVector(sun,1600)
  else{camera.position.copy(origin);camera.position.y=150;camera.up.set(0,0,-1)}
  camera.lookAt(origin)
  camera.updateMatrixWorld()
  const matrix=new T.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse)
  scene.overrideMaterial=new T.MeshDepthMaterial({side:T.DoubleSide,colorWrite:false})
  renderer.setRenderTarget(rt)
  renderer.render(scene,camera)
  renderer.setRenderTarget(null)
  scene.overrideMaterial.dispose()
  scene.overrideMaterial=null
  return {rt,matrix,size}
}
function softBase(view,data) {
  // Canvas shadow is cast from the actual contour, so it follows every view.
  let cn=document.createElement('canvas');cn.width=1536;cn.height=1120
  const p=cn.getContext('2d')
  p.fillStyle='#1f4b4d';p.shadowColor='#204343';p.shadowBlur=32;p.shadowOffsetX=6;p.shadowOffsetY=12
  p.beginPath()
  data.outline.forEach(([x,y])=>p.lineTo(x-139,y-90))
  p.closePath();p.fill();p.shadowBlur=12;p.fill()
  const tex=new T.CanvasTexture(cn)
  const mat=new T.MeshBasicMaterial({map:tex,transparent:true,opacity:.26,depthWrite:false})
  const plane=new T.Mesh(new T.PlaneGeometry(cn.width,cn.height),mat)
  plane.position.set(907,-19.6,650);plane.rotation.x=-Math.PI/2
  view.add(plane)
  return plane
}
// One depth-tested halo batch for the silk lanterns. The actual ribs and
// lantern bodies are Blender meshes. Offset each glow to the near silk panel.
function lanternBloom(lights,{night,lampTime}){
  const g=new T.BufferGeometry()
  const palette=[[1,.17,.039],[1,.56,.11],[1,.179,.467],[.07,.74,1]]
  g.setAttribute('position',new T.Float32BufferAttribute(lights.flatMap(q=>q.slice(0,3)),3))
  g.setAttribute('tint',new T.Float32BufferAttribute(lights.flatMap(q=>[...palette[q[3]],q[4]]),4))
  return new T.Points(g,new T.ShaderMaterial({
    transparent:true,depthWrite:false,blending:T.AdditiveBlending,
    uniforms:{night,lampTime},vertexShader:`
      attribute vec4 tint;
      uniform float night,lampTime;
      varying vec4 light;
      void main(){
        vec4 pos=modelViewMatrix*vec4(position,1.);
        float r=tint.w;
        float d=max(1.,-pos.z);
        pos.xyz*=1.-r*.46/d;
        gl_Position=projectionMatrix*pos;
        gl_PointSize=clamp(2250.*r/d,3.,213.);
        light=vec4(tint.rgb,night*(.7+.12*sin(lampTime*1.88+position.x))*(1.-smoothstep(90.,225.,d)));
      }`,fragmentShader:`
      varying vec4 light;
      void main(){
        float d=distance(gl_PointCoord,vec2(.5));
        gl_FragColor=vec4(light.rgb,light.a*exp(-8.6*d)*(1.-smoothstep(.31,.49,d)));
      }`
  }))
}
function engine(data,mount){
  const {meta,bin,offset}=data
  const renderer=new T.WebGLRenderer({alpha:true,antialias:true,powerPreference:'high-performance',preserveDrawingBuffer:true})
  renderer.setClearColor(0,0)
  const canvas=renderer.domElement
  canvas.setAttribute('aria-label',meta.school+'三维场景')
  canvas.tabIndex=0
  mount.append(canvas)
  const scene=new T.Scene(), camera=new T.OrthographicCamera(-1,1,1,-1,.1,5900)
  const sunlight=new T.Vector3(-.66,1,.66).normalize()
  const palette=Object.entries(meta.materials).map(([key,col])=>[...col.match(/../g).map(v=>parseInt(v,16)),role[key]||0])
  const uniforms={
    lightPosition:{value:sunlight},sight:{value:new T.Vector3()},season,
    night:{value:0},px:{value:0},sunMatrix:{value:new T.Matrix4()},topMatrix:{value:new T.Matrix4()},
    nearest:{value:Array.from({length:8},()=>new T.Vector3(-1000,0,-1000))},flood:{value:new T.Vector3(0,0,1)},
    actorDepth:{value:null},actorPx:{value:0},actorMatrix:{value:new T.Matrix4()},
    topDepth:{value:null},sunDepth:{value:null},lampTime:{value:0}
  }
  const models=new Map(),pickable=[],parts=new Map()
  const plaza=meta.festival
  uniforms.squareAxes={value:plaza?new T.Vector4(plaza.x,plaza.z,Math.cos(plaza.a*D),Math.sin(plaza.a*D)):new T.Vector4(-1000,-1000,1,0)}
  uniforms.onFoot={value:0}
  uniforms.aerial={value:0}
  const lamps=[]
  for(const {aim} of meta.market.stalls)lamps.push(aim[0],3.27,aim[1])
  for(const group of meta.groups){
    const [pv,pi,pr]=group.offsets.map(s=>s+offset)
    const raw=new Float32Array(bin,pv,group.v*3)
    const idx=group.v>65535?new Uint32Array(bin,pi,group.t*3):new Uint16Array(bin,pi,group.t*3)
    const cols=new Uint8Array(bin,pr,group.t)
    const positions=new Float32Array(group.t*9),paint=new Uint8Array(group.t*12)
    for(let k=0;k<group.t;k++){
      const col=palette[cols[k]]
      for(let j=0;j<3;j++){
        const i=k*3+j,u=idx[i]*3
        positions[i*3]=raw[u]; positions[i*3+1]=raw[u+2]; positions[i*3+2]=-raw[u+1]
        paint.set(col,i*4)
      }
    }
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.BufferAttribute(positions,3))
    g.setAttribute('paint',new T.BufferAttribute(paint,4,true))
    g.computeVertexNormals();g.computeBoundingBox();g.computeBoundingSphere()
    const leaves=group.name.startsWith('树 · ')?1:group.name==='草地花境与灌木'?2:0
    const blossom=leaves===1&&[1,6,7,8,11].includes(+group.name.slice(-2))
    const m=new T.ShaderMaterial({vertexShader:vert,fragmentShader:frag,side:T.DoubleSide,uniforms:{...uniforms,blossom:{value:+blossom},leaves:{value:leaves},focus:{value:0},dynamicPart:{value:group.actor?1:0}}})
    if(group.actor){parts.set(group.actor,{g,m});continue}
    const isInstance=group.instances.length>1
    const mesh=isInstance?new T.InstancedMesh(g,m,group.instances.length):new T.Mesh(g,m)
    const dummy=new T.Object3D()
    group.instances.forEach(([x,y,z,r,sx,sy,sz],i)=>{
      const ob=isInstance?dummy:mesh
      ob.position.set(x+meta.ox,z,meta.oy-y)
      ob.rotation.y=r
      ob.scale.set(sx,sz,sy);ob.updateMatrix()
      if(isInstance)mesh.setMatrixAt(i,ob.matrix)
      if(group.name==='庭灯')lamps.push(x+meta.ox,z+6.1,meta.oy-y)
    })
    mesh.name=group.name
    if(group.place){
       mesh.userData.poi=group.place
       if(!models.has(group.place))models.set(group.place,[])
       models.get(group.place).push(mesh);pickable.push(mesh)
    }
    scene.add(mesh)
  }
  const origin=new T.Vector3(901,0,659)
  const light=depthPass(renderer,scene,origin,sunlight), top=depthPass(renderer,scene,origin,null)
  uniforms.sunMatrix.value=light.matrix;uniforms.sunDepth.value=light.rt.depthTexture;uniforms.px.value=1/light.size
  uniforms.topMatrix.value=top.matrix;uniforms.topDepth.value=top.rt.depthTexture
  const base=softBase(scene,meta)
  const glow=new T.Points(
    new T.BufferGeometry().setAttribute('position',new T.Float32BufferAttribute(lamps,3)),
    new T.ShaderMaterial({transparent:true,blending:T.AdditiveBlending,depthWrite:false,
      uniforms:{size:{value:6},night:uniforms.night},vertexShader:`
        uniform float size;
        void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_PointSize=size;}`,
      fragmentShader:`
        uniform float night;
        void main(){
          float d=distance(gl_PointCoord,vec2(.5));
          float a=(.54*exp(-d*7.8)+.84*exp(-d*d*360.))*(1.-smoothstep(.4,.5,d));
          gl_FragColor=vec4(1.,.658,.29,a*night);
        }`}))
  scene.add(glow)
  if(meta.festival){
    for(const {x,z} of Object.values(meta.festival.stops))lamps.push(x,2.954,z)
    scene.add(lanternBloom(meta.festival.lamps,uniforms))
  }
  function resize(){
    const drive=uniforms.onFoot.value>0
    const ratio=drive
      ?Math.min(innerWidth<750?1.65:1.35,Math.max(devicePixelRatio,1),Math.sqrt((touchScreen?1180000:2260000)/(innerWidth*innerHeight)))
      :Math.min(touchScreen?2:2.3,Math.max(devicePixelRatio,1.44),Math.sqrt((touchScreen?1620000:5200000)/(innerWidth*innerHeight)))
    // Changing DPR separately allocates a full buffer at the previous viewport size.
    if(canvas.width===Math.floor(innerWidth*ratio)&&canvas.height===Math.floor(innerHeight*ratio)&&renderer.getPixelRatio()===ratio)return
    canvas.style.width=innerWidth+'px';canvas.style.height=innerHeight+'px'
    renderer.setDrawingBufferSize(innerWidth,innerHeight,ratio)
  }
  resize()
  const ray=new T.Raycaster()
  function hit(x,y,from=camera){
    ray.setFromCamera(new T.Vector2(x/innerWidth*2-1,1-y/innerHeight*2),from)
    return ray.intersectObjects(pickable,false)[0]?.object.userData.poi
  }
  function isVisible(point,name){
    const direction=point.clone().sub(eye.position)
    ray.set(eye.position,direction.normalize())
    ray.far=eye.position.distanceTo(point)
    const obstacle=ray.intersectObjects(pickable,false)[0]?.object
    ray.far=Infinity
    return !obstacle||obstacle.userData.poi===name
  }
  let lastFocus,lastHover
  function focus(selected,hovered){
    if(lastFocus===selected && lastHover===hovered)return
    models.forEach((meshes,n)=>meshes.forEach(m=>m.material.uniforms.focus.value=n===selected?1:n===hovered?.68:0))
    lastFocus=selected;lastHover=hovered
  }
  function frame(view,time){
    if(drift)drift.visible=false
    const {a,e,x,y,z,span,night}=view
    const f=uniforms.sight.value.set(Math.sin(a)*Math.cos(e),Math.sin(e),Math.cos(a)*Math.cos(e))
    camera.position.set(x,z,y).addScaledVector(f,2850)
    camera.lookAt(x,z,y)
    camera.top=span/2;camera.bottom=-span/2;camera.right=span*.5*innerWidth/innerHeight;camera.left=-camera.right
    camera.updateProjectionMatrix()
    uniforms.night.value=night;uniforms.lampTime.value=time*.001
    base.material.opacity=.26+.27*night
    glow.visible=night>.001;glow.material.uniforms.size.value=Math.max(6,Math.min(70,11*canvas.height/span))
    renderer.render(scene,camera)
  }
  let surround,drift
  function weather(camera){
    const on=season.value===1&&camera.position.y<23||season.value===3
    if(on&&!drift){
      drift=campusDrift(uniforms)
      scene.add(drift)
    }
    if(!drift)return
    drift.visible=on
    drift.position.copy(camera.position)
    drift.material.uniforms.height.value=canvas.height
    drift.geometry.setDrawRange(0,season.value===3?2000:255)
  }
  function setAir(active){
    if(active&&!surround){
      surround=campusSurroundings(meta,uniforms.night)
      scene.add(surround)
    }
    surround.visible=active
    base.visible=!active
    uniforms.aerial.value=active?1:0
    focus(null,null)
    resize()
  }
  function flyover(camera,night,t){
    uniforms.night.value=night;uniforms.lampTime.value=t
    camera.getWorldDirection(uniforms.sight.value).negate()
    weather(camera)
    glow.visible=night>.01;glow.material.uniforms.size.value=clamp(660/camera.position.y,5,14)
    renderer.render(scene,camera)
  }
  const vec=new T.Vector3()
  function project(x,y,z=0){
    vec.set(x,z,y).project(camera)
    return [(vec.x+1)*innerWidth/2,(1-vec.y)*innerHeight/2]
  }
  const eye=new T.PerspectiveCamera(60,1,.165,720)
  const live=new T.Group()
  scene.add(live);live.visible=false
  // Only the animated meshes are rendered again. Campus buildings and trees
  // retain their fixed, campus-wide shadow maps.
  const localCamera=new T.OrthographicCamera(-22,22,22,-22,6,94)
  localCamera.layers.set(1)
  const shadowMaterial=new T.MeshDepthMaterial({side:T.DoubleSide,colorWrite:false})
  const localTarget=new T.Vector3()
  let localMap
  function actorShadows(){
    if(!localMap){
      const n=innerWidth<750?896:1536
      localMap=new T.WebGLRenderTarget(n,n,{format:T.RedFormat,minFilter:T.NearestFilter,magFilter:T.NearestFilter,generateMipmaps:false})
      localMap.depthTexture=new T.DepthTexture(n,n,T.UnsignedIntType)
      uniforms.actorDepth.value=localMap.depthTexture
      uniforms.actorPx.value=1/n
    }
    eye.getWorldDirection(localTarget)
    localTarget.multiplyScalar(9).add(eye.position)
    localTarget.y=1
    localCamera.position.copy(localTarget).addScaledVector(sunlight,50)
    localCamera.lookAt(localTarget);localCamera.updateMatrixWorld()
    uniforms.actorMatrix.value.multiplyMatrices(localCamera.projectionMatrix,localCamera.matrixWorldInverse)
    scene.overrideMaterial=shadowMaterial
    renderer.setRenderTarget(localMap)
    renderer.render(scene,localCamera)
    renderer.setRenderTarget(null)
    scene.overrideMaterial=null
  }
  let field,sky
  function setPlay(active) {
    if(active&&!field){
      field=terrain(data)
      sky=campusSky(uniforms.night)
      live.add(sky)
    }
    live.visible=active
    uniforms.onFoot.value=active?1:0
    base.visible=!active
    focus(null,null)
    resize()
    return field
  }
  const stadiums=meta.points.filter(p=>p.style==='track'||p.style==='five'||meta.courts.some(q=>q.name===p.name))
  let lx=-100,lz=-100
  function localLights(){
    const {x,z}=eye.position
    if((x-lx)**2+(z-lz)**2<1.8)return
    lx=x;lz=z
    const close=[]
    for(let i=0;i<lamps.length;i+=3){
      const d=(x-lamps[i])**2+(z-lamps[i+2])**2
      if(d<2304)close.push([d,i])
    }
    close.sort((a,b)=>a[0]-b[0])
    uniforms.nearest.value.forEach((q,k)=>{
      if(close[k])q.fromArray(lamps,close[k][1])
      else q.set(-1000,0,-1000)
    })
    let score=Infinity
    for(const p of stadiums){
      const r=Math.max(p.w,p.d)*.56,d=Math.hypot(p.x-x,p.y-z)/r
      if(d<score){uniforms.flood.value.set(p.x,p.y,r);score=d}
    }
  }
  function viewGround(time,night,portrait){
    if(night>.025)localLights()
    uniforms.night.value=night
    uniforms.lampTime.value=time
    glow.visible=night>.002
    glow.material.uniforms.size.value=Math.min(canvas.height*.084,116)
    eye.aspect=portrait?1:innerWidth/innerHeight
    eye.updateProjectionMatrix()
    if(night<.98)actorShadows()
    sky.position.copy(eye.position)
    weather(eye)
    if(portrait)portrait(renderer,scene,eye)
    else renderer.render(scene,eye)
  }
  return {canvas,scene,camera,frame,resize,hit,project,focus,parts,live,eye,setPlay,viewGround,isVisible,renderer,setAir,flyover}
}


// The sky is drawn at infinity behind the model. Two ridgelines close the edge
// of the presentation base when the camera is at pedestrian height.
function campusSky(night){
  const sky=new T.Mesh(new T.SphereGeometry(500,44,28),new T.ShaderMaterial({
    side:T.BackSide,depthWrite:false,uniforms:{night,season},vertexShader:`
      varying vec3 dir;
      void main(){
        dir=position;
        gl_Position=(projectionMatrix*vec4(mat3(viewMatrix)*position,1.)).xyww;
      }`,
    fragmentShader:`
      uniform float night;
      uniform float season;
      varying vec3 dir;
      float hash(vec2 p){vec3 a=fract(vec3(p.xyx)*.1031);a+=dot(a,a.yzx+33.3);return fract((a.x+a.y)*a.z);}
      float noise(vec2 p){
        vec2 u=fract(p);u=u*u*(3.-2.*u);
        vec2 a=floor(p);
        return mix(mix(hash(a),hash(a+vec2(1,0)),u.x),mix(hash(a+vec2(0,1)),hash(a+vec2(1,1)),u.x),u.y);
      }
      float skyNoise(vec2 p){return .52*noise(p)+.26*noise(2.13*p)+.135*noise(4.41*p)+.085*noise(9.17*p);}
      void main(){
        vec3 v=normalize(dir);
        float y=max(v.y,0.),light=max(0.,dot(v,normalize(vec3(-.66,1.,.66))));
        vec3 horizon=mix(vec3(.99,.96,.859),vec3(.135,.23,.39),night);
        vec3 top=mix(vec3(.193,.61,.916),vec3(.031,.06,.177),night);
        vec3 color=mix(horizon,top,1.-exp(-y*3.58));
        if(season==2.){
          vec3 gold=mix(vec3(1.,.819,.5),vec3(.961,.461,.371),smoothstep(.03,.294,y));
          color=mix(mix(gold,vec3(.204,.209,.482),smoothstep(.165,.672,y)),color,night);
          light=max(0.,dot(v,normalize(vec3(-.66,.162,.66))));
        }else if(season==3.){
          color=mix(vec3(.489,.613,.721)+.21*(1.-y),vec3(.08,.128,.209),night);
          light=0.;
        }
        if(v.y>.02){
          float cloud=skyNoise(v.xz/(y+.068)*1.78+vec2(9,46));
          vec3 vapor=season==2.?mix(vec3(1.,.83,.54),vec3(.66,.37,.58),smoothstep(.24,.61,y)):vec3(1.,.989,.94);
          if(season==3.)vapor=vec3(.381,.447,.546);
          color=mix(color,mix(vapor,vec3(.191,.24,.405),night),smoothstep(.489,.7,cloud)*smoothstep(.061,.206,y)*.92);
          vec2 stars=v.xz/(y+.54)*282.;
          float star=step(.9967,hash(floor(stars)))*(1.-smoothstep(.03,.26,length(fract(stars)-.5)));
          color+=night*star;
        }
        color+=mix(vec3(1.,.906,.688),vec3(.45,.54,.78),night)*(pow(light,14.)*.291+pow(light,180.)*.329+smoothstep(.9989,.9991,light));
        if(season==2.)color+=vec3(.45,.068,.013)*pow(light,5.)*(1.-night);
        if(v.y<.21){
          float ridge=.012+.139*skyNoise(v.xz*6.48+1.47);
          float ridge2=.008+.092*skyNoise(v.xz*7.31+23.8);
          color=mix(color,mix(vec3(.704,.81,.827),vec3(.121,.189,.309),night),1.-smoothstep(ridge,ridge+.002,v.y));
          color=mix(color,mix(vec3(.561,.727,.711),vec3(.074,.124,.19),night),1.-smoothstep(ridge2,ridge2+.002,v.y));
          color=mix(color,mix(vec3(.621,.716,.56),vec3(.081,.13,.152),night),1.-smoothstep(-.041,.008,v.y));
          if(season==2.)color=mix(color,vec3(.53,.29,.36),.52*(1.-night)*(1.-smoothstep(ridge,ridge+.016,v.y)));
        }
        gl_FragColor=vec4(color,1.);
      }`
  }))
  sky.frustumCulled=false
  sky.renderOrder=-5
  return sky
}
// Horizontal collision / contact-height field, rasterised from the same Blender
// triangles used for rendering. Each cell represents a quarter model unit.
function terrain({meta,bin,offset}){
  const o=meta.outline, xmin=Math.floor(Math.min(...o.map(p=>p[0])))-2,ymin=Math.floor(Math.min(...o.map(p=>p[1])))-2
  const w=Math.ceil(Math.max(...o.map(p=>p[0]))-xmin+2)*4,h=Math.ceil(Math.max(...o.map(p=>p[1]))-ymin+2)*4
  const heights=new Uint8Array(w*h)
  // Shrubs are passable, but avoid putting encounters or cameras inside one.
  const foliage=new Set()
  const green=(x,z)=>foliage.has(Math.floor(x)+Math.floor(z)*2048)
  function stamp(x,y,code){
    const i=Math.floor(x),j=Math.floor(y)
    if(i>=0&&i<w&&j>=0&&j<h&&heights[i+w*j]<code)heights[i+w*j]=code
  }
  // Paint narrow vertical walls as segments, even when thinner than one cell.
  function edge(x,y,u,v){
    const n=Math.ceil(Math.max(Math.abs(x-u),Math.abs(y-v)))||1
    for(let i=0;i<=n;i++)stamp(x+(u-x)*i/n,y+(v-y)*i/n,255)
  }
  function face(x0,y0,x1,y1,x2,y2,code){
    if(y0>y1){let x=x1,y=y1;x1=x0;y1=y0;x0=x;y0=y}
    if(y1>y2){let x=x1,y=y1;x1=x2;y1=y2;x2=x;y2=y}
    if(y0>y1){let x=x1,y=y1;x1=x0;y1=y0;x0=x;y0=y}
    if(code===255){
      edge(x0,y0,x1,y1);edge(x1,y1,x2,y2);edge(x2,y2,x0,y0)
    }
    const top=Math.max(0,Math.ceil(y0-.5)),bottom=Math.min(h-1,Math.floor(y2-.5))
    if(top>bottom||y0===y2)return
    const ab=(x1-x0)/(y1-y0||1),ac=(x2-x0)/(y2-y0),bc=(x2-x1)/(y2-y1||1)
    for(let i=top;i<=bottom;i++){
      const a=x0+(i+.5-y0)*ac,b=i+.5<y1?x0+(i+.5-y0)*ab:x1+(i+.5-y1)*bc
      const start=i*w+Math.max(0,Math.ceil(Math.min(a,b)-.5)),end=i*w+Math.min(w-1,Math.floor(Math.max(a,b)-.5))
      for(let j=start;j<=end;j++)if(heights[j]<code)heights[j]=code
    }
  }
  const wet=Object.keys(meta.materials).indexOf('water')
  for(const g of meta.groups){
    if(g.actor)continue
    const [pv,pi,pr]=g.offsets.map(i=>i+offset)
    const pos=new Float32Array(bin,pv,g.v*3),idx=g.v>65535?new Uint32Array(bin,pi,g.t*3):new Uint16Array(bin,pi,g.t*3)
    const cols=new Uint8Array(bin,pr,g.t),P=new Float32Array(g.v*3)
    for(const [bx,by,z,r,sx,sy,sz] of g.instances){
      const x=4*(meta.ox+bx-xmin),y=4*(meta.oy-by-ymin),c=Math.cos(r),s=Math.sin(r)
      if(g.name==='围栏 · 铸铁栏片'){
        const dx=8*sx*c,dy=-8*sx*s
        edge(x-dx,y-dy,x+dx,y+dy)
        continue
      }
      if(g.name==='围栏 · 柱灯')continue
      if(g.name.startsWith('树 · ')||g.name==='庭灯'){
        const radius=g.name==='庭灯'?1.6:Math.max(1.12,sx*1.57)
        for(let j=-radius;j<=radius+.15;j+=.75)for(let k=-radius;k<=radius+.15;k+=.75)if(j*j+k*k<radius*radius+.16)stamp(x+j,y+k,255)
        continue
      }
      if(g.name==='草地花境与灌木'){
        // Each individual rounded shrub is a 6 by 3 ellipsoid (14 vertices).
        for(let j=0;j<pos.length;j+=42){
          const u=x*.25+xmin+pos[j],v=y*.25+ymin-pos[j+1],r=(pos[j+41]-pos[j+2])*.59+.33
          for(let k=Math.floor(v-r);k<=v+r;k++)for(let l=Math.floor(u-r);l<=u+r;l++)foliage.add(l+k*2048)
        }
        continue
      }
      for(let j=0;j<P.length;j+=3){
        P[j]=x+4*(pos[j]*sx*c-pos[j+1]*sy*s)
        P[j+1]=y-4*(pos[j]*sx*s+pos[j+1]*sy*c)
        P[j+2]=z+pos[j+2]*sz
      }
      for(let j=0,t=0;j<idx.length;j+=3,t++){
        const a=3*idx[j],b=3*idx[j+1],d=3*idx[j+2]
        const za=P[a+2],zb=P[b+2],zc=P[d+2]
        const low=Math.min(za,zb,zc),high=Math.max(za,zb,zc)
        if(low>2.31||high<-.23)continue
        const code=high>1.05||cols[t]===wet?255:Math.max(1,Math.round(32+high*160))
        face(P[a],P[a+1],P[b],P[b+1],P[d],P[d+1],code)
      }
    }
  }
  const cell=(x,y)=>{
    let i=Math.floor(4*(x-xmin)),j=Math.floor(4*(y-ymin))
    return i>=0&&i<w&&j>=0&&j<h?heights[i+j*w]:0
  }
  const level=(x,y)=>{const b=cell(x,y);return !b||b===255?0:(b-32)/160}
  const solid=(x,y)=>{const b=cell(x,y);return !b||b===255}
  const valid=(x,y,r=.38)=>{
    if(solid(x,y))return false
    for(let j=1;j<=Math.ceil(r/.26);j++){
      const a=r*j/Math.ceil(r/.26),n=Math.max(8,Math.ceil(a*18))
      for(let i=0;i<n;i++)if(solid(x+Math.cos(i*6.283185/n)*a,y+Math.sin(i*6.283185/n)*a))return false
    }
    return true
  }
  function nearby(x,y,r=.55,limit=14){
    if(valid(x,y,r))return [x,y]
    for(let dist=.32;dist<=limit;dist+=.32){
      const n=Math.ceil(16*dist)
      for(let i=0;i<n;i++){
        const u=x+dist*Math.cos(2*Math.PI*i/n),v=y+dist*Math.sin(2*Math.PI*i/n)
        if(valid(u,v,r))return [u,v]
      }
    }
    return null
  }
  return {w,h,xmin,ymin,heights,green,valid,cell,level,solid,nearby}
}

// A draw call per moving part, shared across everyone in view.
function characters(V){
  const up=new T.Vector3(0,1,0)
  const dummy=new T.Object3D(),matrix=new T.Matrix4()
  const batches=new Map()
  function batch(key){
    let b=batches.get(key)
    if(!b){
      const {g,m}=V.parts.get(key)
      const ob=new T.InstancedMesh(g,m,192)
      ob.name='动画 · '+key
      ob.layers.enable(1)
      ob.frustumCulled=false;ob.count=0
      ob.instanceMatrix.setUsage(T.DynamicDrawUsage)
      V.live.add(ob)
      b=ob;batches.set(key,b)
    }
    return b
  }
  const root=new T.Object3D()
  let parent=root.matrix
  const vec=(x,y,z)=>new T.Vector3(x,y,z)
  function at(x,z,height,yaw=0,lean=0,s=1){
    root.position.set(x,height,z);root.rotation.set(0,-yaw,lean,'YXZ')
    root.scale.setScalar(s)
    root.updateMatrix()
    parent=root.matrix
  }
  function place(key,p,quat,sx,sy,sz,color){
    const ob=batch(key)
    dummy.position.copy(p);dummy.quaternion.copy(quat);dummy.scale.set(sx,sy,sz)
    dummy.updateMatrix()
    matrix.multiplyMatrices(parent,dummy.matrix)
    ob.setMatrixAt(ob.count,matrix)
    if(color||ob.instanceColor)ob.setColorAt(ob.count,color||white)
    ob.count++
  }
  const white=new T.Color(.994,.616,.175),q=new T.Quaternion(),aux=new T.Euler()
  function part(key,x=0,y=0,z=0,rx=0,ry=0,rz=0,s=1,color=null){
    place(key,vec(x,y,z),q.setFromEuler(aux.set(rx,ry,rz,'YXZ')),s,s,s,color)
  }
  function link(key,a,b,color=null){
    const d=b.clone().sub(a),len=d.length()
    place(key,a,q.setFromUnitVectors(up,d.normalize()),1,len,1,color)
  }
  function joint(a,b,aim,segment){
    // Midpoint plus a pole vector, maintaining two equal-length limb segments.
    const d=b.clone().sub(a),h=Math.sqrt(Math.max(.0003,segment*segment-d.lengthSq()*.25))
    d.normalize()
    aim.addScaledVector(d,-d.dot(aim)).normalize()
    return a.clone().lerp(b,.5).addScaledVector(aim,h)
  }
  const texCan=document.createElement('canvas');texCan.width=texCan.height=100
  const c=texCan.getContext('2d'),grad=c.createRadialGradient(50,50,0,50,50,50)
  grad.addColorStop(0,'#17292dd9');grad.addColorStop(.61,'#1f23277a');grad.addColorStop(1,'#29363b00')
  c.fillStyle=grad;c.fillRect(0,0,100,100)
  const spots=new T.InstancedMesh(new T.PlaneGeometry(1,1),new T.MeshBasicMaterial({map:new T.CanvasTexture(texCan),transparent:true,opacity:.77,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2}),224)
  spots.name='接触影';spots.frustumCulled=false;V.live.add(spots)
  function shadow(x,z,y,yaw,w,d){
    dummy.position.set(x,y+.026,z)
    dummy.rotation.set(-Math.PI/2,-yaw,0,'YXZ')
    dummy.scale.set(w,d,1);dummy.updateMatrix()
    spots.setMatrixAt(spots.count++,dummy.matrix)
  }
  function begin(){
    for(const b of batches.values())b.count=0
    spots.count=0
  }
  function end(){
    for(const b of batches.values()){
      b.visible=b.count>0
      if(b.count){b.instanceMatrix.needsUpdate=true;if(b.instanceColor)b.instanceColor.needsUpdate=true}
    }
    spots.instanceMatrix.needsUpdate=true
  }
  // Walking motion, fixed at the sole on the planted half of each stride.
  function person(o,t,first=false){
    const {x,z,h,a,speed=0,phase=0,style='',mode=0,lean=0,air=0}=o
    const thief=style==='thief',guard=style==='guard',athlete=!!o.sport,wave=o.wave||0
    const color=o.color||white,energy=Math.min(1,Math.abs(speed)/1.7),run=clamp((Math.abs(speed)-2.3)/3.6,0,1)
    const pulse=Math.cos(phase*2),bob=.009*Math.sin(t*2.8+z)+(pulse*.033+.037)*energy*(1+run*.87)
    at(x,z,h+air,a,lean)
    const hip=vec(0,.875+bob,0)
    let tilt=-.052-.167*run,arms=.395
    if(o.pose)({tilt,arms}=o.pose(hip))
    const body=(u,v,w)=>vec(u,hip.y+Math.cos(tilt)*v-Math.sin(tilt)*w,hip.z+Math.sin(tilt)*v+Math.cos(tilt)*w)
    const head=body(0,.563,0)
    if(!first){
      part(o.vendor?'apron':o.teacher?'lecturer':thief?'thief':guard?'guard':athlete||o.singer?'kit':'chest',0,hip.y,hip.z,tilt,0,0,1,color)
      if(athlete)part('digit'+(o.jersey??7),0,hip.y,hip.z,tilt)
      const turn=wave>0&&!o.singer?-.43*wave:Math.sin(t*.98+o.x)*.12
      part('head',head.x,head.y,head.z,tilt*.29,turn)
      if(o.singer){
        const lips=o.singer
        lips.position.set(0,.078,-.187).applyEuler(aux).add(head).applyMatrix4(root.matrix)
        lips.quaternion.copy(root.quaternion).multiply(q)
      }
      if(!mode&&!guard&&!thief&&o.hair)part(o.hair,head.x,head.y,head.z,tilt*.29,turn,0,1,color)
      if(o.glasses)part(o.glasses,head.x,head.y,head.z,tilt*.29,turn)
      if(o.scarf)part('neckScarf',head.x,head.y-.051,head.z,tilt,0,0,1,o.notes)
      if(mode||guard||thief)part(guard?'cap':thief?'banditCap':'helmet',head.x,head.y,head.z,tilt*.29,turn)
    }
    for(const k of [-1,1]){
      const sy=Math.sin(phase)*k,cy=Math.cos(phase)*k
      let foot=vec(k*.106,.112+Math.max(0,-cy)*(.17+.24*run)*energy,sy*(.316+.152*run)*energy)
      let toe=Math.min(0,cy)*(.38+.57*run)*energy,angle=.085*k
      const shoulder=body(k*.204,.454,0)
      let wrist=vec(k*(.245+.069*run),shoulder.y-.516+energy*(.127+.19*run+sy*.091),shoulder.z-.062-sy*arms*energy-.102*run)
      if(air>.03){
        foot.set(k*.153,.28+.081*k,k*.275)
        wrist.set(k*.622,shoulder.y+.122*k,-.12)
      }
      if(o.limb)({foot,toe,wrist,angle}=o.limb(k,foot,toe,wrist,angle))
      if(!first){
        const from=hip.clone();from.x=.108*k
        const knee=joint(from,foot,vec(k*.105,0,-1),.421)
        link(athlete?'shorts':'thigh',from,knee,color)
        link(athlete?'stocking':'shin',knee,foot,color)
        part('shoe',foot.x,foot.y,foot.z,toe,angle)
      }
      if(wave>0&&k===1)wrist.lerp(vec(.4+Math.sin(t*11)*.127,hip.y+.874,-.136),wave)
      if(o.handLight&&k===1&&!mode&&!first){
        wrist.set(.528,hip.y+.228+.032*cy,-.247-sy*.086*energy)
        const hinge=o.handLight
        hinge.visible=true;hinge.position.copy(wrist).applyMatrix4(root.matrix)
        hinge.rotation.set(.11*energy*sy,-a+.21*Math.sin(2*t),.052*cy,'YXZ')
      }
      if(o.snack&&k===-1&&!mode&&!first){
        wrist.set(-.303,hip.y+.236-.045*energy,-.312+.024*sy)
        part(o.snack,wrist.x,wrist.y+.047,wrist.z-.042,0,.22,0,1,o.snackColor||color)
      }
      if(o.teacher&&k===-1){
        wrist.set(-.162,hip.y+.151,-.259)
        part('notes',-.157,hip.y+.214,-.235,-.19,.14,.18,1,o.notes)
      }
      if(((thief&&!o.returned)||o.recovered)&&k===-1){
        wrist.set(-.353,hip.y+.103+.04*cy,-.219)
        part('bag',wrist.x,wrist.y-.475,wrist.z,.157*sy)
      }
      if(!first||mode){
        const elbow=joint(shoulder,wrist,vec(k*.55,-.59,.9),.313)
        const sleeves=guard||thief
        if(!first)link(sleeves?'guardSleeve':athlete?'teamSleeve':'upper',shoulder,elbow,color)
        link(sleeves?'guardArm':athlete?'teamArm':'lower',elbow,wrist,color)
      }
    }
    shadow(x,z,h,a,mode===2?1.1:.847,mode?2.22:1.08)
  }
  return {part,at,shadow,person,vec,begin,end}
}
// Distance to a solid edge, rounded down conservatively. Routing works at
// ground level, not on the simplified, overhead navigation layer.
function streets(F,M){
  const {w,h,xmin,ymin,heights}=F
  const D=new Uint8Array(heights.length)
  for(let i=0;i<D.length;i++)D[i]=(heights[i]===0||heights[i]===255)?0:255
  for(let j=1;j<h-1;j++){
    for(let i=w*j+1,end=i+w-2;i<end;i++){
      if(D[i])D[i]=Math.min(D[i],D[i-1]+3,D[i-w]+3,D[i-w-1]+4,D[i-w+1]+4)
    }
  }
  for(let j=h-2;j>0;j--){
    for(let i=w*(j+1)-2,end=i-w+2;i>end;i--){
      if(D[i])D[i]=Math.min(D[i],D[i+1]+3,D[i+w]+3,D[i+w+1]+4,D[i+w-1]+4)
    }
  }
  function dist(x,z){
    const u=Math.floor((x-xmin)*4),v=Math.floor((z-ymin)*4)
    return u>0&&v>0&&u<w-1&&v<h-1?Math.max(0,D[u+v*w]/12.66-.19):0
  }
  function clear(a,b,r,at=dist){
    const k=Math.ceil(Math.hypot(a[0]-b[0],a[1]-b[1])/.32)||1
    for(let i=0;i<=k;i++)if(at(a[0]+(b[0]-a[0])*i/k,a[1]+(b[1]-a[1])*i/k)<r)return false
    return true
  }
  function wide(x,z,r=1.5,limit=10,at=dist){
    let best=null,cost=Infinity
    x=Math.round(x);z=Math.round(z)
    for(let dx=-limit;dx<=limit;dx++){
      for(let dz=-limit;dz<=limit;dz++){
        const d=dx*dx+dz*dz
        if(d>=cost||at(x+dx,z+dz)<r)continue
        const y=F.cell(x+dx,z+dz)
        const c=d+((y<54||y>103)?3:0)
        if(c<cost){cost=c;best=[x+dx,z+dz]}
      }
    }
    return best
  }
  // A* on 1-unit cells. A preference for paving keeps cars on the roads.
  const W=Math.ceil(w/4),size=W*Math.ceil(h/4)
  const cost=new Float32Array(size),parent=new Int32Array(size),tag=new Int32Array(size)
  let run=0
  const index=(x,z)=>x-xmin+(z-ymin)*W
  const point=i=>[i%W+xmin,Math.floor(i/W)+ymin]
  const steps=[[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,-1],[-1,1],[1,-1]]
  function way(start,end,r=1.35,preferRoad=true,budget=110000,at=dist,walkTo=null){
    if(!start||!end)return null
    if(!preferRoad&&clear(start,end,r,at))return [start,end]
    run++
    const a=index(...start),b=index(...end)
    const queue=[]
    function push(id,priority){
      let i=queue.length
      while(i){
        const p=(i-1)>>1
        if(queue[p].priority<=priority)break
        queue[i]=queue[p];i=p
      }
      queue[i]={id,priority}
    }
    function pop(){
      const k=queue[0],last=queue.pop()
      if(queue.length){
        let i=0
        while(i*2+1<queue.length){
          let c=i*2+1
          if(c+1<queue.length&&queue[c+1].priority<queue[c].priority)c++
          if(queue[c].priority>=last.priority)break
          queue[i]=queue[c];i=c
        }
        queue[i]=last
      }
      return k.id
    }
    // A wide cell by a pavilion can be cut off by a narrow footpath.
    // Keep a reachable dismount point only if the final walk is clear.
    let stop=-1,gap=8.1
    push(a,0);tag[a]=run;cost[a]=0
    for(let count=0;queue.length&&count<budget;count++){
      const i=pop()
      if(tag[i]===-run)continue
      if(i===b){stop=i;break}
      tag[i]=-run
      const [x,z]=point(i)
      if(walkTo&&Math.abs(x-walkTo[0])<gap&&Math.abs(z-walkTo[1])<gap){
        const d=Math.hypot(x-walkTo[0],z-walkTo[1])
        if(d<gap&&clear([x,z],walkTo,.34,at)){gap=d;stop=i}
      }
      for(let j=0;j<8;j++){
        const u=x+steps[j][0],v=z+steps[j][1],next=index(u,v)
        if(tag[next]===-run)continue
        const edge=at(u,v)
        if(edge<r||at((x+u)*.5,(z+v)*.5)<r-.13)continue
        const surface=F.cell(u,v),soft=surface<55||surface>104
        const extra=(preferRoad&&soft?1.4:0)+Math.max(0,2.36-edge)*.44
        const d=cost[i]+(1+extra)*(j<4?1:1.414214)
        if(tag[next]===run&&cost[next]<=d)continue
        cost[next]=d;parent[next]=i;tag[next]=run
        push(next,d+Math.hypot(u-end[0],v-end[1])*1.05)
      }
    }
    if(stop<0)return null
    const path=[]
    for(let k=stop;k!==a;k=parent[k])path.push(point(k))
    path.push(point(a));path.reverse()
    const line=[path[0]]
    for(let k=0;k<path.length-1;){
      let j=Math.min(k+12,path.length-1)
      while(j>k+1&&!clear(path[k],path[j],r,at))j--
      line.push(path[j]);k=j
    }
    return line
  }
  function round(line,r){
    let pts=[line[0]]
    for(let i=1;i<line.length;i++){
      const [x,z]=line[i-1],[u,v]=line[i]
      const n=Math.ceil(Math.hypot(u-x,v-z)/5)
      for(let j=1;j<=n;j++)pts.push([x+(u-x)*j/n,z+(v-z)*j/n])
    }
    for(let j=0;j<4;j++){
      const next=[pts[0]]
      for(let i=1;i<pts.length-1;i++){
        const a=pts[i-1],b=pts[i],c=pts[i+1]
        const p=[(a[0]+b[0]*2+c[0])/4,(a[1]+b[1]*2+c[1])/4]
        next.push(clear(next.at(-1),p,r)&&clear(p,c,r)?p:b)
      }
      next.push(pts.at(-1));pts=next
    }
    return pts
  }
  function through(anchors,r){
    let pts=[]
    for(let i=0;i<anchors.length;i++){
      const b=wide(...anchors[i],r,16)
      if(!b)return null
      if(!i){pts.push(b);continue}
      const a=pts.at(-1)
      const path=clear(a,b,r+.14)?[a,b]:way(a,b,r)
      if(!path)return null
      pts.push(...path.slice(1))
    }
    return measured(round(pts,r))
  }
  return {dist,clear,wide,way,through,round}
}

// Arc-length parametrisation for motion at constant speed, with smoothed headings.
function measured(pts){
  let len=0
  const dist=[0]
  for(let i=1;i<pts.length;i++){
    len+=Math.hypot(pts[i][0]-pts[i-1][0],pts[i][1]-pts[i-1][1])
    dist.push(len)
  }
  function pos(s){
    if(s<=0)return pts[0]
    if(s>=len)return pts.at(-1)
    let l=0,r=dist.length-1
    while(r-l>1){
      const m=(l+r)>>1
      if(dist[m]>s)r=m;else l=m
    }
    const f=(s-dist[l])/(dist[r]-dist[l]||1)
    return [pts[l][0]*(1-f)+pts[r][0]*f,pts[l][1]*(1-f)+pts[r][1]*f]
  }
  function sample(s,side=0,ease=1.5){
    const u=pos(s-ease),v=pos(s+ease),p=pos(s),a=Math.atan2(v[0]-u[0],u[1]-v[1])
    return {x:p[0]+Math.cos(a)*side,z:p[1]+Math.sin(a)*side,a}
  }
  return {len,sample,pos,pts,dist}
}

const patrolRoutes={
 longquan:[
  [[911,975],[924,1015],[934,1046],[934,1054],[875,1055],[867,1049],[844,989],[823,914],[799,850],[923,822],[949,900],[966,945],[906,966],[911,975]],
  [[747,944],[810,975],[844,990],[867,1055],[719,1062],[706,1054],[668,959],[646,902],[712,932],[747,944]].reverse(),
  [[1282,447],[1253,470],[1225,497],[1201,444],[1269,388],[1275,387],[1305,425],[1282,447]],
  [[476,606],[441,620],[377,639],[338,558],[414,517],[466,523],[475,531],[505,594],[476,606]],
  [[641,865],[614,793],[582,735],[559,685],[578,694],[604,698],[608,733],[644,742],[663,776],[705,769],[736,802],[775,833],[799,850],[692,885],[655,900],[641,865]]
 ],
 anning:[
  [[779,646],[779,682],[779,723],[779,748],[822,751],[887,752],[968,722],[1017,712],[1079,713],[1162,722],[1156,628],[1143,546],[1108,503],[986,500],[860,495],[826,488],[835,594],[828,624],[779,630],[779,646]],
  [[1322,782],[1360,789],[1505,786],[1493,905],[1480,987],[1374,984],[1310,955],[1313,866],[1302,778],[1322,782]],
  [[431,568],[532,579],[576,568],[612,550],[693,493],[709,496],[710,599],[775,614],[775,751],[696,760],[485,761],[409,739],[411,566],[431,568]]
 ]
}

// Fictional campus life, on closed circuits built through the outdoor field.
// These waypoints are gameplay choices, not real campus security information.
function campusTraffic(F,paths,cast,say){
  const {part,at,person,vec}=cast
  const lines=patrolRoutes[AN?'anning':'longquan'].map(points=>paths.through(points,1.72))
  let riding=null,avoidUntil=0,time=0,visitors=[],fixtures=[]
  const cars=lines.map((line,i)=>{
    const along=i===0?14:(i===2&&AN?142:3)
    return {...line.sample(along),index:i,along,line,speed:4.2,wait:0,side:0,want:0,nextCheck:0}
  })
  const gates=M.points.filter(p=>p.kind==='校门').map((p,i)=>{
    const [x,z]=M.nodes[p.node],a=-p.a*D
    let [u,v]=F.nearby(x+4.87*Math.cos(a),z+4.87*Math.sin(a),.74)
    if(p.name==='南院2号门'||p.name==='春园2号门'){
      const sign=p.name==='南院2号门'?-1:1
      ;[u,v]=F.nearby(x+sign*7.4*Math.cos(a),z+sign*7.4*Math.sin(a),.74)
    }
    return {x:u,z:v,h:F.level(u,v),a:a+Math.PI,style:'guard',role:'门岗',title:'保安师傅',name:p.name,i}
  })
  const jackets=[[.88,.31,.29],[.44,.78,.78],[.4,.54,.84],[.333,.498,.39],[.8,.59,.8],[.99,.95,.86],[.17,.31,.47]].map(rgb=>new T.Color(...rgb))
  const guides=(AN?[[772,685],[1195,800],[1369,923],[771,669]]:[[917,1016],[1324,405],[536,583],[748,950]])
    .map(([x,z],i)=>({x,z,h:F.level(x,z),a:Math.PI,role:'志愿者',hair:['bun','spectacles','bobHair','headband'][i],title:['小云','阿宁','小禾','书言'][i],color:jackets[0]}))
  const students=[]
  for(const [i,line] of lines.entries()){
    const n=Math.ceil(line.len/42)
    for(let j=0;j<n;j++){
      const dir=(i+j)%3===1?-1:1
      const along=line.len*(j+.32+.097*Math.cos(21*j))/n
      const id=students.length
      const role=['跑团成员','摄影社','干饭搭子','读书会','骑行社'][id%5]
      const title=['阿远','小晴','一帆','皓月','小陶','阿明','林夕','可可','木木','小周','嘉嘉'][id%11]
      students.push({...line.sample(along),line,along,role,title,hair:[null,'spectacles','bobHair','bun',null,'headband'][id%6],speed:dir*(1.27+.19*Math.sin(i+j*33)),lane:dir*(j%2===1?1.65:2.26),color:jackets[(j+3*i)%jackets.length]})
    }
  }
  const people=[...guides,...gates,...students]
  const near=(p,u)=>Math.hypot(p.x-u.x,p.z-u.z)
  function offset(o,side,front){
    return [o.x+Math.cos(o.a)*side+Math.sin(o.a)*front,o.z+Math.sin(o.a)*side-Math.cos(o.a)*front]
  }
  function stopFor(P,t){
    if(riding?.shuttle){
      riding.shuttle.end()
      cars.pop()
    }
    riding=null;avoidUntil=time+.6
    // A returning player should not spawn inside a moving cart.
    for(const c of cars)if(near(c,P)<3.4){
      c.along=(c.along+13)%c.line.len;c.side=c.want=0;c.nextCheck=0
      Object.assign(c,c.line.sample(c.along))
    }
  }
  function mount(P,c){
    riding=c
    c.wait=0
    P.phase=P.lean=P.speed=P.air=0
    if(c.shuttle){
      cars.push(c)
      c.h=F.level(c.x,c.z)+.031
      P.x=c.x;P.z=c.z;P.h=c.h;P.a=c.a
    }else say('上车啦！巡逻车带你兜一圈，随时可以下车。',3)
  }
  function dismount(P){
    const c=riding
    if(!c)return
    let pos
    for(const front of [0,-1.7,1.7,-3,3]){
      for(const side of [2.23,-2.23,1.55,-1.55]){
        const u=offset(c,side,front)
        if(F.valid(...u,1.02)&&!blocks(...u,.5)){pos=u;break}
      }
      if(pos)break
    }
    if(!pos){
      const [x,z]=offset(c,0,-4)
      pos=F.nearby(x,z,1,9)
    }
    if(!pos||blocks(...pos,.48)){say('稍等，前面宽敞些再下车');return}
    c.speed=0;c.wait=time+1.79
    P.x=pos[0];P.z=pos[1];P.h=F.level(...pos)
    P.speed=0;P.a=c.a
    avoidUntil=time+2.31
    riding=null
    if(c.shuttle){c.shuttle.end();cars.pop()}
    say('已下车，点左上角地名逛逛附近',3)
  }
  // Two rounded ends cover the cart from bumper to bumper, including its width.
  function overlaps(c,p,margin=0){
    const dx=p.x-c.x,dz=p.z-c.z
    if(Math.abs(dx)>2.5+margin||Math.abs(dz)>2.5+margin)return false
    const s=Math.sin(c.a),d=Math.cos(c.a)
    const side=d*dx+s*dz,front=Math.max(0,Math.abs(s*dx-d*dz)-.91)
    return side*side+front*front<(1.23+margin)**2
  }
  function walk(q,P,dt){
    const next=(q.line.len+q.along+q.speed*dt)%q.line.len
    const [x,z]=q.line.pos(next)
    const width=Math.max(0,paths.dist(x,z)-.38)
    const lane=clamp(q.lane,-width,width)
    if(q.side==null)q.side=lane
    let side=q.side+clamp(lane-q.side,-dt,dt)
    let proposed=q.line.sample(next,side)
    const pass=(u,margin)=>Math.hypot(u.x-proposed.x,u.z-proposed.z)<margin
    const obstacle=cars.find(c=>overlaps(c,proposed,1.22))||(!riding&&pass(P,2.45)&&P)
    if(obstacle){
      // Go around on the nearer side, even if a cart has already changed lanes.
      const dx=Math.cos(proposed.a),dz=Math.sin(proposed.a)
      const across=(obstacle.x-x)*dx+(obstacle.z-z)*dz
      const sign=Math.sign(q.side-across)||Math.sign(q.lane)
      const offset=clamp(across+sign*1.98,-width,width)
      side=q.side+clamp(offset-q.side,-1.54*dt,1.54*dt)
      proposed=q.line.sample(next,side)
    }
    if(paths.dist(proposed.x,proposed.z)<.37){
      side=lane*.72
      proposed=q.line.sample(next,side)
    }
    const stops=(!riding&&pass(P,P.mode?1.26:.735))||cars.some(c=>overlaps(c,proposed,.031))
      ||guides.some(u=>pass(u,.67))||gates.some(u=>pass(u,.67))||visitors.some(u=>pass(u,.73))
      ||fixtures.some(u=>pass(u,1.35))
    q.waiting=stops
    // At a crossing the pavement can be perpendicular to a stopped bus.
    // Step away from its side until it has passed, then walk back to the lane.
    if(q.detour||stops&&obstacle?.shuttle&&q.phase!==undefined){
      const bus=riding?.shuttle&&riding
      const blocked=bus&&overlaps(bus,proposed,.45)
      let dx=proposed.x-q.x,dz=proposed.z-q.z
      if(blocked){
        const a=Math.cos(bus.a),b=Math.sin(bus.a)
        const side=a*(q.x-bus.x)+b*(q.z-bus.z)
        dx=a*(Math.sign(side)||1);dz=b*(Math.sign(side)||1)
      }
      const d=Math.hypot(dx,dz),step=1.55*dt
      q.detour=blocked||d>step
      if(q.detour){
        q.waiting=true
        if(!blocked||overlaps(bus,q,1.22)){
          for(const turn of [0,.67,-.67,1.2,-1.2]){
            const x=q.x+step*(dx*Math.cos(turn)-dz*Math.sin(turn))/d
            const z=q.z+step*(dz*Math.cos(turn)+dx*Math.sin(turn))/d
            if(paths.dist(x,z)<.4||cars.some(c=>overlaps(c,{x,z},.015)))continue
            if(guides.some(u=>Math.hypot(u.x-x,u.z-z)<.69)||fixtures.some(u=>Math.hypot(u.x-x,u.z-z)<1.35))continue
            q.x=x;q.z=z;q.phase+=step*3.98;q.waiting=false
            break
          }
        }
        q.h=F.level(q.x,q.z)
        return
      }
    }
    if(stops&&obstacle&&q.phase!==undefined){
      // A sideways step breaks a nose-to-nose standstill without moving the cart.
      proposed=q.line.sample(q.along,side)
      if(paths.dist(proposed.x,proposed.z)>.38&&!cars.some(c=>overlaps(c,proposed))
        &&(riding||!pass(P,P.mode?1.26:.735))&&!fixtures.some(u=>pass(u,1.35))){
        q.x=proposed.x;q.z=proposed.z;q.side=side
      }
    }
    if(!stops||q.phase===undefined){
      q.along=next;q.side=side;q.x=proposed.x;q.z=proposed.z
      q.a=proposed.a+(q.speed<0?Math.PI:0)
      q.phase=q.along*3.98
    }
    q.h=F.level(q.x,q.z)
  }
  function steerCart(c,nearby){
    // Compare short possible paths. Keep to the centre unless somebody is ahead.
    let best=Infinity
    for(const side of [0,c.want,.63,-.63,1.37,-1.37,2.2,-2.2,3.12,-3.12]){
      let loss=Math.abs(side)*.27+Math.abs(side-c.want)*.33
      if(loss>=best)continue
      for(let step=1;step<=11;step+=1){
        const shift=c.side+clamp(side-c.side,-step*.37,step*.37)
        const q=c.line.sample((c.along+step)%c.line.len,shift,2.6)
        if(paths.dist(q.x,q.z)<1.28){loss+=200;break}
        if(nearby.some(u=>overlaps(q,u,.13+(u.margin||0)))){
          loss+=70-step*4;break
        }
      }
      if(loss<best){c.choice=side;best=loss}
      if(best===0)break
    }
    c.want=c.choice
    c.yielding=best>40
  }
  function move(P,t,dt,extras=[]){
    time=t;visitors=extras
    for(const q of students)walk(q,P,dt)
    for(const q of guides)if(q.customer)q.stroll(P,dt)
    for(const c of cars){
      const dist=near(c,P),around=c===riding
      if(!around&&!riding?.shuttle&&dist<9.1&&time>c.wait+19&&time>avoidUntil)c.wait=time+3.3
      if(!around&&!riding?.shuttle&&dist<9.1&&!c.stopped&&time>avoidUntil){c.wait=time+3.4;c.stopped=true}
      if(dist>16)c.stopped=false
      const nearby=[]
      for(const group of [people,visitors,fixtures])for(const u of group)
        if(Math.abs(c.x-u.x)<15&&Math.abs(c.z-u.z)<15)nearby.push(u)
      if(!around&&!riding?.shuttle&&dist<16)nearby.push({x:P.x,z:P.z,margin:P.mode?.63:0})
      // Reserve the full length of an approaching shuttle or patrol cart.
      for(const u of cars)if(u!==c&&(u.shuttle||c.shuttle)&&near(c,u)<16){
        for(const front of [-1,0,1]){
          const [x,z]=offset(u,0,front)
          nearby.push({x,z,margin:.94})
        }
      }
      const ahead=c.line.sample((c.along+2.96)%c.line.len,c.side)
      const other=!c.shuttle&&cars.some(u=>u!==c&&!u.shuttle&&near(u,ahead)<3.42&&near(c,u)>near(u,ahead))
      if(time>=c.nextCheck){
        steerCart(c,nearby)
        c.nextCheck=time+.133
      }
      const limit=c.shuttle?c.shuttle.limit(c,time,dt):around?6.54:4.29
      const target=other||c.yielding||c.wait>time?0:limit
      c.speed+=clamp(target-c.speed,-9.72*dt,2.63*dt)
      if(c.shuttle)c.speed=Math.min(c.speed,limit)
      // Enforce separation at sub-frame intervals, including during a slow frame.
      const count=Math.max(1,Math.ceil(dt*c.speed/.12))
      for(let i=0;i<count;i++){
        const step=c.speed*dt/count
        const along=(c.along+step)%c.line.len
        let side=c.side+clamp(c.want-c.side,-step*.37,step*.37)
        let q=c.line.sample(along,side,2.6)
        if(paths.dist(q.x,q.z)<1.18){
          side=c.side+clamp(-c.side,-step*.55,step*.55)
          q=c.line.sample(along,side,2.6)
        }
        q.a=c.a+delta(c.a,q.a+Math.atan2(side-c.side,Math.max(.01,step)))*(1-Math.exp(-8.56*dt/count))
        if(c.shuttle)q.a=c.a+clamp(q.a-c.a,-1.4*dt/count,1.4*dt/count)
        if(nearby.some(u=>overlaps(q,u,u.margin||0))||paths.dist(q.x,q.z)<1.1){
          c.speed=0;c.yielding=true;c.nextCheck=0;break
        }
        c.x=q.x;c.z=q.z;c.a=q.a;c.along=along;c.side=side
      }
      c.h=F.level(c.x,c.z)+.031
      if(around){
        P.x=c.x;P.z=c.z;P.a=c.a;P.h=c.h;P.speed=c.speed
        if(c.shuttle?.update(c,time))dismount(P)
      }
    }
  }
  function action(P){
    if(riding)return ['下车',()=>dismount(P)]
    if(avoidUntil>time)return null
    const closest=cars.find(c=>near(c,P)<10.2&&paths.clear([P.x,P.z],[c.x,c.z],.11))
    if(closest)return ['搭乘巡逻车',()=>mount(P,closest)]
    return null
  }
  function passenger(c,k,first){
    const [x,z]=offset(c,.315*k,.217)
    const p={x,z,a:c.a,h:c.h,style:k<0?'guard':'passenger',wave:c.wait>time&&k<0?.91:0,
      pose:hip=>{hip.set(0,.997,0);return {tilt:-.057,arms:0}},
      limb:s=>({foot:vec(s*.123,.68,-.28),toe:.09,wrist:vec(s*.157,1.137,-.482),angle:0})}
    person(p,time,first)
  }
  function draw(P,first,badge){
    for(const c of cars){
      const r=near(c,P)
      if(r>173)continue
      if(c.shuttle){c.shuttle.draw(c,time,first);continue}
      at(c.x,c.z,c.h,c.a)
      part('cart')
      for(const s of [-1,1])for(const side of [-1,1])part('cartWheel',s*.695,.304,side*.919,-c.along/.304)
      part('beacon',0,2.251,-.62,0,0,0,.91+.087*Math.sin(time*8.8))
      cast.shadow(c.x,c.z,c.h,c.a,2.24,3.724)
      passenger(c,-1,false)
      if(c===riding)passenger(c,1,first)
      else if(r<59)badge('guard'+c.index,c.x,c.z,2.85,'校园巡逻','patrol')
    }
    for(const g of gates){
      const r=near(P,g)
      if(r>95)continue
      if(r<10){
        g.a=Math.atan2(P.x-g.x,g.z-P.z)
        if(r<5.9)badge('gate'+g.i,g.x,g.z,2.41,'保安师傅','patrol')
      }
      g.wave=g.waving>time?.96:0
      person(g,time)
    }
    for(const g of guides){
      const r=near(g,P)
      if(r>85)continue
      if(g.customer){person(g,time);continue}
      g.a=Math.atan2(P.x-g.x,g.z-P.z)
      if(g.teacher&&r<30)badge('teacher'+g.i,g.x,g.z,g.h+2.35,g.title+' · '+g.subject,'teacher')
      g.wave=r<8?.45+.45*Math.cos(time*3.05):0
      person(g,time)
    }
    for(const q of students){
      const r=near(q,P)
      if(r>94)continue
      person({...q,speed:q.waiting?0:Math.abs(q.speed)},time)
    }
  }
  function blocks(x,z,margin=0){
    if(cars.some(c=>overlaps(c,{x,z},margin)))return true
    for(const group of [people,visitors])for(const q of group)
      if(Math.abs(x-q.x)<.73+margin&&Math.hypot(x-q.x,z-q.z)<.73+margin)return true
    return fixtures.some(q=>Math.hypot(x-q.x,z-q.z)<1.34+margin)
  }
  function mini(c){
    for(const u of cars){
      c.save();c.translate(u.x*2,u.z*2);c.rotate(u.a)
      c.beginPath();c.roundRect(-5,-9,10,18,3);c.fillStyle='#236886';c.fill()
      c.strokeStyle='#f8fbff';c.lineWidth=2;c.stroke();c.fillStyle='#ffbd44';c.fillRect(-4,-6,8,5);c.restore()
    }
  }
  return {move,draw,action,stopFor,blocks,mount,mini,cars,gates,students,people,guides,overlaps,setFixtures(a){fixtures=a},get riding(){return riding}}
}
// Playful outdoor encounters based on everyday student experiences. All dialogue
// and characters here are fictional. Pictures are rendered locally on request.
function encounters(F,cast,P,paths,traffic,say,resetInput){
  const {at,part,vec,person}=cast
  const kinds=[
    ['占座学长','请猫学长让个座','座位让给你了，顺便把猫学长也带走了。'],
    ['在逃烤香蕉','跟香蕉击个掌','它说自己只是路过，离烤架越远越好。'],
    ['毕业照缺个摄影师','拍张毕业照','快门按下的那一秒，猫学长也跳了进来。'],
    ['期末重点','帮忙拿一本','同学说只复习重点。好消息，整本都是重点。'],
    ['海鸥盯上了面包','举起面包','面包没守住，海鸥倒是给你表演了一次贴地飞行。'],
    ['会拐弯的纸飞机','帮忙试飞','纸飞机盘旋了半圈，带着待办清单原路返航。'],
    ['树下小乐队','给吉他伴奏','你们合奏了四小节。第一排的猫学长听得直摇尾巴。'],
    ['会飞的学士帽','帮忙接住帽子','帽子平稳着陆。这次毕业照终于不用抬头找帽子了。'],
    ['球滚过来了','把球传回去','稳稳接住！同学邀请你去球场踢一局。'],
    ['伞也想兜风','帮忙扶正伞','伞下突然多了一位避雨的猫学长。']
  ]
  const colors=[[.99,.72,.39],[.43,.67,.88],[.851,.481,.74]].map(rgb=>new T.Color(...rgb))
  const completed=new Set()
  $('eventCount').textContent='0/'+kinds.length
  let current,companion,until=18,index=-1,time=0,queued=[],capture=false,frozen=false,photoOpen=false
  const gap=()=>current?Math.hypot(current.x-P.x,current.z-P.z):Infinity
  function spot(manual){
    for(const r of [5.1,3.58,7.5,2.81]){
      for(const a of [.254,-.247,0,.49,-.51,.96,-.95,1.58,-1.47,2.56,-2.8]){
        if(!manual&&Math.abs(a)>.5)continue
        const h=P.a+a,x=P.x+r*Math.sin(h),z=P.z-r*Math.cos(h)
        if(F.green(x,z)||paths.dist(x,z)<1.25||traffic.blocks(x,z,.7)||!paths.clear([P.x,P.z],[x,z],.12))continue
        return {x,z,h:F.level(x,z),a:h+Math.PI}
      }
    }
    return null
  }
  // Each named cameo can be spoken to independently of completing the event.
  const voices=AN?[
   ['陶乐','摄影社','我负责让大伙儿看镜头，自己却习惯看快门。','这次要是我眨眼了，就说是在许愿。'],
   ['周知','摄影社','帽子扔上去以后千万别低头，不然照片里全是发旋。','我有张合照就只剩个发旋。家里人倒是一眼就认出了我。'],
   ['伊禾','摄影社','这儿的光真好。我想给灵溪也留个位置。','等十年后，把今天的照片拿回来对着看。'],
   ['耿楠','读书会','这堆书下面有一张纸。上面写着轻装上阵。','把它抽出来的时候小心一点，我觉得那张纸在承重。'],
   ['汪栗','飞行社','飞一架没有电池的飞机。目的地是下一节课的教室。','它总往食堂拐。飞行员可能有些饿。'],
   ['朱洛','吉他社','我们来接一段和弦吧。我室友说他已经能背出这一段。','他敲墙打节拍的时候，我才意识到该收琴了。'],
   ['易小雅','毕业生','要是这顶帽子会选专业，它想学航空。','抛了十几回，最高纪录是挂上二楼的晾衣杆。'],
   ['吴卓','足球爱好者','来个回传？我想练个稳稳的停球。','上次没停稳，吓得路边的树叶都转了个圈。'],
   ['彭杭','手工社','我们设计了一款能接住雨水的伞。拿反了就能实现。','好啦，帮我扶正吧。雨停了，里面还存着一小片天。']
  ]:[
   ['左琪','摄影社','能替我们按下快门吗？我怕再等下去，云都毕业了。','想在照片背面写一句“相约食堂，永不散场”。'],
   ['冉宇','摄影社','刚刚练合影的笑容练得脸都酸了。','后来有人说了一句“茄子炒肉”，全班笑得特别自然。'],
   ['白蓉','摄影社','我想拍一张大家同时跳起来的合照。','练了三遍，终于等到那位数完三二一才起跳的室友。'],
   ['苏墨','读书会','我问老师期末重点，老师划了个范围，从封面到封底。','现在我唯一确定不用看的，就是定价和条形码了。'],
   ['邵宁','飞行社','麻烦帮我试飞一下，机翼上还写着明天的待办。','折好之后少了两项待办。看来它的减负效果不错。'],
   ['林岩','吉他社','今天练的是《还有五分钟下课》，来给我打个拍子？','全曲只有十秒，因为最后五分钟总是过得特别慢。'],
   ['董可心','毕业生','总算凑齐全班，轮到学士帽闹着单飞了。','为了找帽子我跑了半个操场。算是最后一堂体育课。'],
   ['左洋','足球爱好者','球跑去找你了。能踢回来吗？','它眼光挺好的，你这脚比我传得准多了。'],
   ['孙澜','手工社','一阵风把伞吹翻了。你看它和一口小锅像不像？','下次带个锅盖出门，没准吹完就有一把新伞了。']
  ]
  function guest(o,id,offset=0){
    const [title,role,hello,story]=voices[id]
    return {...o,x:o.x+offset*Math.cos(o.a),z:o.z+offset*Math.sin(o.a),event:true,title,role,hello,story,
      color:colors[id%3],hair:['bobHair',null,'bun','spectacles','headband'][id%5]}
  }
  function guests(){
    if(!current||traffic.riding||current.finish&&current.index===0)return []
    const o=current
    if(o.index===2)return [guest(o,0,-.89),guest(o,1),guest(o,2,.89)]
    if(o.index===3)return [guest(o,3)]
    if(o.index>=5)return [guest(o,o.index-1)]
    return [o]
  }
  function create(manual=false){
    if(frozen||traffic.riding)return
    const p=spot(manual)
    if(!p){if(manual)say('这里有点挤，到开阔的地方再试试');until=time+3;return}
    if(!queued.length){
      queued=kinds.map((_,i)=>i)
      for(let i=queued.length-1;i>0;i--){
        const k=Math.floor(Math.random()*(i+1))
        ;[queued[i],queued[k]]=[queued[k],queued[i]]
      }
      if(index===queued[0])queued.push(queued.shift())
    }
    index=queued.shift()
    current={...p,index,begin:time,finish:0}
    if(manual){P.speed=0;P.a=p.a-Math.PI-(mobile()?.155:.262);resetInput()}
    if(manual)say('遇见了'+kinds[index][0]+'，点黄色按钮互动。',2)
    until=time+42
  }
  function win(){
    const ev=current
    if(!ev||ev.finish)return
    ev.finish=time+.001
    completed.add(ev.index)
    $('eventCount').textContent=completed.size+'/'+kinds.length
    P.speed=0
    say(kinds[index][2],3.88)
    until=time+26+Math.random()*14
    if(index===6)sound.strum([196,246.94,293.66,392,329.63,293.66,246.94,392])
    if(index===8)sound.cue('kick',.69)
    if(index===0)companion={x:ev.x,z:ev.z,a:ev.a,h:ev.h,start:time}
    if(index===2){
      frozen=true
      P.a=ev.a-Math.PI
    }
  }
  function update(t,dt,quiet=false){
    time=t
    if(current&&((current.finish&&time-current.finish>3.1)||(!frozen&&gap()>32)||(!current.finish&&time>until))){
      current=null;until=t+9+Math.random()*17
    }
    if(!current&&time>until&&!quiet&&!traffic.riding&&Math.abs(P.speed)<7)create()
    if(companion){
      const u=companion
      const x=P.x+1.13*Math.cos(P.a)-.12*Math.sin(P.a),z=P.z+1.13*Math.sin(P.a)+.12*Math.cos(P.a)
      const dist=Math.hypot(x-u.x,z-u.z)
      const f=Math.min(.162,dt*1.8)
      u.a=Math.atan2(x-u.x,u.z-z)
      u.x+=(x-u.x)*f;u.z+=(z-u.z)*f;u.h=F.level(u.x,u.z)
      u.bob=Math.min(1,dist)*.081*Math.abs(Math.sin(time*13))
      if(time-u.start>29||dist>8||traffic.riding)companion=null
    }
  }
  function cat(x,z,h,a,s=1.48){
    at(x,z,h,a,0,s)
    part('orange');part('tail',0,.24,.21,0,0,.43*Math.sin(time*5.17))
  }
  function draw(badge,snapshot=false){
    if(companion&&!F.solid(companion.x,companion.z)&&!snapshot){
      const u=companion
      cat(u.x,u.z,u.h+u.bob,u.a)
      cast.shadow(u.x,u.z,u.h,u.a,.62,.93)
    }
    const o=current
    if(!o||traffic.riding)return
    const {x,z,h,a,index:i}=o,s=time-o.begin,t=o.finish?time-o.finish:0
    if(!o.finish)badge('event',x,z,h+([1.26,2.61,2.49,2.62,2.68,2.63,2.49,3.18,2.45,2.94][i]),kinds[i][0],'story')
    if(i===0){
      at(x,z,h,a);part('book',0,.022,0,0,0,0,1.68)
      if(!o.finish){
        cast.shadow(x,z,h,a,1,1)
        cat(x,z,h+.145,a+.283*Math.sin(time*2),1.62)
      }
    }else if(i===1){
      const b=Math.abs(Math.sin(s*4.7))
      const u=h+b*(t?.65:.09)
      at(x,z,u,a+(t?Math.min(1,t/1.3)*Math.PI*4:0),.166*Math.cos(s*4.7))
      part('banana')
      cast.shadow(x,z,h,a,1.29,.75)
    }else if(i===2){
      const hop=t?Math.max(0,1-((t-.58)/.42)**2):0
      for(let k=-1;k<=1;k++){
        const dx=.89*k*Math.cos(a),dz=.89*k*Math.sin(a)
        const q={...guest(o,k+1,k*.89),a:a+.147*k,h:F.level(x+dx,z+dz),speed:0,air:hop*(.41+.1*k),wave:t||k===1?1:0}
        person(q,time)
      }
      if(t){
        cat(x+.22*Math.cos(a)+.79*Math.sin(a),z+.22*Math.sin(a)-.79*Math.cos(a),h+hop*.95,a,1.39)
        if(t>=.55&&frozen&&!photoOpen)capture=true
      }
    }else if(i===3){
      const n=t?Math.ceil(9*clamp(1-t/1.84,0,1))+1:10
      person({...guest(o,3),wave:n<=1?1:0,limb:k=>({foot:vec(k*.106,.112,0),wrist:vec(k*.263,1.085,-.38),toe:0,angle:0})},time)
      at(x,z,h,a)
      for(let k=0;k<10;k++){
        const drop=Math.max(0,t-k*.094)
        const dx=t?Math.sin(k*2.73)*Math.min(1,drop*2.7):.027*Math.cos(k+time*2.67)
        const y=t?Math.max(.05+(k%2)*.08,1.07+k*.085+drop*(3.54+k*.11)-6*drop*drop):1.077+k*.085
        part('book',dx,y,-.398-Math.min(1,drop)*.801,0,k*.327+.5*drop,.02*Math.cos(time+k),1.18)
      }
    }else drawCameo(o,s,t)
  }
  function drawCameo(o,s,t){
    const {x,z,h,a,index:i}=o
    const progress=clamp(t/1.8,0,1),sw=Math.sin(time*2.67)
    const local=(dx,dz)=>[x+dx*Math.cos(a)-dz*Math.sin(a),z+dx*Math.sin(a)+dz*Math.cos(a)]
    if(i===4){
      const px=t?Math.min(1.6,t)*2.12-1.52:Math.sin(s*2)*1.54
      const flight=t?clamp(t/1.37,0,1):0,grab=flight>.5
      const y=1.56+.16*Math.sin(4*s)-(t?1.17*Math.sin(flight*Math.PI):0)+Math.max(0,t-1.28)*1.4
      const [u,v]=local(px,-.33)
      const dir=t||Math.cos(s*2)>0?1:-1
      at(u,v,h+y,a+dir*Math.PI/2,0,1.55)
      part('gull')
      for(const k of [-1,1])part('wing',0,.043,0,0,k===1?0:Math.PI,.82*Math.sin(s*15))
      if(grab)part('roll',0,-.055,-.346,0,0,.31,.69)
      else{at(x,z,h,a);part('roll',0,.128+Math.min(.245,t*.451),-.33,.18,0,0,1.39)}
      cast.shadow(u,v,h,a,1.43,.56)
      return
    }
    const q=guest(o,i-1)
    q.limb=(k,foot,toe,wrist,angle)=>{
      if(i===5&&k>0)wrist.set(.409,1.275+Math.min(t*1.54,.33)+.056*sw,-.317)
      if(i===6)wrist.set(k>0?.451:-.194,k>0?1.26:1.02+Math.sin(time*(t?26:5))*.139,-.402)
      if(i===7)wrist.set(k*.352,1.692+.137*sw,-.19)
      if(i===8&&k===1&&t>.49){const bounce=Math.max(0,1-Math.abs(t-.79)/.3);foot.set(.139,.115+bounce*.33,-.391*bounce)}
      if(i===9&&k>0)wrist.set(.311,1.209,-.297)
      return {foot,toe,wrist,angle}
    }
    if(i===7&&t>1.19){delete q.limb;q.wave=.8}
    person(q,time)
    at(x,z,h,a)
    if(i===5){
      const b=progress*Math.PI*2
      part('plane',.408+1.79*Math.sin(b),1.376+.054*sw+.744*Math.sin(b/2),-.48-1.48*(1-Math.cos(b)),.153*Math.sin(2*b),-b-.86,t?-.29:.08,.7)
    }else if(i===6){
      part('guitar',-.049,1.057,-.321,.06,0,.026*sw,.94)
      if(t){const [u,v]=local(-1.23,-.46);cat(u,v,h+.09*Math.abs(Math.sin(13*t)),a+.45)}
    }else if(i===7){
      const drop=clamp(t/1.15,0,1)
      part('mortar',.218*Math.sin(s*2.4)*(1-drop),1.769+(1-drop)*(.72+.411*sw),-.055,.32*(1-drop),s*2.1*(1-drop),.19*sw*(1-drop))
    }else if(i===8){
      const kick=t?clamp(t/.79,0,1):0
      const v=t?-.67-2.39*(1-kick):-2.46-.69*Math.sin(s*1.64)
      part('soccer',.116,.194+(t?.917*Math.sin(kick*Math.PI):0),v,t?kick*14:2.78*Math.sin(1.64*s),.28,.34,1.16)
      const [bx,bz]=local(.116,v);cast.shadow(bx,bz,h,a,.69,.69)
    }else{
      const turn=clamp(t/.72,0,1)
      part('sunshade',.312,1.21,-.297,-.2,0,-1.48*(1-turn)+.27*turn+.1*sw,.99)
      if(t>.41){const [u,v]=local(-.766,-.23);cat(u,v,h+.34*Math.max(0,1-((t-.728)/.318)**2),a-.328)}
    }
  }
  function pictureView(eye){
    if(!frozen||!current)return
    const {x,z,h,a}=current
    const dist=innerWidth/innerHeight<.78?5.34:3.43
    eye.position.set(x+dist*Math.sin(a),h+1.35,z-dist*Math.cos(a))
    eye.lookAt(x,h+1.27,z)
    eye.fov=55
  }
  function afterRender(){
    if(!capture||photoOpen)return
    capture=false;photoOpen=true
    const c=$('instant'),img=V.canvas
    const w=Math.min(1600,img.width),h=Math.round(img.height*w/img.width)
    const pad=Math.max(18,w*.025),bar=w*.109
    c.width=Math.ceil(w+pad*2);c.height=Math.ceil(h+pad+bar)
    const g=c.getContext('2d')
    g.fillStyle='#fffcf5';g.fillRect(0,0,c.width,c.height)
    g.drawImage(img,pad,pad,w,h)
    g.fillStyle='#911837';g.textBaseline='middle';g.font='bold '+Math.round(w*.038)+'px "Microsoft YaHei"'
    g.fillText('云财合影',pad,pad+h+bar*.5)
    g.font=Math.round(w*.026)+'px "Microsoft YaHei"';g.fillStyle='#405f63';g.textAlign='right'
    g.fillText(M.school+'  ·  猫学长也毕业了',pad+w,h+pad+bar*.5)
    $('photoCard').hidden=false
    $('downloadShot').href=c.toDataURL('image/png')
    $('downloadShot').download='云财合影_'+M.school+'.png'
  }
  function close(){
    $('photoCard').hidden=true;photoOpen=false;capture=false;frozen=false;current=null
    $('downloadShot').removeAttribute('href')
    until=time+20+Math.random()*14
  }
  function action(){
    if(!current||current.finish||traffic.riding||gap()>8.6)return null
    if(!paths.clear([P.x,P.z],[current.x,current.z],.065))return null
    return [kinds[current.index][1],win]
  }
  function mini(c){
    if(!current||current.finish)return
    c.beginPath();c.arc(current.x*2,current.z*2,6.5,0,Math.PI*2);c.fillStyle='#c23e78';c.fill()
    c.strokeStyle='white';c.lineWidth=2;c.stroke()
  }
  return {update,draw,mini,guests,create,action,pictureView,afterRender,close,completed,kinds,get current(){return current},get frozen(){return frozen},get opened(){return photoOpen}}
}
// Fictional characters and meeting points. Only the academic subject names
// come from the university's public course listings.
const campusLectures=[
 [
  ['程老师','会计学','南院逸夫楼','谁把班费账本最后一栏写成了“钱应该还在”？咱俩一起找找。','上回盘点义卖摊，少了两块饼。翻到最后一页，发现班长写了四个字“现场质检”。','赊给室友一份米线，他还没给钱。小店多了什么？','应收账款','一笔现金','钱还没来，收款的权利先到了。等室友转账，再把这笔应收划掉。'],
  ['郁老师','金融学','逸远楼','我的储蓄罐现在只收硬币。上周有同学往里面塞了一张“下个月再说”。','我拿一杯奶茶讲时间价值。讲了半节课，冰化了，大家突然听懂了。','一百颗糖每年多一成，新糖也参加。两年后几颗？','121 颗','120 颗','第一年有 110 颗，第二年连多出来的糖也能分到糖。这就叫复利。'],
  ['罗老师','经济学','博源广场','你现在只能选一件事，睡个回笼觉，还是去抢第一锅饵丝？','我让大家举个稀缺资源的例子。有同学举起了宿舍里唯一一把还能撑开的伞。','你本想睡午觉，却选了打球。放弃的午觉算什么？','机会成本','沉没成本','珍贵的是没选的最佳替代方案。球可以再打，今天这一觉已经错过了。'],
  ['梁老师','法学','行知楼','欢迎旁听猫学长占座案。被告对传唤的回答是翻了个身。','模拟法庭上，证人说“我听得清清楚楚”。追问一句，原来听清的是下课铃。','要弄清哪只猫先占了椅子，哪样资料更有用？','带时间的原始录像','点赞最多的猜测','要看来源、时间和画面是否完整。点赞再多，猫也有权伸个懒腰。'],
  ['许老师','统计学','卓远楼','我在早八教室里做了个调查，在场同学到课率居然是百分之百。哪里不对劲？','我问操场上的人喜不喜欢跑步。直到一位同学气喘吁吁告诉我，他只是在追校车。','想知道全校同学几点起床，怎么抽样更合理？','各年级随机抽人','只问晨跑队','早起的人更容易在跑道上遇见。换个抽样办法，晚起的同学才有发言权。'],
  ['艾老师','金融数学','卓远楼北附楼','找一枚公平的硬币。我和隔壁老师都不想负责擦黑板，得想个办法。','班上用抽签决定谁演示概率。抽到了我，所以我顺便把课也上了。','公平硬币独立抛了三次，都是正面。下一次正面的概率呢？','仍然一半','一定反面','硬币没有记忆，上次落在哪一面不会改变下一次的机会。黑板还是我来擦吧。'],
  ['季老师','市场营销','成蹊楼','给我的新产品取个名吧。一袋装了半天也不愿意扁下去的薯片。','同学给苦瓜汁做盲测。把名字换成“周一早八”，大家都说味道特别准确。','比较两个包装哪个更吸引人，最好同时改价格吗？','只换包装','包装价格都换','其他条件尽量一样，才好判断大家究竟喜欢包装，还是喜欢便宜。'],
  ['陆老师','管理科学','博雅广场','这里有两条食堂队伍。每次我一换队，原先那条就开始飞快地走。','我们给小组作业排进度，工期最长的环节居然是给文件取一个所有人都同意的名字。','装饭每分钟 8 份，打菜 5 份，收款 12 份。先给哪儿增人？','打菜窗口','收款窗口','最慢的环节限制了整条队伍。先让勺子忙起来，后面可别堵住。'],
  ['谷老师','财政学','思远楼','班里有笔小预算。有人提议买一盏路灯，也有人想把它全换成烤香蕉。','开预算讨论会，同学花了二十分钟论证必须买计时器，理由是会开得太长。','花完 80 元又花 35 元，原来只有 100 元预算，超了多少？','15 元','没超，还有 20 元','两笔合计 115 元。剩下那根香蕉只能等下次讨论了。'],
  ['杜老师','工商管理','汇文礼堂','我招了四个组长，后来才发现小组一共四个人。','排练开场白，大家很快达成共识，谁都不想第一个说。“团结”这页可以过了。','明天办活动，怎样才能知道海报到底谁贴？','写清负责人和时间','群里说大家记得','任务要落到具体的人和时间上。“大家”这位同学，今天又没来。'],
  ['简老师','财务管理','博士沙龙','点子很棒，咱先看看钱包能不能跟上你的想象力。','社团账面上赚了钱，可买彩带时付不了款。原来昨天卖的点心都被熟人赊走了。','手里有 50 元，明天收 80 元。今天能现金付 90 元吗？','今天还差 40 元','足够，还有 40 元','时间也要算进去。未来的现金流不能直接塞进今天的口袋。'],
  ['郭老师','人力资源管理','博远楼','来应聘社长？先说说你怎么把周末赖床的十个人凑齐。','面试时有人说善于沟通，转头就劝我把面试改到下午。我给他加了两分。','招摄影师，哪个环节更能看出拍摄能力？','试拍同一场景','比相机价格','让大家完成同样的任务，按清晰度和构图评分。相机是来上班的，还是人来上班？'],
  ['余老师','保险学','信远楼','可别把伞交给我。我拿十把伞举例，现在只剩这把伞柄。','期末小组发明了“早八起不来险”。一算全班都要赔，第二天改做闹钟了。','两家店的货放在同一间库房，一场漏水可能怎样？','两家一起受损','必定只湿一家','损失会一起发生，不能把两件事当成独立的。下回把纸箱放高点。'],
  ['苗老师','税收学','致远楼','我手里这张超长小票，拿来当书签能同时夹住三本书。','同学给虚构的甜品店取名“薄利多销”。为了算明白一张票，先吃了六个泡芙。','课堂虚构规则，按每瓶汽水收两枚代币，三瓶共收多少？','六枚','两枚','每瓶都算一次。下次换成按价格的比例来算，大小瓶就有区别了。'],
  ['向老师','国际经济与贸易','北院逸夫楼','能帮我看一下吗？这箱鲜花的行程比我今年的旅行计划丰富多了。','出口报价练习，大家把花按枝卖，订货的同学按箱买。光对单位就对到了花期结束。','两份报价一种按箱、一种按公斤，应该先做什么？','换成同一计量单位','只比数字大小','要比较相同数量，还得看含不含运费。十块一片和十五块一整盘可差远了。'],
  ['贺老师','国际商务','博华楼','视频会约在明早八点，别急着设闹钟，我还没说哪个时区。','小组演练跨国会谈。两边都礼貌地等对方先开口，最后是室友的吹风机打破了僵局。','甲地比乙地快两小时，甲地上午十点，乙地几点？','上午八点','中午十二点','慢两小时，往回拨。日历邀请写明时区，能救回两小时睡眠。'],
  ['郑老师','审计学','思成楼','纸上说这里有十二把椅子。你先别坐，我还差一把没数到。','库管把钥匙放进了标着“重要物资”的箱子，再把箱子锁好。这回真是谁也拿不走。','想核实仓库实有多少只篮球，怎样更直接？','现场盘点','读上学期的计划','计划说想买多少，盘点说眼前有多少。记得让运球队员停一下，别把同一个球数了三回。'],
  ['白老师','数学与应用数学','卓远楼南附楼','圆规借我一下。刚才我徒手画了个圆，大家问这是什么品种的土豆。','同学把草稿纸对折了三次，说已经把八页推导压缩成一页了。我差点就信了。','正方形花坛边长翻倍，面积变为原来的几倍？','四倍','两倍','长和宽都翻倍。把原先的小方块铺成两行两列就看到了。']
 ],[
  ['叶老师','物流管理','诚远楼','你看我手里三张快递单，按尾号排得很整齐。可按地址走，我得爬三遍坡。','有人说送得越快越好。结果桶装水比饮水机早到半个月，大家围着桶发愁。','两箱货送同一栋楼，时间和车容量都够，怎么省脚力？','合在一趟送','分别走两趟','合并同方向的订单，少走一次重复路段。给脚底板省点折旧。'],
  ['莫老师','旅游管理','齐远楼','欢迎参加灵溪慢游团。今天最难的景点是让全团同时睁眼拍照。','上回讲解古树，大家却全在看枝头的松鼠。我临时给它发了个荣誉导游证。','只有半小时，队里有人走得慢，怎么安排？','选近景加休息点','打卡八个远景','先看时间和同行者需要，留出缓冲。记住一个好景也很值。'],
  ['闻老师','广告学','鹏云楼2','我给图书馆写了句广告语，念给你听？嘘——这就念完了。','有人为雨伞写了句“与众不同的伞”。于是我们拿到雨里一撑，发现它是反着开的。','给能塞进小口袋的伞写文案，哪句更具体？','一只衣袋装下雨季','非凡体验由你定义','衣袋给出了大小，雨季给出了用途。说完，听的人脑海里就有了画面。'],
  ['桑老师','计算机科学与技术','鹏云楼4','电脑和我吵架了。它拿出一百多个报错，我只改了第一行，它就安静了。','上机课同学说代码昨天还能跑。我看了看，昨天他打开的是另一个文件。','从 0 开始编号，第三位同学的下标是多少？','2','3','依次是 0、1、2。坐第一排的零号同学别急，照样有平时分。'],
  ['迟老师','人工智能','鹏云楼3','我的模型学会认猫了，可惜它坚信一切橘色的东西都爱吃鱼。','训练照片全在同一条长椅上拍。猫走了，模型望着空椅子，还说有九成把握。','想知道模型能不能认新猫，拿什么来考试？','没参与训练的新照片','背过的训练照片','换毛色，换地点，留出没见过的样本。它要学的是猫，别让它只记住椅子。'],
  ['唐老师','物联网工程','鹏云楼1','花盆刚给我发了条消息，它说渴。我给它浇完水，它又说想晒太阳。','我做了个久坐提醒器，它每半小时响一次。现在全班都会定时起来找声音在哪儿。','要做自动浇花装置，先测什么最直接？','土壤湿度','花盆颜色','湿度传感器给信号，控制器作判断，水泵再动起来。三位组员都到齐了。'],
  ['阮老师','电子商务','修远楼','直播间刚来了位老顾客，每次蹲到最后，只为看我身后那只猫。','同学做网店，把库存填成 999。出单以后，他终于开始学习怎么做手工皂了。','100 位访客里有 8 位下了单，按人数算下单转化率是？','8%','80%','8 除以 100 得到 8%。那只只看不买的猫粉也算访客。'],
  ['夏老师','秘书学','鹏云楼1附楼报告厅','今天的会议主题是精简会议。我的开场白到这里就结束了。','有人把会议纪要写成了小说，前三页都在交代天气。好在最后一行还有下次开会的时间。','散会前记下哪一项最方便同学跟进？','谁在何时交什么','大家纷纷表示赞同','把责任人、截止时间和成果记全。下次开会就不用先开一次回忆会。'],
  ['陶老师','信息管理与信息系统','图书馆','同一本书在系统里有三个名字，最离谱的是它们互相显示“已借出”。','有人把借书人都记成了“小张”。还书那天，五个小张在前台开起了同姓聚会。','两册同名同版的书，要区分具体借走哪一册，用什么？','每册独有的条码','相同的书名','每册书需要唯一的标识。今天终于能知道是哪一本去旅行了。'],
  ['乔老师','会展经济与管理','灵溪广场','帮我站在这儿看看，迎新展的箭头是不是又指向了我的午饭？','展板写着“请在此排队”。展还没开，大家已经排队跟展板拍了照。','两个展台都要排长队，怎么安排更顺？','分开留出通道','一起挤在入口','给人群留足空间，别让两支队伍合并成一场计划外的联谊。'],
  ['温老师','酒店管理','安宁师生服务中心','昨天客人说想睡得像在家一样，室友自告奋勇要来打呼噜。我拦住了。','前台练习叫醒服务。接电话的同学说“再五分钟”，这一段我们足足演了半小时。','客人要求七点叫醒，第一步是什么？','确认日期、房号和时间','凭印象设个闹钟','确认清楚再记录并交接。隔壁房的客人也很珍惜自己的七点。'],
  ['舒老师','视觉传达设计','海桐餐厅','别动！你衣服的颜色和后面那片树影，刚好凑齐了我的海报色板。','我说标题要有呼吸感。第二稿每个字之间隔了半张纸，标题喘得比我跑八百还厉害。','远处看不清指路牌，先改什么？','加大字和明暗对比','补一段小字解释','先让人一眼看清信息。路过的同学可不会随身带放大镜。'],
  ['牧老师','数字媒体艺术','灵溪一桥','我在找一个特别会走路的同学。动画里那位走了半天，怎么看都像在擦地。','小组忘了给月亮设结束帧。片尾字幕滚完了，它还在往上升，后来我们给它单列了演员表。','想让小球落地看着更快，相邻帧的位置怎样变？','间距逐渐拉大','每帧停在原地','相同时间里走得更远，观众就会感到加速。别忘了接住它。'],
  ['岑老师','文化产业管理','德润园','我想给校园老物件办个展。你见过最有故事的东西是什么？','征集老物件，有人交来一根从大一借到大四的数据线。展品名都想好了，叫《归期未定》。','要把一段校园记忆做成展览，怎样保留讲述者原意？','请讲述者核对内容','改成更热闹的传闻','好的策展从倾听开始。展签可以短，故事来历得交代清楚。'],
  ['樊老师','供应链管理','木莲餐厅','只要多来一桌人，今天的米线就会进入有汤没葱的阶段。','食堂说多备一点葱，采购说多订一箱，菜农以为明天有千人葱花节。','每一级把小幅需求变化越报越大，像什么？','牛鞭效应','库存恒定','就像挥动鞭子，手腕只动一点，末端就甩得很远。共享真实需求会有帮助。'],
  ['姚老师','环境设计','汇安步行街','这张椅子我试坐了五回，路过的同学以为我在等一个迟到很久的人。','设计师把长凳对准了日落，坐下才发现：每天傍晚一排晾晒的床单比太阳准时得多。','想知道午后亭子能不能遮阳，最该看什么？','下午的日照和投影','清晨一张近照','太阳在移动，阴影也跟着走。拿不同时间的影子核对，选座就有底了。'],
  ['邹老师','物流工程','明远楼','今天的实验仪器是一个空纸箱。上次用装满的，大家先把零食分了。','模型小车按程序把包裹送到终点，再自动回出发点。可惜包裹也跟着回来了。','传送带每秒走两米，匀速走十米要多久？','五秒','二十秒','距离除以速度。到第五秒记得卸货，别重演我们实验室那出返程戏。'],
  ['田老师','数据科学与大数据技术','钟楼','我在清洗数据。旁边那位同学很热心，给我带来了洗衣液。','电脑说有人一天借了三百本书。查了半天，原来记录上传了三百遍。还好没让他去还。','同一条入馆记录被重复导入，统计前该怎么做？','核对唯一编号去重','全部再复制一次','要先分清重复记录和真实多次入馆。刷卡机也可能打个嗝。']
 ]
]
const secondLesson={
 会计学:['义卖摊原有八份饼，卖出三份，没再进货。盘点应有几份？','五份','十一份','先把卖掉的扣掉。要是只剩四份，就查查谁又在“现场质检”。'],
 金融学:['借十颗糖，约好只按最初的十颗每年加一颗，两年后还几颗？','十二颗','十三颗','两年一共加两颗，这次新糖不参加。糖都算清了，借条可别吃了。'],
 经济学:['电影票不能退，电影很无聊。已经花掉的钱属于什么成本？','沉没成本','可收回的押金','离开或坐到片尾都要付这笔钱。剩下的时间可还有别的用处。'],
 法学:['猫学长占座案重审。谁能提供亲眼见到的情况？','当时在旁边的同学','上周就离校的室友','把本人看到的和听别人说的分开记录，别让传闻替猫作证。'],
 统计学:['五个人每天喝水的杯数是 1、2、3、4、20，中位数是多少？','3 杯','6 杯','排好队看中间，第三位就是 3。最后一位大概自带了饮水机。'],
 金融数学:['袋子里三张蓝券、一张红券，随机摸一张，抽中红券的概率呢？','四分之一','三分之一','四张等可能，只有一张红券。奖品是下一节课继续抽。'],
 市场营销:['想知道新饮料有没有回头客，优先看哪个数字？','再次购买的人数','开业当天的气球数','热闹只管第一眼。第二天还愿意回来，饮料才有点本事。'],
 管理科学:['打印四分钟，装订三分钟。一本材料必须先打完再装，最短多久？','七分钟','四分钟','工序有先后，只好把时间加起来。除非能先装订一摞空气。'],
 财政学:['班级活动预算 200 元，音响用去四分之一，还能用多少？','150 元','50 元','音响花了五十，剩下一百五十。可别拿着已经花掉的那部分去买彩带。'],
 工商管理:['运动会后想知道计划执行得怎样，先做什么？','对照目标和结果','马上换个活动名','把目标和实际放在一起看，才能知道奖牌少了，还是报名表多印了。'],
 财务管理:['今天收到 80 元，付出 50 元，现金净流入是多少？','30 元','130 元','流入减流出。再加一次就像把找零也当成收入了。'],
 人力资源管理:['新成员入社第一天，哪个安排更容易让他上手？','有人示范再让他试','发一沓缩写表','示范、练习、反馈，先让人完成一件事。今天的缩写表明天再看。'],
 保险学:['同样可能漏水，一台电脑放地上，一台放高架。哪台更容易被浅水淹？','地上的电脑','高架上的电脑','减小暴露也能降低损失。现在谁愿意把我的纸箱也搬上去？'],
 税收学:['虚构集市按售价的十分之一收代币，售价 30 枚，一共收几枚？','三枚','十枚','按比例算的关键是基数。先看售价，再算它的十分之一。'],
 国际经济与贸易:['每箱有十二袋，客户要三十六袋，整箱发要几箱？','三箱','三十六箱','确认包装单位，能免去让三十三箱咖啡在码头等人的尴尬。'],
 国际商务:['海外咖啡店想调整甜度，哪种办法更有用？','请当地顾客试喝','问我自己爱喝啥','在当地收集反馈才能了解当地口味。我喝什么都要加三勺糖。'],
 审计学:['一张报销单好像出现了两次，先核对什么？','票据编号和付款记录','订书钉颜色','重复号码是一条线索，核对实际支付后再下结论。订书钉是无辜的。'],
 数学与应用数学:['直角三角形两条直角边长 3、4，斜边长几？','5','7','平方相加是 25，开方得到 5。从对角线走，难怪大家都想抄近路。'],
 物流管理:['快件先到集散点再分到各宿舍，集散点主要做什么？','分拣转运','代拆盲盒','按去向分拣，再接上合适的运力。盲盒留给收件人。'],
 旅游管理:['带团走到一半下起大雨，哪项准备现在最有用？','备选室内路线','再印一份晴天海报','行程要留余地。让大家有地方避雨，故事还能接着讲。'],
 广告学:['卖一款静音键盘，哪句文案更容易让人理解使用场景？','敲完论文，室友还在睡','有史以来最厉害','具体的画面能说明好处。室友睡得多香，我们先别去验证。'],
 计算机科学与技术:['排好序的名单里查名字，每次比较中间项、排除一半，这叫什么？','二分查找','逐条复制','先有序，才能一下排除半边。食堂排队别用这招。'],
 人工智能:['训练一只识猫模型只给它看橘猫，怎样检验它认不认识黑猫？','拿没见过的黑猫照片试','再看一遍训练橘猫','换一组没见过的样本，才知道它学的是猫还是橘色。'],
 物联网工程:['花盆要在土太干时提醒浇水，应该装什么？','土壤湿度传感器','门铃按钮','传感器测到湿度再触发提醒。让花自己按门铃还是有点难。'],
 电子商务:['页面有一百位访客，五位下了单，购买转化率多少？','5%','50%','五除以一百。先把访客和下单人数的口径统一，别把自己刷新页面的次数算进去。'],
 秘书学:['临时换了教室，群公告把什么放在最前面？','时间和新地点','十行天气描写','同学只剩五分钟赶路，等人到齐我再把云有多好看讲给你们听。'],
 信息管理与信息系统:['图书归还后，系统里哪项应该及时更新？','这册书的借阅状态','书名的字体','实物和记录得跟得上。否则书在架子上，系统却说它还在外面玩。'],
 会展经济与管理:['工作人员如何最快找到需要补水的第七号展台？','对照标号一致的平面图','猜哪一摊排队最久','台号、地图和志愿者手册对齐，水还凉着就能送到。'],
 酒店管理:['昨天落下的蓝伞怎么处理更方便失主找回？','登记时间地点和特征','扔进同色的伞堆','交给失物管理处，登记再核对。蓝伞多到能组个合唱团。'],
 视觉传达设计:['一组指示牌要表达同一方向，箭头画法怎么选？','整套保持一致','转个弯换一种样式','重复的视觉规则能让人快速识别。别把找路做成猜谜。'],
 数字媒体艺术:['每秒放二十四帧，三秒钟一共多少帧？','72 帧','27 帧','每秒二十四张，连放三秒。好消息是眨眼的那几帧不用画瞳孔。'],
 文化产业管理:['想知道看完展的人记住了什么，怎么问？','请他讲印象最深的一件事','只数门口脚印','脚印能提示人流，讲出来的片段才告诉我们什么打动了观众。'],
 供应链管理:['补货要两天，每天用十袋米，匀速消耗，两天要备多少袋？','二十袋','五袋','每天十袋乘两天。遇到运动会还得另外考虑大家突然变好的胃口。'],
 环境设计:['想知道推车经过小路是否方便，要量哪里？','最窄处的净宽','最高那棵树的高度','决定能否通过的是瓶颈。路边花盆占去的宽度也别漏了。'],
 物流工程:['每个箱子装六件，十四件货最少需要几个箱子？','三个','两个','两箱还剩两件，零头同样需要空间。纸箱可没有扩容键。'],
 数据科学与大数据技术:['某天计步器没有上传数据，可以断定主人走了零步吗？','不能，数据缺失','可以，一步也没走','没收到记录和收到一个零是两回事。也许只是设备睡着了。']
}
const subjectChat={
 人力资源管理:'同一次社团招新，有人招人，有人带新人，还有人研究大家为什么刚加群就退群。我们都管。',
 保险学:'我们拿丢伞和暴雨讲风险怎么估、损失怎么分担。十个人凑钱容易，凑多少才够才有意思。',
 税收学:'用虚拟集市来研究谁交、按什么算、谁最后承担。我们的小票不报销，只负责让人想吃甜点。',
 国际经济与贸易:'从一枝云南鲜花过海关说起，研究各地为什么互通有无，再练报价、谈条件和读单据。',
 国际商务:'我们把咖啡店开到别的城市和国家，讨论菜单需不需要改、怎么找伙伴、团队怎么协作。',
 审计学:'先弄清楚别人声称发生了什么，再找证据核对。社团买了十二把椅子，得让票据和实物都说得通。',
 数学与应用数学:'从花坛怎么围，到人群怎么排队，我们把问题写成式子，再回到现场看看答案到底合不合理。',
 会展经济与管理:'你来做一场市集的总导演。定主题、招摊主、排动线，顺便想好大雨来了怎么保护纸质海报。',
 酒店管理:'从前台到客房再到餐饮，我们拆解一次住宿体验。看起来毫不费力的服务，背后全是配合。',
 视觉传达设计:'给校园做一套标识，让第一次来的人也能顺利找路。字形、色彩和版式都要替读者省力。',
 数字媒体艺术:'我们拿镜头、声音、动画和交互讲故事。让游戏里的角色挥手，就得同时琢磨弧线、节奏和表情。',
 文化产业管理:'我们琢磨怎样把地方故事变成展览、演出和文创。既要让人愿意看，也要尊重讲故事的人。',
 供应链管理:'从地里的葱到碗里的葱花，采购、运输、备餐要配合好。多买怕坏，少买怕断，正是这门课的难处。',
 环境设计:'一个亭子放在哪儿、台阶怎么接、坐下能看见什么，都是环境设计。我们常带把尺子去散步。',
 物流工程:'我们设计仓库和搬运系统，用模型测试设备、路径和效率。想少走冤枉路，先画出货物走的路。',
 数据科学与大数据技术:'数据先收集和清理，再做分析、预测与可视化。我的第一堂课常常花在解释空白和零的区别上。',
 会计学:'把一次社团义卖从头记到尾。钱收了多少，饼干还剩几盒，哪位同学欠了两块钱，三件事都得对得上。',
 金融学:'同一笔钱，今天拿和明年拿有什么不同？我们要研究时间、收益和风险。课堂上的糖果利息倒是可以当场兑付。',
 经济学:'假如食堂只剩一份饵丝，你愿意排多久？从这条队伍开始，就能谈选择、供给和需求。',
 法学:'我们试着从双方的角度看证据、读规则、讲理由。给猫学长辩护前，至少得弄清它坐的是谁的书包。',
 统计学:'想知道哪家食堂最受欢迎，先别在自己喜欢的窗口发问卷。我们会设计抽样，画图，再看看结论靠不靠谱。',
 金融数学:'我们会给不确定的事建数学模型。先用硬币练概率，再试试给未来一笔不确定的收入估值。',
 市场营销:'先听同学们在抱怨什么，再考虑卖什么。伞柄总滴水？这句话比“来做一把爆款伞”更适合当项目起点。',
 管理科学:'我最爱出的题是用现有的窗口让全班早点吃上饭。先观察流程，再用模型比较几种排队方案。',
 财政学:'假如班费是一个小小的公共预算，花在路灯上还是文体活动上？我们关心钱从哪儿来、用在哪儿、谁受益。',
 工商管理:'你想开一家咖啡馆吗？谁来排班、怎样进货、要不要再开一家，都是管理问题。第一杯先让我试试。',
 财务管理:'赚钱的小店也可能一时交不出房租。我们要看现金何时进出，还要比较不同投资计划值不值得。',
 物流管理:'给一百份快递排路线，既要少绕路，又要准时送到。仓库、运输、库存，有时一张好地图能省下一车油。',
 旅游管理:'让同一条半日游路线适合不同游客。你来排时间、做预算、设计讲解，我扮演每棵树都要拍照的游客。',
 广告学:'我会给你一件很普通的东西和一群具体的人。先想清他们为什么需要它，再试着用一句话打动他们。',
 计算机科学与技术:'开学试试写个程序，把一长串课表变成一句“还能再睡多久”。之后你就会碰到算法、数据结构和系统。',
 人工智能:'你来挑照片，教模型分辨猫和椅子，再拿新照片考它。最有意思的部分，是从它的错题里找出数据的问题。',
 物联网工程:'给一株花配上感官和一条能传消息的线路，再让它指挥水泵。做小装置能把传感器、通信和控制串起来。',
 电子商务:'模拟开家鲜花饼小店。哪张图让人想点进来，哪一步让人放弃付款？我们边看数据，边改店铺。',
 秘书学:'把两小时讨论整理成半页，让没来的人也能接着干活。我们练写作、会务和沟通，偶尔还要和投影仪谈判。',
 信息管理与信息系统:'把借书流程从纸条搬进系统。一本书在哪、谁借的、何时归还，都要用数据和流程连起来。'
}
function teacherRoster(){
 return campusLectures[AN?1:0].map(([title,subject,site,hello,story,quiz,right,wrong,reason],i)=>
  ({title,role:subject+' · 教师',subject,place:byName(site),hello,story,quiz,right,wrong,reason,teacher:true,i}))
}


// Sample the patrol circuits once. Stationary characters stay off the road.
function clearOfCars(traffic){
 const lanes=traffic.cars.flatMap(c=>Array.from({length:Math.ceil(c.line.len/2)},(_,i)=>c.line.pos(i*2)))
 return (x,z)=>!lanes.some(([u,v])=>Math.abs(x-u)<4.4&&(x-u)**2+(z-v)**2<19.36)
}
function placeTeachers(F,net,traffic,safe){
 const coats=['#284e69','#9a4950','#376760','#5f5476','#635048','#305681','#aa5939','#35756e','#525584','#376080','#7d384e']
 const styles=['professorHair','bun','curly','ponytail','spectacles',null,'bobHair','curly','bun','professorHair','bobHair',
               'ponytail','bun','bobHair','professorHair','curly','spectacles','ponytail',null,'bun']
 const faculty=teacherRoster()
 for(const q of faculty){
  const [u,v]=M.nodes[q.place.node]
  const front=Math.atan2(u-q.place.x,q.place.y-v)
  seek:for(const r of [2.7,4.6,6.8,9,12,16,20,26]){
   for(let i=0;i<24;i++){
    const a=front+Math.ceil(i/2)*(i%2?1:-1)*Math.PI/12
    const x=u+r*Math.sin(a),z=v-r*Math.cos(a)
    if(net.dist(x,z)<1.12||!safe(x,z)||traffic.blocks(x,z,1.14)||!net.clear([u,v],[x,z],.14))continue
    for(const phi of [a,a+.9,a-.9,a+2,a-2,a+Math.PI]){
     const p=x+5.35*Math.sin(phi),s=z-5.35*Math.cos(phi)
     if(net.dist(p,s)<1.08||!net.clear([x,z],[p,s],.37)||traffic.blocks(p,s,.76))continue
     const id=q.i+(AN?campusLectures[0].length:0)
     const accent=['#ab3045','#105066','#99652b','#925089','#197568'][id%5]
     Object.assign(q,{x,z,h:F.level(x,z),a:phi,meet:[p,s,x,z],hair:styles[id%styles.length],
       color:new T.Color(coats[id%coats.length]).convertLinearToSRGB(),notes:new T.Color(accent).convertLinearToSRGB(),
       glasses:[0,5,8,13,17,19].includes(id%20)?'halfFrame':[2,7,11,14].includes(id%20)?'spectacles':null,
       scarf:[1,3,6,10,12,16,19].includes(id%20)})
     break seek
    }
   }
  }
  if(!q.meet)throw Error('找不到老师的落脚点 '+q.place.name)
  traffic.guides.push(q);traffic.people.push(q)
 }
 return faculty
}
// A fixed voice per character, even when a player leaves the field and returns.
// Each line pairs a personal observation with a follow-up to the same topic.
const campusStories={
 志愿者:[
 ['我今天负责指路，','差点把报到的新生领进了摄影社。','最后他真成了摄影师，年年回来给我们拍迎新照。'],
 ['自从我开始带路，','软件每天都在恭喜我打破自己的步数纪录。','有次手机在桌上充电，人走了两万步。当天只显示了七步。'],
 ['欢迎来逛校园！','刚刚还有只猫跟着导览队走了半圈。','它在食堂门口退出了队伍。看来下回该把终点定在那里。'],
 ['借书证拿好了吗？','我最近又把书签当成借书证刷了。','书签上画着一串条码。别笑，真的差一点就骗过我了。'],
 ['你听到钟声了吗？','上次带队的口令全被它盖住了。','我现在用手势。遇到挥手的熟人时，整队同学都会原地转弯。'],
 ['我在帮新生搬东西，','接过一个超轻的箱子，里面只住了一只玩偶。','玩偶还有自己的迷你行李。我跟它说，下一趟得自己走啦。'],
 ['去跑道要热身，','轮到我做示范时，鞋带却打成了死结。','解完鞋带大伙儿都热了。就是蹲太久，腿有点酸。'],
 ['今天我当讲解员。','我讲了三分钟图书馆，才发现大家在等我让开拍照。','后来我退到镜头外，给照片配了一段现场解说。']
 ],
 门岗:[
 ['我的水杯上印着“请慢行”。','每次举杯，骑车的同学就开始减速。','后来换了一只写“多喝热水”的，效果就不太一样了。'],
 ['今天捡到一只手套。','另一只也有人送还了，大小差了三号。','我画了两份招领启事，它们终于分别等到了自己的另一半。'],
 ['同学，骑车记得慢一点。','门口的猫总以为斑马线是它家的琴键。','黑一格，白一格，它只踩白的。比我练琴认真。'],
 ['刚刚有位同学问我今天周几。','我说周五，他开心得差点忘了今天还要交作业。','后来他一路跑回去，又回来告诉我，交作业的时间是下周五。'],
 ['每年迎新这几天，','我都能看到一些比人还高的被子。','去年一床被子朝我问路。我绕到后面才看到同学的脸。'],
 ['别急着找卡。','我见过有人从左手里找到了右手一直在翻包找的东西。','下一秒我就发现，自己的眼镜其实也一直戴在脸上。'],
 ['今天值班有位小助手。','四条腿，毛茸茸，见到纸箱就要坐进去。','我给它留了张垫子，它却压着我的报纸睡着了。'],
 ['雨停啦，把伞收好。','上回风太大，一把伞替主人先到了门口。','那伞打着旋停在我脚边，像模像样地鞠了个躬。'],
 ['两位同学在等同一个人。','一个举着纸牌，一个举着奶茶。','最后举奶茶的先被认出来了。那天阳光大，纸牌反光。'],
 ['出门前记得看看鞋。','上周有同学把两只不同颜色的拖鞋穿成了一对。','他回宿舍换了一趟，出来还是一对不同色的，不过左右倒过来了。'],
 ['我练就了一门绝活。','光听铃铛，就知道送画板的车来了。','他们车上挂了五个铃铛。车一到，像一整支乐队放学。'],
 ['门口这盆花又开了。','给它浇水的同学比每天来看我的还多。','它比我先有名字。学生管它叫门口的小太阳。'],
 ['今天有人喊我一声学长。','我很想答应，后来才看见我身后站了个男生。','他俩笑得不行。现在路过这儿总会一人喊一句师傅好。'],
 ['同学，慢慢走。','天一凉，路上抱着保温杯的人就多起来了。','上次桌上排了五个一样的杯子。幸好每个人贴的猫都不一样。'],
 ['我在看天上的云。','看得久了，觉得有一朵特别像只烧饵块。','刚才它变成一条鱼游走了。看来确实该吃饭了。'],
 ['谢天谢地，风小了。','我刚追上一张被吹跑的寻物启事。','纸上写的是“寻找一卷透明胶”。这就说得通了。']
 ],
 巡逻车:[
 ['上车坐稳。','我这车开得慢，常有同学边晨跑边给我讲笑话。','上回他跑岔气了，我只听到开头。至今没听到结尾。'],
 ['前面有行人，咱们慢一点。','我有个特别准的报时器。','每到饭点，路上自行车的铃铛都欢快了起来。'],
 ['想听听车上的故事？','有人忘了带伞，抱了块大画板上车。','画板上画的恰好是晴天，车里一下子就亮了。'],
 ['早上出车前，我先绕车一圈。','有位常客总喜欢躲在轮子旁边睡觉。','一叫猫学长它就起身，伸完懒腰还要围着车检查一遍。'],
 ['坐好啦。','同学们总问能不能把车开去月球。','上回月亮照在水里，大家说这下终于到了。'],
 ['听见了吗？','走过这段路总能听见同学练歌。','我已经能哼到第二段了。可惜每次都是副歌才到站。'],
 ['咱们走慢点看风景。','我跟一只落叶赛过车。','一阵风吹过，它轻轻松松拿了第一名。'],
 ['欢迎搭便车。','有个同学上车说想看校园里最安静的地方。','他刚坐下就睡着了。看来已经找到了。']
 ]
}
// A second, independent detail makes each student's answer to “后来呢” specific.
const studentLines={
 摄影社:[
  ['我拍了两百张日落','我让室友模仿雕塑','我在追一片银杏叶','我刚拍了一张全景','我在试十秒自拍','相册里全是猫的背影'],
  ['，最清楚的是路过的鸽子。','，快门先把我自己逗笑了。','，指导老师说动感很强。','，手机提示还剩一点空间。','，有人问能不能发到班群。','，我准备拿去参加摄影展。']
 ],
 干饭搭子:[
  ['今天的烤饵块','刚出锅的米线','我的小锅饵丝','刚端来的豆花','这份蘸水洋芋','我打包的鲜花饼'],
  ['闻着就能让人原谅早八。','被室友用一句“尝尝”分走了一半。','让我临时改变了晚餐计划。','才上桌就成了寝室群的头像。','差一点被我写进了奖学金申请。','现在是我背单词的动力。']
 ],
 读书会:[
  ['昨天在书里夹了张车票','同桌拿来一本很厚的小说','我刚翻到最后一章','我选了个阳光最好的座位','我写了三页读书笔记','我把书借给了室友'],
  ['，梦里还在接着读。','，隔壁问我是不是在准备开卷考。','，抬头发现图书馆快关门了。','，突然想起来明天还有读书分享。','，谁能想到故事的主角是一只鹅。','，然后收到一张猫爪形的书签。']
 ],
 骑行社:[
  ['我才把车擦得锃亮','我给车铃编了一小段旋律','刚学会在坡前换挡','我把一朵花别在车筐上','我给社团画了一条骑行线','我的新头盔刚到'],
  ['，队长说今天改成步行。','，室友就约我比谁推车快。','，天上立刻飘来一片雨云。','，有人问能不能拍进招新片。','，第一次骑行的照片也翻出来了。','，那只猫又把车筐当成了小窝。']
 ],
 跑团成员:[
  ['我跑到半圈','我刚系好鞋带','我正准备冲刺','我开始做拉伸','我刚超过室友','我在弯道练节奏','我刚按下秒表','我站到起跑线','我原地热身十分钟'],
  ['，手环说该起来走走了。','，隔壁传来一股烧烤味。','，队长就喊了一声“收操”。','，迎面吹来一阵桂花香。','，发现教练正在悠闲地倒着跑。','，室友说给我留了最后一块饼。','，小橘猫在旁边伸了个懒腰。','，才想起来今天约的是明早。','，广播恰好播到我最爱的歌。']
 ],
 等餐同学:[
  ['我的砂锅米线','那份加辣炒饭','我点的两杯柠檬茶','无敌大份卷粉','宿舍的烤豆腐','我那一碗小锅饵丝','刚买的炸洋芋','加了蛋的煎饼'],
  ['还没到，筷子倒是准备好了。','是今天小组会的出场费。','要是再晚一会儿，室友就要派勺子来接了。','在群里引来了五个“分我一口”。','是我给自己背完单词的奖励。','的进度，我已经刷新十次了。','正被我评为今天最期待的客人。']
 ],
 篮球队:[
  ['我练了个后撤步','刚才那次抢断','我跟队友打了个手势','上个回合我抢到篮板','我学着转了两下球','我罚球前拍三下','我刚练完底线投篮','我试了次背后传球','我今天第一次穿新球鞋'],
  ['，队友在场边给我配音。','，场边喝水的都站起来了。','，裁判问我是不是在跳舞。','，刚好被新生拍到了。','，教练却盯着我的鞋带。','，才发现对手是我的室友。','，有只猫跟着球转了半圈。','，队长把它记进了今日集锦。','，隔壁球场也跟着鼓了掌。']
 ],
 足球队:[
  ['我准备罚角球','我从左边路套上','我把球停在脚边','我试了个脚后跟传球','我第一次客串门将','我示范了一个假动作','我在中场抬头看队友','我刚把鞋带绑紧'],
  ['，队友给我比了个爱心。','，看台上传来一声“好饿”。','，对面门将居然在跟我打招呼。','，室友的解说比比赛还精彩。','，风把我的刘海吹成了越位线。','，突然听到摄影社喊别动。','，教练吹哨说先喝口水。']
 ]
}

const clubDetails={
 摄影社:['我在做一本校园小画册，封面选了','图书馆窗边那束光|雨后的球场|最后一辆单车|扫地阿姨的花|有猫脚印的石阶|灯下的长椅','我给它取名《今天没白走》|室友答应帮我写序|我想把第一本送给保安师傅|要是再下场雨，就有下册了|画册的成本是一周零食|你看，镜头盖这回我摘了'],
 干饭搭子:['我和舍友建了个饭搭子群，暗号是“','少辣也要辣|洋芋不分家|米线加满|葱花借过|热锅来了|再来一碗','”一喊，人到得比上课还齐|”，喊完就得帮大伙儿占个大桌|”，认错桌时也能交朋友|”，结果隔壁桌也跟着点头|”，有人把群名直接改成了这个|”，亏得食堂阿姨没笑场'],
 读书会:['我在写一个故事，主角是','会说话的借书卡|从书里逃跑的句号|一支总想放假的笔|只在周末醒来的闹钟|一只爱读诗的猫|背着书包的风','，它正跟作者讨价还价|，结局明天由室友投票|，已经连载到第八页了|，我想请插画社帮它画个像|，它只肯在晴天出场|，结果它比我先毕业'],
 骑行社:['我们有一条私藏的慢骑路线，队里叫它“','两勺阳光|树荫专线|云间小坡|晚风快递|桂花弯|听风一圈','”。终点有一张长椅|”。走完全程得停三回拍照|”。队规是看到行人就减速|”。我负责收队和数人头|”。队长的妈妈也来过|”。有次全队推着车聊完了全程'],
 跑团成员:['我给今天这圈取了个名字，叫“','早点来|风追不上|不看秒表|最后十米|晚霞号|跟着影子跑|跑完加餐|追云|超越昨天','”。跑到终点就喝酸奶|”。先和昨天的自己打个平手|”。终点有人负责递纸巾|”。跑完正好拍张晚霞|”。我打算明天带室友一起来|”。舍友嫌名字比速度快|”。不破纪录也能给自己鼓掌|”。全团都得喊一次这个名字|”。猫学长是场外教练'],
 等餐同学:['我专门带来了','一双长筷子|一把大勺子|半罐辣椒|一个小饭盒|一副隔热手套|一袋纸巾|一瓶汽水|一小包薄荷叶','，结果室友只带了一张嘴|，等会儿先核对袋子上的尾号|，今天绝对不会空手而归了|，头一回觉得自己如此有准备|，隔壁宿舍还以为我们要去野餐|，取完餐顺便借给同学用|，顺路帮室友捎点快乐'],
 篮球队:['队里给我起了个外号叫“','篮板博士|三分茶壶|跑位指南针|小陀螺|篮下弹簧|底线邮差|传球导演|抢断闹钟|补篮专家','”。第一次听见差点走步|”。我想印在球衣上|”。有人专门给我画了表情包|”。每进一球他们就齐声喊|”。你来传个好球，我给你演示|”。其实我最会的是捡球|”。现在连对面都这么叫了|”。我妈以为我进的是话剧团|”。球衣背后写不下，只好用号码'],
 足球队:['我们有套叫“','米线穿针|燕子回头|双人绕口令|边路快递|闪电散步|纸飞机|小锅配菜|长风过门','”的配合。传完就往空位跑|”的配合。练熟后门将也想上来试试|”的配合。今天终于凑够人了|”的配合。跑位图看上去像张地铁图|”的配合。我们先拿矿泉水瓶排练过|”的配合。轮到你接应了|”的配合。跑对方向就算成功一半']
}
function campusVoice(role,n){
 const fixed=campusStories[role]?.[n]
 if(fixed)return {hello:fixed[0]+fixed[1],story:fixed[2]}
 const [begin,end]=studentLines[role],i=n%begin.length,j=(Math.floor(n/begin.length)+i*3)%end.length
 const [a,b,c]=clubDetails[role]
 return {hello:begin[i]+end[j],story:a+b.split('|')[i]+c.split('|')[j]+'。'}
}
function nameFor(k){
 const families='杨李赵孙陈张林周谢罗许胡方苏何唐叶夏肖顾秦郝吴郑陆徐朱董沈梁'
 const names=['洵','小舟','若晴','亦南','沐言','青','小满','向晚','晨','星河','雨桐','清禾','可','飞扬','宁','嘉树','小北','书遥','悦','锦']
 return families[k%families.length]+names[(Math.floor(k/families.length)+7*k)%names.length]
}
function meetLocals(traffic){
 const counter=AN?{志愿者:4,门岗:13,摄影社:14,读书会:14,跑团成员:14,干饭搭子:14,骑行社:14,等餐同学:41}:{}
 for(const [i,q] of traffic.people.entries()){
  if(q.teacher)continue
  const n=counter[q.role]||0
  counter[q.role]=n+1
  Object.assign(q,campusVoice(q.role,n))
  if(q.role==='门岗')q.title='陈周胡李朱唐杜徐张钱肖夏孔曹田魏'[n]+'师傅'
  else if(q.role!=='志愿者')q.title=nameFor(i+(AN?130:0))
  else if(AN)q.title=['晓溪','一诺','南星','小亭'][n-4]
 }
}
function playerVoice(q){
 if(!q.sport||q.hello)return
 let n=q.playerId
 if(q.sport==='run')n+=29+(AN?24:0)
 else if(q.sport==='football')n+=AN?28:0
 else n+=AN?56:0
 Object.assign(q,campusVoice(q.role,n))
 q.title=nameFor(({run:225,football:299,basketball:355})[q.sport]+n)
}
// Optional encounters in the shade of trees from the Blender landscape.
function campusGroves(F,net,traffic,safe,cast,P,say){
  const scenes=AN?[
   ['观景亭1','溪水的声音和吉他很搭。我弹错的地方，它都能盖住。','我们给这首歌取名《溪流也会跑调》。','我在给她打拍子。看起来像在驱蚊子吗？','最早我真是在驱蚊，她以为我会节奏。'],
   ['观景亭2','我们说好每天见面送个小礼物。今天轮到一阵凉风。','明天准备送早晨的第一缕阳光，得先学会早起。','我带了两朵小花。他猜哪朵是自己的，猜了半天。','两朵都是他的，我还留了一张压花书签。'],
   ['观景亭3','我在等路灯亮起来。亮灯那一刻，他说要念首诗。','他准备了一个礼拜，连标点符号都押韵。','我的诗只有两行，一行写风，一行写她。','现在多了一行。因为你来了，要加一句“同学晚上好”。'],
   ['观景亭4','为了跟她一块复习，我已经自学了半本物流学。','受益最大的是我自己。现在寄礼物知道怎么打包了。','我们正在互相抽背。谁先笑，谁就负责明天的早饭。','好吧，我笑了。明天请他吃饵丝。'],
   ['观景亭5','我们读同一本小说。书签到谁那页，另一位就得停住。','上回我偷看了半行，只好给自己罚抄了一句情诗。','我在努力看快点。她已经在这一页等了我一星期。','这一页是两位主角初次见面，我想读慢一点。'],
   ['观景亭6','我们约好出来走一圈，刚到亭子就舍不得走了。','她说看云也算运动，眼睛一直在跑。','从这里能看见两棵树的影子慢慢靠在一起。','我拍了一个月，打算做成一张会动的明信片。'],
   ['观景亭7','两个人撑一把伞刚刚好。风一吹，还得再靠近一点。','伞是我们在旧物集市一起买的，比我俩认识得还早。','我学会了单手收伞，另一只手就不用松开啦。','只是收起来容易，再撑开得两个人一起用力。'],
   ['观景亭8','第一次约见面，我俩选了同名的地方，结果各自在一个校区。','现在我都会多发一张脚下的照片。','我们有两张一样的车票，一人收一张。','这次总算没坐反方向。走到这里的路我会记很久。']
  ]:[
   ['集萃园','她说有话要讲，讲了一路也没讲完。挺好，明天还能接着听。','约定了每天讲一件开心的事。今天我们攒了三件。','你也来吹风呀？我在教他用叶子吹口哨。','到现在叶子吹掉了三片。他说听见的是心跳声。'],
   ['菁华湖','我们正给湖里的倒影起名字。那边那朵小云叫芝麻汤圆。','第一天它叫馒头，第二天才长出了馅儿。','她说我拍倒影比拍人还认真。','相册倒过来看，最上面全是她的笑脸。'],
   ['景熙园','这束花是我做的。最难的不是叠花瓣，是藏着不让她发现。','我用了十七张草稿纸，背面还有高数演算。','我早看见他叠纸花了。假装惊喜也得练习呀。','等他真的送出来，我连练好的台词都忘了。'],
   ['晨曦苑','我们约好一起来背单词，现在刚学到陪伴。','后面整整三页都没动，我觉得这一个就够记一辈子。','我们在比赛谁能先找到四叶草。','他说已经找到好运了，还盯着我看了半天。'],
   ['春园','他问春天什么最甜。我猜是鲜花饼，他使劲摇头。','他说是我点头答应跟他一块散步的时候。','上次我想请她看晚霞，结果下了一场太阳雨。','好在伞不大，肩挨着肩，走慢一点就到了。']
  ]
  const trees=M.groups.filter(g=>g.name.startsWith('树 · ')).flatMap(g=>g.instances.map(([x,y])=>[M.ox+x,M.oy-y]))
  const people=[],spots=[]
  function choose(place){
    const dist=([x,z])=>Math.hypot(x-place.x,z-place.y)
    const candidates=trees.filter(pt=>dist(pt)<48).sort((a,b)=>dist(a)-dist(b))
    for(const [u,v] of candidates){
      for(let j=0;j<12;j++){
        const a=Math.PI*j/6,x=u+2.42*Math.sin(a),z=v-2.42*Math.cos(a)
        if(net.dist(x,z)<1.11||traffic.blocks(x,z,1.78)||!safe(x,z)||spots.some(o=>Math.hypot(o.x-x,o.z-z)<12))continue
        const w=x+Math.sin(a)*4.9,r=z-Math.cos(a)*4.9
        if(net.dist(w,r)<1.25||traffic.blocks(w,r,.77)||!net.clear([x,z],[w,r],.65))continue
        for(const side of [1,-1]){
          const yaw=a+Math.PI-side*.395
          if(!net.clear([w,r],[w-Math.sin(yaw)*4.9,r+Math.cos(yaw)*4.9],.39))continue
          let blocked=false
          for(let b=-4.9;b<5;b+=.38){
            const direction=b<0?a+Math.PI:yaw
            if(F.green(w-b*Math.sin(direction),r+b*Math.cos(direction))){blocked=true;break}
          }
          if(blocked)continue
          return {x,z,a,h:F.level(x,z),view:[w,r,w+4*Math.sin(yaw),r-4*Math.cos(yaw)],tree:[u,v]}
        }
      }
    }
  }
  const tones=[0xef8073,0x5387a1,0xd19c58,0x8d719d,0x4b8f81,0xdb7898]
  for(const [i,[site,h1,s1,h2,s2]] of scenes.entries()){
    const place=byName(site),o=choose(place)
    if(!o)continue
    const style=(AN?[0,1,1,0,0,1,2,0]:[0,0,1,1,2])[i]
    const pair=[-1,1].map((k,j)=>{
      const x=o.x+k*.294*Math.cos(o.a),z=o.z+k*.294*Math.sin(o.a)
      return {x,z,a:o.a,h:F.level(x,z),title:nameFor(441+(AN?10:0)+i*2+j),role:'林间散步',grove:true,
        hello:j?h2:h1,story:j?s2:s1,hair:[null,'bun','spectacles','bobHair'][(i*2+j)%4],color:new T.Color(tones[(2*i+j)%tones.length])}
    })
    spots.push({...o,pair,i,place,style,seen:false,next:0,active:Math.random()<.46})
  }
  if(spots.length&&!spots.some(o=>o.active))spots[Math.floor(Math.random()*spots.length)].active=true
  let clock=0
  function update(t){
    clock=t
    people.length=0
    for(const o of spots){
      const d=Math.hypot(P.x-o.x,P.z-o.z)
      if(d<27)o.seen=true
      if(d>54&&o.seen&&o.next<t){
        o.next=t+85;o.seen=false;o.active=Math.random()<.46
      }
      if(!o.active||d>80)continue
      people.push(...o.pair)
      const sway=Math.sin(t*1.8+o.i)
      for(const [j,q] of o.pair.entries()){
        const sign=j?1:-1
        q.wave=Math.max(0,Math.sin(Math.min(1,(t-(q.greet||-2))*.73)*Math.PI))
        q.a=o.a-sign*.09
        q.lean=sign*(.049+.013*sway)
        q.limb=(k,foot,toe,wrist,angle)=>{
          if(k!==sign)wrist.set(-sign*.242,.977+.052*sway,-.261)
          else if(o.style===1&&j===1)wrist.set(.301,1.124,-.354)
          else if(o.style===2&&j===0)wrist.set(-.383,1.234,-.21)
          return {foot,toe,wrist,angle}
        }
      }
    }
  }
  function show(t){
    for(const q of people)cast.person(q,t)
    for(const o of spots)if(o.active&&people.includes(o.pair[0])){
      const wave=Math.sin(t*1.8+o.i)
      cast.at(o.x,o.z,o.h,o.a)
      if(o.style===1)cast.part('blossoms',.545,1.127,-.385,-.2,0,.29,1.05)
      if(o.style===2)cast.part('sunshade',-.606,1.21,-.223,-.038,0,-.38,1.17)
      cast.part('love',0,2.19+.076*wave,-.17,0,.43*Math.sin(t),0,1+.084*wave)
    }
  }
  function action(){
    if(traffic.riding)return null
    const o=spots.find(s=>s.active&&!s.greeted&&Math.hypot(P.x-s.x,P.z-s.z)<8&&net.clear([P.x,P.z],[s.x,s.z],.09))
    if(!o)return null
    return ['轻声送上祝福',()=>{
      o.greeted=true;o.pair[1].greet=clock
      say(['两人牵紧了手，小声说了句“谢谢你呀”。','他们举起花束，祝你也有好心情。','两人把伞抬高，笑着朝你挥了挥手。'][o.style],3.8)
    }]
  }
  function view(place){
    const o=spots.find(o=>o.active&&o.place===place)
    if(!o)return
    if(!mobile())return o.view
    const [x,z,tx,tz]=o.view
    const a=o.a+Math.PI+delta(o.a+Math.PI,Math.atan2(tx-x,z-tz))*.49
    return [x,z,x+4*Math.sin(a),z-4*Math.cos(a)]
  }
  return {spots,people,update,show,view,action}
}
// Physical vendors, a street directory and a short cooking game share the Blender stall data.
function campusMarket(F,paths,traffic,visit){
  const {place,start,stalls}=M.market
  const dishes={drink:'teaCup',noodle:'riceBowl',rice:'riceBowl',sweet:'snackBox',fire:'skewers',bake:'snackBox',toss:'riceBowl'}
  const vendors=stalls.map((s,i)=>{
    const {x,z,color,menu:m}=s
    const q={...s,i,vendor:true,snack:m[4]==='fire'&&m[1]!=='炭烤小串'?'snackBox':dishes[m[4]],h:F.level(x,z),a:0,role:m[0]+' · 摊主',title:m[2],
      hello:m[5],story:m[6],hair:['bun','spectacles','bobHair','headband'][i%4],
      color:new T.Color(color).convertLinearToSRGB()}
    traffic.guides.push(q);traffic.people.push(q)
    return q
  })
  streetCustomers(F,paths,traffic,vendors)
  const cacheKey='ynufe-tastings-v1-'+place
  let stamps=[]
  try{stamps=(localStorage.getItem(cacheKey)||'').split('')}catch{}
  const tried=()=>vendors.filter(q=>+stamps[q.i]>0).length
  function status(){
    $('streetStatus').textContent=place+' · 尝过 '+tried()+'/'+vendors.length
  }
  function button(id,label,action){
    const b=document.createElement('button')
    b.id=id;b.textContent=label;b.onclick=action
    return b
  }
  function reach(q){visit([...q.meet,...q.aim])}
  function book(open){
    status()
    $('activities').classList.toggle('shopping',open)
    $('streetList').hidden=!open
    $('activityTitle').textContent=open?(AN?place:'财大步行街 · 高教巷'):'校园生活'
    $('activities').querySelector('article').scrollTop=0
    if(!open)return
    $('marketMap').href=amapSearch(AN?'云南财经大学安宁校区 美食':'昆明 龙泉路 云大小区 美食')
    $('streetIntro').textContent=(AN?'木莲餐厅对面，沿汇安路逛一圈。':'从南院 3 号门逛到 4 号门，北院还有一家老店。')+
      '已尝 '+tried()+'/'+vendors.length+' · 亲手做过 '+vendors.filter(q=>stamps[q.i]==='2').length+' 道'
    $('stalls').replaceChildren(...vendors.map(q=>{
      const m=q.menu
      const b=button('stall'+q.i,'',()=>reach(q))
      b.style.setProperty('--stall',stalls[q.i].color)
      const mark=stamps[q.i]==='2'?'亲手做过':stamps[q.i]==='1'?'尝过':'去看看'
      const tag=q.area?'北院 · 2019':!m[8]?'创作':m[9].includes('探访')?m[9].slice(0,4):m[9]==='周边地点收录'?'待核':''
      b.innerHTML='<b>'+m[1]+'</b><span>'+mark+'</span><small>'+m[0]+(tag?' · '+tag:'')+'</small>'
      b.classList.toggle('tasted',+stamps[q.i]>0)
      return b
    }))
  }
  $('streetTrip').onclick=()=>book(true)
  $('streetBack').onclick=()=>book(false)
  $('streetEntry').onclick=()=>visit(start)

  const desk=$('foodDesk'),hint=$('foodHint'),items=$('ingredients'),meter=$('meter')
  const actions=$('orderActions')
  let vendor,frame=0,center=0,value=0
  function close(){
    cancelAnimationFrame(frame)
    vendor=null
    desk.hidden=true
    $('conversation').classList.remove('ordering')
  }
  $('foodClose').onclick=()=>game.talk.close()
  $('chatVendor').onclick=close
  function serve(made){
    cancelAnimationFrame(frame)
    meter.hidden=items.hidden=true
    const {i,menu:m}=vendor
    Object.assign(game.P,{snack:vendor.snack,snackColor:vendor.color,snackTime:32})
    stamps[i]=made||stamps[i]==='2'?'2':'1'
    // An unavailable store (private browsing, some file:// origins) still allows session play.
    try{localStorage.setItem(cacheKey,vendors.map(q=>stamps[q.i]||'0').join(''))}catch{}
    status()
    const next=vendors.slice(i+1).concat(vendors.slice(0,i+1)).find(q=>!(+stamps[q.i]>0))
    hint.textContent=(made?'手作成功！':'开吃啦！')+m[7]
    $('stallName').textContent=tried()===vendors.length?'这个校区吃遍啦！':M.school+' · 尝过 '+tried()+' / '+vendors.length
    actions.replaceChildren(button('foodDone','继续逛',()=>game.talk.close()),
      !made?button('cook','我也试试',cook):next?button('nextShop','下一家',()=>reach(next)):button('cook','再做一份',cook))
  }
  function finish(){
    items.hidden=true;meter.hidden=false
    const label=({drink:'装杯',fire:'收火',rice:'装盘',sweet:'装盒',noodle:'起锅',bake:'出炉',toss:'拌匀'})[vendor.menu[4]]
    hint.textContent='等指针进入绿色区域，点“'+label+'”。'
    center=.32+.36*Math.random()
    $('perfect').style.left=(center-.15)*100+'%'
    const then=performance.now()
    function slide(t){
      value=1-Math.abs((Math.max(0,t-then)/1580)%2-1)
      $('foodNeedle').style.left=value*100+'%'
      frame=requestAnimationFrame(slide)
    }
    slide(then)
    actions.replaceChildren(button('serveNow','直接尝尝',()=>serve(false)),button('finishCook',label,()=>{
      if(Math.abs(value-center)<=.15)serve(true)
      else hint.textContent='差一点，指针到绿色区域再点一次。'
    }))
  }
  function cook(){
    const recipe=vendor.menu[3].split(' ')
    let n=0
    const prompt=()=>{hint.textContent='按顺序加料 · '+recipe.map((s,i)=>i<n?'✓ '+s:s).join(' → ')}
    prompt()
    items.hidden=false
    const choices=recipe.map((word,i)=>button('add'+i,word,()=>{
      if(i!==n){hint.textContent='先放'+recipe[n]+'，再放'+word+'。';return}
      choices[i].disabled=true
      if(++n===recipe.length)finish();else prompt()
    }))
    const order=[...choices]
    for(let i=order.length-1;i>0;i--){
      const j=Math.floor(Math.random()*(i+1));[order[i],order[j]]=[order[j],order[i]]
    }
    items.replaceChildren(...order)
    actions.replaceChildren(button('serveNow','直接尝尝',()=>serve(false)))
  }
  function open(q){
    vendor=q
    $('conversation').classList.add('ordering')
    desk.hidden=false
    desk.scrollTop=0
    meter.hidden=items.hidden=true
    const m=q.menu
    $('dishArt').innerHTML=ico(m[4]==='drink'?'cup':'food')
    $('dishArt').style.background=stalls[q.i].color
    $('dish').textContent=m[1]
    $('stallName').textContent=(q.area?'高教巷 · ':'')+m[0]+' · '+q.title
    hint.textContent=q.hello
    const credit=$('shopCredit')
    credit.textContent='游戏创作店铺'
    if(m[8]){
      const a=document.createElement('a')
      a.href=m[10];a.target='_blank';a.rel='noopener noreferrer'
      a.textContent=m[8]+' ↗'
      credit.replaceChildren(m[9]+(m[9]==='周边地点收录'?' · 位置待核':'')+' · 游戏铺位 ',a)
    }
    actions.replaceChildren(button('serveNow','点一份',()=>serve(false)),button('cook','自己做',cook))
  }
  function key(e){
    if(e.repeat)return
    if(e.code==='Escape'||e.code==='KeyT'){e.preventDefault();game.talk.close();return}
    if(!items.hidden&&/^Digit[123]$/.test(e.code)){e.preventDefault();items.children[+e.code.at(-1)-1].click()}
    if(!meter.hidden&&e.code==='Space'){e.preventDefault();$('finishCook').click()}
  }
  return {book,open,close,key,vendors,get active(){return !!vendor}}
}
// Each diner walks between two counters, pauses to order, then carries that dish.
function streetCustomers(F,net,traffic,vendors){
  const regulars=AN?[
    ['晓玲','来散个步，走到一半决定给这杯手冲留十分钟。','我在咖啡杯上写了个截止日期，现在每喝一口都觉得论文往前走了一点。'],
    ['小粟','室友说想吃两块洋芋。我懂她的两块，得用两根签子。','有一次试着跟着电子秤点餐，最后我们发现，最好吃的总是老板多抖进来的那块。'],
    ['小茜','刚跑完一圈，正在认真考虑热汤和凉虾到底谁先上。','那天风太大，我端着一碗小锅米线走到食堂门口，发型已经被蒸成了中分。'],
    ['牧之','这条街一边是花香，一边是酱香。我的脚比我先做决定。','收到一盒鲜花饼，我和室友说留到开学吃。开学是第二天，饼没等到。'],
    ['果子','我负责带甜品回去，勺子可不能再忘了。','上回没拿勺子，宿舍四个人为了吃冰粉第一次认真研究了筷子的夹角。']
  ]:[
    ['一苇','在等室友从三号门出来。她刚说到门口了，还没说是哪个门。','我俩第一次在街上接头，互报了五分钟店名，最后才发现我们站在同一把遮阳伞两边。'],
    ['九月','我在试吃小组负责判断饵块够不够脆。','一口咬下去，耳机里的听力正好读到答案。饵块确实很脆，题也确实没听见。'],
    ['阿荷','奶香和酸笋味交界的地方，就是我们约好碰头的地方。','上次有人在群里问有没有人带乳扇。两分钟后，宿舍六个人都带了一份回来。'],
    ['小岚','手抓饭是给队友的，小串是给自己跑腿的奖励。','队友说按助攻数分烤串。我们整场传了无数次球，忘了还得有一个人负责投篮。'],
    ['时雨','这几块小黑板上写了年份，像翻到了学长学姐的旧相册。','我问学姐以前来这儿点什么，她先教我怎么一手拿烧饼，一手把课本翻到点名那页。'],
    ['晓舟','我想把这条街画进毕业手账，刚刚画到面包车轮子。','昨天画得太像菜单，路过的同学指着我的本子要了三份面包。'],
    ['阿榆','高教巷这碗酸汤的颜色，跟日落前的晚霞差不多。','上次同桌答应只尝一口汤，我去拿双筷子的工夫，他已经把我这碗叫成了我们的。']
  ]
  const seat=(v,k)=>{
    const dx=(v.meet[0]-v.x)/5.14,dz=(v.meet[1]-v.z)/5.14
    return net.wide(v.x+dx*2.1+dz*k*1.76,v.z+dz*2.1-dx*k*1.76,.91,3)
  }
  for(const [i,[title,hello,story]] of regulars.entries()){
    const a=vendors[2*i],b=vendors[2*i+1]||a
    const line=measured(net.way(seat(a,1),seat(b,-1),.82,false))
    let dir=i%2?-1:1,s=line.len*(.12+(i*.31)%.7),rest=0
    const q={...line.sample(s),customer:true,role:'逛街的同学',title,hello,story,phase:0,speed:0,
      hair:['bobHair','headband','bun','spectacles','ponytail','curly','halfFrame'][i],
      color:new T.Color(['#ec986a','#499991','#b482bc','#6382c5','#ffb654','#3289ab','#749e43'][i]).convertLinearToSRGB(),
      favorite:i%2?b:a,snack:a.snack,snackColor:a.color}
    q.h=F.level(q.x,q.z)
    q.stroll=(P,dt)=>{
      if(rest>0){rest-=dt;return}
      const next=clamp(s+dir*dt*(1.06+.065*i),0,line.len)
      const pos=line.sample(next)
      const near=(person,r)=>Math.hypot(person.x-pos.x,person.z-pos.z)<r
      if(near(P,P.mode?1.65:1.03)||traffic.cars.some(c=>traffic.overlaps(c,pos,.18))){
        q.speed=0;q.a=Math.atan2(P.x-q.x,q.z-P.z);return
      }
      q.speed=Math.abs(next-s)/Math.max(.001,dt)
      q.phase+=Math.abs(next-s)*3.72
      q.x=pos.x;q.z=pos.z;q.h=F.level(pos.x,pos.z)
      const heading=pos.a+(dir<0?Math.PI:0)
      q.a+=delta(q.a,heading)*(1-Math.exp(-dt*8))
      s=next
      if(s===0||s===line.len){
        const shop=s===0?a:b
        q.a=Math.atan2(shop.x-q.x,q.z-shop.z)
        q.speed=0;q.snack=shop.snack;q.snackColor=shop.color
        dir=-dir;rest=3.5+i*.54
      }
    }
    traffic.people.push(q);traffic.guides.push(q)
  }
}


// Draw actual ground markers so walls, riders and the camera can occlude them.
function streetGuide(P,F,net,traffic,say,sites){
  // Fixed people and racks occupy space after Blender's terrain has been built.
  // Sample their clearance only near them. Patrols and races keep their own lanes.
  const gaps=new Map(),cell=(i,j)=>i+j*F.w
  function avoid(q,r){
    const x=Math.round(q.x*2),z=Math.round(q.z*2)
    for(let i=x-7;i<=x+7;i++)for(let j=z-7;j<=z+7;j++){
      const gap=Math.hypot(i*.5-q.x,j*.5-q.z)-r-.32
      if(gap<2)gaps.set(cell(i,j),Math.min(gaps.get(cell(i,j))??2,gap))
    }
  }
  for(const q of sites)avoid(q,1.34)
  for(const q of [...traffic.gates,...traffic.guides])if(!q.customer)avoid(q,.73)
  function clearance(x,z){
    const gap=gaps.get(cell(Math.round(x*2),Math.round(z*2)))
    return gap===undefined?net.dist(x,z):Math.min(gap,net.dist(x,z))
  }
  let route=null,arrows
  const compass=$('walkCompass'),label=$('walkDistance')
  const distance=([x,z])=>Math.hypot(P.x-x,P.z-z)
  function hide(){
    if(arrows)arrows.visible=false
  }
  function stop(){
    hide();route=null;compass.hidden=true
  }
  compass.onclick=stop
  function start(place,goal,align=false,auto=false){
    const bike=P.mode===1||P.mode===2
    let path,narrow=false
    // Use the ground collision grid, including trees and walls, not a straight line to the building.
    for(const r of bike?[1.01,.58]:[.61]){
      const a=net.wide(P.x,P.z,r,6,clearance),b=net.wide(...goal,r+.14,12,clearance)
      if(!a||!b||!net.clear([P.x,P.z],a,.16))continue
      const walkTo=bike&&r>=1?net.wide(...goal,.72,12,clearance):null
      path=net.way(a,b,r,true,460000,clearance,walkTo)
      if(path){narrow=bike&&r<1;break}
    }
    const points=path||[goal],curve=measured(points)
    $('walkName').textContent=(path?narrow?'窄路 · ':'':'方向 · ')+place.name
    compass.setAttribute('aria-label','前往'+place.name+'，点此结束指引')
    route={place,goal,points,curve,straight:!path,narrow,bike,step:1,travel:0,nextCheck:0,auto:auto&&!!path,stuck:0}
    compass.hidden=false
    if(align&&curve.len>0){
      const ahead=path?curve.pos(5):goal
      const [x,z]=path&&!net.clear([P.x,P.z],ahead,bike?.62:.25,clearance)?points[1]:ahead
      P.a=Math.atan2(x-P.x,P.z-z)
    }
    if(!path)say('前方有阻隔，罗盘只显示目的地方向。')
    else if(narrow)say('这段路较窄，建议切换步行。')
    else if(auto)say('自动步行中，移动摇杆或按方向键即可接手',2.5)
    else if(align)say(bike?'沿绿箭头骑行，注意避让':'跟着绿色箭头走',1.9)
  }
  // Follow the same green trail as manual navigation. Movement still uses canMove.
  function steer(dt,manual,canMove){
    if(!route?.auto)return false
    if(P.mode||manual||traffic.riding){route.auto=false;return false}
    const r=route,here=[P.x,P.z]
    let next=r.curve.pos(r.travel+1.8)
    if(!net.clear(here,next,.35))next=r.points[r.step]||r.points.at(-1)
    let aim=Math.atan2(next[0]-P.x,P.z-next[1])
    // Allow a pedestrian or a parked cart to occupy the centre of the trail.
    function free(a){
      const x=Math.sin(a),z=-Math.cos(a)
      for(const d of [.31,.68,1.04])if(!canMove(P.x+d*x,P.z+d*z,.34))return false
      return true
    }
    if(!free(aim)){
      const side=r.side||1
      for(const a of [.68,-.68,1.17,-1.17,1.59,-1.59,1.94,-1.94]){
        if(!free(aim+a*side))continue
        aim+=a*side;r.side=side*Math.sign(a);break
      }
    }
    const diff=delta(P.a,aim)
    P.a+=clamp(diff*(1-Math.exp(-dt*12)),-dt*4.4,dt*4.4)
    if(Math.abs(diff)>.52)P.speed=0
    if(r.last&&distance(r.last)<dt*.39)r.stuck+=dt
    else r.stuck=0
    r.last=here
    if(r.stuck>3.5){
      r.auto=false
      say('前面过不去，沿箭头绕一下吧')
      return false
    }
    return Math.abs(diff)<.52
  }
  function makeArrows(){
    const geo=new T.BufferGeometry()
    geo.setAttribute('position',new T.Float32BufferAttribute([-.72,0,.21,0,0,-.55,.72,0,.21,.72,0,.55,0,0,-.16,-.72,0,.55],3))
    geo.setIndex([0,1,4,0,4,5,1,2,3,1,3,4])
    const mesh=new T.InstancedMesh(geo,new T.MeshBasicMaterial({side:T.DoubleSide}),24)
    mesh.frustumCulled=false;mesh.name='路口指引'
    V.live.add(mesh)
    return mesh
  }
  const pose=new T.Object3D(),edge=new T.Color(0x075957),mint=new T.Color(0x6affdb),gold=new T.Color(0xffd365)
  function show(route){
    arrows??=makeArrows()
    arrows.visible=true;arrows.count=0
    for(let d=Math.ceil((route.travel+1.25)/4)*4;d<route.curve.len&&arrows.count<24;d+=4){
      const {x,z,a}=route.curve.sample(d)
      pose.rotation.y=-a
      pose.position.set(x,F.level(x,z)+.074,z)
      for(const s of [1,.74]){
        pose.scale.set(s*1.14,s,s*1.44);pose.updateMatrix()
        arrows.setColorAt(arrows.count,s===1?edge:route.curve.len-d<8?gold:mint)
        arrows.setMatrixAt(arrows.count++,pose.matrix)
        pose.position.y+=.019
      }
    }
    arrows.instanceMatrix.needsUpdate=true
    if(arrows.instanceColor)arrows.instanceColor.needsUpdate=true
  }
  function guide(t){
    if(!route)return
    const plan=route.points,end=plan.at(-1),d=distance(end)
    if(d<(route.auto?2.4:5.1)&&net.clear([P.x,P.z],end,.12)){
      if(route.auto)P.speed=0
      say('已到达'+route.place.name+'附近');stop();return
    }
    // Project onto nearby segments; advancing at a bend must not cut a corner through a wall.
    let gap=Infinity,along=0,step=1
    for(let i=Math.max(1,route.step-3);i<Math.min(plan.length,route.step+6);i++){
      const [x,z]=plan[i-1],dx=plan[i][0]-x,dz=plan[i][1]-z
      const u=clamp(((P.x-x)*dx+(P.z-z)*dz)/(dx*dx+dz*dz||1),0,1)
      const diff=Math.hypot(P.x-x-dx*u,P.z-z-dz*u)
      if(diff<gap){gap=diff;step=i;along=route.curve.dist[i-1]+Math.hypot(dx,dz)*u}
    }
    if(!route.straight&&plan.length>1){
      route.step=step;route.travel=along
      if(t>route.nextCheck&&!traffic.riding&&(gap>5.7||route.bike!==(P.mode===1||P.mode===2))){
        start(route.place,route.goal)
        route.nextCheck=t+1.5
        return
      }
    }
    const [x,z]=route.straight?end:route.curve.pos(along+4.2)
    const remain=route.straight||plan.length===1?d:Math.max(d,route.curve.len-along+gap)
    const value=(route.auto?'步行 · ':'')+Math.round(remain)+' m'
    if(label.textContent!==value)label.textContent=value
    $('walkArrow').style.transform='rotate('+(Math.atan2(x-P.x,P.z-z)-P.a)+'rad)'
    if(!route.straight&&!traffic.riding)show(route)
  }
  function mini(c){
    if(!route||route.straight)return
    c.save();c.beginPath();c.moveTo(P.x*2,P.z*2)
    for(let i=route.step;i<route.points.length;i++)c.lineTo(route.points[i][0]*2,route.points[i][1]*2)
    c.lineWidth=7;c.lineCap='round';c.lineJoin='round'
    c.strokeStyle='#fbfcf3';c.stroke()
    c.lineWidth=4;c.strokeStyle='#007e8f';c.stroke();c.restore()
  }
  return {stop,start,mini,guide,steer,hide,get route(){return route}}
}
// Directions, events and quizzes stay local. Only free chat goes to the same-origin NPC service.
function campusTalk(P,F,net,cast,traffic,hunt,fun,resetInput,say,takeTo){
  const hud=$('play'),box=$('conversation'),eye=V.eye
  const local=(p)=>Math.hypot(p.x-P.x,(p.z-P.z))
  const help=[
    ['图书馆在哪','book','图书馆'],['附近吃什么','food','找餐厅'],['去哪里运动','sport','运动'],
    ['外卖去哪拿','bag','外卖'],['校园趣事','spark','趣事'],['怎么搭车','motor','搭车']
  ]
  let neighbors=[],speaker=null,dest=null,wave=0,activity
  const nav=streetGuide(P,F,net,traffic,say,hunt.sites)
  const names=[...M.points].sort((a,b)=>b.name.length-a.name.length)
  function closest(filter){
    let min=Infinity,p
    for(const q of M.points)if(filter(q)){
      const [x,z]=M.nodes[q.node],d=(x-P.x)**2+(z-P.z)**2
      if(d<min){p=q;min=d}
    }
    return p
  }
  const online=document.documentElement.dataset.chat==='online'
  const topics=['最近遇见了什么离谱又好笑的事？','如果你来安排校园一日游，第一站想干什么？','今天有什么让你开心的小事？','猫学长要给你代班一天，你会叮嘱它什么？','下课铃突然变成你的声音，你准备说点啥？','用你的本行给早八起个新名字吧！']
  const memories=new Map()
  let history=[],pending
  function nextTopic(){
    const id=speaker.title+speaker.role
    const last=memories.get(id)
    let pick=Math.floor(Math.random()*topics.length)
    if(pick===last)pick=(pick+1)%topics.length
    memories.set(id,pick)
    return pick
  }
  function anecdote(n){
    const q=speaker
    if(q.teacher){
      const lines=[q.story,'我教'+q.subject+'。'+subjectChat[q.subject],q.hello]
      return lines[n%lines.length]
    }
    const near=closest(p=>p.kind!=='住宿')?.name||M.school
    const remarks=[
      q.story,
      '先去'+near+'吧。上次我光顾着带路，把跟我问路的人带成了我的饭搭子。',
      '今天在'+near+'旁边，捡到一张写着“别再丢三落四”的便签。字挺眼熟，我写的。',
      '我会先给它一张值班表。它已经把爪印按在了“请假”那一栏。',
      '我说“下课”。然后再加一句“错过饭点的同学请跟紧我”。',
      q.hello+' 你要是也赶早八，记得先把闹钟从周末模式调回来。'
    ]
    return remarks[n]
  }
  function stopRequest(){
    pending?.abort();pending=null
    $('chatForm').querySelector('button').disabled=$('topic').disabled=false
    $('reply').removeAttribute('aria-busy')
    $('chatNote').textContent=online?'自由聊天由 DeepSeek 生成，请勿输入隐私信息':'虚构角色 · 离线对话'
  }
  async function casual(line,n=nextTopic()){
    const q=speaker
    const fallback=()=>answer(anecdote(n))
    if(!online){fallback();return}
    answer(q.title+'正在想怎么回答…')
    const controller=pending=new AbortController()
    const timer=setTimeout(()=>controller.abort(),14000)
    $('reply').setAttribute('aria-busy','true')
    $('chatForm').querySelector('button').disabled=$('topic').disabled=true
    try{
      const res=await fetch('api/npc',{method:'POST',headers:{'Content-Type':'application/json'},
        signal:controller.signal,body:JSON.stringify({name:q.title,role:q.role,campus:AN?'anning':'longquan',
         night:view.night>.5,voice:q.hello,story:q.story,line,history})})
      if(!res.ok)throw Error(String(res.status))
      const {reply}=await res.json()
      if(pending!==controller||speaker!==q)return
      if(!reply||typeof reply!=='string')throw Error('Invalid reply')
      history.push([line,reply.slice(0,145)])
      if(history.length>2)history.shift()
      answer(reply)
    }catch(err){
      if(pending!==controller||speaker!==q)return
      fallback()
      $('chatNote').textContent=err.message==='429'?'聊天有点忙 · 本次用离线对话':'暂时连不上 DeepSeek · 本次用离线对话'
    }finally{clearTimeout(timer)}
  }
  $('topic').onclick=()=>{
    if(!speaker||pending)return
    const n=nextTopic()
    casual(topics[n],n)
  }
  function answer(text,place=null,command=''){
    stopRequest()
    $('chatChoices').hidden=true
    $('chatAbout').hidden=false
    $('reply').textContent=text
    dest=place
    $('talkSteps').hidden=!place&&!command
    $('showPath').hidden=!place
    $('leadMe').hidden=!place
    $('chatMore').hidden=!command
    if(command){
      $('chatMore').textContent=command==='fun'?'碰个趣事':'去抓外卖贼'
      $('chatMore').onclick=()=>{
        close()
        if(command==='fun')fun.create(true);else hunt.action()?.[1]()
      }
    }
    $('chatHeading').parentElement.scrollTop=0
  }
  function ask(line,typed=false){
    const q=line.trim().replace(/\s/g,'')
    if(!q||!speaker||typed&&pending)return
    $('chatInput').value=''
    $('chatInput').blur()
    wave=performance.now()/1000
    activity=/足球|踢球/.test(q)?'football':null
    const role=speaker.role
    const who=speaker.title
    if(speaker.vendor&&/点一份|做一份|点单|点菜|来一份|自己做|菜单/.test(q)){order();return}
    const stall=speaker.customer&&/推荐|找餐厅|吃什么|吃啥/.test(q)?speaker.favorite:game.market.vendors.find(v=>q.includes(v.menu[0])||q.includes(v.menu[1])||
      q.includes('一点点奶茶')&&v.menu[0]==='1点点'||v.area&&/高教巷|酸汤米线/.test(q))
    if(stall||/小吃街|步行街|夜市|小吃摊|想喝咖啡|想喝奶茶/.test(q)){
      const street=byName(stall?.area||M.market.place)
      const where=stall?.area?'北院 2 号门外的':AN?'木莲餐厅对面的':'南院 3 号门外的'
      activity=stall||'market'
      answer((speaker.customer?'我最喜欢':'')+where+street.name+'，'+(stall?'去'+stall.menu[0]+'找'+stall.title+'，可以自己做'+stall.menu[1]+'。':'本校区一共能尝到 '+M.market.stalls.length+' 道小吃和饮品。'),street)
      return
    }
    const instruction=/在哪|怎么[走去]|如何去|问路|带我|导航|附近|指路|哪[里儿]|离这|我在哪|几米|搭车|下车|上车|取餐架|去抓|考考我|考我|出[个道题]|测验|小考|一起[踢打跑]|来一场|加入|挑战|你教什么|专业学啥|你教啥|校园趣事/.test(q)
    const exact=names.some(p=>searchKey(p.name)===searchKey(q))||game.faculty.some(t=>q===t.title||q===t.subject)
    if(typed&&online&&!instruction&&!exact){casual(line.trim());return}
    if(/后来|故事|然后呢|怎么了|八卦|冷笑话|你的趣事/.test(q)){answer(speaker.story);return}
    if(speaker.teacher&&/题|考我|挑战|测验|小考/.test(q)){lesson();return}
    if(speaker.teacher&&/教什|教的|教啥|学什|学啥|专业|上课|课程|有趣吗|干嘛|做什/.test(q)){aboutMajor();return}
    if(speaker.sport&&/加入|挑战|一起|来一场|比赛/.test(q)){
      const invitation=game.matches.offer(speaker)
      close();invitation[1]();return
    }
    const prof=game.faculty.find(t=>q.includes(t.subject)||q.includes(t.title))
    if(prof){
      activity='faculty'
      answer(prof.title+'教'+prof.subject+'，常在'+prof.place.name+'旁边。你可以过去和老师聊聊。',prof.place)
      return
    }
    if(/老师|教授|教师/.test(q)){
      const near=game.faculty.slice().sort((a,b)=>local(a)-local(b))[0]
      activity='faculty'
      answer('离这儿最近的是教'+near.subject+'的'+near.title+'。想换个专业？点“校园生活”就能看到名单。',near.place)
      return
    }
    const shop=/取餐|外卖|抓贼|偷餐/.test(q)
    const phrase=searchKey(q)
    let target=names.find(p=>{
      const place=searchKey(p.name)
      const i=phrase.indexOf(place)
      return i>=0&&(!/\d$/.test(place)||!/^\d/.test(phrase.slice(i+place.length)))
    })
    if(shop&&!target)target=speaker.order||byName(speaker.name)
    if(!target){
      if(shop)target=closest(p=>p.kind==='住宿'||p.kind==='校门')
      else if(/跑步|田径|足球|踢球/.test(q))target=closest(p=>p.style==='track'||/足|踢/.test(q)&&p.style==='five')
      else if(/篮球|球场|打球|运动/.test(q))target=closest(p=>/篮球|彩色球场|致远球场/.test(p.name))
      else if(/餐厅|食堂|吃|饿|饭/.test(q))target=closest(p=>p.kind==='餐饮'&&p.name.endsWith('餐厅'))
      else if(/自习|图书|借书|看书|读书|学习/.test(q))target=byName('图书馆')
      else if(/大门|校门|出口|出校/.test(q))target=closest(p=>p.kind==='校门')
      else if(/宿舍|住宿|寝室/.test(q))target=closest(p=>p.kind==='住宿')
      else if(/教学楼|上课/.test(q))target=closest(p=>p.kind==='教学')
      else if(/拍照|打卡|好看|风景/.test(q))target=byName(AN?'灵溪广场':'菁华湖')
      else if(/医务室|校医院|卫生所/.test(q))target=closest(p=>/医院|医务室|卫生/.test(p.name))
      else if(/我在哪|这里是|这是哪/.test(q))target=closest(()=>true)
    }
    if(target){
      const rack=shop&&(target.kind==='住宿'||target.kind==='校门')
      const [x,z]=M.nodes[target.node],range=Math.round(Math.hypot(x-P.x,z-P.z))
      const line=range<16?'就在我们旁边。':'从这儿直线大约 '+range+' 米。'
      const place=target.name.startsWith(target.zone)?target.name:target.zone+'的'+target.name
      const alert=rack&&hunt.actor?.site.p===target&&!traffic.riding
      const lead=rack?(alert?'那人提着黄袋子跑了，趁现在快追！':'架子上有好多一样的袋子，记得先核对尾号。'):
        target.kind==='餐饮'?(role==='干饭搭子'?'去吃饭？算我一个！':'可以去这里看看。'):
        target.kind==='运动'?(target.style==='track'?'跑道里面就是足球场。':'要去运动吗？我可以带你到场地附近。'):
        target.kind==='校门'?'进出校按现场指引走。':target.name==='图书馆'?'适合找个安静的地方看书。':'我给你在小地图上标出来吧。'
      const hint=speaker.teacher?'课间还来得及。':speaker.role==='骑行社'?'慢慢骑就行。':speaker.role==='摄影社'?'沿途也值得拍拍。':speaker.role==='跑团成员'?'当成热身走过去正好。':''
      answer(place+'，'+line+lead+(alert?'':hint),target,alert?'race':'')
    }else if(/趣事|趣闻|彩蛋|搞笑|好玩|猫|烤香蕉|毕业|海鸥|飞机|吉他|学士帽|撑伞/.test(q)){
      const clues=[['猫','猫学长占了座，和它好好商量，说不定它会跟你回宿舍。'],['香蕉','听说有根烤香蕉戴着墨镜跑了！碰见了，记得跟它击掌。'],['学士帽','赶上毕业季，总有人把学士帽抛得比自己还激动。'],['毕业','拍毕业照时猫学长会抢镜，抓住时机就能保存合照。'],['海鸥','谁在面包店门口放了海鸥？保护好你的早餐。'],['飞机','有人把作业折成了纸飞机，飞出去自己又回来了。'],['吉他','看见抱吉他的同学，给他打个节拍，能听见一小段和弦。'],['撑伞','大风天帮同学扶一下伞，有机会收获一只借伞的猫。']]
      const match=clues.find(([word])=>q.includes(word))
      answer(match?match[1]:speaker.story,null,traffic.riding?'':'fun')
    }else if(/搭车|巡逻|保安|上车|坐车|下车/.test(q)){
      answer(traffic.riding?'你已经坐在巡逻车上了。聊完按 E 随时可以下车。':'蓝白色巡逻车会给行人让路。等它靠近，看到“搭乘巡逻车”就按 E，也可以点按钮。')
    }else if(/骑|电动车|自行车|滑板|步行/.test(q)){
      answer('点下方交通栏，或按 1 步行、2 骑自行车、3 骑电动车、4 玩滑板。靠近行人要慢一点。')
    }else if(/名字|你是|叫什|你好|嗨|谢谢|再见/.test(q)){
      answer(/谢|再见/.test(q)?'不客气，路上见！':'我是'+who+'，'+speaker.hello)
    }else{
      casual(line)
    }
  }
  function lesson(){
    const q=speaker
    if(!q.lessons){
      q.lessons=[[q.quiz,q.right,q.wrong,q.reason],secondLesson[q.subject]]
      q.lessonIndex=0
    }
    if(q.advance){
      q.lessonIndex=1-q.lessonIndex
      ;[q.quiz,q.right,q.wrong,q.reason]=q.lessons[q.lessonIndex]
      q.advance=false
    }
    answer(q.quiz)
    $('chatAbout').hidden=true
    const options=$('chatChoices')
    options.hidden=false;options.replaceChildren()
    const answers=[q.right,q.wrong]
    if(Math.random()<.5)answers.reverse()
    for(const item of answers){
      const b=document.createElement('button')
      b.textContent=item
      b.onclick=()=>{
        const good=item===q.right
        if(good)q.passed=q.advance=true
        answer((good?'答对啦！':'差一点，选“'+q.right+'”。')+q.reason)
        $('askClass').textContent=good?'换一道题':'再试一次'
      }
      options.append(b)
    }
  }
  function order(){
    if(pending)answer(speaker.hello)
    game.market.open(speaker)
  }
  function aboutMajor(){answer(subjectChat[speaker.subject])}
  $('major').onclick=aboutMajor
  $('myStory').onclick=()=>answer(speaker.story)
  function choose(q){
    speaker=q;activity=null;history=[]
    if(q.sport)playerVoice(q)
    $('speaker').textContent=q.title
    $('chatRole').textContent=q.role
    $('chatInput').value=''
    $('another').hidden=neighbors.length<2
    $('myStory').lastChild.textContent=q.teacher?'课上有趣事吗':q.vendor?'摊上的趣事':'后来呢？'
    $('major').hidden=!q.teacher
    $('chatInput').placeholder=online?'自由聊天，或问“食堂怎么走？”':q.teacher?'试试问“你教什么？”':q.sport?'试试问“能一起比赛吗？”':'问个问题，如“食堂怎么走？”'
    const invite=game.matches.offer(q)
    $('askClass').hidden=!q.teacher&&!invite&&!q.vendor
    $('askClass').textContent=q.vendor?'点单 / 自己做':invite?invite[0]:q.advance?'换一道题':'考考我'
    $('askClass').onclick=q.vendor?order:invite?()=>{close();invite[1]()} :lesson
    wave=performance.now()/1000
    if(q.order){
      if(q.reunited&&hunt.actor?.site.p!==q.order)answer('谢谢你把餐袋追回来！'+q.order.name+'的这份晚餐可算保住了。')
      else if(hunt.actor?.site.p===q.order)answer(q.order.name+'这儿，那个红衣人拎着我的黄袋子跑了！快帮我追回来！',q.order,'race')
      else answer(q.hello+' 我在'+q.order.name+'这儿等餐。')
    }else answer(q.hello)
  }
  function begin(q=neighbors[0]){
    if(!q||fun.frozen||hunt.engaged)return
    resetInput();P.speed=0;hud.classList.add('talking')
    box.hidden=false
    if(!neighbors.includes(q))neighbors=[q]
    choose(q)
    document.activeElement?.blur()
    draw()
  }
  function close(){
    if(!speaker)return
    game.market.close()
    stopRequest();history=[];speaker=null;box.hidden=true;hud.classList.remove('talking')
    document.activeElement?.blur();resetInput();draw()
  }
  function key(e){
    if(game.market.active){game.market.key(e);return}
    if(e.code==='Escape'){e.preventDefault();close();return}
    if(e.target===$('chatInput'))return
    if(!e.repeat&&/^Digit[1-6]$/.test(e.code)){e.preventDefault();ask(help[+e.code.at(-1)-1][2])}
    if(!e.repeat&&e.code==='KeyT')close()
  }
  for(const [name,symbol,line] of help){
    const button=document.createElement('button')
    button.innerHTML=ico(symbol)+name
    button.onclick=()=>ask(line)
    $('chatIdeas').append(button)
  }
  // Keep the send button in place until the click, even with a soft keyboard.
  $('chatForm').querySelector('button').onpointerdown=e=>e.preventDefault()
  $('chatForm').onsubmit=e=>{e.preventDefault();ask($('chatInput').value,true)}
  $('doneTalking').onclick=close
  $('askNPC').onclick=()=>begin()
  $('another').onclick=()=>choose(neighbors[(neighbors.indexOf(speaker)+1)%neighbors.length])
  $('leadMe').onclick=()=>{
    const place=dest
    close();nav.stop();takeTo(place,activity)
  }
  $('showPath').onclick=()=>{
    const p=activity?.vendor?activity.meet:activity==='market'?M.market.start.slice(0,2):activity==='faculty'?game.faculty.find(q=>q.place===dest).meet.slice(0,2):M.nodes[dest.node]
    const place=dest
    close();nav.start(place,p)
  }

  const drivers=traffic.cars.map((c,i)=>{
    const n=(AN?5:0)+i
    return {...campusVoice('巡逻车',n),style:'guard',role:'巡逻车',title:'余高孔孙杨魏齐董'[n]+'师傅',driver:true}
  })
  function driver(c){
    return Object.assign(drivers[c.index],{x:c.x,z:c.z,h:c.h})
  }
  function resetFocus(){
    neighbors=[];$('askNPC').hidden=true
  }
  function scan(extraPeople,t,badge){
    nav.guide(t)
    if(traffic.riding)neighbors=traffic.riding.shuttle?[]:[driver(traffic.riding)]
    else{
      const visible=q=>Math.abs(P.x-q.x)<15&&local(q)<(q.style==='guard'?14.6:10.7)&&net.clear([P.x,P.z],[q.x,q.z],.07)
      neighbors=[...traffic.people,...extraPeople,...traffic.cars.map(driver)].filter(visible)
      const rank=q=>local(q)-(q.teacher?1.62:q.vendor&&local(q)<6?4.1:0)+(q.driver?2:0)+2.6*(1-Math.cos(P.a-Math.atan2(q.x-P.x,P.z-q.z)))
      neighbors.sort((a,b)=>rank(a)-rank(b))
    }
    const q=neighbors[0]
    $('askNPC').hidden=!q
    if(!q)return null
    if(q.sport)playerVoice(q)
    $('askName').textContent='问问'+q.title
    if(!q.driver&&!q.event&&!q.sport&&!q.grove&&!q.teacher&&q.style!=='guard'&&local(q)>1.45)badge('guest',q.x,q.z,q.h+2.27,q.title+' · '+q.role,'chat')
    if(q.vendor)return ['点一份'+q.menu[1],()=>{begin(q);order()}]
    if(!q.driver)return ['和'+q.title+'交谈',()=>begin(q)]
    return null
  }
  function tap(x,y){
    if(traffic.riding)return
    let pick,best=Infinity
    for(const q of neighbors){
      const a=new T.Vector3(q.x,q.h+1.06,q.z).project(eye)
      if(a.z>1||a.z<0)continue
      const dx=Math.abs((a.x+1)*innerWidth*.5-x),dy=Math.abs((1-a.y)*innerHeight*.5-y)
      const size=innerHeight/(local(q)+3.1)
      if(dx<Math.max(25,size*.49)&&dy<size&&dx+.44*dy<best){pick=q;best=dx+.44*dy}
    }
    if(pick)begin(pick)
  }
  function render(now,night){
    const u=speaker,t=now/1000
    let a=Math.atan2(P.x-u.x,u.z-P.z)
    const portrait=innerWidth<710&&innerHeight>524
    const d=portrait?3.23:2.89
    const free=angle=>net.clear([u.x,u.z],[u.x+d*Math.sin(angle),u.z-d*Math.cos(angle)],.095)
    for(const change of [0,.45,-.45,1.4,-1.4,2.45,-2.45,Math.PI]){
      if(free(a+change)){a+=change;break}
    }
    const shift=portrait?0:Math.atan(Math.min(.63,innerWidth/innerHeight*.132))
    eye.position.set(u.x+d*Math.sin(a),u.h+1.49,u.z-d*Math.cos(a))
    eye.rotation.set(portrait?-.162:-.131,-a-Math.PI-shift,0,'YXZ')
    eye.fov=portrait?48:41
    cast.begin()
    cast.person({...u,a,speed:0,phase:0,air:0,lean:0,limb:null,wave:Math.max(0,Math.sin(clamp((t-wave)*3.3,0,Math.PI)))*.93},t)
    cast.end()
    V.viewGround(t,night)
    draw()
  }
  return {scan,begin,close,render,tap,nav,mini:nav.mini,clearRoute:nav.stop,resetFocus,key,get active(){return !!speaker},get speaker(){return speaker},get route(){return nav.route}}
}
// Every game location is tied to a named gate or residence in the Blender model.
function deliveryRoutes(F,M,net,traffic){
  const sites=[]
  const roads=traffic.cars.flatMap(c=>{
    const a=[]
    for(let t=0;t<c.line.len;t+=1.8)a.push(c.line.pos(t))
    return a
  })
  function shelf(p){
    const [x,z]=M.nodes[p.node]
    const angle=Math.atan2(x-p.x,p.y-z)
    let best=Infinity,point
    for(const r of [3.3,5.6,7.8,10,13,16]){
      for(let i=0;i<24;i++){
        const a=angle+i*Math.PI/12
        const u=x+r*Math.sin(a),v=z-r*Math.cos(a)
        if(net.dist(u,v)<1.12)continue
        if([...sites,...traffic.gates,...traffic.guides].some(q=>Math.hypot(q.x-u,q.z-v)<3.2))continue
        const inTraffic=roads.some(q=>Math.abs(q[0]-u)<3.55&&Math.abs(q[1]-v)<3.55&&Math.hypot(q[0]-u,q[1]-v)<3.55)
        const cost=r+(inTraffic?12:0)+(net.clear([x,z],[u,v],.14)?0:9)+Math.abs(Math.cos(a-angle))*2
        if(cost>=best)continue
        best=cost
        point={p,x:u,z:v,h:F.level(u,v),a:a+Math.PI,margin:1}
      }
      if(best<=r+1.9)break
    }
    return point
  }
  for(const p of M.points.filter(q=>q.kind==='校门'||q.kind==='住宿'))sites.push(shelf(p))
  function approach(site){
    const s=site
    let best=Infinity,result
    const guard=traffic.gates.find(q=>q.name===s.p.name)
    for(const r of [7.5,5.68,4.15,3.4,9.75]){
      for(let k=0;k<32;k++){
        const a=s.a+k*Math.PI/16
        const u=s.x+Math.sin(a)*r,v=s.z-Math.cos(a)*r
        if(net.dist(u,v)<.97||!net.clear([u,v],[s.x,s.z],.23))continue
        if(sites.some(q=>s!==q&&Math.hypot(q.x-u,q.z-v)<r+.35))continue
        if([...traffic.gates,...traffic.guides].some(q=>Math.hypot(q.x-u,q.z-v)<1.9))continue
        const free=net.clear([u,v],[u+Math.sin(a)*5.25,v-Math.cos(a)*5.25],.44)
        const greeting=guard&&(Math.hypot(u-guard.x,v-guard.z)>9.8||!net.clear([u,v],[guard.x,guard.z],.14))?3:0
        const cost=greeting+Math.abs(r-7.5)+(free?0:4)+Math.abs(Math.sin(s.a-a))*2+(traffic.blocks(u,v,.58)?5:0)
        if(cost>=best)continue
        best=cost
        result=[u,v,s.x-1.3*Math.cos(a),s.z-1.3*Math.sin(a)]
      }
      if(best<1.1)break
    }
    return result
  }
  // The customer can also start the chase. Put them on the pedestrian side
  // of the rack, away from traffic and the player's entry position.
  const waiting=[]
  for(const [i,s] of sites.entries()){
    if(s.p.kind!=='住宿')continue
    const [u,v]=approach(s)
    const front=Math.atan2(u-s.x,s.z-v)
    for(const k of [1.24,-1.24,1.61,-1.61,1.03,-1.03,.59,-.59,0]){
      const x=s.x+2.63*Math.sin(front+k),z=s.z-2.63*Math.cos(front+k)
      if(net.dist(x,z)<.68||!net.clear([u,v],[x,z],.11))continue
      if(roads.some(a=>Math.abs(x-a[0])<3&&Math.hypot(x-a[0],z-a[1])<2.91))continue
      if([...traffic.guides,...traffic.gates,...sites,...waiting].some(q=>Math.hypot(x-q.x,z-q.z)<1.97))continue
      waiting.push({x,z,a:front,h:F.level(x,z),order:s.p,role:'等餐同学',title:['小南','阿夏','小竹','小姚','小希','新宇'][i%6],
        hair:['spectacles','bun',null,'bobHair'][i%4],color:traffic.students[i%traffic.students.length].color})
      break
    }
  }
  function course(site){
    const door=M.nodes[site.p.node]
    const targets=[]
    for(const b of M.nodes){
      const r=Math.hypot(b[0]-door[0],b[1]-door[1])
      if(r>=154&&r<=221)targets.push([Math.random(),b])
    }
    targets.sort((a,b)=>a[0]-b[0])
    for(const width of [2.1,1.72,1.48]){
      const a=net.wide(...door,width,17)
      if(!a)continue
      for(const [,target] of targets.slice(0,12)){
        const b=net.wide(...target,width,6)
        if(!b)continue
        const path=net.way(a,b,width)
        if(!path)continue
        const line=measured(net.round(path,width-.05))
        const length=Math.min(181,Math.floor(line.len-9))
        if(length<131)continue
        return {line,length,spacing:Math.min(1.34,width-.49)}
      }
    }
    return null
  }
  return {sites,course,approach,waiting}
}

// One challenge on the real ground mesh. The player always starts BEHIND the
// runner with the bag. Progress is arc length on the same polyline for both.
function streetChase(F,cast,P,paths,traffic,fun,resetInput,say,restore){
  const {sites,course,approach,waiting}=deliveryRoutes(F,M,paths,traffic)
  traffic.setFixtures(sites)
  traffic.guides.push(...waiting)
  traffic.people.push(...waiting)
  const {at,part,person,shadow}=cast
  const ui=$('race'),panel=$('racePanel'),hud=$('raceHud'),eye=V.eye
  let state=null,near=null,staged=null,alarm=null,clock=0,cooldown=0
  const rel=u=>Math.hypot(P.x-u.x,P.z-u.z)
  const random=a=>a[Math.floor(Math.random()*a.length)]
  // A single draw on entry, not a new chance on each animation frame.
  function alertSite(t,quiet=false){
    clock=t
    for(const s of sites)if(s.visited&&rel(s)>27)s.visited=false
    if(staged){
      if(t>=staged.until||rel(staged.site)>29||traffic.riding)staged=null
      else return
    }
    if(traffic.riding||quiet){alarm=null;near=null;return}
    let closest=null
    for(const s of sites){
      const d=rel(s)
      if(d<18&&(!closest||d<rel(closest))&&paths.clear([P.x,P.z],[s.x,s.z],.045))closest=s
    }
    near=closest
    if(alarm&&alarm.site!==near)alarm=null
    if(!near)return
    const s=near
    if(!s.visited){
      s.visited=true
      if(t>=cooldown&&t>=(s.retryAt||0)){
        s.retryAt=t+75
        if(Math.random()<.24)alarm={site:s,at:t+.47+Math.random()*1.2}
      }
    }
    if(!alarm||t<alarm.at)return
    alarm=null
    const facing=Math.atan2(P.x-s.x,s.z-P.z)
    for(const angle of [facing+.91,facing-.91,facing,s.a,s.a+Math.PI,s.a+1.57,s.a-1.57]){
      const x=s.x+Math.sin(angle)*1.74,z=s.z-Math.cos(angle)*1.74
      if(paths.dist(x,z)<.41||traffic.blocks(x,z)||Math.hypot(P.x-x,P.z-z)<1.5)continue
      staged={x,z,a:angle,h:F.level(x,z),style:'thief',site:s,until:t+22}
      cooldown=t+62
      say(s.p.name+'有人喊丢了外卖！红衣人正要跑。',3.7)
      break
    }
  }
  function around(badge){
    for(const [i,s] of sites.entries()){
      const d=rel(s)
      if(d>110)continue
      at(s.x,s.z,s.h,s.a);part('shelf')
      shadow(s.x,s.z,s.h,s.a,2.55,1.32)
      if(d<23&&near===s&&!staged)badge('food'+i,s.x,s.z,s.h+2.24,'外卖自取','food')
    }
    if(staged){
      person({...staged,a:staged.a+Math.PI*.5*(1+Math.cos((clock-staged.until)*1.6))},clock)
      badge('wanted',staged.x,staged.z,staged.h+2.34,'外卖贼','story')
    }
  }
  function mini(c){
    for(const s of sites){
      if(rel(s)>129)continue
      c.fillStyle=s===staged?.site?'#b91f3b':'#f09b21';c.strokeStyle='white';c.lineWidth=2
      c.beginPath();c.roundRect(s.x*2-5.5,s.z*2-5.5,11,11,3);c.fill();c.stroke()
    }
  }
  function action(){
    if(!staged||traffic.riding||clock>=staged.until)return null
    const incident=staged
    return ['追上外卖贼 · '+Math.ceil(staged.until-clock)+' 秒',()=>{
      if(staged===incident&&clock<incident.until)begin(incident.site)
    }]
  }
  function enter(){
    resetInput();P.speed=0;fun.close()
    $('play').classList.add('chasing');ui.hidden=false
    $('gameMessage').hidden=true
    draw()
  }
  function mode(name){
    panel.dataset.phase=name
    for(const el of $$('[data-race]'))el.hidden=!el.dataset.race.split(' ').includes(name)
    $('goRace').hidden=name!=='pause'
  }
  function begin(site){
    if(!staged||state||staged.site!==site)return
    const choice=course(site)
    if(!choice){staged=null;say('红衣人钻进了小巷，没追上。');return}
    enter()
    staged=null
    const start=5.6
    const rows=[]
    const layouts=[[0],[0,1],[-1,0,1],[-1,0],[0],[-1,0,1],[0,1],[-1,0],[-1,0,1]]
    const mirror=Math.random()>.5?-1:1
    for(let i=0,s=start+19;s<choice.length-5;s+=15.7+Math.random()*2.1,i++){
      const lanes=layouts[i%layouts.length].map(k=>k*mirror)
      const all=lanes.length===3
      const lane=all?0:random([-1,1].filter(k=>!lanes.includes(k)))
      rows.push({s,lanes,lane,key:all?'barrier':i%2?'parcel':'cone',token:s-(i===0?8.5:6.5)})
    }
    state={...choice,site,rows,phase:'ready',s:start,start,thief:start+9.8,age:0,t:0,lane:0,x:0,jump:-1,
      pace:0,tokens:0,hits:0,boost:0,slow:0,tip:'',until:0,hero:null,crook:null}
    hud.hidden=false;panel.hidden=true
    $('racePlace').textContent=site.p.name
    $('raceKeys').hidden=false
    $('racePause').hidden=false
    $('raceTarget').hidden=false
    $('raceNotice').textContent=''
    document.activeElement?.blur()
  }
  function exit(){
    const s=state
    state=null;paint.visible=false;ui.hidden=true;panel.hidden=true;hud.hidden=true
    $('play').classList.remove('chasing')
    resetInput()
    if(s?.site){
      restore(...approach(s.site))
      near=s.site;alarm=null;staged=null
    }
    draw()
  }
  function pause(){
    if(!state||!['ready','running'].includes(state.phase))return
    state.before=state.phase;state.phase='pause'
    panel.hidden=false;mode('pause')
    $('goRace').focus({preventScroll:true})
  }
  function confirm(){
    if(state.phase==='pause'){
      state.phase=state.before;panel.hidden=true;draw()
    }
  }
  function input(cmd){
    const g=state
    if(!g||!['running','ready'].includes(g.phase))return
    if(cmd==='jump'){
      if(g.phase==='running'&&g.jump<0)g.jump=0
    }else g.lane=clamp(g.lane+(cmd==='left'?-1:1),-1,1)
  }
  function key(e){
    if(e.code==='Escape'){
      e.preventDefault()
      if(!e.repeat){if(panel.hidden)pause();else exit()}
      return
    }
    if(!panel.hidden)return
    const order={KeyA:'left',ArrowLeft:'left',KeyD:'right',ArrowRight:'right',ArrowUp:'jump',KeyW:'jump',Space:'jump'}
    if(order[e.code]){e.preventDefault();if(!e.repeat)input(order[e.code])}
    if(e.code==='KeyP'&&!e.repeat)pause()
  }
  $('goRace').onclick=confirm
  $('exitRace').onclick=exit
  $('racePause').onclick=pause
  for(const b of $$('[data-run]')){
    b.onpointerdown=e=>{e.preventDefault();input(b.dataset.run)}
    b.onclick=e=>{if(!e.detail)input(b.dataset.run)}
  }
  document.addEventListener('visibilitychange',()=>{if(document.hidden)pause()})
  function finish(won){
    const g=state
    g.phase='finish';g.wait=0;g.won=won
    if(won){
      sound.cue('point',.77)
      for(const student of waiting)if(student.order===g.site.p)student.reunited=true
    }
    $('raceKeys').hidden=true;$('racePause').hidden=true
    $('raceTarget').hidden=true
    $('raceNotice').textContent=won?'抓到了！外卖已追回':'外卖贼跑掉了'
    $('raceNotice').className=won?'good':'bad'
    $('resultTitle').textContent=won?'外卖追回来了！':'这次没追上'
    $('resultText').textContent=g.site.p.name+'  ·  '+g.tokens+' 枚加速币  ·  '+g.hits+' 次碰撞  ·  '+g.t.toFixed(1)+' 秒'
    $('resultNote').textContent=won?'你拦下了红衣外卖贼，餐袋物归原主。':'左右换道捡金币，连续三道栏杆时，靠近再跳。'
  }
  function step(g,dt){
    if(g.phase==='ready'){
      g.age+=dt
      if(g.age>2.58)g.phase='running'
      return
    }
    if(g.phase==='finish'){
      g.wait+=dt
      if(g.wait>1.54){g.phase='end';mode('end');panel.hidden=false;$('exitRace').focus({preventScroll:true})}
      return
    }
    if(g.phase!=='running')return
    g.t+=dt
    if(g.jump>=0){
      g.jump+=dt
      if(g.jump>=1.02){g.jump=-1;sound.cue('concrete0',1,.83)}
    }
    g.x+=clamp(g.lane-g.x,-dt*5,dt*5)
    g.air=g.jump<0?0:1.51*(1-((g.jump-.51)/.51)**2)
    const speed=g.t<g.slow?3.87:g.t<g.boost?8.5:7.02
    g.pace+=(speed-g.pace)*(1-Math.exp(-dt*10))
    g.s+=dt*g.pace
    g.thief=Math.max(g.s+1.26,g.thief+dt*6.76)
    function tip(msg,severity,duration=.71){
      g.tip=msg;g.kind=severity;g.until=g.t+duration
    }
    for(const row of g.rows){
      if(!row.collected&&Math.abs(row.token-g.s)<.64&&Math.abs(g.x-row.lane)<.54){
        row.collected=true;g.tokens++
        sound.cue('point',.5,1.09)
        g.boost=g.t+.87
        tip('加速 +1','good')
      }
      if(row.checked||row.s>g.s)continue
      row.checked=true
      const same=row.lanes.some(k=>Math.abs(g.x-k)<.66)
      if(same&&g.air<.63){
        g.hits++;g.slow=g.t+.84;g.boost=0
        sound.cue('pass',.88,.75)
        tip('碰到障碍，减速了','bad')
      }else if(same){
        g.boost=Math.max(g.boost,g.t+.38)
        tip('漂亮的跨栏！','good',.54)
      }
    }
    if(g.thief-g.s<1.56&&g.air<.35&&!g.rows.some(o=>o.s>g.s-.79&&o.s<g.s+1.65))finish(true)
    else if(g.thief>=g.length)finish(false)
  }

  // Small lane dashes fixed to the ground outline the bends without replacing the campus.
  const paint=new T.InstancedMesh(new T.PlaneGeometry(.079,.727),new T.MeshBasicMaterial({color:0x008785,transparent:true,opacity:.76,depthWrite:false}),120)
  paint.name='跑道指引';paint.count=0;paint.frustumCulled=false;paint.visible=false
  V.live.add(paint)
  const matrix=new T.Object3D(),tag=new T.Vector3()
  function render(g,night,dt){
    const {line,spacing}=g
    const ended=g.phase==='finish'||g.phase==='end'
    const time=g.t+g.age+(g.wait||0),running=g.phase==='running'||g.phase==='pause'&&g.t
    function pos(s,x){
      const u=line.sample(s,x*spacing,1.86)
      u.h=F.level(u.x,u.z)
      return u
    }
    const hero=pos(g.s,g.x)
    const r=g.thief-g.s
    let jump=0
    for(const row of g.rows){
      if(Math.abs(row.s-g.thief)<3.18)jump=1.46*(1-((row.s-g.thief)/3.18)**2)
    }
    const crook=pos(g.thief,0)
    g.hero=hero;g.crook=crook
    const cam=line.sample(Math.max(.01,g.s-5.04),g.x*spacing*(mobile()?.63:.36),2.5)
    const ahead=pos(g.s+Math.min(r,6),0)
    let cx=hero.x,cz=hero.z
    for(let i=1;i<=20;i++){
      const x=hero.x+(cam.x-hero.x)*i/20,z=hero.z+(cam.z-hero.z)*i/20
      if(paths.dist(x,z)<.18)break
      cx=x;cz=z
    }
    let yaw=Math.atan2(ahead.x-cx,cz-ahead.z)
    if(g.yaw!==undefined)yaw=g.yaw+delta(g.yaw,yaw)*(1-Math.exp(-9*dt))
    // Keep the pursuer and target inside the portrait frame on sharp bends.
    if(mobile()){
      const aim=Math.atan2(hero.x-cx,cz-hero.z),target=Math.atan2(crook.x-cx,cz-crook.z)
      const limit=Math.atan(.686*innerWidth/innerHeight)
      const h=.52*limit,r=.68*limit,d=delta(aim,target)
      const lo=Math.max(-h,d-r),hi=Math.min(h,d+r)
      yaw=aim+(lo<=hi?clamp(delta(aim,yaw),lo,hi):Math.sign(d)*h)
    }
    g.yaw=yaw
    const h=hero.h+3.19+(g.air||0)*.14
    eye.position.set(cx,h,cz)
    eye.fov=(mobile()?71:58)+(g.boost>g.t?3.5:0)
    eye.rotation.set(mobile()?-.26:-.307,-yaw,0,'YXZ')
    eye.aspect=innerWidth/innerHeight;eye.updateProjectionMatrix();eye.updateMatrixWorld()
    cast.begin()
    paint.visible=true;paint.count=0
    for(let s=Math.max(0,Math.floor((g.s-4)/1.85)*1.85);s<Math.min(g.length,g.s+41);s+=1.85){
      for(const i of [-1.4,-.5,.5,1.4]){
        const q=pos(s,i)
        matrix.position.set(q.x,q.h+.023,q.z)
        matrix.rotation.set(-Math.PI*.5,-q.a,0,'YXZ');matrix.updateMatrix()
        paint.setMatrixAt(paint.count++,matrix.matrix)
      }
    }
    paint.instanceMatrix.needsUpdate=true
    for(const row of g.rows){
      if(row.s<g.s-6||row.s>g.s+58)continue
      for(const k of row.lanes){
        const q=pos(row.s,k)
        at(q.x,q.z,q.h,q.a)
        part(row.key);shadow(q.x,q.z,q.h,q.a,1.28,.91)
      }
      if(row.collected||row.token<g.s-2)continue
      const q=pos(row.token,row.lane)
      at(q.x,q.z,q.h+.97+.14*Math.sin(time*4.8),q.a+.75*Math.cos(time*3.7))
      part('boost',0,0,0,0,0,0,1.17)
      shadow(q.x,q.z,q.h,q.a,1,.64)
    }
    if(g.s<14){
      const q=g.site
      if(Math.hypot(q.x-hero.x,q.z-hero.z)>1.9&&Math.hypot(q.x-crook.x,q.z-crook.z)>1.9){
        at(q.x,q.z,q.h,q.a);part('shelf')
      }
    }
    if(ended&&g.won)crook.a=hero.a+Math.PI
    person({...crook,style:'thief',speed:running?6.76:0,phase:g.thief*2.58,air:running?jump:0,returned:ended&&g.won},time)
    person({...hero,speed:running?g.pace:0,phase:g.s*2.49,air:running?g.air:0,wave:ended&&g.won?1:0,recovered:ended&&g.won},time)
    cast.end()
    V.viewGround(time,night)
    tag.set(crook.x,crook.h+2.31+(running?jump:0),crook.z).project(eye)
    const el=$('raceTarget')
    el.style.left=clamp((tag.x+1)*50,13,87)+'%'
    el.style.top=clamp((1-tag.y)*50,20,79)+'%'
    el.textContent='外卖贼  ·  '+Math.max(1,Math.round(r))+' m'
    $('gapMetres').textContent=Math.max(0,r).toFixed(1)
    $('collected').textContent=g.tokens
    $('raceTime').textContent=g.t.toFixed(1)+' s'
    $('chaseProgress').style.width=(100*clamp((g.s-g.start)/(g.length-g.start),0,1))+'%'
    $('escapeProgress').style.left=(100*clamp((g.thief-g.start)/(g.length-g.start),0,1))+'%'
    if(ended)return
    const hint=$('raceNotice')
    const next=g.rows.find(row=>!row.checked),must=next&&next.lanes.length===3
    let msg=g.until>g.t?g.tip:'',kind=msg?g.kind:''
    if(g.phase==='ready'){msg='追上红衣外卖贼  ·  '+Math.max(1,Math.ceil(2.58-g.age));kind='start'}
    else if(next&&must&&next.s-g.s<6.3){msg='现在跳！';kind='start'}
    else if(!msg&&next&&next.s-g.s<11&&must){msg='准备跨栏';kind=''}
    else if(!msg&&g.t<2){msg='左右换道，捡金币加速'}
    hint.className=kind;hint.textContent=msg
  }
  function tick(dt,night){
    const g=state
    const n=Math.ceil(dt*60)||1
    for(let i=0;i<n;i++)step(g,dt/n)
    sound.motion(0,g.phase==='running'&&g.jump<0?g.pace:0,dt)
    render(g,night,dt)
    if(g.phase!=='pause'&&g.phase!=='end')draw()
  }
  return {approach,alertSite,around,mini,action,key,tick,sites,pause,
    get actor(){return staged},get current(){return state},get engaged(){return !!state}}
}
// Court coordinates and rim locations are exported by the Blender modeller.
function campusSports(P,F,cast,traffic){
  const {at,part,person,vec,shadow}=cast
  const fields=M.points.filter(p=>p.style==='track'||p.style==='five')
  const venues=M.courts.map((c,i)=>({...c,i,goal:c.v-.92}))
  const team=[[.986,.277,.189],[.103,.411,.797],[.018,.61,.54],[.91,.51,.074],[.647,.316,.74],[.11,.235,.31]].map(c=>new T.Color(...c))
  const names=['小白','阿鹏','一鸣','小夏','阿杰','宁宁','阿林','小麦','向阳','小文','小鹿','川川','小安','阿远','小周','小星']
  const people=[],balls=[]
  let time=0,start=0,venue
  const near=o=>Math.hypot(o.x-P.x,(o.z??o.y)-P.z)
  const lerp=(a,b,t)=>a+(b-a)*t
  function ramp(t,a,b){
    const k=clamp((t-a)/(b-a),0,1)
    return k*k*(3-2*k)
  }
  function world(base,u,v){
    const a=base.a*D
    return {x:base.x+Math.cos(a)*u-Math.sin(a)*v,z:(base.y??base.z)+Math.sin(a)*u+Math.cos(a)*v}
  }
  function outfit(i,sport,role,kit){
    return {sport,role,playerId:i,jersey:[7,1,4,0][i%4],hair:['headband',null,'bun',null,'spectacles'][i%5],title:names[i%names.length],color:team[kit]}
  }
  function add(q){
    const d=near(q)
    if(d>104)return
    const r=P.mode?1.32:.79
    if(d<r&&!traffic.riding){
      const f=r/Math.max(d,.0001)
      const x=P.x+(q.x-P.x)*f,z=P.z+(q.z-P.z)*f
      if(F.valid(x,z,.29)){q.x=x;q.z=z}
    }
    q.h=F.level(q.x,q.z)
    q.venue=venue;people.push(q)
    return q
  }
  function running(p){
    const straight=(p.w-p.d)/2
    for(let i=0;i<12;i++){
      const radius=p.d*(.3691+(i*3%7)*.0182)
      const length=4*straight+2*Math.PI*radius
      const v=2.76+(i*7%12)*.214
      const dist=v*time+(i<3?(.041+i*.012):(.095+(i-3)*.099+.013*Math.cos(47*i)))*length
      let s=(dist+length)%length
      let x,z,yaw
      if(s<2*straight){x=-straight+s;z=-radius;yaw=Math.PI*.5}
      else if((s-=2*straight)<Math.PI*radius){
        const a=s/radius
        x=straight+Math.sin(a)*radius;z=-Math.cos(a)*radius;yaw=Math.PI*.5+a
      }else if((s-=Math.PI*radius)<2*straight){
        x=straight-s;z=radius;yaw=-Math.PI*.5
      }else{
        const a=(s-2*straight)/radius
        x=-straight-Math.sin(a)*radius;z=Math.cos(a)*radius;yaw=-Math.PI*.5+a
      }
      add({...world(p,x,z),...outfit(fields.filter(v=>v.style==='track').indexOf(p)*12+i,'run','跑团成员',i%6),a:yaw+p.a*D,phase:dist*2.79,speed:v})
    }
  }
  function ball(p,key,y){
    const h=F.level(p.x,p.z)
    balls.push({...p,key,y:Math.max(y,h+(key==='basketball'?.182:.165)),h})
  }
  function arc(a,b,t,lift){
    return {x:lerp(a.x,b.x,t),z:lerp(a.z,b.z,t),y:lerp(a.y,b.y,t)+lift*4*t*(1-t)}
  }
  function basketball(c){
    const t=(time+c.i*2.62)%10.4,goal=c.goal
    const drive=ramp(t,0,2.1)-ramp(t,5,8.1)
    const cut=ramp(t,1.4,4.1)-ramp(t,5.1,8)
    const rebound=ramp(t,4.3,6.43)-ramp(t,7.79,9.89)
    const shot=ramp(t,4.07,4.62)-ramp(t,4.93,5.71)
    const pass=i=>Math.max(0,1-Math.abs(t-i)/.4)
    const guard=1+.35*Math.sin(1.42*t)
    const loc=[
      [-3.78+1.71*drive,goal-7.05+2.22*drive],
      [3.52-1.97*cut,goal-5.47+1.22*cut],
      [-2.06+.82*rebound-.45*guard,goal-2.37+1.67*rebound],
      [2.82-1.28*cut,goal-1.8-guard*.96]
    ]
    const positions=loc.map(([u,v])=>world(c,u,v))
    const rim={...world(c,0,goal),y:3.48}
    const look=[positions[1],rim,positions[0],positions[1]]
    const jumps=[0,.43*Math.sin(Math.PI*clamp((t-4.16)/.89,0,1)),0,.31*Math.sin(Math.PI*clamp((t-4.38)/.83,0,1))]
    const hands=[]
    const holder=t<2.09||t>=9.93?0:t>=2.84&&t<4.62?1:t>=7.27&&t<7.85?2:t>=8.58&&t<9.19?3:-1
    const beat=Math.abs(Math.sin(t*5.58+c.i))
    for(let i=0;i<4;i++){
      const q=positions[i],target=look[i]
      const a=Math.atan2(target.x-q.x,q.z-target.z),air=jumps[i]
      const up=i===1?shot:i===3?jumps[3]*2.8:0
      const throwing=[pass(2.09),0,pass(7.85),pass(9.19)][i]
      const step=i===0?drive:i===2?rebound:cut
      const speed=Math.sin(step*Math.PI)*2.07+.28
      const height=lerp(i===holder?.771+.36*beat:1.04,1.836,up)
      const side=.348-.23*up,front=.297+.253*throwing
      const arm=(k,foot,toe,wrist,angle)=>{
        if(k===1||up>.07||throwing>.1){
          wrist.set(k*side,height,-front)
          if(i===holder&&k===1&&up<.01)wrist.y+=.078
        }else if(i===2||i===3)wrist.set(k*.476,1.19,-.27)
        return {foot,toe,wrist,angle}
      }
      add({...q,...outfit(i+c.i*4,'basketball','篮球队',(c.i%2)*2+(i<2?0:1)),a,speed,phase:step*9+i,air,limb:arm})
      const bounce=holder===i&&i<2?(.186+.73*beat):1.03
      const center=lerp(bounce,1.951,up)
      hands.push({x:q.x+Math.cos(a)*side+Math.sin(a)*(front+.097),z:q.z+Math.sin(a)*side-Math.cos(a)*(front+.097),y:.566+air+center})
    }
    let b
    if(holder>=0)b=hands[holder]
    else if(t<2.84)b=arc(hands[0],hands[1],(t-2.09)/.75,.39)
    else if(t<5.94){
      const a=c.a*D+Math.atan2(-1.55,-4.25)
      const release={...world(c,1.55,goal-4.25),y:2.934}
      release.x+=.394*Math.sin(a)+.118*Math.cos(a)
      release.z+=-.394*Math.cos(a)+.118*Math.sin(a)
      b=arc(release,rim,(t-4.62)/1.32,1.78)
    }else if(t<6.45){
      const k=(t-5.94)/.51
      b=arc(rim,{...world(c,-.28,goal-.21),y:.75},k,.31)
    }else if(t<7.27)b=arc({...world(c,-.28,goal-.21),y:.75},hands[2],(t-6.45)/.82,.89)
    else if(t<8.58)b=arc(hands[2],hands[3],(t-7.85)/.73,.29)
    else b=arc(hands[3],hands[0],(t-9.19)/.74,.64)
    ball(b,'basketball',b.y)
  }

  function football(p){
    const small=p.style==='five'
    const length=small?p.w*.5-1:p.w*.331
    const width=small?p.d*.5-1:p.d*.292
    const scale=small?.64:1
    const t=time%28,phase=t%14
    const point=(x,z)=>world(p,x*length,z*width)
    const elev=small?.44:.714
    const players=[]
    // A winger, centre forward and midfielder build an attack while the opposite
    // team drops back. A keeper's clearance starts the other side's possession.
    for(const side of [1,-1]){
      const f=(t+(side===1?0:14))%28
      const up=(a,b,c=12,d=22)=>ramp(f,a,b)-ramp(f,c,d)
      const save=Math.max(0,1-Math.abs(f-24.79)/.85)
      const run=up(0,9.6)
      const rows=[
        [-.275+.43*up(0,5.76),-.27+.179*run],
        [.01+.491*up(.82,7.2),.641-.18*up(2.8,7.7)],
        [.166+.68*up(.1,10.87),-.279+.414*up(3.9,8.89)],
        [-.573+.38*run,.18+.28*up(4.37,8.2)],
        [-1+1.84/length+up(13.5,19.1,19.6,22.5)*.095,.044*Math.sin(f*.82)+save*(1.68/width)],
        [-.457+.53*run,-.609+.216*up(1,4.91)],
        [-.732+.24*run,-.11+.34*up(4,10.1)]
      ]
      const shots=[2.25,6.4,9.7,26.62,25.48,0,0]
      const group=rows.slice(0,small?5:7).map(([x,z],i)=>{
        const keeper=i===4
        const q=point(x*side,z*side)
        const hit=shots[i]?Math.max(0,1-Math.abs(f-shots[i])/.285):0
        const fall=keeper?save:0
        const kick=(k,foot,toe,wrist,angle)=>{
          if(hit&&k===1){
            foot.z=lerp(foot.z,-.724,hit);foot.y+=.246*hit;toe=-.56*hit
            wrist.z=.391*hit
          }
          if(fall)wrist.set(k*.305,1.29+.328*fall,-.404)
          return {foot,toe,wrist,angle}
        }
        const v=keeper?1.1:scale*(.76+(3.64+.9*Math.sin(.88*f+i))*Math.sin(Math.PI*f/14)**2)
        const a=p.a*D+side*Math.PI*.5+Math.sin(f+i)*.21
        return {...q,...outfit(fields.indexOf(p)*14+(side===1?0:7)+i,'football','足球队',keeper?3:side===1?2:0),a,speed:v,phase:time*8.7+2.71*i,limb:kick,lean:fall*.4,air:fall*.31}
      })
      players.push(group)
    }
    const attack=players[t<14?0:1],defend=players[t<14?1:0]
    const lead=t<14?1:-1
    function touch(q,keeper=false){
      const v=lead*(keeper?-.56:.64+.17*Math.sin(time*8.7))
      return {x:q.x+v*Math.cos(p.a*D),z:q.z+v*Math.sin(p.a*D),y:elev+(keeper?1.305:.172+.047*Math.abs(Math.sin(time*10)))}
    }
    const a=touch(attack[0]),b=touch(attack[1]),c=touch(attack[2])
    const g=touch(defend[4],true),back=touch(defend[3]),mate=touch(defend[0])
    let ballPos
    if(phase<2.25)ballPos=a
    else if(phase<4.21)ballPos=arc(a,b,(phase-2.25)/1.96,1.73*scale)
    else if(phase<6.4)ballPos=b
    else if(phase<8.27)ballPos=arc(b,c,(phase-6.4)/1.87,2.17*scale)
    else if(phase<9.7)ballPos=c
    else if(phase<10.79)ballPos=arc(c,g,(phase-9.7)/1.09,.78*scale)
    else if(phase<11.48)ballPos=g
    else if(phase<12.62)ballPos=arc(g,back,(phase-11.48)/1.14,1.98*scale)
    else ballPos=arc(back,mate,(phase-12.62)/1.38,.64)
    for(const q of players.flat()){
      const dx=ballPos.x-q.x,dz=ballPos.z-q.z
      if(dx*dx+dz*dz>1.4)q.a=Math.atan2(dx,-dz)
      add(q)
    }
    ball(ballPos,'soccer',ballPos.y)
  }
  function update(t){
    time=t-start;people.length=balls.length=0
    for(const p of fields){
      if(Math.hypot(p.x-P.x,p.y-P.z)>182)continue
      venue=p
      if(p.style==='track')running(p)
      football(p)
    }
    for(const c of venues)if(near(c)<96){venue=c;basketball(c)}
  }
  function show(){
    for(const q of people)person(q,time)
    for(const b of balls){
      at(b.x,b.z,b.y)
      part(b.key,0,0,0,time*5.9,time*4.6)
      shadow(b.x,b.z,b.h,0,.51,.51)
    }
  }
  function view(p,focus,t=0){
    if(!p)return
    start=t
    function look(obj,x,z,u,v){
      const a=world(obj,x,z),b=world(obj,u,v)
      return [a.x,a.z,b.x,b.z]
    }
    if(p.style==='track'){
      if(focus==='football')return look(p,-p.w*.128,-p.d*.146,p.w*.005,-p.d*.023)
      return look(p,-p.w*.131,-p.d*.321,-p.w*.041,-p.d*.425)
    }
    if(p.style==='five')return look(p,-p.w*.277,-p.d*.239,-p.w*.055,-p.d*.051)
    const c=venues.find(q=>q.name===p.name)
    if(c)return look(c,-3.96,c.goal-11.52,.04,c.goal-3.11)
  }
  return {people,balls,show,update,view}
}
// Match coordinates are local to a real court. +z always points to the
// opponent's end, +x points to the right of the player's camera.
function courtGame(kind,venue,cue=()=>{}){
  const hoop=kind==='basketball',small=venue.style==='five'
  const length=hoop?venue.v-.92:small?venue.w/2-1:venue.w*.331
  const width=hoop?venue.u:small?venue.d/2-1:venue.d*.292
  const opening=Math.min(length*.97,hoop?7.1:small?13:19)
  const goal=hoop?.34:small?1.98:3.75
  const speed=hoop?6.4:small?8.6:11.7
  const limit=hoop?45:60,win=hoop?7:3
  const count=hoop?3:small?5:6
  const players=[],ball={x:0,z:0,y:0}
  const max=(q,min,top)=>Math.max(min,Math.min(top,q))
  const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z)
  const nearest=(list,q)=>list.reduce((best,r)=>distance(best,q)<distance(r,q)?best:r)
  const team=side=>players.filter(q=>q.side===side&&!q.keeper)
  const stats={passes:0,shots:0,steals:0,assists:0,stops:0}
  const g={kind,venue,length,width,goal,limit,win,players,ball,stats,time:0,score:[0,0],side:1,tip:'',until:0,charging:false,
    possession:0,power:0,flight:null,result:null,freeze:0,turn:0,passed:0}
  for(const side of [1,-1])for(let i=0;i<count;i++)players.push({
    side,i,keeper:!hoop&&i===count-1,x:0,z:0,vx:0,vz:0,yaw:0,phase:i*2,leap:0,kick:0
  })
  function tip(line,sec=1.36){g.tip=line;g.until=g.time+sec}
  function inPlay(q){
    q.x=max(q.x,-width+.62,width-.62)
    q.z=max(q.z,-length+.97,length-.97)
  }
  function attach(){
    const p=g.owner
    const dir=p.yaw,f=hoop?.35:.59,side=hoop?.42:.15
    ball.x=p.x+Math.cos(dir)*side+Math.sin(dir)*f
    ball.z=p.z+Math.cos(dir)*f-Math.sin(dir)*side
    ball.y=hoop?(g.charging?1.48+g.power*.42:.208+.834*Math.abs(Math.sin(g.time*8))):.188+.024*Math.abs(Math.sin(10*g.time))
  }
  function possess(q){
    const steal=g.side!==q.side
    if(steal){g.turn++;g.passed=0}
    g.owner=q;g.side=q.side;g.possession=0;g.flight=null
    g.charging=false;g.power=0;g.pressure=0
    if(q.side===1)g.you=q
    else if(steal)g.you=nearest(team(1),q)
    attach()
  }
  function restart(side){
    // Start in a playable position and face downcourt, with two real passing lanes.
    const line=length-opening
    for(const q of players){
      const attack=q.side===side
      const flank=(q.i%2?1:-1)
      const i=q.i
      if(q.keeper){
        q.x=0;q.z=-q.side*(length-1.12)
      }else if(i===0){
        q.x=attack?-.89*side:1.55*side
        q.z=side*(line+(attack?0:opening*.46))
      }else if(i<3){
        q.x=side*flank*width*(attack?.49:.345)
        q.z=side*(line+opening*(attack?(i===1?.338:.06):(i===1?.696:.528)))
      }else{
        q.x=flank*width*.465
        q.z=side*(attack?-.55:.13)*length
      }
      inPlay(q)
      q.vx=q.vz=q.leap=q.kick=q.guard=0
      q.yaw=q.side>0?0:Math.PI
    }
    g.passed=0;g.next=0
    g.you=players[0]
    possess(team(side)[0])
    g.you=players[0]
  }
  function receiver(p=g.owner,mx=0,mz=0){
    let best,cost=Infinity
    for(const q of team(p.side)){
      if(q===p)continue
      const d=distance(p,q),mark=distance(nearest(team(-p.side),q),q)
      const dot=((q.x-p.x)*mx+(q.z-p.z)*mz)/(d||1)
      const score=.46*d-.53*q.z*p.side-.64*Math.min(5,mark)-dot*(hoop?6:14)
      if(score<cost){best=q;cost=score}
    }
    return best
  }
  function launch(type,aim,span,lift,fields){
    const p=g.owner
    p.yaw=Math.atan2(aim.x-p.x,aim.z-p.z)
    p.kick=hoop?.45:.42
    if(hoop&&type==='shot')p.leap=.55
    g.flight={type,from:p,start:{...ball},aim,span,lift,age:0,...fields}
    cue(hoop?'pass':'kick',(type==='shot'?1:.68)*(p.side===1?1:.58),type==='shot'?.96:1.1)
    g.owner=null;g.charging=false;g.power=0;g.pressure=0
  }
  function passTo(q){
    const p=g.owner,d=distance(q,p)
    const aim={x:q.x,z:q.z,y:hoop?1.23:.217}
    launch('pass',aim,max(d/(hoop?15:23),.27,.96),hoop?.44:.31,{target:q})
    if(p.side>0){g.you=q;tip('传球 · 现在控制接球队员',1.1)}
    else tip('对手传球，跟上接球队员',.95)
  }
  function pass(mx=0,mz=0){
    if(g.freeze||g.flight||g.result||!g.owner)return
    if(g.side===1)passTo(receiver(g.owner,mx,mz))
    else{
      g.you=nearest(team(1).filter(q=>q!==g.you),g.owner)
      tip('换人防守 · 靠近按抢断',.96)
    }
  }
  function shoot(power,mx){
    const p=g.owner,side=p.side,player=side===1
    const dist=Math.hypot(p.x,length*side-p.z)
    const defender=nearest(team(-side),p)
    const pressure=distance(p,defender)
    const perfect=power>=.56&&power<=.84
    const interference=max(1.93-pressure,0,1.5)*.31
    const assist=g.passed&&g.possession<2.8?.13:0
    const reach=hoop?8:small?15:23
    const far=Math.max(0,dist-reach)/(hoop?8:reach)
    const ability=player?(perfect?1.09:power<.19?.9:.72-Math.abs(power-.69)*.29):.80
    const quality=ability+assist-interference-far*.77
    const scored=quality>=.92||quality>.16&&Math.random()<quality
    const target={x:0,z:side*length,y:0}
    let why='',points=1
    if(hoop){
      points=Math.hypot(p.x,(venue.v-side*p.z))>width*.81?3:2
      target.y=3.51-.57
      if(!scored){
        target.x=(mx||Math.sign(p.x)||1)*.59
        target.z-=.24*side
      }
      ball.y=1.898
    }else{
      const keeper=players.find(q=>q.side===-side&&q.keeper)
      const corner=Math.abs(mx)>.22?Math.sign(mx):Math.abs(keeper.x)>.32?-Math.sign(keeper.x):g.turn%2?1:-1
      target.x=corner*goal*(perfect?.814:.673)
      target.y=(perfect?1.616:.754)*(small?.79:1)
      if(!scored)target.x=corner*(goal+.95)
      // The keeper commits to one side when the shot leaves the foot.
      keeper.dive=(Math.random()<(perfect?.33:.51)?1:-1)*target.x
    }
    if(!scored)why=dist>reach+1?'离得太远了，先靠近一点':interference>.065?'被贴身干扰，先传给空位队友':'差一点！蓄力到绿色再松开'
    const span=hoop?max(.65+.052*dist,.76,1.63):max(dist/24,.48,1.58)
    const lift=hoop?1.13+dist*.079:Math.min(1.45,.27+.044*dist)
    launch('shot',target,span,lift,{points,scored,why,perfect,deflected:false})
    if(player){stats.shots++;tip(perfect?'漂亮的出手！':hoop?points+' 分出手':'射门！',span)}
    else tip(hoop?'对方投篮！':'对方射门！',span)
  }
  function press(){
    if(g.freeze||g.result||g.charging)return
    if(g.side<0){
      if(g.time<g.next)return
      g.next=g.time+.51
      g.you.guard=.45
      if(hoop)g.you.leap=.47
      else g.you.kick=.35
      if(distance(g.you,ball)>(hoop?2.45:3.24)){tip('再靠近持球人一点',.82);return}
      if(g.flight){
        if(g.flight.type==='shot'&&g.flight.age<.35)g.flight.deflected=true
        else if(ball.y<2){stats.steals++;possess(g.you);tip('拦截成功！快攻')}
      }else{
        stats.steals++;possess(g.you);tip('抢断成功 · 轮到你进攻')
      }
    }else if(!g.flight&&g.owner){
      g.charging=true;g.started=g.time;g.power=0
    }
  }
  function release(mx=0){
    if(g.charging&&g.owner)shoot(g.power,mx)
  }
  function move(q,x,z,pace,dt,free=false){
    const dx=x-q.x,dz=z-q.z,d=Math.hypot(dx,dz)
    const k=Math.min(free?1:d*.17,1),step=Math.min(d,pace*dt*(free?1:Math.min(1,.19+3*k)))
    q.vx=dx/(d||1)*step/dt;q.vz=dz/(d||1)*step/dt
    q.x+=q.vx*dt;q.z+=q.vz*dt
    inPlay(q)
    q.phase+=step*(hoop?2.86:2.2)
    if(d>.07&&step>.002)q.yaw=Math.atan2(dx,dz)
    else if(q!==g.owner)q.yaw=Math.atan2(ball.x-q.x,ball.z-q.z)
    else if(!q.kick)q.yaw=Math.atan2(-q.x,q.side*length-q.z)
  }
  function decide(q,dt){
    const side=q.side,front=side*length,attack=side===g.side
    const nearNet=Math.hypot(front-q.z,q.x)
    if(q.keeper){
      const shot=!attack&&g.flight?.type==='shot'
      const dive=shot&&g.flight.age>g.flight.span*.49
      const tx=dive?q.dive*.93:max(ball.x*.14,-goal*.52,goal*.52)
      q.guard=dive?.26:0
      if(dive&&g.flight.aim.y>1.3&&g.flight.age>g.flight.span*.69)q.leap=.28
      move(q,tx,-front+side*1.1,dive?5.6:3.15,dt)
      q.yaw=side>0?0:Math.PI
      return
    }
    if(q===g.owner){
      if(g.possession>1.16&&g.passed===0&&nearNet>(hoop?4.35:8.6)&&g.turn%3!==0){
        passTo(receiver(q));return
      }
      if(g.possession>1.33&&(nearNet<(hoop?4.4:small?8.3:13.2)||g.possession>5.2)){
        shoot(.68,0);return
      }
      const drift=Math.sin(g.time*1.05+q.i)*Math.min(width*.26,nearNet*.29)
      move(q,drift,front-side*(hoop?1.79:4.5),speed*.592,dt);return
    }
    if(g.flight?.target===q){q.vx=q.vz=0;return}
    const flank=q.i%2?1:-1
    const space=hoop?1:small?1.47:2.02
    if(attack){
      const back=q.i>=3
      const dx=q.i===0?(ball.x>0?-1:1):flank
      const targetX=dx*(back?.355:.51)*width+space*.62*Math.sin(g.time+q.i*4)
      const lead=back?-length*.64:q.i===2?1.41:3.52
      move(q,targetX,side*max(side*ball.z+lead*space,-.72*length,length-1.83*space),speed*.66,dt)
    }else{
      if(q===g.chaser){
        const relax=g.possession<(side>0?1.37:.92)
        const depth=(relax?2.46:side===1?.87:.56)*space
        move(q,ball.x+Math.sin(g.time*2+q.i)*.49,ball.z+depth*(-side),speed*(relax?.43:.67),dt)
      }else{
        const mark=players.find(p=>p.i===q.i&&p.side===-side)
        const tx=mark.x*.7+ball.x*.13
        const tz=mark.z*.6-.4*front
        move(q,tx,tz,speed*.56,dt)
      }
    }
  }
  function finish(){
    const diff=g.score[0]-g.score[1]
    g.result=diff>0?'赢下比赛！':diff<0?'惜败一局':'双方战平'
    g.charging=false
  }
  function flight(dt){
    const f=g.flight
    f.age+=dt
    const t=Math.min(1,f.age/f.span)
    for(const key of ['x','z','y'])ball[key]=f.start[key]+(f.aim[key]-f.start[key])*t
    ball.y+=4*f.lift*t*(1-t)
    if(f.type==='pass'){
      if(t>.2&&t<.85&&ball.y<1.96){
        const block=team(-g.side).find(q=>distance(q,ball)<(hoop?.42:.63))
        if(block){
          if(block.side===1)stats.steals++
          possess(block);tip(block.side===1?'断下传球，快攻！':'传球被截！快回防');return
        }
      }
      if(t===1){
        if(g.side===1)stats.passes++
        g.passed++;possess(f.target)
      }
      return
    }
    if(!hoop&&t>.75){
      const keeper=players.find(q=>q.keeper&&q.side!==g.side)
      if(distance(keeper,ball)<.84&&ball.y<1.71+(keeper.leap?.38:0))f.deflected=true
    }
    if(t>=1){
      const ours=g.side===1
      if(f.scored&&!f.deflected){
        g.score[ours?0:1]+=f.points
        cue('net',ours?1:.6,hoop?1.08:.79)
        if(ours)cue('point',.67)
        if(ours&&g.passed)stats.assists++
        tip(ours?(hoop?(f.points===3?'三分命中！':'进球！加两分'):'球进了！'):'对手得分，轮到你发球',1.91)
      }else{
        if(f.deflected||hoop)cue(f.deflected?'pass':'rim',ours?.8:.52)
        if(f.deflected&&!ours)stats.stops++
        tip(f.deflected?(hoop?'封盖！':'扑救成功！'):ours?f.why:'对手没进！轮到你了',1.91)
      }
      g.freeze=1.29;g.last=f;g.flight=null
    }
  }
  function step(dt,mx=0,mz=0){
    if(g.result)return
    if(g.freeze>0){
      g.freeze=Math.max(0,g.freeze-dt)
      const f=g.last
      const t=1.29-g.freeze
      ball.y=Math.max(.17,f.aim.y-6.3*t*t-1.7*t)
      if(hoop){
        if(!f.scored||f.deflected){ball.x+=Math.sign(ball.x||1)*dt*1.82;ball.z-=f.from.side*dt*2.45}
      }else ball.z+=f.from.side*dt*(f.deflected?-4.3:t<.31?3.15:.16)
      if(!g.freeze){
        if(g.time>=limit||Math.max(...g.score)>=win)finish()
        else restart(-g.side)
      }
      return
    }
    g.time+=dt;g.possession+=dt
    if(g.time>=limit&&g.flight?.type!=='shot'){finish();return}
    if(g.charging)g.power=1-Math.abs(1-((g.time-g.started)*1.17)%2)
    g.chaser=nearest(team(-g.side).filter(q=>q!==g.you),ball)
    for(const q of players){
      for(const key of ['leap','kick','guard'])q[key]=Math.max(0,q[key]-dt)
      if(q!==g.you)decide(q,dt)
      else if(q!==g.flight?.target)move(q,q.x+mx,q.z+mz,(g.charging?.43:1)*speed*Math.min(1,Math.hypot(mx,mz)),dt,true)
      else q.vx=q.vz=0
    }
    // Separate shoulders, including computer-controlled defenders at a rebound.
    for(let i=0;i<players.length;i++)for(let j=i+1;j<players.length;j++){
      const p=players[i],q=players[j],d=distance(p,q)
      if(d>=.86)continue
      const f=(.86-d)*.5/(d||1),x=(q.x-p.x)*f,z=(q.z-p.z)*f
      p.x-=x;p.z-=z;q.x+=x;q.z+=z;inPlay(p);inPlay(q)
    }
    if(g.flight)flight(dt)
    else{
      attach()
      // A bounce is the bottom of the exact |sin(time*8)| arc in attach().
      if(hoop&&!g.charging&&Math.floor(g.time*8/Math.PI)!==Math.floor((g.time-dt)*8/Math.PI))
        cue('bounce',g.side===1?.68:.39)
      const thief=nearest(team(-g.side).filter(q=>q!==g.you),g.owner)
      const danger=distance(g.owner,thief)<(hoop?1.24:1.62)&&g.possession>.85
      g.pressure=danger?g.pressure+dt:0
      if(g.pressure>(g.side>0?1.63:2.49)){
        if(g.side<0)stats.steals++
        possess(thief)
        tip(g.side===1?'队友断球！':'对方抢断了！靠近按抢断')
      }else if(g.pressure>.5&&g.side===1&&g.until<g.time)tip('被盯住了，快传球！',.84)
    }
  }
  restart(1)
  return Object.assign(g,{step,press,release,pass,receiver})
}

// Staggered starts compensate for the different radii of the turn. All four
// runners travel exactly 100 model units and finish at the same painted line.
function trackGame(venue){
  const straight=(venue.w-venue.d)*.5
  const racers=[7.36,0,6.79,8.11].map((pace,i)=>({pace,i,r:venue.d*(.3691+.0182*(i+1)),s:0,speed:0,at:0}))
  const g={kind:'run',venue,racers,you:racers[1],time:0,result:null,taps:0,tip:'',until:0,last:0,chain:0,best:0,beat:-1}
  function path(r,s){
    const u=2*straight-3.7+s-100
    const bend=Math.min(0,u)/r
    return {x:-straight+Math.max(0,u)+Math.sin(bend)*r,z:-Math.cos(bend)*r,yaw:bend}
  }
  function tap(side){
    if(g.result||g.you.at||g.time-g.beat<.093)return
    if(!side)side=g.last===1?-1:1
    const gap=g.time-g.beat
    g.until=g.time+.46
    if(g.last===side){g.tip='换另一只脚！';g.chain=0;return}
    g.beat=g.time;g.taps++;g.last=side
    const ok=gap>.168&&gap<.413
    g.chain=ok?g.chain+1:0;g.best=Math.max(g.best,g.chain)
    g.you.speed=Math.min(10.96,g.you.speed+(ok?1.52:1.07))
    g.tip=ok?'节奏连击 × '+g.chain:(side===1?'换左脚':'换右脚')
  }
  function step(dt){
    if(g.result)return
    g.time+=dt
    for(const r of racers){
      if(r.at)r.speed*=Math.exp(-2.43*dt)
      else if(r===g.you)r.speed*=Math.exp(-.558*dt)
      else r.speed=r.pace*(1-Math.exp(-g.time*1.53))*(1+.036*Math.sin(g.time*2+r.i*4))
      r.s+=dt*r.speed
      if(!r.at&&r.s>=100)r.at=g.time-(r.s-100)/r.speed
    }
    g.rank=1+racers.filter(q=>q!==g.you&&(q.at?(!g.you.at||q.at<g.you.at):!g.you.at&&q.s>g.you.s)).length
    if(g.you.at&&g.time-g.you.at>.92)g.result=['百米冠军！','冲线第二名','冲线第三名','跑完百米！'][g.rank-1]
    else if(!g.you.at&&g.time>=32)g.result='时间到，差一点！'
  }
  return Object.assign(g,{tap,path,step})
}
// The match layer takes over the existing Blender view and character rig.
// Return to the chosen venue on exit, leaving the normal campus clock paused.
function campusMatches(P,F,cast,traffic,fun,keys,stick,resetInput,arrive){
  const eye=V.eye,hud=$('play'),box=$('match'),dialog=$('matchDialog')
  const {person,at,part,shadow,vec}=cast
  const sports={basketball:['篮球赛','3 对 3','投篮'],football:['足球赛','攻防对决','射门'],run:['百米挑战','4 人竞速','']}
  const options={basketball:M.courts,football:M.points.filter(p=>p.style==='track'||p.style==='five'),run:M.points.filter(p=>p.style==='track')}
  const distance=p=>Math.hypot(P.x-p.x,P.z-(p.style?p.y:p.z))
  const closest=list=>list.reduce((a,b)=>distance(a)<distance(b)?a:b)
  const ctx=$('formation').getContext('2d')
  const teams=[0x1979db,0xe74e2a,0x00a87d,0xf39921,0xa477cf].map(n=>new T.Color(n))
  const labels={basketball:'全场篮球赛',football:'校园足球赛',run:'百米挑战'}
  let game=null,state='',lastText='',smoothX,smoothZ,finisher=0,clock=0
  const api={open,key,up,tick,action,offer,nearest,blur,get active(){return !!game},get current(){return game},get state(){return state}}
  for(const [kind,[label,desc]] of Object.entries(sports)){
    const b=document.createElement('button')
    b.dataset.match=kind
    b.innerHTML='<span class="sportBadge"></span><strong>'+label+'</strong><small>'+desc+'</small>'
    b.onclick=()=>{$('activityClose').click();open(kind,closest(options[kind]))}
    $('teams').insertBefore(b,$('nextMoment'))
  }
  function nearest(){
    for(const b of $('teams').querySelectorAll('[data-match]')){
      const kind=b.dataset.match,venue=closest(options[kind])
      b.lastElementChild.textContent=venue.name
      b.title=sports[kind][1]+' · '+venue.name
    }
  }
  function action(){
    if(traffic.riding)return null
    const c=closest(options.basketball)
    if(distance(c)<Math.hypot(c.u,c.v)+3.3)return ['加入篮球赛',()=>open('basketball',c)]
    for(const v of options.football){
      if(distance(v)>v.w*.64)continue
      const a=v.a*D,x=P.x-v.x,y=P.z-v.y
      const u=Math.abs(x*Math.cos(a)+y*Math.sin(a)),w=Math.abs(y*Math.cos(a)-x*Math.sin(a))
      if(v.style==='five'){
        if(u<=v.w*.5+4&&w<=v.d*.5+4)return ['加入足球赛',()=>open('football',v)]
      }else if(u<=v.w*.338&&w<=v.d*.301)return ['加入足球赛',()=>open('football',v)]
      else if(Math.hypot(Math.max(0,u-(v.w-v.d)/2),w)<=v.d*.52+3.2)return ['挑战百米短跑',()=>open('run',v)]
    }
    return null
  }
  function offer(q){
    if(q.sport)return [q.sport==='run'?'一起赛跑':q.sport==='basketball'?'一起打篮球':'一起踢球',()=>open(q.sport,q.venue)]
  }
  function open(kind,venue){
    resetInput();fun.close();P.speed=0
    game=kind==='run'?trackGame(venue):courtGame(kind,venue,sound.cue)
    smoothX=smoothZ=undefined;finisher=0;clock=0;lastText=''
    hud.classList.add('competing');box.hidden=false
    $('trackInput').hidden=kind!=='run'
    $('fieldInput').hidden=$('formation').hidden=kind==='run'
    $('venueName').textContent=venue.name
    $('coach').textContent=''
    $('gameMessage').hidden=true
    $('matchPlace').textContent=M.school+'  ·  '+venue.name
    panel('ready')
  }
  function panel(mode){
    state=mode;resetInput();resetPad()
    if(game.kind!=='run')game.charging=false
    dialog.hidden=state==='play'
    box.classList.toggle('playing',dialog.hidden)
    if(dialog.hidden){document.activeElement?.blur();draw();return}
    const g=game,run=g.kind==='run',shoot=sports[g.kind][2]
    $('matchTitle').textContent=state==='end'?g.result:state==='pause'?'比赛暂停':labels[g.kind]
    $('startGame').textContent=state==='end'?'再来一局':state==='pause'?'继续比赛':run?'准备起跑':'上场开球'
    if(state==='end'){
      const stat=g.stats
      $('gameRules').textContent=run?(g.you.at?g.you.at.toFixed(2)+' 秒 · 第 '+g.rank+' 名':'完成 '+Math.floor(g.you.s)+' 米'):'蓝队 '+g.score[0]+'  ∶  '+g.score[1]+' 红队'
      $('gameKeys').textContent=run?'共跑 '+g.taps+' 步，最多连续踩中节奏 '+g.best+' 次。':'成功传球 '+stat.passes+' 次，'+shoot+' '+stat.shots+' 次，抢断 '+stat.steals+' 次，配合得分 '+stat.assists+' 次。'
    }else if(run){
      $('gameRules').textContent='你是蓝衣选手。倒数结束后，跟三位同学跑完 100 米。'
      $('gameKeys').innerHTML='<b>A / D</b> 左右交替，点屏幕的左右脚也可以。<br><b>空格</b> 连点自动换脚。每秒三到四步，保持节奏。'
    }else{
      const number=g.players.length/2
      $('gameRules').textContent='你是蓝队，向前进攻。'+number+' 对 '+number+'，'+g.limit+' 秒内先拿 '+g.win+' 分，或时间到时领先获胜。'
      $('gameKeys').innerHTML='<b>WASD</b> 移动，手机拖左侧摇杆。<br><b>空格 / J</b> 点按'+shoot+'，长按到绿色再松开更准。<br><b>K / E</b> 传球并控制接球队员。<br>防守时靠近对方，按 <b>空格</b> 抢断，按 <b>K</b> 换人。'
    }
    draw()
  }
  function start(){
    if(!game)return
    const {kind,venue}=game
    if(state==='end')open(kind,venue)
    if((state==='ready'||state==='end')&&kind==='run')finisher=2.65
    panel('play')
  }
  function pause(){if(state==='play')panel('pause')}
  function leave(){
    const {kind,venue}=game
    game=null;state='';resetInput();resetPad()
    hud.classList.remove('competing');box.hidden=true;dialog.hidden=true
    arrive(byName(venue.name),kind)
    draw()
  }
  function blur(){if(game)pause()}
  $('startGame').onclick=start
  $('stopGame').onclick=pause
  $('leaveGame').onclick=leave
  const held=(a,b)=>Number(keys.has(a)||keys.has(b))
  function dx(){return clamp(held('KeyD','ArrowRight')-held('KeyA','ArrowLeft')+stick.x,-1,1)}
  function dz(){return clamp(held('KeyW','ArrowUp')-held('KeyS','ArrowDown')+stick.y,-1,1)}
  function key(e){
    const c=e.code
    if(!['Escape','Enter','KeyP','Space','KeyJ','KeyK','KeyE','KeyA','KeyS','KeyW','KeyD','ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(c))return
    e.preventDefault()
    if(e.repeat)return
    if(c==='Escape'){if(state==='play')pause();else leave();return}
    if(c==='Enter'){if(state!=='play')start();return}
    if(c==='KeyP'){if(state==='pause')start();else pause();return}
    // Don't let the last running tap or shot accidentally restart a finished game.
    if(state!=='play'){if(c==='Space'&&state==='ready')start();return}
    if(game.kind==='run'){
      if(!finisher){
        if(c==='Space')game.tap(0)
        if(c==='KeyA'||c==='ArrowLeft')game.tap(-1)
        if(c==='KeyD'||c==='ArrowRight')game.tap(1)
      }
      return
    }
    keys.add(c)
    if(c==='KeyK'||c==='KeyE')game.pass(dx(),dz())
    if(c==='Space'||c==='KeyJ')game.press()
  }
  function up(e){
    if(game&&state==='play'&&game.kind!=='run'&&(e.code==='KeyJ'||e.code==='Space'))game.release(dx())
  }
  const pad=$('fieldStick')
  function resetPad(){
    pad.lastElementChild.style.transform=''
    $('teamShoot').classList.remove('pressed')
  }
  function steer(e){
    if(e.pointerId!==stick.id)return
    const b=pad.getBoundingClientRect(),a=e.clientX-b.left-b.width*.5,d=e.clientY-b.top-b.height*.5
    const f=Math.max(Math.hypot(a,d),b.width*.29)
    stick.x=a/f;stick.y=-d/f
    pad.lastElementChild.style.transform='translate('+stick.x*b.width*.29+'px,'+(-stick.y*b.height*.29)+'px)'
  }
  pad.onpointerdown=e=>{stick.id=e.pointerId;pad.setPointerCapture(e.pointerId);steer(e)}
  pad.onpointermove=steer
  pad.onlostpointercapture=pad.onpointerup=pad.onpointercancel=e=>{
    if(stick.id===e.pointerId){delete stick.id;stick.x=stick.y=0;resetPad()}
  }
  $('teamShoot').onpointerdown=e=>{
    if(state!=='play')return
    e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId)
    e.currentTarget.classList.add('pressed');game.press()
  }
  $('teamShoot').onpointerup=e=>{
    e.currentTarget.classList.remove('pressed')
    if(state==='play')game.release(dx())
  }
  $('teamShoot').onpointercancel=()=>{if(game)game.charging=false;resetPad()}
  $('teamShoot').onclick=e=>{if(!e.detail&&state==='play'){game.press();game.release(dx())}}
  $('teamPass').onclick=()=>{if(state==='play')game.pass(dx(),dz())}
  for(const b of $$('[data-foot]'))b.onpointerdown=e=>{
    e.preventDefault()
    if(state==='play'&&!finisher)game.tap(+b.dataset.foot)
  }

  // Transform local movement and ball paths back to the model's orientation.
  function location(v,a,x,z){
    return {x:v.x+x*Math.cos(a)+z*Math.sin(a),z:(v.style?v.y:v.z)+x*Math.sin(a)-z*Math.cos(a)}
  }
  function positionTag(id,p,y,show=true){
    const el=$(id)
    if(!show){el.hidden=true;return}
    const q=vec(p.x,y,p.z).project(eye)
    el.hidden=q.z>1||q.z<0||Math.abs(q.x)>.945||Math.abs(q.y)>.94
    el.style.left=(q.x+1)*50+'%';el.style.top=(1-q.y)*50+'%'
  }
  function camera(pos,height,look,y,angle){
    eye.position.set(pos.x,height,pos.z)
    eye.lookAt(look.x,y,look.z)
    eye.aspect=innerWidth/innerHeight;eye.fov=angle;eye.updateProjectionMatrix();eye.updateMatrixWorld()
  }
  function field(g,dt){
    const {kind,players,venue:v,ball,you,length,side}=g
    const hoop=kind==='basketball',small=v.style==='five',t=g.time,portrait=innerWidth/innerHeight<.87
    const a=v.a*D+(hoop?Math.PI:Math.PI/2),ground=hoop?.569:small?.438:.715
    const world=(x,z)=>location(v,a,x,z)
    const blend=g.freeze||g.flight?.type==='shot'?.67:.45
    const targetX=(1-blend)*you.x+blend*ball.x,targetZ=(1-blend)*you.z+blend*ball.z
    const ease=1-Math.exp(-5.55*dt)
    if(smoothX==null){smoothX=targetX;smoothZ=targetZ}
    smoothX+=ease*(targetX-smoothX);smoothZ+=ease*(targetZ-smoothZ)
    const dist=Math.hypot(you.x-ball.x,you.z-ball.z)
    const scale=hoop?1:small?1.41:1.93
    const zoom=(portrait?1.47:1)*scale+(portrait?.042:.022)*dist
    const up=zoom*(portrait?7.67:8.13),back=zoom*8.73
    const z=clamp(smoothZ+2.25*scale,-length+1.82*scale,length-.672)
    const x=smoothX*clamp(.93-Math.abs(smoothZ/length)*.171,.54,.93)
    const camZ=Math.max(-length+.076,z-back)
    camera(world(x,camZ),ground+up,world(x,z),.55,portrait?67:57)
    for(const q of players){
      const pos=world(q.x,q.z),own=g.owner===q
      const velocity=Math.hypot(q.vx,q.vz)
      const jump=Math.sin(Math.min(1,q.leap/.55)*Math.PI)*.62
      const swing=q.kick?Math.sin(Math.min(1,q.kick/.45)*Math.PI):0
      const id=q.side===1?(q.keeper?2:0):(q.keeper?3:1)
      const player={...pos,h:ground,a:a+q.yaw,speed:velocity,phase:q.phase,sport:kind,jersey:[7,4,1,0,7,4][q.i],
        color:teams[id],hair:q===you?'headband':q.i===1?'bun':q.i===2?'bobHair':null,air:jump}
      if(q.keeper&&q.guard)player.lean=.53*Math.sign(q.dive)
      player.limb=(k,foot,toe,wrist,angle)=>{
        if(hoop){
          if(q.guard||swing)wrist.set(k*.28,1.59+.26*(swing||1),-.299)
          else if(own&&g.charging)wrist.set(k*.199,ball.y-.015,-.319)
          else if(own&&k>0)wrist.set(.411,Math.max(.732,ball.y+.12),-.34)
        }else if(q.keeper)wrist.set(k*(q.guard?.792:.51),q.guard?1.547:1.15,-.168)
        else if(k===1&&swing){foot.set(.119,.139+.321*swing,-.69*swing);toe=-.37*swing}
        return {foot,toe,wrist,angle}
      }
      person(player,clock)
      if(q===you)positionTag('playerTag',pos,ground+2.039+jump)
    }
    const pt=world(ball.x,ball.z)
    at(pt.x,pt.z,ball.y+ground,a)
    part(hoop?'basketball':'soccer',0,0,0,t*7,t*4.3)
    shadow(pt.x,pt.z,ground,a,.65,.65)
    positionTag('ballFocus',pt,ball.y+ground,!!g.flight||!hoop&&!g.freeze)
    const rec=side===1&&g.owner?g.receiver(g.owner,dx(),dz()):null
    positionTag('passTag',rec&&world(rec.x,rec.z),ground+2.15,!!rec)
    $('passTag').textContent=mobile()?'传球':'传球 K'
    formation(g,hoop)
    const score=String(Math.max(0,Math.ceil(g.limit-g.time))).padStart(2,'0')
    const html='<b class="our">蓝 '+g.score[0]+'</b><strong>'+score+' s</strong><b class="their">'+g.score[1]+' 红</b>'
    if($('tally').innerHTML!==html)$('tally').innerHTML=html
    const power=$('powerBar');power.hidden=!g.charging
    if(g.charging)power.querySelector('b').style.left=(g.power*100)+'%'
    if(lastText!==side){
      lastText=side
      $('teamPass').innerHTML=(side>0?'传球':'换人')+'<kbd>K</kbd>'
      $('teamShoot').innerHTML=(side>0?sports[kind][2]:'抢断')+'<kbd>空格</kbd>'
    }
    const ownTip=hoop?'往前攻 · 按住投篮，到绿色松手':'靠近球门 · 左右选角度，松手射门'
    const msg=g.until>g.time?g.tip:side>0?ownTip:'靠近红队持球人 · 点抢断'
    if($('coach').textContent!==msg)$('coach').textContent=msg
  }
  function formation(g,hoop){
    const c=ctx,w=c.canvas.width,h=c.canvas.height,pad=16
    c.clearRect(0,0,w,h)
    c.fillStyle='#0a2b32b5';c.beginPath();c.roundRect(0,0,w,h,34);c.fill()
    const mark=q=>[(q.x/g.width+1)*(w-2*pad)*.5+pad,(1-q.z/g.length)*(h-2*pad)*.5+pad]
    c.lineWidth=3;c.strokeStyle='#c5f3df91'
    c.strokeRect(pad,pad,w-2*pad,h-2*pad)
    c.beginPath();c.moveTo(pad,h*.5);c.lineTo(w-pad,h*.5);c.stroke()
    c.beginPath();c.arc(w*.5,h*.5,24,0,Math.PI*2);c.stroke()
    for(const k of [0,1]){
      c.strokeRect(w*.32,k?h-pad-38:pad,w*.36,38)
      if(!hoop)c.strokeRect(w*.42,k?h-pad:pad-9,w*.16,9)
    }
    for(const q of [...g.players,g.ball]){
      const [x,z]=mark(q)
      c.fillStyle=q===g.ball?'#ffdc58':q===g.you?'white':q.side<0?'#ff785a':'#52c9ff'
      c.strokeStyle=q===g.you?'#11c7ff':'#062028'
      c.lineWidth=q===g.you?5:2
      c.beginPath();c.arc(x,z,q===g.you?13:q===g.ball?6:9,0,Math.PI*2);c.fill();c.stroke()
    }
  }
  function track(g){
    const v=g.venue,runner=g.you,portrait=innerWidth/innerHeight<.78
    const a=v.a*D+Math.PI*.5,world=(x,z)=>location(v,a,z,x)
    function lane(r,s){
      const p=g.path(r,s)
      return {...world(p.x,p.z),a:a+p.yaw}
    }
    const r=runner.r
    const pos=lane(r,runner.s-(portrait?9.1:6.56))
    const look=lane(r,runner.s+3.18)
    camera(pos,portrait?4.61:3.57,look,1.45,portrait?69:58)
    for(const p of g.racers){
      const w=lane(p.r,p.s)
      const player={...w,h:.685,sport:'run',speed:p.speed,phase:p.s*2.19,hair:p===runner?'headband':p.i===2?'bun':null,color:teams[[1,0,2,4][p.i]],jersey:[4,7,0,1][p.i]}
      person(player,clock)
      if(p===runner)positionTag('playerTag',w,2.722)
    }
    const finish=g.path(r,100)
    for(let k=0;k<7;k++){
      const p=world(finish.x,-v.d*(.3691+k*.0182))
      at(p.x,p.z,.731,a,0,v.d*.0182/1.14);part('finishMark')
    }
    for(const shift of [0,.124]){
      const p=world(finish.x,-v.d*(.362+shift))
      at(p.x,p.z,.708,a+(shift?Math.PI:0));part('pennant')
    }
    $('ballFocus').hidden=$('passTag').hidden=$('powerBar').hidden=true
    $('tally').innerHTML='<b class="our">第 '+(g.rank||1)+' 名</b><strong>'+(runner.at||g.time).toFixed(2)+' s</strong><b class="their">'+Math.floor(Math.min(100,runner.s))+' m</b>'
    $('metres').querySelector('i').style.width=Math.min(100,runner.s)+'%'
    $('metres').querySelector('b').textContent='还剩 '+Math.max(0,Math.ceil(100-runner.s))+' 米'
    $('coach').textContent=finisher?'预备  ·  '+Math.ceil(finisher):runner.at?'冲线！':g.until>g.time?g.tip:mobile()?'交替点左右脚，保持节奏':'交替按 A / D，或连点空格'
    for(const b of $$('[data-foot]'))b.classList.toggle('next',g.last&&+b.dataset.foot!==g.last)
  }
  function tick(dt,night){
    const g=game
    if(state==='play'){
      clock+=dt
      if(finisher>0)finisher=Math.max(0,finisher-dt)
      else{
        const n=Math.max(1,Math.ceil(dt*90)),x=dx(),z=dz()
        for(let j=0;j<n;j++)g.step(dt/n,x,z)
        const v=g.kind==='run'?g.you.speed:Math.hypot(g.you.vx,g.you.vz)
        sound.motion(0,g.freeze||g.you.at||g.you.leap?0:v,dt,g.kind==='football',g.kind==='run'?1:.57)
      }
      if(g.result)panel('end')
    }
    cast.begin()
    if(g.kind==='run')track(g)
    else field(g,dt)
    cast.end()
    V.viewGround(clock,night)
    if(state==='play')draw()
  }
  return api
}
// Vehicle dynamics in model units. Turning remains controllable at parking speed.
const vehicles=[
  {name:'步行',speed:3.38,boost:6.25,back:2.1,power:13,brake:21,steer:2.36,coast:16},
  {name:'自行车',speed:6.24,boost:8.1,back:1.8,power:3.55,brake:9.45,steer:1.93,coast:2.31},
  {name:'电动车',speed:9.55,boost:12.22,back:1.92,power:5.45,brake:12.55,steer:1.83,coast:2.99},
  {name:'滑板',speed:5.36,boost:7.21,back:1.7,power:3.83,brake:7.35,steer:2.12,coast:1.76}
]
function drive(o,accel,turn,boost,brake,dt){
  const kind=vehicles[o.mode]
  const target=brake?0:accel*(accel<0?kind.back:boost?kind.boost:kind.speed)
  const stopped=target===0
  const rate=brake||target*o.speed<0?kind.brake:stopped?kind.coast:kind.power
  o.speed+=clamp(target-o.speed,-rate*dt,rate*dt)
  if(Math.abs(o.speed)<.005)o.speed=0
  const fast=Math.abs(o.speed)/kind.boost
  o.steer??=0
  o.crank??=0
  o.steer+=(turn-o.steer)*(1-Math.exp(-(o.mode?9:17)*dt))
  o.a+=o.steer*kind.steer*(o.mode?1-.31*fast:1)*dt
  const angle=o.mode?-o.steer*fast*(o.mode===3?.233:.287):0
  o.lean+=(angle-o.lean)*(1-Math.exp(-8*dt))
  o.rolling=accel>0&&!brake&&o.speed>0
  if(o.mode===1&&o.rolling)o.crank+=dt*Math.abs(o.speed)*1.72
  if(o.mode===3&&o.rolling)o.crank+=dt*(3.37+Math.abs(o.speed)*.71)
}
function ride(cast,o,t,first){
  const {part,at,vec}=cast
  const {x,z,h,a,mode,lean,air,crank=0,travel=0,steer=0}=o
  at(x,z,h+air,a,lean)
  o.pose=null;o.limb=null
  const handle=-steer*.36
  if(mode===1||mode===2){
    const bike=mode===1
    const wheel=bike?'wheel':'motorWheel',r=bike?.342:.247,front=bike?-.532:-.56
    part(bike?'cycle':'motor')
    part(wheel,0,r,bike?.54:.53,-travel/r)
    part(wheel,0,r,front,-travel/r,handle)
    part(bike?'fork':'motorFork',0,0,front,0,handle)
    if(bike){
      part('crank',0,.328,.015,crank)
      for(const k of [-1,1])part('pedal',k*.155,.328+.162*k*Math.cos(crank),.015+.162*k*Math.sin(crank))
    }
    o.pose=hip=>{
      hip.set(0,bike?1.029:.95,bike?.21:.22)
      return {tilt:bike?-.326:-.186,arms:0}
    }
    o.limb=k=>{
      const toe=bike?Math.sin(crank)*.105*k:0
      const foot=bike?vec(k*.159,.451+.162*k*Math.cos(crank),.068+.162*k*Math.sin(crank)):vec(k*.146,.467,-.157)
      const wrist=vec(k*.295*Math.cos(handle)+.162*Math.sin(handle),1.167,front+.159*Math.cos(handle)-k*.295*Math.sin(handle))
      return {foot,toe,wrist,angle:0}
    }
  }
  if(mode===3){
    part('board')
    const push=o.rolling?Math.max(0,Math.sin(crank)):0
    o.pose=hip=>{
      hip.set(.03,1.012-.111*push,.015)
      return {tilt:-.127-.116*push,arms:0}
    }
    o.limb=k=>{
      const rear=k===1
      const foot=rear?vec(.035+.17*push,.273-.137*push,.215+.247*push):vec(-.039,.273,-.226)
      const wrist=vec(.653*k,.137*k*steer+1.26-.21*push,.077*k)
      return {foot,toe:rear?.29*push:0,wrist,angle:rear?-.963*(1-push):-.32}
    }
  }
  cast.person(o,t,first)
}
// A closed time trial on the existing campus roads. Distances are measured along the centre line.
function cycleCourse(paths,anning){
  const anchors=anning?patrolRoutes.anning[2]:patrolRoutes.longquan[0]
  const road=paths.through(anchors,2.9),offset=anning?300:22
  const sample=(s,side=0,smooth=2.9)=>road.sample(offset+s,side,smooth)
  return {sample,len:280,title:anning?'灵溪广场线':'凌云楼线',from:anning?'钟楼':'新阳广场',to:anning?'安宁1号门':'图书馆'}
}

function cycleTrial(road){
  const riders=[0,-1.38,1.38].map((lane,i)=>({lane,s:0,speed:0,at:0,mode:1,sport:'cycle',jersey:[7,4,1][i],
    lean:0,steer:0,phase:0,air:0,travel:0,crank:i*2}))
  const you=riders[0],g={riders,you,elapsed:-2.5,last:0,chain:0,best:0,taps:0,lastTap:-1,boost:0,rank:1,result:'',cue:''}
  function pedal(foot){
    if(g.elapsed<0||g.result||you.at)return
    const gap=g.elapsed-g.lastTap
    if(gap<.145)return
    if(!foot)foot=g.last===-1?1:-1
    const clean=(!g.taps||foot!==g.last&&gap>=.225&&gap<=.49)
    g.chain=clean?g.chain+1:1
    g.cue=!g.taps?'换另一侧':foot===g.last?'左右交替':gap<.225?'放慢一点':gap>.49?'跟上节奏':'稳住节奏'
    g.taps++;g.last=foot;g.lastTap=g.elapsed
    if(g.chain%6===0){g.boost=1.42;g.cue='冲刺加速！'}
    g.best=Math.max(g.best,g.chain)
  }
  function tick(dt){
    if(g.result)return
    g.elapsed+=dt
    if(g.elapsed<=0)return
    dt=Math.min(g.elapsed,dt)
    g.boost=Math.max(0,g.boost-dt)
    if(g.elapsed-g.lastTap>.56){g.last=0;g.chain=0;g.cue='左右交替踩'}
    for(const [n,r] of riders.entries()){
      const t=g.elapsed
      const front=road.sample(r.s+4),back=road.sample(r.s-1.5)
      const bend=Math.atan2(Math.sin(front.a-back.a),Math.cos(front.a-back.a))
      const want=n?(n===1?9.7:r.s<175?10.32:9.24)+Math.sin(t*.93+n*2.9)*.61+(r.s>240?.49:0):
        !g.chain?0:Math.min(9.12,5.2+.84*g.chain)+(g.boost>0?1.96:0)
      const desired=r.at?0:want*Math.max(.57,1-Math.abs(bend)*.26)
      r.speed+=clamp(desired-r.speed,-dt*(r.at?9:4.8),dt*5.05)
      const march=dt*r.speed
      r.s+=march;r.travel+=march;r.crank+=march*1.4
      r.steer=clamp(bend*.59,-1,1)
      r.lean+=(-clamp(bend*r.speed*.063,-.42,.42)-r.lean)*(1-Math.exp(-10*dt))
      if(!r.at&&r.s>=road.len)r.at=t-(r.s-road.len)/Math.max(.01,r.speed)
    }
    g.rank=1+riders.slice(1).filter(r=>r.at?(!you.at||r.at<you.at):!you.at&&r.s>you.s).length
    if(you.at&&g.elapsed-you.at>.83)g.result=['率先冲线！','第二名冲线','顺利完赛'][g.rank-1]
    else if(!you.at&&g.elapsed>=65)g.result='时间到'
  }
  return Object.assign(g,{pedal,tick})
}

// Start/finish gates, edge pennants and real wheel/crank motion use the same projection as the campus.
function cycleScenery(road,F){
  const root=new T.Group()
  root.name='骑行挑战 · 赛道'
  const cube=new T.BoxGeometry(),mats={}
  for(const [label,color] of Object.entries({ivory:0xfffcdf,navy:0x123f4c,amber:0xffc544,teal:0x129486,red:0xee6437})){
    mats[label]=new T.MeshBasicMaterial({color})
  }
  function block(frame,material,x,y,z,w,h,d){
    const b=new T.Mesh(cube,material)
    b.position.set(x,y,z);b.scale.set(w,h,d);frame.add(b)
  }
  function place(s,side=0){
    const p=road.sample(s,side),frame=new T.Group()
    frame.position.set(p.x,F.level(p.x,p.z)+.035,p.z)
    frame.rotation.y=-p.a;root.add(frame)
    return frame
  }
  function gate(s,title){
    const frame=place(s)
    for(const k of [-1,1]){
      block(frame,mats.navy,k*2.45,1.8,0,.14,3.6,.16)
      block(frame,mats.teal,k*2.45,.54,0,.31,1.16,.42)
      block(frame,mats.amber,k*2.45,1.1,0,.33,.15,.44)
    }
    const can=document.createElement('canvas');can.width=1024;can.height=152
    const ctx=can.getContext('2d')
    ctx.fillStyle='#0c4051';ctx.fillRect(0,0,1024,152)
    for(let j=0;j<4;j++)for(let i=0;i<27;i++)if(i<5||i>21){
      ctx.fillStyle=(i+j)%2?'#ffd155':'#fdf9dd'
      ctx.fillRect(i*38,j*38,38,38)
    }
    ctx.fillStyle='#fffcdf';ctx.textAlign='center';ctx.textBaseline='middle'
    ctx.font='bold 81px "Microsoft YaHei",sans-serif'
    ctx.fillText(title,512,78)
    const tex=new T.CanvasTexture(can);tex.colorSpace=T.SRGBColorSpace
    block(frame,new T.MeshBasicMaterial({map:tex}),0,3.47,0,5.45,.81,.22)
    block(frame,mats.amber,0,3.93,0,5.5,.1,.26)
    for(let i=0;i<12;i++)for(let j=0;j<2;j++)
      block(frame,(i+j)%2?mats.ivory:mats.navy,(i-5.5)*.386,.022,(j-.5)*.385,.388,.018,.388)
  }
  gate(0,'云财骑行 · 起点');gate(road.len,'冲 线  FINISH')
  for(let d=14;d<road.len;d+=14)for(const k of [-1,1]){
    const frame=place(d,2.24*k)
    block(frame,mats.navy,0,.52,0,.048,1.11,.055)
    block(frame,d%28===0?mats.amber:mats.teal,.18*k,.895,0,.36,.39,.045)
    block(frame,mats.ivory,.075*k,.89,.024,.035,.35,.008)
  }
  V.live.add(root)
  return root
}

function campusCycling(F,paths,cast,resetInput){
  const box=$('cycleTrial'),hud=$('play'),eye=V.eye
  const keyName='ynufe-ride-280-v1-'+(AN?'anning':'longquan')
  let bestTime=0,road,scene,g,state='',clock=0
  try{
    const value=Number(localStorage.getItem(keyName))
    if(Number.isFinite(value)&&value>0&&value<66)bestTime=value
  }catch{}
  const palette=[0x177ce5,0xf14b2a,0x11ab79].map(c=>new T.Color(c))
  const sideKeys=[...box.querySelectorAll('[data-pedal]')]
  $('rideStatus').textContent=(AN?'灵溪广场线':'凌云楼线')+' · 280 米'
  function open(){
    $('activityClose').click()
    road??=cycleCourse(paths,AN)
    scene??=cycleScenery(road,F)
    g=cycleTrial(road)
    scene.visible=true;box.hidden=false;hud.classList.add('cycling')
    panel('ready')
  }
  function panel(mode){
    resetInput();state=mode
    const play=mode==='play',ended=mode==='end',r=g.you
    $('cycleDesk').hidden=play;$('cycleDash').hidden=!play
    if(!play){
      $('raceCourse').textContent=M.school+' · '+road.title
      $('rideTitle').textContent=ended?g.result:mode==='pause'?'骑行暂停':'死命登'
      $('rideRules').textContent=ended?(r.at?r.at.toFixed(2)+' 秒  ·  第 '+g.rank+' 名':'已骑 '+Math.floor(r.s)+' 米')+'  ·  最长连击 '+g.best:
        road.from+'附近出发，骑向'+road.to+'。你是蓝衣骑手，赛道自动转弯。'
      $('rideBest').textContent=bestTime?'本机最佳 '+bestTime.toFixed(2)+' 秒':'全长 280 米 · 三人竞速'
      $('rideTips').hidden=ended
      $('rideStart').textContent=mode==='pause'?'继续比赛':ended?'再骑一次':'准备出发'
      $('rideStart').focus({preventScroll:true})
    }else document.activeElement?.blur()
    draw()
  }
  function play(){
    if(!g||state==='play')return
    if(state==='end')g=cycleTrial(road)
    panel('play')
  }
  function pause(){
    if(state==='play')panel('pause')
  }
  function leave(){
    if(!g)return
    resetInput();g=null;state='';scene.visible=false
    hud.classList.remove('cycling');box.hidden=true;draw()
  }
  $('rideTrip').onclick=open
  $('rideStart').onclick=play
  $('rideStop').onclick=pause
  $('rideExit').onclick=leave
  function press(side){
    if(state!=='play')return
    g.pedal(side)
  }
  for(const b of sideKeys){
    b.onpointerdown=e=>{e.preventDefault();press(+b.dataset.pedal)}
    b.onclick=e=>{if(!e.detail)press(+b.dataset.pedal)}
  }
  function key(e){
    const c=e.code
    if(!['Escape','KeyP','Enter','Space','KeyA','KeyD','ArrowLeft','ArrowRight'].includes(c))return
    e.preventDefault()
    if(e.repeat)return
    if(c==='Escape'){if(state==='play')pause();else leave();return}
    if(c==='KeyP'){if(state==='pause')play();else pause();return}
    if(c==='Enter'||c==='Space'&&state==='ready'){play();return}
    if(c==='Space')press(0)
    if(c==='KeyA'||c==='ArrowLeft')press(-1)
    if(c==='KeyD'||c==='ArrowRight')press(1)
  }
  const fans=[4,6,78,83,176,185,276,278]
  function tick(dt,night){
    if(state==='play'){
      g.tick(dt);clock+=dt
      sound.motion(1,g.you.speed,dt)
      if(g.result){
        if(g.you.at)sound.cue('point',.77)
        if(g.you.at&&(!bestTime||g.you.at<bestTime)){
          bestTime=g.you.at
          try{localStorage.setItem(keyName,String(bestTime))}catch{}
        }
        panel('end')
      }
    }
    const {you,rank,elapsed,chain,last,boost}=g,progress=you.s/road.len
    const t=Math.max(0,elapsed)
    $('rideClock').textContent=(you.at||t).toFixed(1)+' s'
    $('rideRank').textContent='第 '+rank+' 名'
    $('rideSpeed').textContent=Math.round(you.speed*3.6)+' km/h'
    $('rideMeter').style.width=Math.min(100,progress*100)+'%'
    for(let n=1;n<=2;n++)$('rival'+n).style.left=Math.min(100,g.riders[n].s/road.len*100)+'%'
    $('rideLeft').textContent='还剩 '+Math.max(0,Math.ceil(road.len-you.s))+' 米'
    $('rideStroke').textContent=elapsed<0?Math.ceil(-elapsed):you.at?'冲线！':
      boost>0?'冲刺加速 · '+chain+' 连击':chain>1?'节奏连击 × '+chain:g.cue||'出发！'
    box.classList.toggle('boosting',boost>0)
    for(const b of sideKeys)b.classList.toggle('suggested',elapsed>=0&&+b.dataset.pedal===(last===-1?1:-1))
    cast.begin()
    for(const [i,r] of g.riders.entries()){
      if(Math.abs(r.s-you.s)>82)continue
      const p=road.sample(r.s,r.lane)
      Object.assign(r,p,{color:palette[i],h:F.level(p.x,p.z)})
      ride(cast,r,clock,false)
    }
    for(const [i,s] of fans.entries()){
      if(Math.abs(s-you.s)>40)continue
      const k=i%2?1:-1,f=road.sample(s,k*2.32)
      cast.person({...f,h:F.level(f.x,f.z),a:f.a-k*Math.PI/2,color:palette[i%3],wave:.85,hair:i%2?'bun':'bobHair'},clock)
    }
    cast.end()
    const shot=road.sample(you.s-(innerHeight>innerWidth?6.03:5.38)-.055*you.speed,0,4)
    const aim=road.sample(you.s+3.75,0,4)
    eye.position.set(shot.x,Math.max(you.h,F.level(shot.x,shot.z))+2.56,shot.z)
    eye.lookAt(aim.x,you.h+1.04,aim.z)
    eye.fov=(innerHeight>innerWidth?68:55)+you.speed*.48
    eye.aspect=innerWidth/innerHeight;eye.updateProjectionMatrix();eye.updateMatrixWorld()
    V.viewGround(clock,night)
    if(state==='play')draw()
  }
  return {tick,key,pause,get active(){return !!g},get current(){return g},get state(){return state}}
}
// Outdoor pedestrian view on the original Blender scene.
// Signed setback, offset, framing width and height for real walkable street views.
const gateViews={'南院1号门':[36,9.7,56,6.2],'南院2号门':[-34,-3.6,45,5.47],'北院1号门':[-34,0,37,7.71],'安宁1号门':[52,0,54,7.49]}
function campusGame(){
  const cvs=V.canvas,eye=V.eye,hud=$('play'),keys=new Set()
  const P={x:0,z:0,h:0,a:0,speed:0,phase:0,mode:0,lean:0,air:0,travel:0,steer:0,crank:0}
  const stick={x:0,y:0},cameraDrag={}
  const control={active:false,enter,leave,depart,tick,resetInput,P}
  let F,cast,paths,traffic,fun,hunt,talk,sports,groves,matches,cycling,faculty,currentAction,paused=false,last=0,time=0,first=false,orbit=0,pitch=0,camDist=5,startPoint,locationNow
  let gateView=null,routeTilt=0,shoulder=0,cats,rooms,fair,paperRace,lights,kites,boats,shuttle,busAngle=0
  let lastMap=0,messageUntil=-1,firstEnter=true,previousZone,night=0
  const square=(x,y)=>x*x+y*y
  const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z)
  const axis=(a,b)=>(keys.has(a)||keys.has(b))?1:0
  const smooth=(a,b,k,dt)=>a+(b-a)*(1-Math.exp(-k*dt))
  const localLabels=Array.from({length:4},()=>{
    const b=document.createElement('div');b.className='townLabel';b.hidden=true
    $('townLabels').append(b);return b
  })
  const badges=new Map(),worldPos=new T.Vector3(),anchors=[]
  function badge(id,wx,wz,h,text,style){
    worldPos.set(wx,h,wz).project(eye)
    if(worldPos.z>1||worldPos.z<0||Math.abs(worldPos.x)>.93||Math.abs(worldPos.y)>.86)return
    let b=badges.get(id)
    if(!b){
      b=document.createElement('span')
      b.className='badge3d '+style
      $('worldBadges').append(b);badges.set(id,b)
    }
    if(b.textContent!==text)b.textContent=text
    const w=Math.max(40,13*text.length*.5+18)
    const x=clamp((1+worldPos.x)*innerWidth*.5,w+4,innerWidth-w-4)
    let y=(1-worldPos.y)*innerHeight*.5
    for(let n=0;n<3&&anchors.some(q=>Math.abs(q.x-x)<w+q.w&&Math.abs(y-q.y)<36);n++)y-=38
    if(y<55||mobile()&&(x<130&&y<225||x>innerWidth-124&&y<202))return
    anchors.push({x,y,w})
    b.style.transform='translate('+Math.round(x)+'px,'+Math.round(y)+'px) translate(-50%,-100%)'
    b.hidden=false
  }
  function actionPrompt(action){
    currentAction=action
    const el=$('doAction')
    el.hidden=!action
    if(action&&el.lastElementChild.textContent!==action[0])el.lastElementChild.textContent=action[0]
  }
  function interact(){
    if(paused||!currentAction)return
    const act=currentAction
    actionPrompt(null);resetInput();act[1]()
  }
  $('doAction').onclick=interact
  function say(s,sec=3){
    const el=$('gameMessage')
    el.textContent=s;el.hidden=false;messageUntil=time+sec
  }
  function resetInput(){
    sound.stop()
    keys.clear();stick.x=0;stick.y=0
    delete stick.id;delete cameraDrag.id
    $('stick').firstElementChild.style.transform=''
    $('dash').classList.remove('down');$('brake').classList.remove('down')
    $('world').classList.remove('drag')
  }
  function siteOf(p,focus){
    const main=AN?(zone==='生活区'?'木莲餐厅':zone==='运动区'?'田径场':'灵溪广场'):zone==='北院'?'博雅广场':zone==='春园'?'春园':'新阳广场'
    const dest=p||byName(main)
    if(focus==='departure'){
      const [x,z]=M.nodes[dest.node]
      return [...(paths.wide(x,z,1.2,10)||[x,z]),dest.x,dest.y]
    }
    if(dest.style==='alley')focus=M.market.stalls.find(q=>q.area===dest.name)
    if(focus?.aim)return [...focus.meet,...focus.aim]
    if(dest.style==='market')return M.market.start
    if(focus==='faculty')return faculty.find(q=>q.place===dest).meet
    if(focus==='gate'){
      const [d,u]=gateViews[dest.name],a=dest.a*D
      const target=dest.name==='南院2号门'?-2.3:0
      return [dest.x+u*Math.cos(a)-d*Math.sin(a),dest.y+d*Math.cos(a)+u*Math.sin(a),dest.x+target*Math.cos(a),dest.y+target*Math.sin(a)]
    }
    const view=groves?.view(dest)||sports?.view(dest,focus,time)
    if(view)return view
    const shelf=hunt?.sites.find(s=>s.p===dest)
    if(shelf)return hunt.approach(shelf)
    const look=(AN?{
     '灵溪广场':[775,690,775,550],'图书馆':[775,674,775,550],'安宁1号门':[775,798,775,550],
     '钟楼':[673,558,689,524],'田径场':[1372,929,1380,812],'木莲餐厅':[1193,806,1181,765]
    }:{
     '新阳广场':[920,1021,886,913],'凌云楼':[906,981,886,913],
     '博源广场':[746,960,772,899],'图书馆':[752,955,772,899],
     '南院1号门':[954,1079,932,1064],'春园':[540,588,508,500],
     '博雅广场':[1319,403,1393,407],'卓远楼':[1326,410,1393,407],
     '体育馆':[577,1063,554,1005],'南院田径场':[1074,868,1155,839]
    })[dest.name]
    if(look)return look
    const [x,z]=M.nodes[dest.node]
    const dx=dest.x-x,dz=dest.y-z,d=Math.hypot(dx,dz)||1
    for(let offset=13;offset>=1;offset-=1.75){
      const u=x-dx*offset/d,v=z-dz*offset/d
      if(F.valid(u,v,.94)&&clearLine(u,v,x,z,.26))return [u,v,dest.x,dest.y]
    }
    return [x,z,dest.x,dest.y]
  }
  function clearLine(x,z,u,v,r=0){
    const n=Math.ceil(Math.hypot(u-x,v-z)/.21)||1
    for(let i=1;i<=n;i++){
      const a=x+(u-x)*i/n,b=z+(v-z)*i/n
      if(r?!F.valid(a,b,r):F.solid(a,b))return false
    }
    return true
  }
  function warp(x,z,tx,tz){
    cats?.stop()
    let [u,v]=F.nearby(x,z,.9)||F.nearby(x,z,.44,62)
    if(traffic?.blocks(u,v,.59)){
      outer:for(const r of [1.7,2.55,3.7]){
        for(let j=0;j<12;j++){
          const a=u+Math.sin(j*Math.PI/6)*r,b=v+Math.cos(j*Math.PI/6)*r
          if(F.valid(a,b,.92)&&!traffic.blocks(a,b,.59)&&clearLine(u,v,a,b,.24)){
            u=a;v=b;break outer
          }
        }
      }
    }
    const a=Math.hypot(tx-u,tz-v)<2?0:Math.atan2(tx-u,v-tz)
    Object.assign(P,{x:u,z:v,a,h:F.level(u,v),phase:0,speed:0,lean:0,air:0,steer:0})
    traffic?.stopFor(P,time);fun?.close();talk?.clearRoute();talk?.resetFocus()
    actionPrompt(null)
    messageUntil=-1;$('gameMessage').hidden=true
    gateView=null;pitch=0;orbit=0;routeTilt=0;shoulder=0;camDist=5.1;lastMap=-10;labelCache.clear();resetInput()
  }
  function enter(point,focus){
    if(control.active)return
    if(tour)endTour(false)
    closePanel()
    previousZone=zone
    control.active=true;paused=false;last=0
    hud.hidden=false;document.body.classList.add('inPlay')
    document.activeElement?.blur()
    F=V.setPlay(true)
    if(!cast){
      cast=characters(V);paths=streets(F,M);traffic=campusTraffic(F,paths,cast,say)
      sports=campusSports(P,F,cast,traffic)
      fun=encounters(F,cast,P,paths,traffic,say,resetInput)
      hunt=streetChase(F,cast,P,paths,traffic,fun,resetInput,say,(...dest)=>{
        mount(0,true);warp(...dest);last=0
      })
      const away=clearOfCars(traffic)
      faculty=placeTeachers(F,paths,traffic,away)
      meetLocals(traffic)
      const market=campusMarket(F,paths,traffic,spot=>{
        talk.close();showActivities(false);mount(0,true);startPoint=spot;warp(...spot)
      })
      groves=campusGroves(F,paths,traffic,away,cast,P,say)
      matches=campusMatches(P,F,cast,traffic,fun,keys,stick,resetInput,(p,kind)=>{
        mount(0,true);startPoint=siteOf(p,kind);warp(...startPoint);last=0
      })
      cycling=campusCycling(F,paths,cast,resetInput)
      talk=campusTalk(P,F,paths,cast,traffic,hunt,fun,resetInput,say,(place,focus)=>{
        startPoint=siteOf(place,focus);warp(...startPoint);last=0
      })
      cats=campusCats(P,F,cast,traffic,resetInput,spot=>{
        showActivities(false);mount(0,true);first=false;startPoint=spot;warp(...spot)
      },()=>{showActivities(false);mount(0,true);first=false},say)
      rooms=campusInteriors(P,F,keys,stick,resetInput,(p,spot)=>{
        showActivities(false)
        mount(0,true);startPoint=spot;warp(...spot)
        gateView=null;last=0
        control.zone=p.zone
      },()=>{last=0;draw()})
      const activitySpot=spot=>{
        showActivities(false);mount(0,true);startPoint=spot;warp(...spot)
        first=false;$('pView').setAttribute('aria-pressed','false')
      }
      fair=campusFair(P,resetInput,activitySpot,()=>mount(1))
      paperRace=paperContest(()=>showActivities(false),resetInput)
      kites=kiteFestival(F,cast,activitySpot,resetInput)
      boats=modelRegatta(F,cast,activitySpot,resetInput)
      shuttle=campusShuttle(F,paths,traffic,cast,P,activitySpot,say)
      lights=nightFestival(P,cast,resetInput,spot=>{
        activitySpot(spot)
        if(view.night<.5)$('pLight').click()
        night=1
      })
      Object.assign(control,{traffic,F,paths,fun,hunt,talk,sports,groves,matches,cycling,faculty,market,cats,rooms,fair,paperRace,lights,kites,boats,shuttle})
      nearbyPlaces(P,rooms,shuttle,open=>{
        if(!open){showActivities(false);return}
        if(!$('hereTitle').textContent||!locationNow)radar()
        paused=true;resetInput();P.speed=0
      },(place,goal)=>{
        mount(0,true);cats.stop();first=false;gateView=null;pitch=orbit=0
        $('pView').setAttribute('aria-pressed','false')
        talk.nav.start(place,goal,true,true)
      })
      setupActivities()
    }
    night=view.night
    $('pLight').innerHTML=ico(night>.5?'sun':'moon')
    if(point||firstEnter||control.zone!==zone){
      startPoint=siteOf(point,focus)
      warp(...startPoint)
    }
    if(focus==='gate'){
      mount(0,true)
      const [,,width,height]=gateViews[point.name]
      const d=Math.hypot(P.x-point.x,P.z-point.y)
      gateView={x:P.x,z:P.z,ratio:width/(2*d)}
      pitch=Math.atan2(height-P.h-1.586,d)-.027
    }
    firstEnter=false;control.zone=zone
    resetInput();P.speed=0
    if(focus==='faculty')talk.begin(faculty.find(q=>q.place===point))
    draw()
  }
  function depart(from,to,mode){
    enter(from,'departure')
    first=false;$('pView').setAttribute('aria-pressed','false')
    mount(mode,true)
    const goal=to.style==='market'?M.market.start.slice(0,2):M.nodes[to.node]
    talk.nav.start(to,goal,true)
    draw()
  }
  function leave(around=false){
    if(!control.active)return
    if(rooms.active)rooms.exit()
    if(lights.active)lights.exit()
    if(fair.active)fair.exit()
    if(paperRace.active)paperRace.exit()
    if(kites.active)kites.exit()
    if(boats.active)boats.exit()
    cats.stop()
    if(traffic.riding)traffic.stopFor(P,time)
    resetInput();control.active=false;paused=false;$('playGuide').hidden=true
    sound.duck(false)
    document.body.classList.remove('inPlay')
    hud.hidden=true
    V.setPlay(false)
    if(around){
      const word=locationNow?.zone||previousZone
      activeZone(word);control.zone=word
      modeFlat(false)
      Object.assign(view,{x:P.x,y:P.z,z:2,a:-P.a,e:58*D,span:mobile()?264:189})
    }
    draw()
  }
  function showActivities(open){
    if(open)cats.stop()
    paused=open;$('activities').hidden=!open
    resetInput();P.speed=0;last=0
    if(open){
      control.market.book(false)
      matches.nearest()
      $('activities').querySelector('article').scrollTop=0
      $('facultyList').scrollTop=0
      $('facultyFilter').value=''
      $('facultyFilter').oninput()
      $('activityClose').focus({preventScroll:true})
      $('quizCount').textContent='答对 '+faculty.filter(q=>q.passed).length+' / '+faculty.length
      ;[...$('facultyList').children].forEach((b,i)=>b.classList.toggle('passed',!!faculty[i].passed))
    }
    draw()
  }
  function setupActivities(){
    $('activityCampus').textContent=M.school
    $('life').onclick=()=>showActivities(true)
    $('puzzleTrip').onclick=()=>photoPuzzle()
    $('activityClose').onclick=()=>showActivities(false)
    $('activities').onclick=e=>{if(e.target===$('activities'))showActivities(false)}
    $('facultyFilter').oninput=()=>{
      const key=searchKey($('facultyFilter').value)
      let count=0
      for(const b of $('facultyList').children){
        b.hidden=!searchKey(b.textContent).includes(key)
        if(!b.hidden)count++
      }
      $('noTeachers').hidden=!!count
      $('facultyList').scrollTop=0
    }
    for(const q of faculty){
      const b=document.createElement('button')
      b.innerHTML='<b>'+q.subject+'</b><span>'+q.title+' · '+q.place.name+'</span>'
      b.onclick=()=>{
        showActivities(false)
        mount(0,true);startPoint=q.meet;warp(...startPoint);talk.begin(q)
      }
      $('facultyList').append(b)
    }
  }
  function guide(open){
    paused=open;$('playGuide').hidden=!open
    resetInput()
    last=0;P.speed=0
    draw()
  }
  function mount(n,initial=false){
    if(!initial&&(P.mode===n||traffic?.riding))return
    const target=vehicles[n]
    if(n&&!initial){
      const safe=F.nearby(P.x,P.z,n===3?.51:.92,2.4)
      if(!safe||!clearLine(P.x,P.z,...safe,.211)||traffic.blocks(...safe,.54)){say('这里有点窄，往路中间走两步再上车');return}
      P.x=safe[0];P.z=safe[1];P.h=F.level(P.x,P.z)
    }
    sound.stop()
    P.mode=n;P.speed=P.phase=P.steer=P.lean=P.crank=0
    $('modeName').textContent=target.name
    $$('[data-mode]').forEach((b,i)=>{b.classList.toggle('chosen',i===n);b.setAttribute('aria-pressed',String(i===n))})
    $('brake').hidden=n===0
    $('moveTips').innerHTML='<kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> 移动<i></i><kbd>Shift</kbd> 加速'+(n?'<i></i><kbd>空格</kbd> 刹车':'')+'<i></i>拖动转向<i></i><kbd>C</kbd> 视角'
    if(!initial)say(['已下车，可以步行了','骑上自行车','电动车已启动','踏上滑板'][n],1.6)
  }
  $('modes').innerHTML=vehicles.map(({name},i)=>'<button data-mode="'+i+'" title="'+(i+1)+' · '+name+'">'+ico(['walk','cycle','motor','board'][i])+name+'<kbd>'+(i+1)+'</kbd></button>').join('')
  for(const b of $$('[data-mode]'))b.onclick=()=>mount(+b.dataset.mode)
  mount(0,true)
  function changeView(){
    first=gateView?false:!first;gateView=null;pitch=0;camDist=4.83
    $('pView').setAttribute('aria-pressed',String(first))
    say(first?'第一人称':'第三人称',1.4)
  }
  $('closeShot').onclick=()=>{fun.close();last=0;draw()}
  // iOS and Android can shrink just the visual viewport while typing.
  const vv=window.visualViewport
  function onKeyboard(){
    if(!vv)return
    const compact=vv.height<innerHeight-95||innerHeight<470
    for(const [box,field] of [['activities','facultyFilter'],['conversation','chatInput']]){
      const active=compact&&document.activeElement===$(field)
      $(box).classList.toggle('keyboard',active)
      if(active){
        $(box).style.setProperty('--keyboard-top',vv.offsetTop+'px')
        $(box).style.setProperty('--keyboard-height',vv.height+'px')
      }
    }
  }
  vv?.addEventListener('resize',onKeyboard)
  vv?.addEventListener('scroll',onKeyboard)
  for(const field of [$('facultyFilter'),$('chatInput')]){
    field.addEventListener('focus',onKeyboard)
    field.addEventListener('blur',onKeyboard)
  }
  $('nextMoment').onclick=()=>{showActivities(false);fun.create(true)}
  $('pBack').onclick=()=>leave()
  $('radarBtn').onclick=()=>leave(true)
  $('pView').onclick=changeView
  $('pLight').onclick=()=>{
    view.night=view.night>.5?0:1
    document.body.classList.toggle('dark',!!view.night)
    $('night').innerHTML=$('pLight').innerHTML=ico(view.night?'sun':'moon')
    $('night').title=view.night?'切换日景':'切换夜景';$('night').setAttribute('aria-label',$('night').title)
  }
  $('pHelp').onclick=()=>guide(true)
  $('keepGoing').onclick=()=>guide(false)
  $('respawn').onclick=()=>{warp(...startPoint);guide(false)}
  document.addEventListener('keydown',e=>{
    if(!control.active||e.metaKey||e.ctrlKey||e.altKey)return
    if($('roomGuide').open||$('soundPanel').open||$('lampDesk').open||$('skyLetter').open||$('postcard').open||$('busTicket').open||$('nearPlaces').open)return
    if(lights?.active){lights.key(e);return}
    if(fair?.active){if(e.code==='Escape')fair.exit();return}
    if(paperRace?.active){paperRace.key(e);return}
    if(kites?.active){kites.key(e);return}
    if(boats?.active){boats.key(e);return}
    if(rooms?.active){rooms.key(e);return}
    if(cats?.camera.active){cats.camera.key(e);return}
    if(cycling?.active){cycling.key(e);return}
    if(matches?.active){matches.key(e);return}
    if(!$('activities').hidden){
      if(e.code==='Escape'||e.code==='KeyG'&&!e.repeat&&e.target!==$('facultyFilter')){e.preventDefault();showActivities(false)}
      return
    }
    if(talk?.active){talk.key(e);return}
    if(hunt?.engaged){hunt.key(e);return}
    if(fun?.frozen){if(e.code==='Escape')$('closeShot').click();return}
    if(e.code==='Escape'){e.preventDefault();if(paused)guide(false);else leave();return}
    if(paused)return
    if(e.code==='KeyT'){e.preventDefault();if(!e.repeat)talk.begin();return}
    if(e.code==='KeyE'){e.preventDefault();if(!e.repeat)interact();return}
    if(e.code==='KeyG'&&!e.repeat&&!traffic.riding){e.preventDefault();showActivities(true);return}
    if(e.code==='KeyN'&&!e.repeat&&!traffic.riding){e.preventDefault();$('nearTap').click();return}
    if(e.code==='KeyH'){guide(true);return}
    if(/^(Digit|Numpad)[1-4]$/.test(e.code)){if(!e.repeat)mount(+e.code.at(-1)-1);return}
    if(e.code==='KeyC'&&!e.repeat){changeView();return}
    if(e.code==='KeyR'&&!e.repeat){warp(...startPoint);say('已回到起点');return}
    if(['KeyA','KeyD','KeyW','KeyS','ShiftLeft','ShiftRight','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space'].includes(e.code)){
      e.preventDefault();keys.add(e.code)
    }
  })
  document.addEventListener('keyup',e=>{matches?.up(e);kites?.up(e);boats?.up(e);keys.delete(e.code)})
  function suspendGames(){matches?.blur();cycling?.pause();kites?.suspend();boats?.suspend();rooms?.pauseRacket()}
  window.addEventListener('blur',()=>{if(control.active){suspendGames();resetInput();P.speed=0}})
  document.addEventListener('visibilitychange',()=>{if(control.active){if(document.hidden)suspendGames();resetInput();last=0}})
  cvs.addEventListener('pointerdown',e=>{
    if(lights?.active||rooms?.active&&rooms.busy)return
    if(!control.active||paused||matches?.active||cycling?.active||hunt?.engaged||talk?.active||fun?.frozen||fair?.active||cameraDrag.id!=null)return
    cvs.setPointerCapture(e.pointerId)
    Object.assign(cameraDrag,{id:e.pointerId,x:e.clientX,y:e.clientY,travel:0,rotate:e.button===2||e.altKey})
    $('world').classList.add('drag')
  })
  cvs.addEventListener('pointermove',e=>{
    if(e.pointerId!==cameraDrag.id||!control.active||paused)return
    cameraDrag.travel+=Math.hypot(e.clientX-cameraDrag.x,e.clientY-cameraDrag.y)
    const gain=e.pointerType==='mouse'?.00465:.0062
    if(rooms?.active)rooms.look((e.clientX-cameraDrag.x)*gain,(e.clientY-cameraDrag.y)*gain)
    else if(traffic.riding||cameraDrag.rotate)orbit+=(e.clientX-cameraDrag.x)*gain
    else P.a+=(e.clientX-cameraDrag.x)*gain
    if(!rooms?.active)pitch=clamp(pitch-(e.clientY-cameraDrag.y)*gain,-.66,.72)
    cameraDrag.x=e.clientX;cameraDrag.y=e.clientY
  })
  for(const type of ['pointerup','pointercancel','lostpointercapture'])cvs.addEventListener(type,e=>{
    if(e.pointerId===cameraDrag.id){
      if(!rooms?.active&&type==='pointerup'&&cameraDrag.travel<6&&!cameraDrag.rotate)talk.tap(e.clientX,e.clientY)
      delete cameraDrag.id;$('world').classList.remove('drag')}
  })
  const pad=$('stick')
  function steer(e){
    if(e.pointerId!==stick.id)return
    const bb=pad.getBoundingClientRect()
    const dx=e.clientX-bb.left-bb.width/2,dy=e.clientY-bb.top-bb.height/2
    const n=Math.max(36,Math.hypot(dx,dy))
    stick.x=dx/n;stick.y=-dy/n
    pad.firstElementChild.style.transform='translate('+stick.x*33+'px,'+(-stick.y*33)+'px)'
  }
  pad.onpointerdown=e=>{
    if(talk?.route)talk.route.auto=false
    stick.id=e.pointerId;pad.setPointerCapture(e.pointerId);steer(e)
  }
  pad.onpointermove=steer
  pad.onpointerup=pad.onpointercancel=pad.onlostpointercapture=e=>{
    if(stick.id!==e.pointerId)return
    delete stick.id;stick.x=stick.y=0;pad.firstElementChild.style.transform=''
  }
  $('dash').onpointerdown=e=>{
    e.currentTarget.setPointerCapture(e.pointerId)
    keys.add('ShiftLeft');$('dash').classList.add('down')
  }
  $('dash').onpointerup=$('dash').onpointercancel=$('dash').onlostpointercapture=()=>{
    keys.delete('ShiftLeft');$('dash').classList.remove('down')
  }
  $('brake').onpointerdown=e=>{
    e.currentTarget.setPointerCapture(e.pointerId)
    keys.add('Space');$('brake').classList.add('down')
  }
  $('brake').onpointerup=$('brake').onpointercancel=$('brake').onlostpointercapture=()=>{
    keys.delete('Space');$('brake').classList.remove('down')
  }
  function canMove(x,z,radius){
    if(shuttle.stops.some(s=>Math.abs(s.x-x)<.6&&Math.hypot(s.x-x,s.z-z)<.53&&Math.hypot(s.x-P.x,s.z-P.z)>.53))return false
    if(!F.valid(x,z,radius)||traffic.blocks(x,z,P.mode?.54:0)||cats.blocks(x,z,P.mode?.69:radius))return false
    if(P.mode===1||P.mode===2){
      const u=.554*Math.sin(P.a),v=-.554*Math.cos(P.a)
      if(!F.valid(x+u,z+v,.31)||!F.valid(x-u,z-v,.31))return false
    }
    return true
  }
  function move(dt){
    const turn=clamp(axis('KeyD','ArrowRight')-axis('KeyA','ArrowLeft')+(Math.abs(stick.x)>.13?stick.x:0),-1,1)
    let accel=clamp(axis('KeyW','ArrowUp')-axis('KeyS','ArrowDown')+(Math.abs(stick.y)>.09?stick.y:0),-1,1)
    const boost=axis('ShiftLeft','ShiftRight'),brake=keys.has('Space')
    const manual=accel||turn||brake
    if(cats.steer(dt,manual)||talk.nav.steer(dt,manual||cameraDrag.id!=null,canMove))accel=1
    drive(P,accel,turn,boost,brake,dt)
    const x0=P.x,z0=P.z
    const ds=P.speed*dt,steps=Math.ceil(Math.abs(ds)/.132)||1
    const dx=Math.sin(P.a)*ds/steps,dz=-Math.cos(P.a)*ds/steps
    for(let i=0;i<steps;i++){
      const u=P.x+dx,v=P.z+dz
      if(canMove(u,v,.341)){P.x=u;P.z=v}
      else if(canMove(u,P.z,.341)&&Math.abs(dx)>.0001)P.x=u
      else if(canMove(P.x,v,.341)&&Math.abs(dz)>.0001)P.z=v
      else{P.speed=0;break}
    }
    const pathLength=Math.hypot(P.x-x0,P.z-z0)
    sound.motion(P.mode,pathLength/dt,dt,F.green(P.x,P.z))
    P.phase+=pathLength*Math.sign(ds)*3.35
    P.travel+=pathLength*Math.sign(ds)
    P.h=smooth(P.h,F.level(P.x,P.z),29,dt)
  }
  function follow(dt){
    if(cameraDrag.id==null)orbit=smooth(delta(0,orbit),0,6.4,dt)
    if(gateView&&(distance(P,gateView)>6||traffic.riding||P.mode)){
      first=!traffic.riding&&!P.mode;gateView=null
    }
    const bus=traffic.riding?.shuttle
    busAngle=bus&&!first?busAngle+clamp(delta(busAngle,bus.angle)*(1-Math.exp(-6*dt)),-3.6*dt,3.6*dt):0
    const yaw=P.a+orbit+busAngle
    const f=Math.sin(yaw),g=-Math.cos(yaw)
    const cab=traffic.riding
    shoulder=smooth(shoulder,cats.target&&!P.mode&&!first&&!cab?1:0,9,dt)
    const shift=shoulder*.48
    routeTilt=smooth(routeTilt,talk.route&&!first&&!cab&&!gateView?.31:0,6.7,dt)
    const tilt=pitch-routeTilt
    const vertical=clamp(tilt+(first?-.026:-.102),-1,.91)
    const ideal=(bus?(mobile()?7.6:6.5):cab?7.05:mobile()?4.81:4.56)+Math.abs(P.speed)*.086+(P.mode?.59:0)+routeTilt*3.45
    let limit=ideal
    if(!first){
      for(let d=.14;d<=ideal;d+=.18){
        const x=P.x-d*(f+g*shift),z=P.z-d*(g-f*shift)
        if(F.solid(x,z)||F.solid(x+.19*g,z-.19*f)||F.solid(x-.19*g,z+.19*f)){
          limit=Math.max(0,d-.379)
          break
        }
      }
    }
    camDist=Math.min(limit,smooth(camDist,limit,5.74,dt))
    const inside=!!gateView||first||camDist<.98
    if(inside){
      const seat=!cab&&(P.mode===1||P.mode===2)
      const front=seat?-.115:.11
      eye.position.set(P.x+f*front,P.h+(seat?1.623:P.mode?1.726:1.586)+P.air,P.z+g*front)
      if(bus)eye.position.set(P.x+.384*Math.cos(P.a)+1.184*Math.sin(P.a),P.h+1.61,P.z+.384*Math.sin(P.a)-1.184*Math.cos(P.a))
      else if(cab)eye.position.set(P.x+.316*Math.cos(P.a)+.47*Math.sin(P.a),P.h+1.506,P.z+.316*Math.sin(P.a)-.47*Math.cos(P.a))
      eye.rotation.set(pitch+(seat?-.224:cab?-.086:.027),-yaw,P.lean*.22,'YXZ')
    }else{
      const offset=camDist*Math.cos(tilt),side=offset*shift
      const focus=cats.target?Math.min(3.6,distance(P,cats.target)*.51):3.6
      eye.position.set(P.x-f*offset-g*side,P.h+(cab?1.66:1.25)+camDist*(.222-Math.sin(tilt))+.35*P.air+shoulder*.94,P.z-g*offset+f*side)
      eye.position.y=Math.max(P.h+.62,eye.position.y)
      eye.rotation.set(vertical-.16*shoulder,-yaw+Math.atan2(side,offset+focus),0,'YXZ')
    }
    eye.fov=(mobile()?73:61)+Math.abs(P.speed)*.34
    if(gateView){
      const portrait=innerHeight>innerWidth
      const ideal=clamp(2*Math.atan(gateView.ratio*innerHeight/innerWidth*(portrait?.786:1))/D,34,102)
      eye.fov+=(ideal-eye.fov)*clamp((6-distance(P,gateView))/4,0,1)
    }
    return inside
  }
  const labelCache=new Map()
  function townLabels(){
    const t=[]
    for(const b of localLabels)b.hidden=true
    if(gateView)return
    const pv=new T.Vector3()
    const phone=innerWidth<750
    for(const p of ordered){
      if(p.kind==='住宿'&&p.rank<11)continue
      const r=square(p.x-P.x,p.y-P.z)
      if(r>137**2||r<23**2||p.kind==='景观'&&p.z<2)continue
      const z=Math.max(p.z*.827,4)
      pv.set(p.x,z,p.y).project(eye)
      if(Math.abs(pv.x)>.9||pv.z>1||pv.z<0||pv.y>.729||pv.y<.054)continue
      const x=(pv.x+1)*innerWidth/2,y=(1-pv.y)*innerHeight/2
      if(y<104||phone&&x<145&&y<215)continue
      if(t.some(v=>Math.abs(v.x-x)<144&&Math.abs(v.y-y)<53)
        ||anchors.some(q=>Math.abs(q.x-x)<q.w+61&&Math.abs(q.y-y)<43))continue
      let c=labelCache.get(p.name)
      if(!c||c.time<time-.225||square(c.x-P.x,c.z-P.z)>4){
        c={time,x:P.x,z:P.z,ok:V.isVisible(pv.set(p.x,z,p.y),p.name)}
        labelCache.set(p.name,c)
      }
      if(!c.ok)continue
      t.push({x,y,name:p.name});if(t.length===(phone?1:2))break
    }
    for(let i=0;i<t.length;i++){
      const {x,y,name}=t[i],el=localLabels[i]
      el.textContent=name
      el.style.transform='translate('+Math.round(x)+'px,'+Math.round(y)+'px) translate(-50%,-100%)'
      el.hidden=false
    }
  }
  const ctx=$('radar').getContext('2d')
  const groundMap=document.createElement('canvas')
  groundMap.width=3440;groundMap.height=2470
  function chart(){
    const c=groundMap.getContext('2d')
    function area(points,fill,stroke,width=1){
      c.beginPath();points.forEach(([x,z])=>c.lineTo(x,z))
      if(fill){c.closePath();c.fillStyle=fill;c.fill()}
      if(stroke){c.strokeStyle=stroke;c.lineWidth=width;c.stroke()}
    }
    c.scale(2,2);c.lineCap='round';c.lineJoin='round'
    area(M.outline,'#a2c595')
    for(const g of M.water)area(g,'#59baca')
    if(M.river.length)area(M.river,null,'#59baca',17)
    for(const [,w,ps] of M.roads)area(ps,null,w>7?'#fff8dc':'#dde2bd',w)
    for(const [name,g] of M.footprints)area(g,byName(name)?.kind==='运动'?'#b67e63':'#687f79','#eddabe',.8)
  }
  function radar(){
    if(!groundMap.dataset.done){chart();groundMap.dataset.done='yes'}
    let closest=Infinity,near
    for(const p of M.points){
      const r=square(p.x-P.x,p.y-P.z)
      if(r<closest){closest=r;near=p}
    }
    const entrance=rooms.atDoor()
    if(entrance){near=entrance;closest=0}
    const tasting=M.market.stalls.find(q=>square(q.x-P.x,q.z-P.z)<10**2)
    if(tasting){near=byName(tasting.area||M.market.place);closest=0}
    const label=tasting?tasting.menu[0]:near.name+((closest>60**2)?'附近':'')
    if(locationNow!==near||$('hereTitle').textContent!==label){
      locationNow=near
      $('hereTitle').textContent=label
      $('hereZone').textContent=(tasting?tasting.area?'高教巷':near.name:near.zone)+'  ·  附近逛逛'
    }
    const c=ctx,w=c.canvas.width,h=c.canvas.height
    c.fillStyle='#dce4e2';c.fillRect(0,0,w,h)
    c.save();c.translate(w*.5,h*.59);c.rotate(-P.a)
    c.scale(1.35,1.35);c.translate(-2*P.x,-2*P.z)
    c.drawImage(groundMap,0,0)
    for(const q of M.market.stalls){
      c.fillStyle=q.color;c.strokeStyle='white';c.lineWidth=2
      c.fillRect(2*q.x-5,2*q.z-5,10,10);c.strokeRect(2*q.x-5,2*q.z-5,10,10)
    }
    for(const q of faculty){
      c.fillStyle='#704893';c.strokeStyle='white';c.lineWidth=2
      c.beginPath();c.arc(2*q.x,2*q.z,7,0,Math.PI*2);c.fill();c.stroke()
    }
    talk.mini(c)
    fair.mini(c)
    lights.mini(c)
    cats.mini(c)
    shuttle.mini(c)
    traffic.mini(c)
    fun.mini(c)
    hunt.mini(c)
    c.restore()
    c.save();c.translate(w*.5,h*.59)
    c.fillStyle='#b336491a';c.beginPath();c.moveTo(0,0);c.arc(0,0,113,-2.18,-.955);c.fill()
    c.strokeStyle='white';c.fillStyle='#b32144';c.lineWidth=5;c.lineJoin='round'
    c.beginPath();c.moveTo(0,-26);c.lineTo(16,16);c.lineTo(0,10);c.lineTo(-16,16);c.closePath();c.fill();c.stroke()
    c.restore()
    $('modeName').textContent=traffic.riding?.shuttle?'环校小巴':traffic.riding?'巡逻车':vehicles[P.mode].name
    $('speed').textContent=Math.round(Math.abs(P.speed)*3.6)
  }
  function tick(now){
    const dt=last?clamp((now-last)*.001,0,.085):.016
    last=now
    talk.nav.hide()
    cats.hide()
    shuttle.hide()
    lights.ambient()
    if(lights.active){lights.tick(dt);return}
    if(rooms.active){rooms.tick(dt);return}
    if(paperRace.active){paperRace.tick(dt,night);return}
    if(kites.active){kites.tick(dt);return}
    if(boats.active){boats.tick(dt);return}
    fair.animate(dt)
    if(fair.active){
      sound.duck(true)
      cast.begin();cast.end()
      fair.render(dt,night)
      draw();return
    }
    sound.duck(talk.active||paused||cats.camera.active)
    if(cats.camera.active){cats.camera.tick(dt);return}
    if(cycling.active){cycling.tick(dt,night);return}
    if(matches.active){matches.tick(dt,night);return}
    if(talk.active){sound.stop();talk.render(now,night);return}
    if(hunt.engaged){hunt.tick(dt,night);return}
    const deltaTime=paused?0:dt
    time+=deltaTime
    if(!paused){
      if(P.snack&&(P.snackTime-=deltaTime)<=0)P.snack=null
      if(!traffic.riding&&!fun.frozen)move(deltaTime)
      hunt.alertSite(time,fun.frozen)
      sports.update(time);groves.update(time)
      const guests=[...sports.people,...groves.people,...fun.guests()]
      if(hunt.actor)guests.push(hunt.actor)
      traffic.move(P,time,deltaTime,guests)
      if(traffic.riding)sound.motion(4,Math.abs(P.speed),deltaTime,false,.66)
      else if(fun.frozen)sound.stop()
      fun.update(time,deltaTime,!!hunt.actor)
    }
    hud.classList.toggle('aboard',!!traffic.riding)
    $('nearTap').disabled=!!traffic.riding||paused||fun.frozen
    const inside=follow(deltaTime)
    cast.begin()
    fun.pictureView(eye)
    eye.aspect=innerWidth/innerHeight;eye.updateProjectionMatrix();eye.updateMatrixWorld()
    anchors.length=0
    for(const b of badges.values())b.hidden=true
    if(!fun.frozen){
      sports.show();groves.show(time)
      hunt.around(badge)
      traffic.draw(P,inside,badge)
      if(!traffic.riding)ride(cast,P,time,inside)
    }
    fun.draw(badge,fun.frozen)
    const chat=fun.frozen?null:talk.scan([...sports.people,...groves.people,...fun.guests().filter(q=>q.event)],time,badge)
    const catAction=fun.frozen?null:cats.drawCats(time,deltaTime,badge)
    const doorway=(!paused&&!fun.frozen&&!traffic.riding&&!hunt.actor&&!cats.target)?rooms.nearby(badge):null
    const exhibit=!paused&&!fun.frozen&&!traffic.riding&&!hunt.actor&&fair.nearby(badge)
    const fairground=!paused&&!fun.frozen&&!traffic.riding&&!hunt.actor&&lights.nearby(badge)
    const kite=!paused&&!fun.frozen&&!traffic.riding&&!hunt.actor&&kites.nearby(P,time,badge)
    const boat=!paused&&!fun.frozen&&!traffic.riding&&!hunt.actor&&boats.nearby(P,time,badge)
    const stop=!fun.frozen&&shuttle.nearby(time,badge)
    actionPrompt(traffic.riding?traffic.action(P):hunt.action()||(cats.target&&catAction)||(exhibit?.[2]&&exhibit)||fun.action()||groves.action()||doorway||exhibit||stop||traffic.action(P)||fairground||kite||boat||matches.action()||catAction||chat)
    cast.end()
    night=smooth(night,view.night,6,dt)
    V.viewGround(time,night)
    fun.afterRender()
    townLabels()
    if(time-lastMap>.064){radar();lastMap=time}
    if(time>=messageUntil)$('gameMessage').hidden=true
    if(!paused&&!fun.opened)draw()
  }
  return control
}
// One context for both the map and every activity. Only start after user input.
function campusAudio(){
  const clips={"concrete0": [0.05, 0.36], "concrete1": [0.46, 0.36], "grass0": [0.87, 0.36], "grass1": [1.28, 0.36], "bounce": [1.69, 0.41], "kick": [2.15, 0.41], "pass": [2.61, 0.41], "rim": [3.07, 0.41], "net": [3.53, 0.41], "point": [3.99, 0.41], "bike": [4.45, 2.0], "board": [6.5, 2.0], "motor": [8.55, 2.0], "cart": [10.6, 2.0], "bowl": [12.65, 0.505], "bell": [13.205, 1.115], "broth": [14.37, 2.66], "silk": [17.08, 1.12], "gust": [18.25, 4.94], "wake": [23.24, 4.8], "wheel": [28.09, 2.85], "racket": [30.99, 0.38], "smash": [31.42, 0.4], "squeak": [31.87, 0.39]}
  const panel=$('soundPanel'),buttons=$$('.openSound'),key='yuncai-sound-v1'
  const prefs={music:24,effects:30,muted:false}
  try{
    const saved=JSON.parse(localStorage.getItem(key))
    if(saved)for(const k of ['music','effects','muted'])if(typeof saved[k]===typeof prefs[k])prefs[k]=saved[k]
  }catch{}
  let ctx,music,effects,theme,bank,rolling,step=0,foot=0,quiet=false
  let away=document.hidden,loading=false,stageBus,onStage=false,themeBuffer
  // Optional local accessibility voice. No text, voice, or recording leaves the device.
  const speech=window.speechSynthesis
  let reading
  function stopReading(){
    if(reading){reading=null;speech.cancel()}
  }
  function announce(text){
    stopReading()
    if(!text||away||prefs.muted||!prefs.effects)return
    const voice=speech?.getVoices().find(v=>v.localService&&/^zh[-_]CN/i.test(v.lang))
    if(!voice)return false
    const line=new SpeechSynthesisUtterance(text)
    line.lang=voice.lang;line.voice=voice;line.rate=.99
    line.volume=Math.min(.7,prefs.effects*.007)
    line.onend=line.onerror=()=>{if(reading===line)reading=null}
    reading=line;speech.speak(line)
    return true
  }
  speech?.getVoices()
  const silent=()=>prefs.muted||(!prefs.music&&!prefs.effects)
  function volumes(){
    if(!ctx)return
    const level=k=>prefs.muted?0:clamp(prefs[k],0,100)/100
    music.gain.setTargetAtTime(level('music')*(onStage?0:quiet?.48:1),ctx.currentTime,prefs.muted?.018:.12)
    stageBus.gain.setTargetAtTime(level('music'),ctx.currentTime,.018)
    effects.gain.setTargetAtTime(level('effects'),ctx.currentTime,.022)
  }
  function sync(save=true){
    if(prefs.muted||!prefs.effects)stopReading()
    for(const k of ['music','effects']){
      $(k+'Volume').value=prefs[k]
      $(k+'Percent').textContent=prefs[k]+'%'
    }
    for(const b of buttons){
      b.innerHTML=ico(silent()?'silent':'speaker')
      b.title=silent()?'声音设置 · 已静音':'声音设置'
      b.setAttribute('aria-label',b.title)
    }
    $('muteAll').innerHTML=ico(silent()?'speaker':'silent')+(silent()?'开启声音':'全部静音')
    if(save)try{localStorage.setItem(key,JSON.stringify(prefs))}catch{}
    volumes()
  }
  async function decode(file,progress,signal){
    const data=$(file)
    let bytes
    if(data){
      bytes=Uint8Array.from(atob(data.textContent),c=>c.charCodeAt(0)).buffer
    }else if(window.loadSongParts){
      bytes=await window.loadSongParts(file,progress,signal)
    }else{
      const response=await fetch(file,{signal})
      if(!response.ok)throw Error('Audio '+response.status)
      bytes=await response.arrayBuffer()
    }
    return ctx.decodeAudioData(bytes)
  }
  async function start(forStage=false){
    if(away||silent()&&!forStage)return
    if(!ctx){
      const Audio=window.AudioContext||window.webkitAudioContext
      if(!Audio){$('soundNote').textContent='此浏览器暂不支持游戏声音';return}
      try{ctx=new Audio()}catch{$('soundNote').textContent='声音暂不可用';return}
      const limit=ctx.createDynamicsCompressor(),out=ctx.createGain()
      limit.threshold.value=-14;limit.knee.value=4;limit.ratio.value=12
      // Keep the compressor's automatic make-up gain out of the quiet mix.
      out.gain.value=.44
      limit.connect(out);out.connect(ctx.destination)
      music=ctx.createGain();effects=ctx.createGain();stageBus=ctx.createGain()
      music.gain.value=effects.gain.value=stageBus.gain.value=0
      music.connect(limit);effects.connect(limit);stageBus.connect(limit)
      volumes()
    }
    if(ctx.state!=='running')ctx.resume().catch(()=>{})
    if(forStage||loading||theme&&bank||onStage)return
    loading=true
    const result=await Promise.allSettled([
      bank||decode('campus.wav').then(b=>bank=b),
      theme||(themeBuffer?Promise.resolve(themeBuffer):decode('carefree.mp3')).then(b=>{
        theme=ctx.createBufferSource();theme.buffer=b
        theme.loop=true;theme.loopStart=1;theme.loopEnd=51
        theme.connect(music)
        music.gain.cancelScheduledValues(ctx.currentTime)
        music.gain.value=0;volumes()
        theme.start(0,1)
      })
    ])
    loading=false
    $('soundNote').textContent=result.some(r=>r.status==='rejected')?'部分音频加载失败，点按重试':''
  }
  function wake(e){
    if(!e.isTrusted||e.repeat)return
    if(!document.hidden)away=false
    if(!ctx||ctx.state!=='running'||(!loading&&(!bank||!theme)&&panel.open))start()
  }
  for(const type of ['pointerup','keydown','click'])document.addEventListener(type,wake,true)
  function background(off){
    away=off||document.hidden
    if(away)stopReading()
    if(!ctx)return
    if(away){stop();ctx.suspend().catch(()=>{})}
    else start()
  }
  for(const name of ['blur','pagehide','focus','pageshow'])window.addEventListener(name,()=>background(name==='blur'||name==='pagehide'))
  document.addEventListener('visibilitychange',()=>background(document.hidden))

  function voice(name,volume,rate,loop){
    const node=ctx.createBufferSource(),amp=ctx.createGain(),[offset,length]=clips[name]
    node.buffer=bank;node.playbackRate.value=rate;amp.gain.value=volume
    node.connect(amp);amp.connect(effects)
    if(loop){
      node.loop=true;node.loopStart=offset;node.loopEnd=offset+length
      node.start(0,offset)
    }else node.start(0,offset,length)
    return {name,node,amp}
  }
  function cue(name,level=1,rate=1){
    if(bank&&!away&&prefs.effects&&!prefs.muted)return voice(name,level,rate*(.972+Math.random()*.056),false)
  }
  function strum(notes){
    if(!ctx||away||!prefs.effects||prefs.muted)return
    for(const [i,hz] of notes.entries()){
      const rate=ctx.sampleRate,n=Math.round(rate/hz),buf=ctx.createBuffer(1,rate,rate)
      const samples=buf.getChannelData(0)
      for(let k=0;k<n;k++)samples[k]=(Math.random()-.5)*.22
      for(let k=n;k<rate;k++)samples[k]=.496*(samples[k-n]+samples[k-n+1])*(k>rate*.94?.875:1)
      const note=ctx.createBufferSource()
      note.buffer=buf;note.connect(effects);note.start(ctx.currentTime+i*.235)
    }
  }
  function stop(){
    step=0
    if(!rolling)return
    rolling.amp.gain.setTargetAtTime(0,ctx.currentTime,.045)
    rolling.node.stop(ctx.currentTime+.24)
    rolling=null
  }
  function motion(mode,speed,dt,grass=false,level=1){
    if(!bank||away||!prefs.effects||prefs.muted||!(speed>=.28)){stop();return}
    if(!mode){
      if(rolling)stop()
      step+=dt*Math.min(3.85,speed/(.83+.17*speed))
      if(step>=1){
        step-=1;foot=1-foot
        cue((grass?'grass':'concrete')+foot,level*Math.min(1,.53+speed*.073),.91+Math.min(.21,speed*.027))
      }
      return
    }
    const name=['','bike','motor','board','cart','wake','wheel'][mode],pace=Math.min(1,speed/[1,8,12,7,7,9,1][mode])
    const rate=.68+.64*pace
    if(rolling?.name!==name){stop();rolling=voice(name,0,rate,true)}
    rolling.node.playbackRate.setTargetAtTime(rate,ctx.currentTime,.095)
    rolling.amp.gain.setTargetAtTime(level*(.16+.56*pace),ctx.currentTime,.09)
  }
  function duck(on){
    if(quiet!==on){quiet=on;volumes()}
  }
  function stage(on){
    onStage=on
    stop();volumes()
    if(!on&&ctx)start()
  }
  async function stageBuffer(file,progress,signal){
    await start(true)
    if(!ctx)throw Error('audio')
    if(file==='carefree.mp3'){
      if(theme)return theme.buffer
      themeBuffer??=await decode(file,progress,signal)
      return themeBuffer
    }
    if(typeof file==='string')return decode(file,progress,signal)
    return ctx.decodeAudioData(await file.arrayBuffer())
  }
  function playStage(buffer,from,end,applause=false,level=1){
    if(!applause&&!bank&&!loading){
      loading=true
      decode('campus.wav').then(b=>bank=b).catch(()=>{}).finally(()=>{
        loading=false
        if(!onStage)start()
      })
    }
    const node=ctx.createBufferSource(),gain=ctx.createGain()
    const start=ctx.currentTime,duration=Math.min(end,buffer.duration)-from
    const fade=Math.min(.65,duration*.35)
    node.buffer=buffer;node.connect(gain);gain.connect(applause?effects:stageBus)
    gain.gain.setValueAtTime(0,start)
    gain.gain.linearRampToValueAtTime(level,start+Math.min(.06,fade))
    gain.gain.setValueAtTime(level,start+duration-fade)
    gain.gain.linearRampToValueAtTime(0,start+duration)
    node.start(start,from,duration)
    return {time:()=>from+ctx.currentTime-start,stop(){
      gain.gain.cancelScheduledValues(ctx.currentTime)
      gain.gain.setTargetAtTime(0,ctx.currentTime,.009)
      node.stop(ctx.currentTime+.055)
    }}
  }

  for(const b of buttons)b.onclick=()=>{
    if(game?.active)game.resetInput()
    panel.showModal()
  }
  panel.onkeydown=e=>e.stopPropagation()
  panel.onclick=e=>{if(e.target===panel)panel.close()}
  panel.onclose=()=>draw()
  $('closeSound').onclick=()=>panel.close()
  $('muteAll').onclick=()=>{
    if(!prefs.music&&!prefs.effects){prefs.music=24;prefs.effects=30;prefs.muted=false}
    else prefs.muted=!prefs.muted
    sync();start()
  }
  for(const k of ['music','effects'])$(k+'Volume').oninput=e=>{
    prefs[k]=+e.target.value
    if(prefs[k])prefs.muted=false
    sync();start()
  }
  $('effectsVolume').onchange=()=>cue('bounce',.7)
  sync(false)
  return {announce,cue,motion,stop,duck,strum,stage,stageBuffer,playStage,get musicOff(){return prefs.muted||!prefs.music}}
}
const catPortraits=[]
// Rigid parts share the same light, shadow pass and night grading as the campus.
function campusKitten(cat){
  const base=new T.Group(),fur=cat.coat,mark=cat.patch,cream=0xfff5df,ink=0x372a31
  const material=V.parts.values().next().value.m
  // Merge each articulated piece once. Faces, paws, ears and badges are geometry.
  function piece(parent,x,y,z,build){
    const pos=[],norm=[],rgb=[],idx=[]
    function put(g,color,x=0,y=0,z=0,rx=0,ry=0,rz=0){
      g.rotateX(rx);g.rotateY(ry);g.rotateZ(rz);g.translate(x,y,z)
      const a=g.attributes.position,n=g.attributes.normal,offset=pos.length/3
      for(let i=0;i<a.count;i++){
        const X=a.getX(i),Y=a.getY(i),Z=a.getZ(i)
        const c=typeof color==='function'?color(X,Y,Z):color
        pos.push(X,Y,Z);norm.push(n.getX(i),n.getY(i),n.getZ(i))
        rgb.push(c>>16,(c>>8)&255,c&255,20)
      }
      for(let i=0;i<(g.index?.count||a.count);i++)idx.push(offset+(g.index?g.index.getX(i):i))
    }
    function oval(color,x,y,z,w,h,d,rz=0,rx=0){
      const n=w>.20?100:w>.12?40:w>.03?20:12
      put(new T.SphereGeometry(1,n,n*.75).scale(w,h,d),color,x,y,z,rx,0,rz)
    }
    function line(color,r,points){
      const path=new T.CatmullRomCurve3(points.map(p=>new T.Vector3(...p)))
      put(new T.TubeGeometry(path,Math.max(8,points.length*3),r,7),color)
    }
    build(oval,line,put)
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(pos,3))
    g.setAttribute('normal',new T.Float32BufferAttribute(norm,3))
    g.setAttribute('paint',new T.Uint8BufferAttribute(rgb,4,true))
    g.setIndex(idx)
    const part=new T.Mesh(g,material)
    part.position.set(x,y,z);part.layers.enable(1);parent.add(part)
    return part
  }
  const sides=[-1,1],tabby=cat.pattern==='stripe'
  function coat(x,y,z){
    if(cat.pattern==='calico'){
      if((x+.14)**2+(y-.04)**2<.016)return mark
      if((x-.145)**2+(y-.113)**2<.018||z<-.065)return fur
      return cream
    }
    if(cat.pattern==='mask')return Math.hypot(x,y*.95)<.133&&z>.083?mark:fur
    if(cat.pattern==='tux'&&y<.05-Math.abs(x)*1.54&&z>0)return cream
    if(tabby&&z>0&&y>.072+.35*Math.abs(x)&&Math.abs(Math.sin(x*(38+62*y)))<.22+(y-.072)*4)return mark
    if(tabby&&Math.abs(x)>.147&&y<.02&&y>-.073&&Math.cos(y*155+Math.abs(x)*21)>.45)return mark
    return fur
  }
  const body=piece(base,0,0,0,(o,line,put)=>{
    o((x,y,z)=>tabby&&z<-.09&&Math.sin(z*68)>.45?mark:fur,0,.204,-.046,.151,.19,.175)
    o(cream,0,.178,.064,.118,.145,.081)
    o(cat.band,0,.286,.013,.161,.05,.164)
    o(0xffcf5a,0,.236,.179,.033,.032,.026)
    o(0x98562b,0,.227,.202,.010,.009,.004)
    o(cream,-.012,.249,.2,.007,.006,.004)
    if(cat.item==='bow'){
      for(const k of sides)o(cat.band,.053*k,.251,.171,.046,.027,.016,k*.32)
    }
  })
  const head=piece(body,0,.45,.043,(o,line,put)=>{
    o(coat,0,0,0,.204,.165,.166)
    for(const k of sides){
      const ear=new T.Shape()
      ear.moveTo(-.069,0);ear.lineTo(-.011,.137)
      ear.quadraticCurveTo(.001,.155,.018,.132);ear.lineTo(.074,0);ear.closePath()
      const tip=cat.pattern==='mask'||cat.pattern==='calico'&&k<0?mark:fur
      put(new T.ExtrudeGeometry(ear,{depth:.034,bevelThickness:.015,bevelSize:.013,bevelSegments:3}),tip,k*.113,.079,-.024,-.09,0,-k*.37)
      put(new T.ExtrudeGeometry(ear,{depth:.006,bevelEnabled:false}).scale(.70,.76,1),0xf5908c,k*.122,.097,.029,-.05,0,-k*.37)
      o(cream,k*.038,-.045,.147,.053,.039,.026)
      for(let j=0;j<3;j++)line(cat.pattern==='tux'?0xffecd4:0x8d6257,.0018,[[k*.115,-.033-j*.013,.128],[k*.177,-.026-j*.019,.127],[k*(.246-.009*j),-.023-j*.025,.116]])
      o(0xf49989,k*.119,-.036,.133,.022,.010,.006,-k*.11)
      for(let j=0;j<3;j++)o(0xae7464,k*(.044+j*.011),-.042-(j%2)*.008,.173,.0023,.0023,.002)
      line(ink,.0034,[[0,-.043,.176],[k*.014,-.056,.175],[k*.029,-.054,.174]])
    }
    o(0xb45359,0,-.032,.176,.018,.012,.01)
    if(cat.item==='glasses'){
      for(const k of sides){
        put(new T.TorusGeometry(.056,.005,7,32),0x744632,.079*k,.016,.182)
        line(0x744632,.004,[[k*.134,.018,.179],[k*.176,.016,.092],[k*.198,.025,0]])
      }
      line(0x744632,.004,[[-.024,.026,.184],[0,.035,.189],[.024,.026,.184]])
    }
    if(cat.item==='flower'||cat.item==='leaf'){
      for(let j=0;j<5;j++){
        const a=2*Math.PI*j/5
        o(cat.item==='flower'?0xff96a5:0x78bc88,.131+.032*Math.sin(a),.117+.032*Math.cos(a),.107,.021,.029,.013,-a)
      }
      o(0xffbf38,.131,.117,.127,.021,.021,.015)
    }
    if(cat.item==='sport'){
      o(0xe54937,0,.093,.004,.182,.048,.149)
      o(0xfff6db,0,.096,.005,.184,.017,.151)
      for(const k of sides)o(0xe54937,.182*k,.025,-.007,.046,.055,.053)
    }
    if(cat.item==='chef'){
      put(new T.CylinderGeometry(.094,.071,.072,24),cream,0,.178,0)
      for(let i=-1;i<=1;i++)o(0xfffcf2,i*.064,.221,0,.062,.054,.081)
    }
    if(cat.item==='clock'){
      o(0xf1ac3b,.01,.15,.083,.062,.062,.026)
      o(cream,.01,.15,.104,.052,.052,.011)
      line(ink,.004,[[.01,.185,.115],[.01,.15,.116],[.042,.143,.114]])
    }
    if(cat.item==='duck'){
      o(0xffbd2b,0,.181,0,.075,.04,.052)
      o(0xffd450,-.024,.226,.02,.046,.044,.041)
      for(const k of sides)o(ink,-.024+.019*k,.23,.055,.006,.007,.005)
      o(0xee703c,-.024,.216,.063,.019,.008,.014)
    }
  })
  const cap=piece(head,0,.176,-.006,(o,line,put)=>{
    put(new T.CylinderGeometry(.091,.079,.063,16),0x263448)
    put(new T.BoxGeometry(.215,.014,.215),0x30425b,0,.039,0,0,.66)
    line(0xfabe45,.005,[[0,.052,0],[.143,.048,.026],[.157,-.008,.034],[.147,-.079,.034]])
    o(0xffbd53,.146,-.09,.034,.012,.032,.013)
  })
  const eyes=piece(head,0,.019,0,(o)=>{
    for(const k of sides){
      o(0x302531,k*.078,0,.149,.04,.047,.022)
      o(cat.iris,k*.078,-.004,.158,.036,.041,.018)
      o(0x232332,k*.077,.002,.166,.028,.035,.014)
      o(0xffffff,k*.077-.013,.020,.179,.010,.011,.004)
      o(0xfff6d6,k*.077+.014,-.011,.179,.004,.004,.002)
    }
  })
  const smile=piece(head,0,0,0,(o,line)=>{
    for(const k of sides)line(ink,.0055,[[k*.045,.008,.163],[k*.074,.031,.155],[k*.108,.013,.143]])
  })
  const tail=piece(body,.038,.11,-.152,(o,line)=>{
    line((x,y)=>Math.sin(y*52)>.25?mark:fur,.034,[[0,0,0],[.117,-.049,-.066],[.222,.012,-.018],[.267,.108,.004],[.253,.208,.039],[.22,.22,.063]])
    o(mark,.22,.22,.063,.036,.036,.036)
  })
  const legs=[]
  for(const front of [false,true])for(const k of sides){
    const h=front?.245:.156
    const leg=piece(base,(front?.084:.119)*k,h,front?.084:-.09,(o,line)=>{
      o(fur,0,front?-.087:-.035,0,front?.046:.067,front?.117:.109,front?.049:.093)
      o(cream,0,.043-h,.016,.051,.044,.065)
      if(front){
        o(0xf2968b,0,.002-h,.01,.023,.004,.022)
        for(let i=-1;i<=1;i++)o(0xffaa9c,i*.019,.009-h,.037,.008,.006,.009)
      }
    })
    legs.push(leg)
  }
  function pose(t,walk,beat,look,graduate){
    const wiggle=Math.sin(t*2.4+cat.id),step=Math.sin(t*13)*walk
    const wave=Math.sin(Math.PI*clamp(beat/.65,0,1)),happy=beat>.32&&beat<2.7
    const nod=Math.sin(Math.PI*clamp(beat/3,0,1))
    body.position.y=.006*wiggle+.016*Math.abs(step)
    head.rotation.set(.037*wiggle+.10*walk-.09*nod,look+.087*Math.sin(t*1.18),.05*wiggle+nod*(cat.id%2?.20:-.17))
    const blink=Math.max(0,1-Math.abs(((t+cat.id*.32)%4.6)-2.6)*10)
    eyes.scale.y=Math.max(.05,1-blink)
    eyes.visible=!happy;smile.visible=happy
    tail.rotation.z=.27*Math.sin(t*2.2)+nod*.3
    tail.rotation.y=.35*Math.cos(t*1.74)-.93*walk
    cap.visible=cat.item==='cap'||graduate
    const paws=cat.id%3
    legs.forEach((leg,i)=>{
      const paw=i>=2&&(paws===2||i===3-paws)?nod:0
      const angle=(i===0||i===3?1:-1)*step*.61
      leg.rotation.x=angle-paw*(2.12+.085*Math.sin(t*13))
      leg.rotation.z=(i===3?1:-1)*paw*(.43+.215*Math.sin(t*7+cat.id))
    })
    base.rotation.z=(paws===1?-1:1)*(wave*.05-.056*nod)
  }
  base.name='校猫 · '+cat.name
  return {base,pose}
}
// Original characters. Map coordinates refer to the game's two independent worlds.
const catRoster=[
  ['橘长','新阳广场','凌云楼前有个爱开会的。','第一项议程，所有人原地晒太阳。',914,1010,886,913,0xf5a344,0xbf5b25,0x287669,0x709254,'stripe','bow'],
  ['续借','图书馆','找找书架外戴圆眼镜的同学。','书还了，借你的膝盖再睡五分钟。',751,953,772,899,0x424254,0x242533,0xad4557,0xdca63a,'tux','glasses'],
  ['小满','菁华湖','今天的选修课是看水纹。','蹲了一下午，钓到一朵云。',574,877,560,856,0xf3a355,0x48424b,0xb04247,0x839b5d,'calico','flower'],
  ['高数','博雅广场','卓远楼前，学士帽比耳朵高。','别求极限了，先求个摸摸。',1325,403,1393,407,0x9facc0,0x525c77,0x16497b,0x4a8f93,'stripe','cap'],
  ['锅盖','财大步行街','白帽子，夜宵摊，闻香上岗。','我负责试吃，你负责结账。',849,667,865,689,0xeecda0,0x7f4e43,0xc34532,0x6caec0,'mask','chef'],
  ['云吞','灵溪广场','圆圆的图书馆，圆圆的一团白。','今天的阅读进度，翻了个身。',770,679,775,550,0xfff7ed,0xf0bf8d,0xf27860,0x5e99be,'plain','leaf'],
  ['迟到','钟楼','报时员又在钟楼下打盹。','铃响了才出门，才叫踩点。',675,558,689,524,0xd9a176,0x83523d,0x398976,0x73a97b,'stripe','clock'],
  ['桥豆','灵溪三桥','头顶小黄鸭，沿着水岸找。','鸭子负责指路，我负责走错。',926,590,944,616,0x666077,0x45415a,0x50aeb4,0x88bda9,'tux','duck'],
  ['三分','田径场','跑道旁戴红发带的候补队长。','热身十分钟，冲刺三秒钟。',1370,919,1380,811,0xffc580,0xcb692e,0x285989,0xb4853c,'stripe','sport'],
  ['木莲','木莲餐厅','饭点到了，花别在右耳上。','我的饭搭子有一整个校区。',1192,803,1181,765,0x887368,0xe68b4c,0x549378,0x75a87e,'calico','flower']
].map(([name,place,hint,line,x,z,tx,tz,coat,patch,band,iris,pattern,item],id)=>({
  name,place,hint,line,x,z,angle:Math.atan2(x-tx,z-tz),coat,patch,band,iris,pattern,item,id,an:id>=5
}))

function campusCatBook(seek,follow,leaveCamera){
  const book=$('catBook'),proof=$('catReview'),photos=new Map()
  const key=c=>'ynufe-cat-photo-1-'+c.id
  let tab=AN,companion=null
  for(const c of catRoster){
    try{
      const saved=JSON.parse(localStorage.getItem(key(c)))
      if(saved?.url?.startsWith('data:image/jpeg;base64,'))photos.set(c,saved)
    }catch{}
  }
  try{companion=catRoster.find(c=>String(c.id)===localStorage.getItem('ynufe-cat-buddy')&&photos.has(c))}catch{}
  const group=an=>catRoster.filter(c=>c.an===an)
  const count=an=>group(an).filter(c=>photos.has(c)).length
  const complete=()=>photos.size===catRoster.length
  function status(){
    $('catCount').textContent=photos.size+' / 10'
    $('catTrip').firstElementChild.src=catPortraits[companion?.id??0]
    $('bookLong').textContent='龙泉路  '+count(false)+'/5'
    $('bookAn').textContent='安宁  '+count(true)+'/5'
    $('bookLong').setAttribute('aria-pressed',String(!tab))
    $('bookAn').setAttribute('aria-pressed',String(tab))
    $('bookHint').textContent=complete()?'十只集齐！你的随行猫获得了毕业帽。':'跟着爪印拍照，收进相册就能带它散步。集齐十只解锁毕业帽。'
  }
  function list(an){
    tab=an;status()
    $('catList').replaceChildren()
    for(const c of group(tab)){
      const record=photos.get(c),b=document.createElement('button')
      b.className='catItem'+(record?' collected':'')
      b.dataset.cat=c.id
      b.innerHTML='<span class="catPortrait"><img alt=""></span><span class="catStory"><strong>'+c.name+
        '<em>'+c.place+'</em></strong><small></small></span><b></b>'
      b.querySelector('img').src=record?.url||catPortraits[c.id]
      b.querySelector('small').textContent=record?(companion===c?'正在陪你散步':record.star?'心动抓拍 · '+c.line:c.line):c.hint
      b.lastElementChild.textContent=record?'看照片':an===AN?'去找它':'跨校去找'
      b.onclick=()=>record?review(c,record,false):journey(c)
      $('catList').append(b)
    }
    $('catList').scrollTop=0
  }
  function journey(cat){
    proof.close();book.close();leaveCamera()
    if(cat.an===AN)seek(cat)
    else{
      location.replace((cat.an?'#anning':'#longquan')+'/cat-'+cat.id)
      location.reload()
    }
  }
  function review(c,photo,fresh){
    const fromBook=book.open,star=photo.star
    const note=$('printNote'),buddy=$('catFollow'),next=$('nextCat'),keep=$('keepPhoto')
    $('catPrint').src=$('catDownload').href=photo.url
    $('catDownload').download='云财漫游_'+c.place+'_'+c.name+'.jpg'
    $('camRetake').innerHTML=ico('cam')+(fromBook?'去重拍':'重拍')
    keep.innerHTML=ico('album')+(photos.has(c)?'替换原照片':'收进相册')
    function show(saved){
      const ready=!fresh||saved
      $('printTitle').textContent=ready?c.name+' · '+c.place:star?'抓拍到笑脸！':'拍到了！'
      note.textContent=ready?(complete()?'十只集齐，毕业帽已解锁！':'已收藏 '+photos.size+'/10 · 步行时可以带它一起逛。'):
        star?'这张会盖上心动抓拍印章。':'逗它举爪时拍照，还能收集心动印章。'
      keep.hidden=ready;buddy.hidden=next.hidden=!ready
      buddy.innerHTML=ico('paw')+(companion===c?'让它歇一会儿':'带'+c.name+'散步')
      const target=[...catRoster.slice(c.id+1),...catRoster.slice(0,c.id)].find(q=>!photos.has(q))
      next.innerHTML=(target?(target.an===AN?'去找下一只':'去另一校区找猫'):'查看完整相册')+ico('arrow')
      next.onclick=()=>{
        if(target)journey(target)
        else{
          proof.close();leaveCamera()
          if(!book.open){$('life').click();$('catTrip').click()}
        }
      }
    }
    show(false)
    keep.onclick=()=>{
      photos.set(c,photo)
      status();show(true)
      try{localStorage.setItem(key(c),JSON.stringify(photo))}
      catch{note.textContent='本次游玩已收藏，浏览器无法长期保存，请下载留念。'}
      sound.cue('point',.44)
    }
    buddy.onclick=()=>{
      companion=companion===c?null:c
      try{
        if(companion)localStorage.setItem('ynufe-cat-buddy',String(c.id))
        else localStorage.removeItem('ynufe-cat-buddy')
      }catch{}
      proof.close();book.close();leaveCamera();status();follow(companion)
    }
    $('camRetake').onclick=()=>{
      if(fromBook)journey(c)
      else{proof.close();draw()}
    }
    $('printClose').onclick=()=>{
      proof.close()
      if(!fromBook)leaveCamera()
    }
    proof.showModal()
  }
  status()
  $('catTrip').onclick=()=>{list(AN);book.showModal()}
  $('catBookClose').onclick=()=>book.close()
  $('bookLong').onclick=()=>list(false)
  $('bookAn').onclick=()=>list(true)
  for(const modal of [book,proof]){
    modal.onkeydown=e=>e.stopPropagation()
    modal.onclose=()=>draw()
  }
  return {review,complete,get companion(){return companion}}
}
// A square view of the live campus. Use the depth buffer to soften distant objects,
// preserving the whiskers, ears and the ground immediately around the subject.
function portraitLens(){
  const scene=new T.Scene(),camera=new T.Camera()
  const target=new T.WebGLRenderTarget(1,1,{samples:2,depthTexture:new T.DepthTexture(1,1,T.UnsignedIntType)})
  const material=new T.ShaderMaterial({
    uniforms:{photo:{value:target.texture},depth:{value:target.depthTexture}},
    vertexShader:'varying vec2 p; void main(){p=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:'varying vec2 p; uniform sampler2D photo,depth;'+
    'void main(){'+
    'float farBlur=smoothstep(.924,.984,texture2D(depth,p).r);'+
    'vec3 c=texture2D(photo,p).rgb;'+
    'if(farBlur>.015){'+
      'for(int i=1;i<=12;i++){float n=float(i);float a=n*2.39996;'+
      'vec2 q=p+vec2(cos(a),sin(a))*.0012*sqrt(n)*farBlur;'+
      'c+=texture2D(photo,q).rgb;} c/=13.;}'+
    'c*=1.03-.27*dot(p-.5,p-.5);gl_FragColor=vec4(c,1.);}'
  })
  const screen=new T.Mesh(new T.PlaneGeometry(2,2),material)
  screen.frustumCulled=false;scene.add(screen)
  function render(renderer,world,eye){
    const width=V.canvas.width
    if(target.width!==width)target.setSize(width,width)
    renderer.setRenderTarget(target)
    renderer.render(world,eye)
    renderer.setRenderTarget(null)
    renderer.render(scene,camera)
  }
  render.dispose=()=>{target.dispose();screen.geometry.dispose();material.dispose()}
  return render
}

function catPostcard(cat,special){
  const print=document.createElement('canvas')
  print.width=1200;print.height=1470
  const c=print.getContext('2d'),tone=special?'#aa502c':'#167068'
  function type(s,x,y,px,ink,weight=600){
    c.fillStyle=ink;c.font=weight+' '+px+'px "Microsoft YaHei","PingFang SC",sans-serif';c.fillText(s,x,y)
  }
  c.fillStyle='#fffbef';c.fillRect(0,0,1200,1470)
  c.drawImage(V.canvas,40,40,1120,1120)
  type('云财漫游    /    校园寻喵     •     '+M.school+'    /    '+cat.place,56,1228,32,tone)
  type(cat.name,51,1334,86,'#193936',800)
  type(cat.line,54,1414,44,'#375857',500)
  c.translate(1030,1311);c.rotate(-.18)
  c.strokeStyle=tone;c.fillStyle=tone;c.lineWidth=5;c.textAlign='center'
  for(const r of [110,99]){
    c.beginPath();c.arc(0,0,r,0,6.284);c.stroke();c.setLineDash([4,6]);c.lineWidth=3
  }
  c.beginPath();c.moveTo(-31,-12);c.bezierCurveTo(-23,-58,23,-58,31,-12)
  c.bezierCurveTo(44,21,8,8,0,8);c.bezierCurveTo(-8,8,-44,21,-31,-12);c.fill()
  for(let j=0;j<4;j++){
    c.beginPath();c.ellipse((j-1.5)*24,j%3?-61:-43,10,16,(j-1.5)*.31,0,6.284);c.fill()
  }
  type(special?'心动抓拍':'校园留影',0,48,30,tone,700)
  type('Nº '+String(cat.id+1).padStart(2,'0'),0,78,20,tone)
  return print.toDataURL('image/jpeg',.92)
}

function catCamera(cast,place,review){
  const hud=$('play'),frame=$('catFrame'),eye=V.eye
  let cat,lens,night,azimuth,lift,zoom,t,beat,drag=null
  const magnifications=[1,1.37,.8]
  function open(c){
    cat=c;night=view.night;azimuth=0;lift=0;zoom=0;t=0;beat=-1
    lens=portraitLens()
    $('camName').textContent=c.name
    $('camPlace').textContent=M.school+'  ·  '+c.place
    $('camStamp').textContent='Nº '+String(c.id+1).padStart(2,'0')
    $('camLight').innerHTML=ico(night?'sun':'moon')
    $('catLens').textContent='1×'
    $('catStudio').hidden=false
    hud.classList.add('shooting');document.body.classList.add('withCamera')
    frame.style.touchAction='none'
    prompt();draw()
  }
  function leave(){
    if(!cat)return
    cat=null;drag=null
    hud.classList.remove('shooting');document.body.classList.remove('withCamera')
    $('catStudio').hidden=true
    lens.dispose();lens=null;V.resize();draw()
  }
  const happy=()=>beat>.32&&beat<2.7
  function prompt(){
    $('camMoment').hidden=!happy()
    $('camPrompt').textContent=happy()?'它笑了，快按快门！':'拖动画面构图，逗一逗它试试'
  }
  function render(size){
    if(V.canvas.width!==size||V.canvas.height!==size)V.renderer.setDrawingBufferSize(size,size,1)
    const {x,z,h,angle}=cat,a=angle+azimuth
    eye.position.set(x+Math.sin(a)*1.49,h+.275+lift,z+Math.cos(a)*1.49)
    eye.lookAt(x,h+(zoom===1?.38:.422),z)
    eye.fov=2*Math.atan(.381/magnifications[zoom])/D
    eye.updateMatrixWorld()
    cast.begin()
    place(cat,x,z,angle,t,0,beat,.76*azimuth,false)
    cast.end()
    V.viewGround(t,night,lens)
  }
  function tick(dt){
    if($('catReview').open)return
    t+=dt
    if(beat>=0){
      const before=happy()
      beat+=dt
      if(beat>3.06)beat=-1
      if(before!==happy())prompt()
    }
    render(Math.min(900,Math.round(frame.clientWidth*Math.max(1.27,devicePixelRatio))))
    draw()
  }
  function shoot(){
    if(!cat||$('catReview').open)return
    render(1120)
    const photo={url:catPostcard(cat,happy()),star:happy()}
    sound.cue('pass',.34,1.58)
    review(cat,photo,true)
  }
  $('camTease').onclick=()=>{
    beat=0;prompt();sound.cue('point',.27,1.2)
  }
  $('camZoom').onclick=()=>{
    zoom=(zoom+1)%magnifications.length
    $('catLens').textContent=magnifications[zoom]+'×'
  }
  $('camLight').onclick=()=>{night=night?0:1;$('camLight').innerHTML=ico(night?'sun':'moon')}
  $('camLeave').onclick=leave
  $('camShoot').onclick=shoot
  frame.onpointerdown=e=>{
    if(drag)return
    frame.setPointerCapture(e.pointerId)
    drag={x:e.clientX,y:e.clientY,id:e.pointerId,azimuth,lift}
  }
  frame.onpointermove=e=>{
    if(drag?.id!==e.pointerId)return
    azimuth=clamp(drag.azimuth-(e.clientX-drag.x)*1.75/frame.clientWidth,-1.17,1.17)
    lift=clamp(drag.lift+(e.clientY-drag.y)*.84/frame.clientWidth,-.185,.91)
  }
  frame.onlostpointercapture=()=>{drag=null}
  function key(e){
    if(e.repeat)return
    if(e.code==='Escape')leave()
    else if(e.code==='Space'||e.code==='KeyE'){e.preventDefault();shoot()}
    else if(e.code==='KeyF')$('camTease').click()
    else if(e.code==='KeyZ')$('camZoom').click()
    else if(e.code==='ArrowLeft'||e.code==='ArrowRight')azimuth=clamp(azimuth+(e.code==='ArrowLeft'?-.08:.08),-1.17,1.17)
  }
  return {open,leave,tick,key,get active(){return !!cat}}
}
function campusCats(P,F,cast,traffic,resetInput,travel,resume,say){
  const locals=catRoster.filter(c=>c.an===AN)
  const models=new Map()
  const distance=c=>Math.hypot(c.x-P.x,c.z-P.z)
  for(const c of locals)c.h=F.level(c.x,c.z)
  let target=null,auto=false,walking=0,pet=null
  const camera=catCamera(cast,place,(...args)=>book.review(...args))
  const book=campusCatBook(seek,c=>{
    resetInput();resume();stop()
    pet=null
    say(c?c.name+'来陪你了，步行时就在你身边':'它去找地方晒太阳啦')
  },camera.leave)
  const paws=new T.InstancedMesh(new T.CircleGeometry(1,14),new T.MeshBasicMaterial({
    color:0xffa51e,transparent:true,opacity:.92,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-4
  }),60)
  paws.frustumCulled=false;paws.visible=false;V.live.add(paws)
  function prints(c){
    const d=distance(c),dx=(P.x-c.x)/d,dz=(P.z-c.z)/d
    const step=new T.Object3D()
    paws.count=0
    function oval(a,b,w,h){
      const x=c.x+a*dx+b*dz,z=c.z+a*dz-b*dx
      step.position.set(x,F.level(x,z)+.036,z)
      step.rotation.set(-Math.PI/2,Math.atan2(dx,dz),0,'YXZ')
      step.scale.set(w,h,1);step.updateMatrix();paws.setMatrixAt(paws.count++,step.matrix)
    }
    for(let i=1;i<d-.35&&i<=12;i++){
      const side=i%2?.21:-.21
      oval(i,side,.158,.123)
      for(const j of [-1,0,1])oval(i-.214+Math.abs(j)*.037,side+j*.143,.052,.067)
    }
    paws.instanceMatrix.needsUpdate=true
  }
  function stop(){
    target=null;auto=false;paws.visible=false;$('catTrail').hidden=true
  }
  function seek(c){
    const {angle:a,x,z}=c
    travel([x+10.3*Math.sin(a),z+10.3*Math.cos(a),x,z])
    target=c;prints(c)
    $('catTrail').hidden=false
  }
  function frame(c){
    if(traffic.riding)return
    stop();resetInput();P.speed=0;camera.open(c)
  }
  function approach(){
    if(!target||traffic.riding)return
    if(P.mode)resume()
    if(distance(target)<4.4)frame(target)
    else if(distance(target)>15)seek(target)
    else{auto=!auto;walking=0}
  }
  $('catStep').onclick=approach
  $('trailStop').onclick=stop
  function steer(dt,manual){
    if(manual||!target||P.mode||distance(target)<3.35||walking>5)auto=false
    if(!auto)return false
    walking+=dt
    const angle=Math.atan2(target.x-P.x,P.z-target.z)
    const diff=delta(P.a,angle)
    P.a+=diff*(1-Math.exp(-dt*11))
    return Math.abs(diff)<.41
  }
  function place(c,x,z,yaw,t,step,beat,look,cap){
    if(!models.has(c)){
      const actor=campusKitten(c)
      V.live.add(actor.base);models.set(c,actor)
    }
    const {base,pose}=models.get(c)
    const h=F.level(x,z)
    base.visible=true;base.position.set(x,h+.008,z);base.rotation.y=yaw
    pose(t,step,beat,look,cap)
    cast.shadow(x,z,h,-yaw,.89,.82)
  }
  function hide(){
    for(const q of models.values())q.base.visible=false
    paws.visible=false
  }
  function follow(cat,t,dt){
    const f=Math.sin(P.a),g=-Math.cos(P.a)
    const aim=F.nearby(P.x+f*.43+g*.86,P.z+g*.43-f*.86,.31,1.15)
    if(!aim)return
    if(!pet||distance(pet)>5)pet={x:aim[0],z:aim[1],a:-P.a+Math.PI}
    const [x,z]=aim,dx=x-pet.x,dz=z-pet.z,d=Math.hypot(dx,dz)
    const moving=d>.075
    const a=moving?Math.atan2(dx,dz):Math.atan2(P.x-pet.x,P.z-pet.z)
    pet.a+=delta(pet.a,a)*(1-Math.exp(-dt*9))
    if(moving){
      const k=1-Math.exp(-dt*9)
      const u=pet.x+dx*k,v=pet.z+dz*k
      if(F.valid(u,v,.22)&&!traffic.blocks(u,v)){pet.x=u;pet.z=v}
    }
    if(!traffic.blocks(pet.x,pet.z))place(cat,pet.x,pet.z,pet.a,t,moving?1:0,-1,0,book.complete())
  }
  function drawCats(t,dt,badge){
    let interaction=null
    if(traffic.riding)stop()
    const buddy=book.companion
    if(buddy&&!P.mode&&!traffic.riding&&buddy!==target)follow(buddy,t,dt)
    for(const c of locals){
      const d=distance(c)
      if(d>37||c===buddy&&c!==target&&!P.mode)continue
      const dyaw=delta(c.angle,Math.atan2(P.x-c.x,P.z-c.z))
      place(c,c.x,c.z,c.angle,t,0,-1,d<6?clamp(dyaw,-.61,.61):0,false)
      if(d<16&&!traffic.riding&&(!target||c===target))badge('kitten'+c.id,c.x,c.z,c.h+.99,c.name+' · '+Math.ceil(d)+' m','catBadge')
      if(d<4.4&&!target&&!traffic.riding)interaction=['拍一拍'+c.name,()=>frame(c)]
    }
    if(target){
      const d=distance(target)
      paws.visible=d>3.5&&d<=15
      const title=target.name+' · '+Math.ceil(d)+' m'
      const cue=d<4.4?'举起相机':d>15?'回到附近':auto?'停下':P.mode?'下车走近':'走近它'
      if($('trailTitle').textContent!==title)$('trailTitle').textContent=title
      if($('trailAction').textContent!==cue)$('trailAction').textContent=cue
      return [cue,approach]
    }
    return interaction
  }
  function mini(c){
    for(const q of locals){
      if(distance(q)>65||q===book.companion&&q!==target)continue
      c.beginPath();c.arc(2*q.x,2*q.z,7,0,Math.PI*2)
      c.fillStyle='#e77421';c.strokeStyle='#fff2cf';c.lineWidth=2.5;c.fill();c.stroke()
    }
  }
  return {seek,hide,stop,steer,mini,camera,drawCats,get target(){return target},
    blocks:(x,z,r)=>locals.some(q=>(q!==book.companion||target===q)&&Math.hypot(q.x-x,q.z-z)<r+.32)}
}
// Walkable interiors. Coordinates are in metres, +Y up, the entrance faces -Z.
// These are game interpretations of public spaces, not measured floor plans.
function campusRooms(an){
  return (an?[
    ['木莲餐厅','food','木莲食集','197261','edb656',['腾冲饵丝','小锅米线','香草烤鸡饭']],
    ['鹏云楼3','class','智慧教室','256581','e98843','统计学'],
    ['图书馆','library','天圆阅览厅','246965','c98042'],
    ['海桐餐厅','food','海桐小馆','ab513c','639487',['鲜花饼','焖肉米线','洋芋焖饭']],
    ['诚远楼','class','研讨教室','37766f','eaa342','计算机'],
    ['鹏云楼1附楼报告厅','hall','迎新彩排','24456c','e99b46','山海来信'],
    ['修远楼','class','数字实验室','35466c','59bcbe','数据分析'],
    ['鹏云楼2','gallery','灵溪画廊','27665c','f1b44c','山有回声'],
    ['安宁师生服务中心','service','失物招领处','39647c','db8443'],
    ['齐远楼','class','案例讨论室','783c63','de9949','市场营销'],
    ['体育馆','hoop','主场训练日','24517a','e9a648'],
    ['训练馆','rally','乒乓球馆','176a76','be5929'],
    ['鹏云楼4','class','策划工作室','316374','edbd5a','策划写作'],
    ['鹏云楼1','class','信息实验室','305478','e19349','信息管理']
  ]:[
    ['海棠餐厅','food','海棠小灶','a43d36','db9a42',['烧饵块','过桥米线','南乳烤肉饭']],
    ['凌云楼','class','多媒体教室','286459','db9841','经济学'],
    ['图书馆','library','林荫阅览室','365951','aa643d'],
    ['银杏餐厅','food','银杏自选','a46422','548b74',['甜白酒','豆花米线','菌菇盖饭']],
    ['卓远楼','class','阶梯教室','364e70','be6036','会计学'],
    ['梧桐餐厅','food','梧桐风味','326d55','c57941',['鲜奶烤乳扇','大理饵丝','傣味菠萝饭']],
    ['樱花餐厅','food','樱花食光','a33a61','b97a53',['玫瑰米糕','罐罐米线','香菇鸡饭']],
    ['汇文礼堂','hall','校园音乐会','872f42','e29b47','春声入场'],
    ['伍谢瑞芝实验楼','class','计算机机房','245978','e0a337','程序设计'],
    ['博华楼','gallery','春园画廊','95482d','e09247','春城四时'],
    ['英华餐厅','food','英华小碗菜','2e597b','a04d36',['调糕藕粉','凉拌卷粉','铜锅洋芋饭']],
    ['行知楼','class','案例讨论室','216552','c08339','管理学'],
    ['体育馆','hoop','篮球训练场','8b2738','e69d3d'],
    ['南院游泳馆','pool','水上趣味赛','155879','ed942e'],
    ['丁香餐厅','food','丁香圆桌','874574','47755b',['玫瑰凉糕','豆汤米线','汽锅鸡饭']],
    ['商务3号楼','food','一楼食堂','286872','d47743',['烤乳扇','大酥牛肉面','香茅草烤鱼饭']],
    ['逸远楼','class','模拟调度室','285879','dc8e42','物流管理'],
    ['成蹊楼','class','摄影教室','654c87','c57840','摄影'],
    ['思远楼','class','语言教室','247664','d4a241','大学英语'],
    ['南院逸夫楼','class','电子商务实验室','194875','c08d32','电子商务'],
    ['行远楼','class','视觉工作室','275455','dd7648','平面设计'],
    ['资远楼','class','工程沙盘课','557249','db8948','工程管理'],
    ['毓新楼','class','传播研讨室','934033','d69434','新闻写作'],
    ['汇新楼','class','线路设计课','285c61','e87b4b','旅游管理'],
    ['景贤楼','class','诗词鉴赏室','765432','226367','古典文学'],
    ['北院逸夫楼','class','国际课堂','2d5379','e1a334','国际贸易'],
    ['博思楼','class','数学教室','34566c','e39859','高等数学'],
    ['春晖楼','class','制图实验室','635180','ce9344','地图制图'],
    ['体育文化中心','rally','乒乓球社','893543','e39a49'],
    ['北院游泳馆','pool','小黄鸭训练池','125f66','eab743'],
    ['博士沙龙','salon','数趣茶座','29594c','c78835'],
    ['博远楼','market','花事创业集市','9b3e4c','e58945']
  ]).map(([name,type,title,color,accent,topic],id)=>({name,type,title,color,accent,topic,id,an}))
}

function roomModel(site){
  const {name,type,title,an,color,accent,topic,id}=site
  const food=type==='food',lecture=type==='class',library=type==='library'
  const dome=library&&an,tiers=['卓远楼','博思楼','北院逸夫楼'].includes(name),studio=['诚远楼','行知楼','齐远楼','鹏云楼4','成蹊楼','行远楼','资远楼','毓新楼','汇新楼'].includes(name)
  const lab=['伍谢瑞芝实验楼','修远楼','春晖楼','鹏云楼1','南院逸夫楼','逸远楼'].includes(name),hall=type==='hall'
  const mulian=name==='木莲餐厅',roundTables=['海桐餐厅','樱花餐厅','丁香餐厅'].includes(name),buffet=name==='银杏餐厅',booths=['梧桐餐厅','英华餐厅','商务3号楼'].includes(name)
  const sport=['hoop','pool','rally','badminton'].includes(type),big=sport&&type!=='rally'
  const X=site.home?6.4+id%3*.72:big?13:food?10:lecture?7:dome?12:hall?10:9,Z=site.home?7.3+id%4*.54:big?18:food?10:lecture?8:dome?12:hall?13:10,H=site.home?4.03:big?10.4:lecture?4.35:hall?7.8:5.15
  const items=[],labels=[],walls=[],people=[],zones=[],fans=[],steam=[],shades=[]
  const model={X,Z,H,items,labels,walls,people,zones,fans,steam,shades,tiers,dome,food}
  const wood=an?'d8a36d':'bb8051',pale='f3e6cf',dark='334147',oak='895434',grey='89969a',white='fffaf1'
  const pi=Math.PI
  let seed=id*139+76+(an?10000:0)
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
  const pick=arr=>arr[Math.floor(rand()*arr.length)]
  // Stored as simple primitives for both the GPU batches and the Blender export.
  function add(shape,x,y,z,w,h,d,col,mat='',ry=0,rx=0,rz=0){
    items.push({shape,x,y,z,w,h,d,col,mat,ry,rx,rz})
  }
  function box(x,y,z,w,h,d,c,m='',ry=0,rx=0,rz=0){add('box',x,y,z,w,h,d,c,m,ry,rx,rz)}
  function disk(x,y,z,w,h,c,m='',rx=0,rz=0){add('round',x,y,z,w,h,w,c,m,0,rx,rz)}
  function dot(x,y,z,w,h,d,c,ry=0,rx=0,rz=0){add('leaf',x,y,z,w,h,d,c,'',ry,rx,rz)}
  function panel(x,y,z,w,h,text,bg,ink=white,angle=0,kind='text'){
    labels.push({x,y,z,w,h,text,bg,ink,angle,kind})
  }
  function block(x,z,w,d){walls.push({x,z,w,d});shades.push([x,z,w,d,.38])}
  function person(x,z,a,role='',h=0,seat=false){
    people.push({x,z,a,h,role,seat,shirt:pick(['276d77','c76c42','ba4041','ecac34','485c93','e3e3d6','659179','8f657e']),hair:pick(['bun','bobHair',null,'spectacles',null])})
    if(!seat)block(x,z,.42,.42)
  }
  function plant(x,z,size=1,y=0){
    const s=size
    if(!y)block(x,z,.51*s,.51*s)
    disk(x,y+.249*s,z,.51*s,.498*s,'c37149')
    disk(x,y+.47*s,z,.55*s,.09*s,'efae75')
    disk(x,y+.52*s,z,.49*s,.02*s,'4b392b')
    disk(x,y+.88*s,z,.038*s,.85*s,'4b7041')
    for(let i=0;i<15;i++){
      const a=i*2.399,r=(.11+rand()*.22)*s
      dot(x+r*Math.sin(a),y+(.68+i*.052)*s,z+r*Math.cos(a),.21*s,.105*s,.64*s,pick(['456d3d','7a9a47','446f52','286546','8aa34d']),a,-.24-i*.045,rand()*.48)
    }
  }
  function clock(x,y,z){
    disk(x,y,z,.76,.1,dark,'',pi/2)
    panel(x,y,z+.056,.711,.711,'10:12','fff7e1',dark,0,'clock')
  }
  function lightRing(x,y,z,r,edges){
    const angle=2*pi/edges
    for(let i=0;i<edges;i++){
      const a=i*angle,px=x+r*Math.sin(a),pz=z+r*Math.cos(a),w=2*r*Math.tan(angle/2)+.023
      box(px,y,pz,w,.119,.14,dark,'metal',a)
      box(px,y-.071,pz,w,.04,.103,'fff3ce','glow',a)
    }
  }
  function glassWall(side){
    const x=side*X
    box(x,.38,0,.25,.76,Z*2,an?'e4dcd3':'ebd6b5')
    box(x,.8,0,.5,.08,Z*2,white)
    box(x-side*.14,.075,0,.07,.15,Z*2,dark)
    box(x,H-.325,0,.32,.65,Z*2,pale)
    const count=Math.round(Z/1.7),bw=Z*2/count
    for(let j=0;j<=count;j++){
      const z=-Z+j*bw
      box(x,H/2,z,.35,H,.34,white)
      if(j===count)break
      for(let k=0;k<3;k++)box(x,(H+.15)/2,z+bw*k/3+.025,.115,H-1.45,.061,dark,'metal')
      for(const y of [.88,1.83,H-1.35,H-.68])box(x,y,z+bw*.5,.12,.068,bw,dark,'metal')
      if(lecture||!an){
        const sy=lecture?(j%2?1.4:.48):.24
        box(x-side*.14,H-.64-sy/2,z+bw*.5,.046,sy,bw-.38,lecture?'91b8b9':'d9b378','linen')
        box(x-side*.14,H-.64-sy,z+bw*.5,.071,.033,bw-.35,dark)
      }
      if(j%2===0)plant(x-side*.11,z+bw*.4,.34,.841)
    }
  }
  function garden(side){
    // Set back from the glass so leaves, the path and the opposite facade parallax.
    const x=side*(X+12),outer='garden'
    box(x,-.26,0,24,.43,69,'92ab66',outer)
    box(x-side*8,-.047,0,2.15,.05,64,'d4c9ae',outer)
    const sx=side*(X+23)
    for(let i=-1;i<=1;i++){
      const sz=29*i+(side<0?6:-3)
      const wall=an?'b86c4e':'e9d2b2'
      box(sx,7,sz,6,15,24,wall,outer)
      for(let j=0;j<4;j++){
        const y=1.92+j*3.6
        box(sx-side*3,y,sz,.26,2.08,22,'648699','skyglass')
        box(sx-side*3.2,y-1.16,sz,.91,.26,24,'efdec3',outer)
      }
      for(let k=-5;k<=5;k++)box(sx-side*3.22,7,sz+k*2,.35,15,k%2?.23:.52,k%2?'f7e7ce':wall,outer)
      box(sx-side*.1,14.59,sz,7,.51,25,dark,outer)
    }
    for(let i=0;i<14;i++){
      const tx=side*(X+5.9+rand()*9),tz=-28+i*4.4,th=3+rand()*3.8
      box(tx,th/2,tz,.28,th,.29,'735340',outer)
      for(let l=0;l<11;l++){
        const a=l*2.4,r=rand()*2.4,s=1.8+rand()*3
        add('leaf',tx+r*Math.cos(a),th+rand()*2.1-1,tz+r*Math.sin(a),s,s*.78,s*.94,pick(['a4be54','5b873c','37765a','87aa4c','bed36a','749f51']),outer,l,.2)
      }
    }
    for(let i=0;i<31;i++)add('leaf',side*(X+2),.29,-Z*2+i*Z*.135,1.55,.9+rand()*.56,2.78,pick(['5c9254','769848','a0bb4b']),outer,i)
  }
  function exit(){
    const z=Z-.19
    box(0,1.46,z,3.44,2.92,.24,dark,'metal')
    for(const i of [-1,1]){
      const x=i*.798
      box(x,1.42,z-.161,1.52,2.76,.093,wood,'wood')
      box(x,1.8,z-.213,1.13,1.49,.039,'96bdc2','metal')
      box(x,1.54,z-.235,1.15,.107,.024,white)
      box(x,1.46,z-.235,1.15,.029,.024,color)
      box(i*.18,1.13,z-.275,.055,.639,.065,dark,'metal')
      box(x,.17,z-.217,1.42,.25,.023,grey,'metal')
    }
    box(0,3.28,z,2.34,.54,.17,'246457')
    panel(0,3.28,z-.091,2.3,.5,'返回校园   EXIT','1d695a',white,pi)
    box(0,.014,z-.91,3.72,.026,1.65,'425351','linen')
    plant(-2.55,Z-.69,1.11);plant(2.55,Z-.69,1.11)
    zones.push({kind:'exit',x:0,z:Z-.96,r:1.48})
  }
  function shell(){
    box(0,-.126,0,X*2+.42,.25,Z*2+.32,lecture?'d8cbb6':library?'d7cebd':type==='rally'?(an?'b56054':'537781'):'d6d5c8','floor')
    for(const side of [-1,1]){
      glassWall(side);garden(side)
      box(0,H/2,side*Z,2*X,H,.26,an?'eee7d9':'f7ebd7')
      box(0,.085,side*(Z-.14),2*X,.17,.05,dark)
      box(0,H-.13,side*(Z-.22),2*X,.26,.28,white)
      shades.push([side*X,0,.84,2*Z,.31],[0,side*Z,2*X,.82,.33])
    }
    exit()
    if(!dome){
      const slats=!sport&&(an||library||booths||hall||lab||type==='salon')
      box(0,H+.14,0,2*X+.2,.28,2*Z+.3,slats?'4b5050':'f1e7d3')
      for(let x=-X+.25;x<X;x+=slats?.24:1.15){
        box(x,H-.071,0,slats?.095:.062,.14,Z*2,slats?(lecture||mulian?'333d44':wood):'e4d7c3',slats?'wood':'')
      }
      for(let z=-Z+2;z<Z;z+=4){
        box(0,H-.19,z,X*2,.38,.41,mulian?'32373d':slats?'59524a':'f6ebdb')
        if(studio||mulian||roundTables||hall)continue
        for(let x=-X+2;x<X;x+=4){
          box(x,H-.445,z,2.46,.138,.34,'bfbcaf','metal')
          box(x,H-.528,z,2.34,.038,.29,'fff5d6','glow')
        }
      }
      if(mulian){
        for(const x of [-6,-2,2,6]){
          for(const side of [-1,1])box(x+side*1.37,H-.484,.96,.12,.08,13.8,'fff5d6','glow')
          for(const side of [-1,1])for(let j=0;j<18;j++){
            const a=pi*(j+.5)/18
            box(x+Math.cos(a)*1.37,H-.484,.96+side*(6.9+Math.sin(a)*1.37),.247,.08,.124,'fff5d6','glow',side*(a-pi/2))
          }
        }
      }else if(studio||roundTables){
        for(const x of [-3.6,0,3.6])for(const z of [-4.2,0,4.2]){
          lightRing(x,H-.55,z,studio?1.123:1.477,studio?6:30)
          for(const dir of [-1,1])disk(x,H-.28,z+dir*(studio?1.123:1.477),.03,.56,dark)
        }
      }
    }
    if(!an&&!library&&!booths&&!hall&&!lab&&!sport&&!['gallery','market','salon','lantern','pottery'].includes(type))for(const x of [-X/2,X/2])for(const z of [-Z/3,Z/3]){
      disk(x,H-.49,z,.067,.76,dark)
      disk(x,H-.91,z,.28,.19,'d6cfb8')
      fans.push([x,H-.927,z])
    }
    if(!food){
      for(const side of [-1,1])for(const j of [-1,1]){
        const x=side*X*.68,z=j*(Z-.32)
        box(x,H-.85,z,1.76,.54,.43,white)
        box(x,H-.97,z-j*.221,1.55,.116,.036,dark)
        box(x,H-.91,z-j*.228,1.57,.095,.08,'c9c9bd')
      }
    }
  }
  function chair(x,z,side,y=0,c=wood){
    const w=.5
    for(const a of [-1,1])for(const b of [-1,1])box(x+a*.202,y+.225,z+b*.193,.038,.45,.038,dark,'metal')
    box(x,y+.445,z,w,.065,.482,c,'wood')
    for(const k of [-1,1])box(x+k*.196,y+.633,z+.212*side,.034,.42,.036,dark,'metal',0,side*.11)
    box(x,y+.8,z+side*.238,.491,.234,.045,c,'wood',0,side*.13)
    shades.push([x,z,.564,.56,.37])
  }
  function table(x,z,w,d,y=0,h=.76,c=wood){
    box(x,y+h-.045,z,w,.09,d,c,'wood')
    box(x,y+h-.118,z,w-.17,.073,d-.18,dark,'metal')
    for(const a of [-1,1])for(const b of [-1,1]){
      const px=x+a*(w/2-.111),pz=z+b*(d/2-.105)
      box(px,y+(h-.09)/2,pz,.062,h-.09,.062,dark,'metal')
      shades.push([px,pz,.16,.16,.55])
    }
  }
  function mug(x,y,z,c='f6ecda'){
    disk(x,y+.111,z,.085,.222,c,'metal')
    disk(x,y+.234,z,.09,.038,dark)
  }
  function notebook(x,y,z){
    const rot=rand()*.52-.25
    box(x,y+.014,z,.238,.027,.292,pick([accent,color,'a13e3e','354c73']),'',rot)
    box(x,y+.03,z,.22,.012,.273,white,'',rot)
    for(let i=0;i<5;i++)box(x,y+.037,z-.095+i*.031,.14,.003,.004,grey,'',rot)
    box(x+.114,y+.044,z+.004,.012,.012,.164,dark,'',-.36)
  }
  function laptop(x,y,z,side){
    box(x,y+.019,z,.396,.037,.273,grey,'metal')
    box(x,y+.04,z,.33,.006,.171,dark)
    box(x,y+.167,z-.121*side,.393,.27,.021,dark,'metal',0,-side*.124)
    box(x,y+.167,z-.109*side,.361,.239,.007,'6993ae','glow',0,-side*.124)
    for(let i=0;i<4;i++)box(x-.045*side,y+.19-i*.02,z-.08*side,.191,.006,.004,pale)
  }
  function bowl(x,y,z){
    disk(x,y+.032,z,.24,.066,'e4eeee')
    disk(x,y+.092,z,.286,.087,white)
    disk(x,y+.134,z,.248,.012,'d79140')
    for(let i=0;i<9;i++)dot(x+(rand()-.5)*.155,y+.148,z+(rand()-.5)*.14,.058,.036,.048,pick(['f1ce90','469344','d34727','7ca539']))
    for(const k of [0,.021])box(x+.185+k,y+.01,z,.008,.015,.289,oak,'wood',-.082)
  }
  function selfServe(x,z){
    table(x,z,1.78,4.79,0,.948,oak)
    block(x,z,1.86,4.87)
    box(x,.415,z,1.71,.83,4.68,wood,'wood')
    box(x,.95,z,1.82,.117,4.84,'dedfdc','metal')
    for(const dir of [-1,1]){
      box(x,1.628,z+dir*2.19,.077,1.36,.09,grey,'metal')
      box(x,1.925,z+dir*1.954,1.16,.45,.09,color)
      panel(x,1.925,z+dir*2.037,1.14,.44,'自选称重',color,white,dir===1?0:pi)
      for(let i=0;i<6;i++){
        const cx=x+dir*.425,cz=z-1.733+.69*i
        box(cx,1.054,cz,.686,.082,.604,grey,'metal')
        box(cx,1.09,cz,.634,.05,.525,pick(['964926','b5723b','638544','d3a330']))
        for(let j=0;j<14;j++)dot(cx+rand()*.47-.24,1.136+rand()*.035,cz+rand()*.374-.18,.152,.076,.113,pick(['639147','dfa33a','b43b25','eed09a']))
      }
    }
    box(x,1.611,z,.847,.081,4.59,dark,'metal')
    box(x,1.558,z,.82,.035,4.53,'ffdf92','glow')
    zones.push({kind:'counter',n:2,x:x-.915,z,r:2.18})
    steam.push([x-.374,1.18,z])
  }
  function restaurant(){
    const counter=-Z+2.48
    box(0,1.59,-Z+.174,X*2,3.18,.06,'e1e2d9','tile')
    box(0,3.34,counter-.81,19.06,.67,3.12,wood,'wood')
    box(0,3.002,counter+.74,18.87,.032,.072,'ffebb4','glow')
    for(let i=0;i<3;i++){
      const x=(i-1)*6,c=i===1?color:accent
      zones.push({kind:'counter',x,z:counter+1,r:3.46,n:i})
      box(x,1.29,-Z+.56,5.68,.11,.61,grey,'metal')
      box(x,1.89,-Z+.52,5.69,.058,.64,white)
      for(let j=0;j<8;j++){
        const px=x-2.41+j*.658
        disk(px,1.55,-Z+.46,.43,.52,grey,'metal')
        disk(px,1.808,-Z+.46,.46,.044,dark)
        for(let i=0;i<4;i++)disk(px,1.95+i*.05,-Z+.47,.28,.048,white)
      }
      box(x,.482,counter,5.89,.964,1.075,an?wood:'ebe3d4',an?'wood':'tile')
      box(x,.145,counter+.543,5.89,.204,.04,dark)
      box(x,.78,counter+.542,5.89,.076,.04,c)
      box(x,.997,counter,5.93,.093,1.43,'e3e3d8','metal')
      box(x,.937,counter+.719,5.94,.042,.04,'fff1ab','glow')
      block(x,counter,6,1.41)
      panel(x,2.689,counter+.714,5.92,.73,('0'+(i+1))+'   '+topic[i]+'     '+['点心','米食','小灶'][i],c,white,0,'canteen')
      box(x,2.678,counter+.6,6,.83,.199,dark)
      box(x,1.7,counter+.11,5.99,.065,.74,grey,'metal')
      for(const k of [-1,1]){
        box(x+k*2.887,1.651,counter+.411,.083,1.34,.08,grey,'metal')
        box(x+k*2.928,1.65,counter,.143,3.3,1.14,pale,'tile')
      }
      for(let j=0;j<9;j++){
        const px=x-2.55+j*.514
        box(px,1.09,counter+.01,.49,.123,.584,grey,'metal')
        box(px,1.151,counter+.01,.432,.027,.523,pick(['bc6a27','bd9a38','63933d','b54e27','953f25']))
        for(let k=0;k<10;k++)dot(px+rand()*.32-.16,1.168+rand()*.039,counter-.174+rand()*.34,.109,.091,.12,pick(['68934a','dcb43c','ab482b','bc7d38','f8dca5']))
        if(j%2===0)disk(px-.041,1.782,counter+.12,.295,.119,white)
      }
      box(x+2.28,1.179,counter+.36,.21,.29,.21,dark)
      box(x+2.28,1.365,counter+.44,.32,.224,.052,dark,'metal',0,-.22)
      box(x+2.28,1.365,counter+.476,.27,.18,.022,'68b8a5','glow',0,-.22)
      person(x+.62,counter-1.09,pi,'vendor')
      steam.push([x-.27,1.23,counter+.24])
      if(i!==1)person(x-1.47,counter+1.24,0)
    }
    for(const side of [-1,1])for(const x of [3.25,7.26]){
      const cx=side*x
      for(let j=0;j<4;j++){
        const z=-3.29+j*3.25,spot=rand()
        if(buffet&&cx===3.25&&j<2){
          if(!j)selfServe(cx,z+1.625)
          continue
        }
        block(cx,z,2.23,2.08)
        if(roundTables){
          disk(cx,.735,z,1.61,.056,'ecd4ac','wood')
          disk(cx,.352,z,.156,.71,dark,'metal')
          disk(cx,.053,z,.81,.077,dark,'metal')
        }else table(cx,z,2.23,.941,0,.763,an?'e2b77e':booths?'ac6942':pale)
        if(booths||mulian&&x>6)for(const dir of [-1,1]){
          box(cx,.235,z+dir*.79,2.156,.465,.51,wood,'wood')
          box(cx,.687,z+dir*1.032,2.159,.775,.094,color,'linen')
          box(cx,.469,z+dir*.779,2.139,.087,.457,'b58755','linen')
          box(cx,1.101,z+dir*1.032,2.186,.071,.14,wood,'wood')
        }
        const seatZ=roundTables?.91:.754
        const n=spot>.38?(j+id+(side>0?1:0))%4:-1
        for(let k=0;k<4;k++){
          const s=k>1?1:-1,sx=cx+(k%2?.536:-.536)
          if(!booths&&!(mulian&&x>6))chair(sx,z+s*seatZ,s,0,roundTables?(j%2?color:accent):an?wood:(j%2?color:accent))
          if(k===n){
            person(sx,z+s*seatZ,s>0?0:pi,'',0,true)
            bowl(sx,.769,z+s*.236)
          }else zones.push({kind:'seat',x:sx,z:z+s*seatZ,dir:s,r:2.32})
        }
        box(cx,.836,z,.23,.145,.147,'e1b073','wood')
        box(cx,.929,z,.14,.064,.008,white)
        if((j+side)%2)plant(cx+.32,z,.22,.764)
        if(!roundTables&&!mulian&&(j===1||j===3||booths)&&x===3.25){
          disk(cx,H-.98,z,.022,1.96,dark)
          add('shade',cx,H-2.06,z,.673,.279,.673,color)
          disk(cx,H-2.22,z,.659,.032,'ffdf99','glow')
        }
        if((mulian||booths)&&x===3.25&&j%2===0){
          const px=side*1.78
          box(px,.3,z+.015,.417,.6,2.061,wood,'wood')
          block(px,z+.015,.417,2.09)
          for(const dz of [-.713,0,.713])plant(px,z+dz,.567,.604)
        }
      }
    }
    for(const side of [-1,1]){
      for(const i of [-1,1]){
        const x=5.23*side,z=1.63+3.25*i
        box(x,H/2,z,.57,H,.57,pale,'tile')
        box(x,.562,z,.604,1.11,.604,wood,'wood')
        panel(x,1.95,z+.289,.44,.91,'0'+(side<0?1:2),color)
        block(x,z,.59,.59)
      }
      plant(9.28*side,8.81,1.25)
      panel(side*5.42,2.34,Z-.138,3.96,.86,side>0?'一 粥 一 饭  ·  当 思 来 处':'珍 惜 粮 食  ·  光 盘 行 动',color,white,pi)
    }
    panel(0,3.995,counter+.701,6.2,.639,name+'   /   '+title,mulian||booths?color:'f6ead2',mulian||booths?white:color)
    box(0,3.995,counter+.58,6.43,.82,.21,oak,'wood')
    if(mulian||booths){
      box(0,4.041,counter+.309,18.85,1.75,.427,wood,'wood')
      for(const side of [-1,1])for(let i=0;i<14;i++)box(side*(3.441+i*.432),4.162,counter+.557,.12,1.483,.09,oak,'wood')
    }
    clock(-6.76,4.09,counter+.698)
  }
  function classroom(){
    const front=-Z+.466
    const chalk=studio||lab?color:an?'27424f':'214942'
    box(0,2.036,front-.136,11.87,2.69,.192,oak,'wood')
    box(0,1.967,front,11.55,2.363,.132,'bbc7c1','metal')
    panel(0,1.97,front+.074,11.463,2.268,topic,chalk,'efeacf',0,'board')
    box(0,.804,front+.105,11.66,.074,.21,grey,'metal')
    for(let i=0;i<12;i++)box(rand()*6-3,.862,front+.146,.086,.019,.018,rand()>.72?'f4c15d':white,'',rand()*.4)
    box(2.333,.886,front+.132,.2,.092,.12,'527989')
    clock(0,3.803,front+.091)
    panel(0,2.385,Z-.139,7.7,.871,'好 学 笃 行     厚 德 致 远','f2e8d5','963736',pi)
    // Low lectern, a screen and a document camera.
    const lx=-3.76,lz=-5.41
    box(lx,.546,lz,1.86,1.083,.772,wood,'wood')
    box(lx,1.132,lz,2,.108,.893,'3a4249','metal')
    box(lx,.601,lz+.39,1.767,.705,.044,color)
    panel(lx,.596,lz+.418,1.69,.484,'云 南 财 经 大 学',color)
    disk(lx+.21,1.37,lz,.057,.343,dark)
    box(lx+.21,1.537,lz,.596,.385,.064,dark,'metal',0,.16)
    disk(lx+.711,1.419,lz+.027,.022,.51,dark,'metal',.202)
    dot(lx+.711,1.68,lz+.055,.062,.063,.111,dark)
    block(lx,lz,2,.91)
    person(2.76,-5.89,pi+.36,'teacher')
    zones.push({kind:'teacher',x:2.76,z:-5.87,r:2.54})
    plant(-6.17,-6.897,1.28);plant(6.227,-6.885,1.46)
    for(const side of [-1,1]){
      const x=side*5.9
      box(x,3.345,-Z+.534,.392,.71,.419,dark)
      for(const y of [3.18,3.49])disk(x,y,-Z+.756,.229,.055,'1e2527','',pi/2)
      box(side*3.845,3.5,-Z+.853,3.057,.115,.247,white,'metal')
      box(side*3.845,3.43,-Z+.853,2.934,.032,.17,'fff5da','glow')
    }
    disk(0,3.65,-1,.041,.995,dark)
    box(0,3.12,-1,.526,.199,.451,white)
    disk(.146,3.123,-1.242,.105,.061,'c0f3f4','glow',pi/2)
    if(tiers){
      for(let j=0;j<6;j++){
        box(0,(j+1)*.05,-2.78+j*1.55,12.07,.1*(j+1),1.559,wood,'wood')
        box(0,(j+1)*.1,-3.529+j*1.55,12.07,.018,.069,'f1d894')
      }
    }
    const count=studio?3:6
    for(let row=0;row<count;row++){
      const z=studio?-2.495+row*3.56:-2.919+row*1.55,h=tiers?(row+1)*.1:0
      for(const side of [-1,1]){
        const x=side*(studio?3.48:3.332)
        const w=studio?3.42:4.36,d=studio?1.256:.597
        block(x,z+(studio?0:.285),w,studio?2.33:1.061)
        table(x,z,w,lab?.807:d,h,.785,lab?'aebcc6':studio?'dfbf93':an?'eee5cf':'dfb378')
        if(studio){
          if(topic==='摄影'){
            box(x,.871,z,.284,.179,.146,dark,'metal')
            disk(x,.869,z+.093,.134,.12,'223036','metal',pi/2)
            disk(x,.869,z+.155,.092,.023,'358a9d','metal',pi/2)
            box(x+.067,.968,z,.073,.047,.064,grey,'metal')
          }else if(topic==='工程管理'){
            box(x,.808,z,1.478,.039,.436,'618a54')
            for(let i=-2;i<=2;i++){
              const h=.143+.19*rand()
              box(x+i*.269,.825+h/2,z,.221,h,.272,i%2?white:'dc7946')
              box(x+i*.269,.831+h,z,.23,.029,.289,grey)
            }
          }else if(topic==='平面设计'){
            for(let j=0;j<8;j++)box(x-.555+.146*j,.814,z,.137,.048,.232,[color,accent,white,'4e88bc','df826e','8db485','c77a9e','efbc58'][j])
          }else if(topic==='新闻写作'){
            disk(x,.817,z,.281,.057,dark)
            disk(x,.983,z,.035,.314,grey,'metal',-.258)
            dot(x,1.149,z-.047,.105,.172,.107,'30313a')
          }
        }
        if(!studio)box(x,h+.51,z-d/2+.06,w-.17,.387,.045,an?color:'a7714a','wood')
        const seats=studio||lab?3:4
        for(const direction of (studio?[-1,1]:[1]))for(let j=0;j<seats;j++){
          const cx=x+(j-(seats-1)/2)*(w/seats),cz=z+(d/2+.272)*direction
          chair(cx,cz,direction,h,an?((row+j)%3===0?accent:'50879b'):wood)
          const occupied=rand()<.238&&!(row===0&&j===seats-1)
          if(occupied)person(cx,cz,direction>0?0:pi,'',h,true)
          else zones.push({kind:'seat',x:cx,z:cz,y:h,dir:direction,r:2.12})
          const tz=z+direction*(studio?.331:.045)
          if(lab){
            box(cx,.836,z-.137,.29,.048,.205,dark)
            disk(cx,.978,z-.155,.057,.282,'454753','metal')
            box(cx,1.181,z-.134,.732,.447,.057,'1e2b35','metal')
            box(cx,1.181,z-.101,.687,.396,.01,'1e385a','glow')
            for(let i=0;i<6;i++){
              const l=.2+rand()*.31
              box(cx-.285+l/2,1.317-i*.051,z-.092,l,.013,.01,i%3?'83e7ed':'e8bb73','glow')
            }
            box(cx,.81,z+.225,.48,.035,.148,'394753','metal')
            dot(cx+.347,.828,z+.226,.071,.043,.117,'29343b')
          }else if(occupied||rand()<.53){
            if(an&&rand()>.4)laptop(cx,h+.789,tz,direction)
            else notebook(cx,h+.789,tz)
            if(rand()>.4)mug(cx-.341,h+.79,tz,pick([color,accent,white]))
          }
        }
      }
    }
    if(tiers)for(let j=0;j<5;j++)box(0,.05*(5-j),5.927+j*.29,4,(5-j)*.1,.286,wood,'wood')
  }
  function atrium(){
    // Stacked gallery fronts and radial steelwork under the Anning skylight.
    const r=8.62,n=48,step=2*pi/n
    for(const i of [-1,1]){
      box(i*10.4,H+.04,0,3.3,.37,24,wood,'wood')
      box(0,H+.04,i*10.4,17.6,.37,3.3,wood,'wood')
    }
    for(const i of [-1,1])for(const j of [-1,1])box(i*8,H+.04,j*8,3,.37,3,wood,'wood')
    for(let j=0;j<n;j++){
      const a=j*step,s=Math.sin(a),c=Math.cos(a)
      for(let k=0;k<3;k++){
        const y=H+3.75*k
        box(s*(r+1.93),y+.022,c*(r+1.93),4.13,.39,4,wood,'wood',a)
        box(s*(r+.114),y+.317,c*(r+.114),1.219,1.39,.25,'b67543','wood',a)
        box(s*r,y+1.02,c*r,1.19,.096,.18,'563f35','metal',a)
        box(s*r,y-.193,c*r,1.211,.083,.183,'ffda95','glow',a)
        box(s*(r+3.6),y+1.817,c*(r+3.6),1.72,3.72,.21,'805b48','wood',a)
        if(j%3===0)box(s*(r+.796),y+1.895,c*(r+.796),.31,3.794,.34,pale,'',a)
        for(const l of [-.31,0,.31])box(s*(r+.515)+l*c,y+.476,c*(r+.515)-l*s,.055,1.161,.072,'664936','wood',a)
      }
      const y=H+11.18
      box(s*(r+2),y,c*(r+2),3.33,.41,4.38,wood,'wood',a)
      box(s*r,y+.11,c*r,1.212,.368,.277,dark,'metal',a)
      box(s*4.31,y+1.093,c*4.31,.065,.129,8.94,dark,'metal',a,.229)
      for(const rad of [2.2,4.4,6.5,8.41])box(s*rad,y+2.1-.23*rad,c*rad,rad*.14,.069,.058,dark,'metal',a)
    }
    disk(0,H+13.348,0,1.19,.194,dark)
    for(const side of [-1,1])for(const dir of [-1,1]){
      const x=side*6.53,z=dir*6.53
      disk(x,H/2,z,.766,H,'f2e3c7')
      disk(x,.463,z,.886,.927,wood,'wood')
      block(x,z,.81,.81)
    }
  }
  function shelf(x,z,yaw,index){
    const c=Math.cos(yaw),s=Math.sin(yaw)
    const put=(u,y,v,w,h,d,co,m='')=>box(x+c*u+s*v,y,z+c*v-s*u,w,h,d,co,m,yaw)
    const w=3.22
    put(0,1.06,0,w,2.12,.632,oak,'wood')
    put(0,2.173,0,w+.064,.113,.711,wood,'wood')
    block(x,z,Math.abs(c)*w+Math.abs(s)*.73,Math.abs(c)*.73+Math.abs(s)*w)
    for(const dir of [-1,1]){
      for(const u of [-1.584,0,1.584])put(u,1.06,dir*.302,.064,2.12,.239,wood,'wood')
      for(let j=0;j<5;j++){
        put(0,.169+j*.385,dir*.337,w,.058,.218,wood,'wood')
        for(let i=0;i<20;i++){
          const h=.183+rand()*.157,u=-1.462+i*.153
          if(rand()<.081)continue
          put(u,.198+j*.385+h/2,dir*.33,.137,h,.123+rand()*.079,pick(['ddad70','e3ceac','8c453a','376d74','c99472','36505d','ebc183','81996c','763b2f','d4d9d4','374b6e']))
          if(rand()<.34)put(u,.254+j*.385,dir*.435,.114,.019,.007,pale)
        }
      }
      const px=x+dir*.339*s,pz=z+dir*.339*c
      panel(px,2.035,pz,1.66,.184,['F  经济 · 金融','I  文学 · 诗歌','K  历史 · 地理','T  科学 · 技术'][index%4],color,white,yaw+(dir<0?pi:0))
      zones.push({kind:'shelf',x:x+dir*.867*s,z:z+dir*.867*c,n:index%4,r:2.18})
    }
  }
  function reading(){
    if(dome)atrium()
    for(const side of [-1,1]){
      for(let j=0;j<3;j++){
        const x=side*(X-2.39),z=(j-1)*4.424
        shelf(x,z,pi/2,j+(side>0?1:0))
      }
      for(const j of [-1,1]){
        const x=(X-5.791)*side,z=j*(Z-2.145)
        shelf(x,z,0,(j===1?1:0)+(side===-1?2:0))
      }
      plant((X-1)*side,-Z+1,1.66)
      const cx=(dome?4.235:3.19)*side
      for(const j of [-1,1]){
        const z=j*(dome?3.19:2.465)
        block(cx,z,3.45,2.304)
        table(cx,z,3.45,1.292)
        for(let l=0;l<3;l++){
          const px=cx+(l-1)*1.087
          disk(px,1.003,z,.037,.505,dark)
          box(px,1.288,z,1.086,.147,.144,dark)
          box(px,1.212,z,1.062,.024,.125,'ffedb9','glow')
          for(const dir of [-1,1]){
            const pz=z+dir*.892
            chair(px,pz,dir,0,an?'d8b27f':wood)
            if(rand()<.228){
              person(px,pz,dir>0?0:pi,'',0,true)
              if(rand()<.6)laptop(px,.76,z+.369*dir,dir)
              else notebook(px,.76,z+.359*dir)
            }else{
              zones.push({kind:'seat',x:px,z:pz,dir,r:1.93})
              if(rand()<.451)notebook(px,.76,z+.402*dir)
            }
          }
        }
      }
    }
    const deskZ=-Z+3.335
    table(0,deskZ,4.684,1.224,0,1.047)
    box(0,.481,deskZ+.534,4.69,.96,.216,color)
    panel(0,.517,deskZ+.646,3.186,.576,'借 阅 咨 询    /    SERVICE',color)
    laptop(.436,1.05,deskZ,-1)
    plant(1.682,deskZ,.372,1.05)
    for(let i=0;i<6;i++)box(-1.735,1.074+i*.052,deskZ,.292,.052,.337,pick([color,accent,'854431',white]),'',rand()*.3)
    block(0,deskZ,4.73,1.277)
    person(.758,deskZ-1.197,pi,'librarian')
    zones.push({kind:'desk',x:0,z:deskZ+.972,r:2.72})
    for(let i=-12;i<=12;i++)box(i*.461,2.446,-Z+.258,.187,4.898,.167,wood,'wood')
    box(0,2.94,-Z+.426,5.87,1.33,.147,color)
    panel(0,2.94,-Z+.509,5.66,1.281,'云财图书馆   '+title,color)
    clock(0,4.34,-Z+.32)
    for(let i=0;i<2;i++)plant((i?1:-1)*(dome?7.8:6.842),Z-1.28,1.59)
  }
  function auditorium(){
    model.hall=true
    const curtain=an?'243d66':'821c32'
    const y=.72
    box(0,.361,-10.33,18.97,y,5.14,wood,'wood')
    block(0,-10.33,19.12,5.14)
    box(0,.401,-7.724,18.98,.471,.12,oak,'wood')
    box(0,.645,-7.646,18.96,.04,.058,'ffce78','glow')
    for(const s of [-1,1]){
      for(let j=0;j<4;j++)box(s*7.92,.092*(4-j),-7.58+j*.33,1.95,.18*(4-j),.36,wood,'wood')
      block(s*7.92,-6.98,1.96,1.47)
      for(let i=0;i<9;i++){
        const x=s*(5.61+i*.451)
        disk(x,3.938,-10.99+.15*Math.cos(i),.601,6.47,i%2?color:curtain,'linen')
        disk(x,3.938,-8.478,.534,6.48,i%2?curtain:color,'linen')
      }
      for(let j=0;j<6;j++){
        box(s*9.6,3.37,-5.53+2.911*j,.4,6.73,1.94,curtain,'linen')
        box(s*9.335,3.63,-5.53+2.911*j,.22,3.69,.143,'ffda83','glow')
      }
      for(let j=0;j<5;j++)box(s*5.964,6.575-j*.402,-7.338,.782,.38,.511,'1b2332','metal',0,-.27)
      for(let j=0;j<4;j++)plant(s*(5.95+j*.646),-7.257,.57)
    }
    box(0,3.9,-11.84,12.3,5.84,.44,curtain)
    panel(0,3.911,-11.597,11.849,5.327,topic,color,white,0,'show')
    for(let x=-8;x<=8;x+=.26)disk(x,6.81,-8.013,.325,1.44,curtain,'linen')
    box(0,6.97,-7.76,17.2,.134,.2,accent)
    for(const x of [-4.5,0,4.5]){
      const c=x<0?'55b4ed':x>0?'f6767d':'fcca53'
      for(const k of [-1,0,1]){
        disk(x+k*.617,6.18,-7.55,.309,.58,dark,'metal',.32)
        disk(x+k*.617,5.92,-7.623,.274,.034,c,'glow',.32)
      }
      disk(x,.748,-9.23,2.262,.022,c)
      person(x,-9.24,pi,'teacher',y)
      disk(x+.267,1.436,-8.725,.044,1.416,'202c34','metal')
      dot(x+.267,2.172,-8.723,.095,.097,.184,dark)
    }
    for(let i=0;i<9;i++)for(const s of [-1,1]){
      const z=-4.554+i*1.58
      block(s*4.966,z,6.65,1.08)
      for(let j=0;j<8;j++){
        const x=s*(2.061+j*.83)
        box(x,.22,z,.61,.423,.591,'362723')
        box(x,.462,z,.692,.108,.579,color,'linen')
        box(x,.742,z+.301,.69,.816,.185,color,'linen',0,.124)
        box(x,.873,z+.433,.613,.461,.048,'62372c','wood',0,.124)
        box(x,.583,z+.407,.127,.046,.038,'e1aa49','metal')
        for(const dir of [-1,1])box(x+dir*.364,.551,z,.078,.17,.686,oak,'wood')
        if(rand()<.37)person(x,z,0,'',0,true)
      }
    }
    block(0,-4.45,2.32,.818)
    box(0,.508,-4.45,2.28,1,.77,dark,'metal')
    box(0,1.044,-4.45,2.38,.095,.883,'272a30','metal')
    for(let i=0;i<12;i++){
      box(-.993+i*.18,1.102,-4.45,.032,.012,.436,'6f8e93')
      box(-.993+i*.18,1.13,-4.462+rand()*.33,.11,.034,.085,['55b4ed','fcca53','f6767d'][Math.floor(i/4)],'glow')
    }
    panel(0,.707,-4.054,2.08,.316,'舞 台 控 制 台','273b4b')
    zones.push({kind:'event',x:0,z:-3.82,r:2.14})
  }
  function gallery(){
    box(0,2.323,-Z+.55,17.524,4.56,.62,wood,'wood')
    panel(0,3.988,-Z+.871,5.16,.61,topic+'   /   学生画展','fff4d8',color)
    for(const i of [-1,0,1]){
      const x=4.924*i
      box(x,2.003,-Z+.97,4.6,2.975,.16,'433322','wood')
      panel(x,2.003,-Z+1.063,4.432,2.817,String(i+1),color,white,0,'print')
      box(x,3.685,-Z+1.09,1.28,.094,.29,'262622')
      box(x,3.629,-Z+1.122,1.19,.024,.26,'ffebb0','glow')
      zones.push({kind:'event',x,z:-Z+2.87,r:2.65,n:i+1})
    }
    block(0,-Z+.56,18,1.24)
    for(const s of [-1,1]){
      for(const j of [-1,1]){
        const x=s*4.28,z=j*4.94
        box(x,1.67,z,4.716,3.34,.27,'eee7de')
        box(x,.154,z,4.895,.303,.568,oak,'wood')
        block(x,z,4.91,.57)
        for(const face of [1,-1]){
          box(x,1.892,z+.161*face,3.769,2.433,.102,dark)
          panel(x,1.892,z+.222*face,3.621,2.301,String(3+((j+s+face+3)/2)),color,white,face>0?0:pi,'print')
        }
        plant(x+s*2.74,z,1.09)
      }
      box(s*4.082,.516,.38,3.58,.164,.836,wood,'wood')
      for(const n of [-1,1])box(s*4.087+n*1.303,.23,.38,.29,.46,.716,dark)
      block(s*4.08,.38,3.61,.872)
      person(s*4.864,-3.35,.087*s)
      person(s*3.18,6.766,-.416*s)
      for(const z of [-6,-1,2.47,6.39]){
        box(s*4.19,H-.557,z,5.016,.061,.121,dark)
        for(const dx of [-1.31,0,1.31])disk(s*4.19+dx,H-.691,z,.162,.292,dark,'metal',.297)
      }
    }
    // A faceted, twisting ribbon sculpture on a round pedestal.
    disk(0,.47,1.04,1.542,.939,'e3d5bc')
    block(0,1.04,1.61,1.61)
    for(let i=0;i<29;i++)box(.33*Math.sin(i*.33),1.02+i*.067,1.04+.243*Math.cos(i*.33),1.016,.068,.284,i%4?color:accent,'metal',i*.16)
  }
  function salon(){
    // A central puzzle table and two reading alcoves.
    const back=-8.93
    box(0,2.22,back,17.46,4.44,.48,oak,'wood')
    box(0,2.23,back+.246,7.71,3.78,.07,color,'linen')
    panel(0,3.253,back+.294,6.64,.91,'博士沙龙    ·    数趣茶座',color,'fddda0')
    for(let i=0;i<4;i++){
      const x=(i-1.5)*1.28
      box(x,2.048,back+.38,.985,1.21,.13,white)
      panel(x,2.048,back+.45,.919,1.16,String([8,4,2,6][i]),white,i%2?color:'a3393f')
    }
    panel(0,.879,back+.292,5.396,.696,'用完四张，凑出 24 点',color,white)
    for(const s of [-1,1]){
      for(let row=0;row<6;row++){
        const y=.22+row*.64
        box(6.206*s,y,back+.435,4.43,.091,.526,wood,'wood')
        for(let j=0;j<26;j++){
          const h=.304+rand()*.235
          box(s*(4.17+j*.156),y+.045+h/2,back+.442,.143,h,.351,pick([pale,color,'913645','385879',accent]),'linen')
        }
      }
      plant(s*7.42,-6.64,1.61)
      for(const z of [-3.76,3.12]){
        const x=s*5.71
        box(x,.45,z,4.12,.225,4.06,'edddbd','linen')
        box(x,.246,z,4.45,.492,4.42,oak,'wood')
        for(let i=-1;i<=1;i++){
          box(x+i*1.106,.846,z-1.397,1.083,.55,.955,color,'linen')
          box(x+i*1.106,1.311,z-1.855,1.083,.88,.28,color,'linen',0,-.138)
          dot(x+i*1.112,1.365,z-1.559,.569,.578,.286,i===0?white:accent,0,-.31,.34)
        }
        table(x,z+.268,2.544,1.024,.563,.587)
        mug(x-.826,1.152,z+.31,accent);notebook(x+.644,1.154,z+.114)
        plant(x+s*1.58,z+1.57,.869,.56)
        block(x,z,4.45,4.42)
      }
      for(const z of [-5.29,1.29]){
        disk(s*2.881,2.71,z,.417,.213,accent,'metal')
        disk(s*2.881,3.906,z,.03,2.36,dark)
        dot(s*2.881,2.566,z,.582,.412,.582,'ffefab')
      }
      person(s*1.959,-3.89,-s*pi/2,'',0,true)
      chair(s*1.959,-3.89,1,0,accent)
    }
    disk(0,.009,-3.813,6.48,.017,color,'linen')
    disk(0,.019,-3.813,5.79,.008,'cb9a5a','linen')
    disk(0,.026,-3.813,5.58,.004,'86483d','linen')
    disk(0,.451,-3.813,.992,.9,oak,'wood')
    disk(0,.91,-3.813,3.32,.134,wood,'wood')
    disk(0,.987,-3.813,3.151,.028,color,'linen')
    for(let i=0;i<4;i++){
      const x=(i-1.5)*.582,z=-3.264
      box(x,1.038,z,.488,.074,.647,pale)
      for(let j=0;j<i+1;j++)disk(x+(j%2?1:-1)*.087,1.08,z+(.5-Math.floor(j/2))*.218,.115,.01,i%2?color:'aa3349')
    }
    mug(-1.189,1.011,-3.88);mug(1.203,1.011,-3.72)
    lightRing(0,3.876,-3.813,2.088,48);lightRing(0,3.619,-3.813,1.25,36)
    for(const x of [-1.25,1.25])disk(x,4.383,-3.813,.03,1.531,dark)
    person(.097,-5.748,pi,'teacher')
    block(0,-3.813,4.396,3.32);block(0,-8.79,17.5,1.34)
    zones.push({kind:'event',x:0,z:-1.67,r:2.36})
  }
  function market(){
    function bunch(x,y,z,c){
      disk(x,y+.22,z,.419,.441,'f3e5c5')
      disk(x,y+.332,z,.432,.105,color)
      for(let i=0;i<9;i++){
        const a=i*2.399,r=i?.12+.126*rand():0,h=.69+rand()*.262
        const px=x+Math.cos(a)*r,pz=z+Math.sin(a)*r
        disk(px,y+h*.5,pz,.022,h,'426339')
        dot(px,y+h*.688,pz,.126,.314,.098,pick(['628643','376541']),a,.68)
        dot(px,y+h,pz,.222,.173,.227,c,a)
        dot(px,y+h+.062,pz,.117,.096,.128,'ffcc4c')
      }
    }
    const flowers=['fff2cf','df4863','ec9d32','ac88e3']
    for(let k=-1;k<=1;k++){
      const x=5.624*k,z=k?-4.26:-3.164,c=[color,'22685b',accent][k+1]
      box(x,.541,z,4.906,1.082,1.51,wood,'wood')
      box(x,1.074,z,5.147,.148,1.734,pale,'wood')
      for(let j=-9;j<=9;j++)box(x+j*.252,.564,z+.794,.17,.884,.081,oak,'wood')
      panel(x,.538,z+.852,3.784,.661,['花束包装','今日花店    /    一日店长','限定花礼'][k+1],c)
      for(const s of [-1,1])box(x+s*2.334,1.626,z-.394,.103,3.25,.106,oak,'wood')
      for(let j=-6;j<=6;j++){
        const fabric=j%2?'fff4d5':c
        box(x+j*.41,3.172,z,.411,.121,2.37,fabric,'linen',0,.278)
        box(x+j*.41,2.735,z+1.121,.411,.286,.09,fabric,'linen')
        dot(x+j*.41,2.596,z+1.121,.409,.297,.105,fabric)
      }
      for(const j of [-2,-1,1,2])bunch(x+j*.887,1.154,z+.1,flowers[(j+k+5)%4])
      person(x+.197,z-1.27,pi,'vendor')
      block(x,z,5.071,1.668)
      if(k)person(x-.85,z+1.673,.156)
    }
    panel(0,4.124,-9.75,8.661,.982,'博远楼    /    春日创业集市',color)
    for(const side of [-1,1]){
      for(let j=0;j<4;j++){
        const x=side*(2.988+1.481*j)
        box(x,1.615,-8.922,1.392,3.225,.211,j%2?color:accent)
        dot(x,3.213,-8.922,1.392,1.323,.213,j%2?color:accent)
      }
      block(side*5.189,-8.92,5.911,.284)
      for(let j=0;j<2;j++){
        const x=side*(j?5.546:4.04),z=1.329+j*3.089
        table(x,z,3.264,1.533)
        for(let i=-1;i<=1;i++)bunch(x+i*.993,.763,z,flowers[(i+j+3)%4])
        block(x,z,3.264,1.533);plant(x+side*2.04,z,1.343)
      }
      person(side*6.412,1.746,-side*pi/2)
    }
    for(let j=-9;j<=9;j++){
      const x=j*.912,y=3.57+j*j*.011
      disk(x,(H+y)/2,1.343,.021,H-y,dark)
      disk(x,y,1.343,.105,.131,oak)
      dot(x,y-.134,1.343,.201,.231,.201,'ffdd85')
    }
    notebook(-.229,1.152,-3.099)
    zones.push({kind:'event',x:0,z:-1.775,r:2.184})
  }
  function service(){
    for(let i=-3;i<=3;i++){
      const x=i*2.276
      box(x,1.873,-9.144,2.17,3.72,1.074,color,'metal')
      for(let j=0;j<4;j++)for(let n=-1;n<=1;n++){
        box(x+n*.699,.536+j*.876,-8.578,.659,.842,.084,j%2?'e3e8e4':'bacdd2')
        box(x+n*.699+.234,.53+j*.876,-8.528,.047,.252,.032,dark)
      }
    }
    panel(0,4.27,-8.49,6.61,.617,'云财服务站',color)
    for(let i=-1;i<=1;i++){
      const x=i*4.644
      box(x,.549,-5.968,4.556,1.094,.88,'c4a47e','wood')
      box(x,1.126,-5.968,4.602,.088,1.162,'fbf7ef')
      box(x,.22,-5.493,4.562,.19,.054,color)
      panel(x,.704,-5.49,1.78,.415,['01   登记','02   认领','03   咨询'][i+1],color)
      disk(x,1.448,-6.277,.071,.577,dark)
      box(x,1.638,-6.259,.745,.48,.088,dark)
      person(x+.741,-7.073,pi,'vendor')
    }
    block(0,-7.637,16.21,4.497)
    zones.push({kind:'event',x:0,z:-4.85,r:2.37})
    for(let k=-1;k<=1;k++){
      box(k*4.486,3.591,-5.741,2.803,.725,.174,color)
      panel(k*4.486,3.589,-5.636,2.734,.68,['校园卡','失物招领','综合服务'][k+1],color)
      for(const dx of [-1.034,1.034])disk(k*4.486+dx,4.523,-5.741,.03,1.343,dark)
    }
    for(const s of [-1,1]){
      plant(s*7.147,-3.714,1.649)
      for(let j=0;j<3;j++){
        const z=.547+j*2.367
        for(let i=0;i<5;i++)chair(s*(3.3+i*.894),z,1,0,'46708c')
        block(s*5.088,z,4.239,.67)
        person(s*(3.3+j*.894),z,0,'',0,true)
      }
      for(let i=0;i<5;i++){
        const x=s*1.982,z=-3.034+i*2.38
        disk(x,.05,z,.387,.071,dark)
        disk(x,.499,z,.057,.92,grey,'metal')
        if(i<4)box(x,.914,z+1.186,.044,.099,2.343,color,'linen')
      }
      block(s*1.982,1.742,.26,9.66)
    }
    mug(1.88,1.172,-5.772,'e2863b')
    notebook(-1.693,1.175,-5.86)
  }
  shell()
  if(food)restaurant()
  else if(lecture)classroom()
  else if(hall)auditorium()
  else if(type==='gallery')gallery()
  else if(type==='service')service()
  else if(type==='market')market()
  else if(type==='salon')salon()
  else if(type==='pottery')potteryStudio(model,site,{box,disk,dot,panel,person,block,plant,table,chair,notebook,lightRing,rand})
  else if(type==='lantern')studioModel(model,site,{box,disk,panel,person,block,plant,chair,table,notebook,mug,lightRing,rand})
  else if(site.home)communalRoom(model,site,{box,dot,disk,panel,block,chair,person,clock,plant,table,notebook,mug,lightRing,rand})
  else if(sport)arenaModel(model,site,{box,dot,disk,panel,block,chair,person,clock})
  else reading()
  return model
}
// The outdoor player's WebGL context is shared. Static interior geometry is
// batched by primitive. The sun depth and contact masks are made once per visit.
function roomLighting(){
  return {
    vertexShader: /* glsl */ `
      attribute vec4 paint;
      varying vec3 P,N,tint,lightCoord;
      varying float surface;
      uniform mat4 sunSpace;
      void main(){
        mat4 base=modelMatrix;
        #ifdef USE_INSTANCING
          base=base*instanceMatrix;
        #endif
        P=(base*vec4(position,1.)).xyz;
        N=normalize(transpose(inverse(mat3(base)))*normal);
        tint=paint.rgb;
        surface=paint.w;
        #ifdef USE_INSTANCING_COLOR
          #ifdef PERSON
            if(paint.w>.048 && paint.w<.054)tint=instanceColor;
            surface=0.;
          #else
            tint=instanceColor;
          #endif
        #endif
        lightCoord=(sunSpace*vec4(P,1.)).xyz*.5+.5;
        gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 P,N,tint,lightCoord;
      varying float surface;
      uniform sampler2D sunMap,contactMap,reflection;
      uniform vec3 sunDir;
      uniform vec2 room;
      uniform vec2 renderSize;
      uniform float night,px,season,seconds;
      #ifdef HALL
        uniform vec2 showLight;
      #endif
      float hash(vec2 p){
        vec3 a=fract(vec3(p.xyx)*.1031);
        a+=dot(a,a.yzx+33.33);
        return fract((a.x+a.y)*a.z);
      }
      float noise(vec2 p){
        vec2 f=fract(p),u=f*f*(3.-2.*f),v=floor(p);
        return mix(mix(hash(v),hash(v+vec2(1,0)),u.x),mix(hash(v+vec2(0,1)),hash(v+vec2(1)),u.x),u.y);
      }
      float beam(float diff){
        if(diff<0.||lightCoord.z>=1.||any(greaterThan(abs(lightCoord.xy-.5),vec2(.496))))return 0.;
        float hit=0.;
        float depth=lightCoord.z-(.00026+.00095*(1.-diff));
        for(int i=-1;i<=1;++i)for(int j=-1;j<=1;++j){
          hit+=step(depth,textureLod(sunMap,lightCoord.xy+vec2(float(i),float(j))*px,0.).x);
        }
        return hit/9.;
      }
      void main(){
        vec3 n=normalize(N),v=normalize(cameraPosition-P);
        float diff=max(0.,dot(n,sunDir)),dist=distance(P,cameraPosition);
        vec3 color=tint;
        int matId=int(surface+.5);
        if(matId==5 || matId==6){
          float dir=.92+.15*n.y+.11*n.x;
          vec3 glow=matId==6?vec3(1.,.74,.36)*step(.58,hash(floor(P.yz/vec2(2.9,2.1)))):vec3(0.);
          color=mix(tint*dir,tint*vec3(.18,.24,.39)+glow*.79,night);
          if(season==1.&&matId==5&&tint.g>tint.r*1.23&&P.y>2.)color=mix(color,vec3(.687,.469,.908),.73*(1.-night));
          color=mix(color,mix(vec3(.83,.93,.98),vec3(.15,.22,.33),night),clamp(dist*.008,.04,.54));
        }else if(matId==7){
          color=tint*vec3(1.22,1.12,.98);
        }else{
          vec2 uv=abs(n.y)>.61?P.xz:(abs(n.z)>.67?P.xy:P.zy);
          float occl=texture2D(contactMap,vec2(.5)+P.xz/(2.*room)).r;
          float sun=beam(diff)*smoothstep(.0,.33,diff)*(1.-night);
          if(season==3.)sun*=.16;
          float edge=clamp(1.-min(room.x-abs(P.x),room.y-abs(P.z))*.42,0.,1.);
          vec3 ambient=vec3(.827,.814,.807)+vec3(.061,.085,.102)*n.y+vec3(.031,.036,.046)*n.x;
          ambient+=vec3(.07,.103,.139)*pow(abs(P.x)/room.x,3.);
          ambient+=vec3(.024,.015,.01)*cos(P.z*1.62)*cos(P.x*1.55);
          ambient=mix(ambient,vec3(.75,.646,.546)+vec3(.151,.134,.11)*n.y+vec3(.065,.057,.093)*cos(P.z*1.62)*cos(P.x*1.55),night);
          vec3 light=ambient+sun*vec3(.625,.482,.274)*(.55+.45*diff);
          if(season==2.)light+=vec3(.57,.058,-.19)*sun;
          light*=mix(occl,1.,smoothstep(.0,.94,P.y));
          light*=1.-.119*edge*(1.-smoothstep(.0,.42,P.y));
          float shine=pow(max(0.,dot(reflect(-v,n),sunDir)),24.)*sun;
          if(matId==1){
            vec2 pos=uv*vec2(3.9,122.);
            float grain=noise(pos+vec2(0.,noise(uv*2.)*5.4));
            color*=.921+grain*.106+.071*noise(pos*vec2(.43,.24));
            color+=shine*.079;
          }else if(matId==2){
            color=color*(.945+.12*abs(v.y))+.043*abs(n.y)+shine*.183;
          }else if(matId==4){
            color*=.884+.13*noise(uv*vec2(22.,.347));
          }
          if(matId==3||matId==8){
            vec2 p=uv/(matId==3?.76:.31);
            vec2 aa=max(vec2(.001),fwidth(p));
            vec2 seams=1.-smoothstep(vec2(.002),aa+.005,abs(fract(p+.5)-.5));
            color*=.968+.056*hash(floor(p))-.147*max(seams.x,seams.y)*max(.0,1.-max(aa.x,aa.y)*2.);
            color+=.029*(noise(uv*176.)-.5);
          }
          color*=light;
          if((matId==3||matId==9)&&n.y>.8){
            vec2 st=gl_FragCoord.xy/renderSize;
            st.x=1.-st.x;
            if(matId==9){
              float waves=noise(P.xz*vec2(4.,9.)+vec2(seconds*.57,seconds*1.68))-.5;
              float lightBand=sin(13.*P.z+6.*waves+seconds*1.55)*cos(9.*P.x+seconds+P.z);
              float lane=1.-smoothstep(.029,.072,abs(fract((P.x+.056*waves)/2.69)-.5));
              color*=1.-.493*lane;
              color+=vec3(.097,.154,.185)*(waves+.58*lightBand+smoothstep(.57,.94,lightBand));
              st+=vec2(waves*.036,lightBand*.022);
            }
            vec2 blur=vec2(.0029,.008)*(.224+.073*dist);
            vec3 refl=texture2D(reflection,st).rgb*.43;
            refl+=.157*(texture2D(reflection,st+blur).rgb+texture2D(reflection,st-blur).rgb);
            refl+=.128*(texture2D(reflection,st+vec2(blur.x,-blur.y)).rgb+texture2D(reflection,st+vec2(-blur.x,blur.y)).rgb);
            color=mix(color,refl,(.12+.228*pow(1.-max(0.,v.y),3.))*(1.-sun*.37));
          }
          color=mix(color,mix(vec3(.98,.935,.811),vec3(.415,.382,.347),night),smoothstep(2.,34.,dist)*.131);
        }
        #ifdef HALL
        if(showLight.x>-.5){
          float pool=1.-smoothstep(.42,1.78,distance(P.xz,vec2(4.5*(showLight.x-1.),-9.14)));
          float stage=(1.-smoothstep(-9.,-5.,P.z));
          float rim=pow(1.-max(0.,dot(n,v)),2.);
          vec3 wash=mix(vec3(.27,.52,1.),vec3(1.,.24,.43),.5+.5*sin(P.x*.41+seconds*1.17));
          color*=vec3(.34,.31,.5)+stage*(vec3(.24,.18,.13)+wash*.4);
          color+=stage*(rim*.19*wash+pool*(vec3(.31,.31,.21)+showLight.y*.073)*tint);
          if(P.y<.79&&P.y>.7&&P.z< -7.7)color+=wash*(.07+.09*showLight.y)*max(0.,n.y);
        }
        #endif
        color+=(hash(gl_FragCoord.xy)-.5)*.012;
        if(season==2.)color*=mix(vec3(1.07,.93,.819),vec3(1.),night);
        if(season==3.)color*=vec3(.905,.967,1.);
        gl_FragColor=vec4(color,1.);
      }`
  }
}

function roomSign(label){
  const canvas=document.createElement('canvas')
  const c=canvas.getContext('2d'),{kind,w,h,bg,ink,text}=label
  const W=canvas.width=kind==='board'?2048:kind==='clock'?256:w<=.8?128:kind==='print'?640:1024
  const H=canvas.height=Math.ceil(W*h/w)
  const put=(s,x,y,size,color='#'+ink,align='center',max=W*.935)=>{
    c.fillStyle=color;c.textAlign=align;c.textBaseline='middle'
    c.font='bold '+size+'px "Microsoft YaHei","PingFang SC",sans-serif'
    c.fillText(s,x,y,max)
  }
  c.fillStyle='#'+bg
  if(kind==='clock'){
    c.beginPath();c.arc(W/2,H/2,W*.496,0,Math.PI*2);c.fill()
    c.translate(W/2,H/2)
    c.fillStyle='#'+ink
    for(let i=0;i<60;i++){
      const n=i%5===0
      c.fillRect(n?-3:-1,13-W/2,n?6:2,n?19:10)
      c.rotate(Math.PI/30)
    }
    c.rotate(-.97);c.fillRect(-5,-65,10,78)
    c.rotate(2.24);c.fillRect(-3,-87,6,96)
    c.rotate(1);c.fillStyle='#ab4831';c.fillRect(-1.5,-91,3,113)
  }else if(kind==='board'){
    c.fillRect(0,0,W,H)
    const [left,rule]={
      物流管理:['仓库与配送','期末 = 期初 + 入库 − 出库'],摄影:['构图和曝光','光圈  ·  快门  ·  感光度'],
      大学英语:['问路与指路','Where is the library?'],电子商务:['商品与订单','客单价 = 成交额 / 订单量'],
      平面设计:['对比与留白','字重  ·  字距  ·  层次'],工程管理:['工期安排','准备  →  施工  →  检查'],
      新闻写作:['采访与核实','时间  ·  地点  ·  人物'],旅游管理:['行程规划','停留时间 + 交通时间'],
      古典文学:['诗里的色彩','两个黄鹂鸣翠柳'],国际贸易:['进出口','净出口 = 出口 − 进口'],
      高等数学:['变化率','y = x²     y′ = 2x'],地图制图:['比例尺','1 ∶ 10 000'],
      策划写作:['活动通知','目的  ·  受众  ·  行动'],信息管理:['数据表','主键  ·  列  ·  记录'],
      经济学:['需求与供给','Qd = 120 − 2P'],会计学:['会计恒等式','资产 = 负债 + 所有者权益'],
      统计学:['数据的分布','μ = ( x₁ + … + xₙ ) / n'],计算机:['二分查找','mid = ⌊( L + R ) / 2⌋'],
      程序设计:['数组与循环','for i in range(3)'],数据分析:['比较与去重','次数  /  样本总数'],
      市场营销:['活动转化','转化率 = 报名数 / 参与数'],管理学:['项目分工','角色  ·  任务  ·  时限']
    }[text]
    for(let i=0;i<47000;i++){
      c.fillStyle=i%2?'#f9f4da0b':'#1d28270c'
      c.fillRect((i*91.125)%W,(i*32.212+Math.sin(i)*112)%H,3.23,2.317)
    }
    const line=(x1,y1,x2,y2,stroke='#e9eee4',strokeWidth=4)=>{
      c.strokeStyle=stroke;c.lineWidth=strokeWidth;c.beginPath();c.moveTo(x1,y1);c.lineTo(x2,y2);c.stroke()
    }
    put('01   /   '+left,285,83,47,'#f4dd97')
    put(rule,295,197,42,'#f3f2e9','center',529)
    line(74,130,520,130,'#ebc974')
    put('课堂随想  ·  想一想再作答',290,325,28,'#bbd7ca')
    c.fillStyle='#121e22';c.fillRect(606,0,836,H)
    c.fillStyle='#f4f3e8';c.fillRect(622,12,804,H-24)
    c.fillStyle='#1d635e';c.fillRect(622,12,804,69)
    put('云南财经大学    /    互动课堂',665,47,29,'#fbf8e5','left')
    put(text,1024,189,83,'#234844')
    put('  第 一 讲     ·     '+left,1024,302,40,'#936039')
    put('课 堂 练 习',1764,62,34,'#f2da96')
    line(1555,321,1941,321);line(1555,323,1555,111)
    if(text==='经济学'){
      line(1586,301,1890,101,'#f4bd73',6);line(1586,101,1890,301,'#91d5eb',6)
      put('P',1524,109,30);put('Q',1946,349,30)
      for(let i=0;i<9;i++)line(1738,210+i*12,1738,216+i*12,'#fff5b6',3)
    }else{
      ;[55,126,181,149,115,76].forEach((h,i)=>{c.fillStyle=i===2?'#f2ba66':'#9ccbd3';c.fillRect(1584+56*i,312-h,36,h)})
      put('A       B       C       D       E       F',1758,356,24)
    }
  }else{
    c.fillRect(0,0,W,H)
    if(kind==='show'||kind==='print'){
      const show=kind==='show',n=show?0:+text
      const [sky,sun,mountain,water]=[
        [bg,'f6c478','4b2148','285169'],['26465e','fff3c2','385b69','4d8c98'],
        ['efa470','ffe4a6','ac5952','843c43'],['b5cee8','fffbe4','868ecd','554d92'],
        ['e2c5a4','fbf4d1','977653','5e493c'],['e6eacf','fdb946','609487','227865'],
        ['96b4c3','fee4b5','40566f','1b3349']
      ][n]
      c.fillStyle='#'+sky;c.fillRect(0,0,W,H)
      const circle=(x,y,r,col)=>{c.fillStyle=col;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill()}
      const sx=show?.81:n%2?.72:.29
      circle(sx*W,H*.337,W*.113,'#'+sun)
      if(n===0)circle(sx*W-28,H*.32,W*.105,'#'+sky)
      for(let i=0;i<4;i++){
        c.fillStyle='#'+(i<2?mountain:water);c.globalAlpha=i%2?1:.76
        c.beginPath();c.moveTo(0,H)
        for(let j=0;j<=48;j++){
          const y=.513+i*.094+.106*Math.sin(n*2+j*.139+i)+.038*Math.cos(i+j*.53-n)+.02*Math.cos(i*2+j*1.13)
          c.lineTo(j/48*W,H*y)
        }
        c.lineTo(W,H);c.closePath();c.fill()
      }
      if(show){
        for(let j=0;j<42;j++)circle((j*47)%W,27+(j*91)%145,1+j%3,'#ffe8a9')
        put(text,W*.5,H*.438,H*.195,'#fffbd9')
        put('云 南 财 经 大 学     /     校 园 艺 术 季',W*.5,H*.677,H*.054,'#ffdda1')
      }else if(n===1||n===2){
        for(let j=0;j<66;j++){
          c.fillStyle='#'+sun+'70'
          c.fillRect((.5+Math.cos(j*1.63)*.53)*W,H*(.74+(j%19)*.015),11+(j%7)*3,2)
        }
      }else{
        for(let k=0;k<6;k++){
          const x=(.04+k*.15)*W,h=H*(.28+.35*Math.abs(Math.sin(k+n)))
          c.fillStyle='#'+water;c.fillRect(x,H-h,5,h)
          for(let j=0;j<13;j++)circle(x+Math.sin(j*13+k)*W*.086,H-h+Math.cos(j*7+k)*H*.088,W*(.022+j*.002),['#'+mountain,'#'+water,'#ffffff43'][j%3])
        }
      }
    }else if(kind==='canteen'){
      c.fillStyle='#ffffff25';c.fillRect(0,0,W*.172,H)
      c.fillStyle='#f7cb7a';c.fillRect(0,H-7,W,7)
      put(text.slice(0,2),W*.088,H*.497,H*.65)
      const [dish,tag]=text.slice(2).trim().split(/\s+/)
      put(dish,W*.24,H*.503,H*.483,'#fffcea','left',W*.51)
      put(tag,W*.884,H*.52,H*.305,'#fff5c0')
    }else put(text,W/2,H*.524,Math.min(H*.634,W/(text.length+.15)))
  }
  const map=new T.CanvasTexture(canvas)
  map.colorSpace=T.SRGBColorSpace
  map.anisotropy=4
  return map
}

function roomContact({X,Z,shades}){
  const p=document.createElement('canvas')
  p.width=p.height=768
  const c=p.getContext('2d'),rx=384/X,rz=384/Z
  c.fillStyle='white';c.fillRect(0,0,768,768)
  c.fillStyle='#142029'
  for(const k of [1.45,.86]){
    c.filter='blur('+(k>1?11:3)+'px)'
    for(const [x,z,w,d,a] of shades){
      c.globalAlpha=a*(k>1?.41:.61)
      c.fillRect((X+x-w*k/2)*rx,(Z-z-d*k/2)*rz,w*k*rx,d*k*rz)
    }
  }
  return new T.CanvasTexture(p)
}

function roomBatches(group,items,material){
  const geo={box:()=>new T.BoxGeometry(),round:()=>new T.CylinderGeometry(.5,.5,1,16),leaf:()=>new T.IcosahedronGeometry(.5),shade:()=>new T.CylinderGeometry(.155,.5,1,16)}
  const styles=['','wood','metal','floor','linen','garden','skyglass','glow','tile','pool']
  const tmp=new T.Object3D(),floor=new T.Group()
  group.add(floor)
  for(const kind of [...Object.keys(geo),'floor']){
    const records=items.filter(i=>(i.mat==='floor'||i.mat==='pool'?'floor':i.shape)===kind)
    if(!records.length)continue
    const g=geo[kind==='floor'?'box':kind]()
    const m=new T.InstancedMesh(g,material,records.length)
    const arr=new Float32Array(4*records.length)
    records.forEach(({x,y,z,rx,ry,rz,w,h,d,col,mat},i)=>{
      tmp.position.set(x,y,z);tmp.rotation.set(rx,ry,rz,'YXZ');tmp.scale.set(w,h,d)
      tmp.updateMatrix()
      m.setMatrixAt(i,tmp.matrix)
      const rgb=parseInt(col,16)
      arr.set([(rgb>>16)/255,(rgb>>8&255)/255,(rgb&255)/255,styles.indexOf(mat)],i*4)
    })
    g.setAttribute('paint',new T.InstancedBufferAttribute(arr,4))
    ;(kind==='floor'?floor:group).add(m)
  }
  return floor
}

function roomTray(){
  const tray=new T.Group(),mains=[]
  function part(g,color,x,y,z,group=tray){
    const o=new T.Mesh(g,new T.MeshLambertMaterial({color:'#'+color}))
    o.position.set(x,y,z);group.add(o);return o
  }
  function food(x,y,z,s,col,g){
    return part(new T.SphereGeometry(s,10,7),col,x,y,z,g)
  }
  part(new T.BoxGeometry(.504,.015,.316),'874c29',0,0,0)
  part(new T.BoxGeometry(.488,.005,.301),'c28448',0,.009,0)
  for(const i of [-1,1]){
    part(new T.BoxGeometry(.504,.015,.012),'a66c3d',0,.017,i*.152)
    part(new T.BoxGeometry(.012,.019,.301),'a66c3d',i*.246,.018,0)
    part(new T.BoxGeometry(.005,.006,.241),'593420',.168+i*.008,.017,.008).rotation.y=-.126
  }
  part(new T.CylinderGeometry(.049,.036,.122,20),'ece6d5',-.181,.073,-.073)
  part(new T.CylinderGeometry(.043,.043,.005,20),'986136',-.181,.134,-.073)
  for(let i=0;i<3;i++){
    const g=new T.Group();tray.add(g);mains.push(g)
    const ht=i===1?.086:.029
    part(new T.CylinderGeometry(.135,.087,ht,32),'d8e2de',0,.014+ht/2,0,g)
    part(new T.CylinderGeometry(.129,.129,.011,32),'fff9ee',0,.017+ht,0,g)
    if(i===1){
      part(new T.CylinderGeometry(.118,.118,.01,32),'d47732',0,.025+ht,0,g)
      for(let j=0;j<8;j++){
        const m=part(new T.TorusGeometry(.049,.003,5,20),'f6d994',(j-4)*.008,.032+ht,.012*Math.cos(j),g)
        m.rotation.set(1.55+j*.023,0,j)
      }
    }else if(i===0){
      for(let j=-1;j<=1;j++)part(new T.CylinderGeometry(.051,.052,.027,20),'e3ac55',.039*j,.071+j*.013,0,g)
    }else food(.036,.05,.017,.071,'fff0cf',g).scale.y=.7
    for(let j=0;j<(i===0?7:25);j++){
      const a=j*2.399,r=.021+.069*(j%7)/6
      const item=food((i===2?-.036:0)+r*Math.cos(a)*.78,ht+.043+j%3*.008,r*Math.sin(a),i===2?.021:.014,['81922c','b85924','47722e','d7932d','cb3d28'][j%5],g)
      item.scale.y=.68
    }
  }
  tray.visible=false
  tray.show=n=>{tray.visible=n!=null;mains.forEach((o,i)=>o.visible=i===n)}
  return tray
}

function roomCrowd(model,group,actorMat){
  const parts=new Map(Array.from(V.parts,([k,v])=>[k,{g:v.g,m:actorMat}]))
  const cast=characters({parts,live:group})
  const actorGeo=new Set(Array.from(parts.values(),o=>o.g))
  const people=model.people.map(o=>{
    const {role,shirt}=o
    const p={...o,teacher:role==='teacher',vendor:role==='vendor',color:new T.Color('#'+shirt).convertLinearToSRGB(),notes:new T.Color(.85,.57,.26)}
    if(o.seat){
      p.pose=hip=>{hip.y=.514;return {tilt:-.135,arms:.17}}
      p.limb=(k,foot,toe,wrist,angle)=>{
        foot.z=-.383;wrist.set(k*.205,.832,-.414)
        return {foot,toe,wrist,angle}
      }
    }
    return p
  })
  const jackets=['#70dcf8','#ffd84d','#ff7494'].map(c=>new T.Color(c).convertLinearToSRGB())
  function actors(t,gig){
    cast.begin()
    for(const o of people){
      if(gig&&o.teacher){
        const lane=Math.round(o.x/4.5)+1,bend=Math.sin(gig.beats*Math.PI+lane*.72)
        const solo=gig.spot===lane,lift=solo?Math.max(gig.hit,gig.pose):.17
        const drums=gig.playing&&gig.mode==='echo'
        cast.person({...o,teacher:false,singer:gig.lips[lane],color:jackets[lane],hair:['bun',null,'bobHair'][lane],scarf:lane===2,
          lean:bend*(solo?.042:.025),wave:drums?0:lift,
          pose(hip){
            hip.y-=.038*(1-gig.pulse)
            return {tilt:-.112+.045*bend,arms:.2}
          },
          limb(k,foot,toe,wrist,angle){
            foot.x=k*.153;foot.z=k*.078
            if(drums)wrist.set(.21*k,.996+(solo?.27:.095)*(.5+.5*k*bend),-.255)
            else if(k<0)wrist.set(-.266,1.337,-.468)
            else wrist.set(.402+.071*bend,1.111+.143*bend,-.246)
            return {foot,toe,wrist,angle}
          }
        },t)
        continue
      }
      o.wave=gig&&o.seat?Math.max(0,.4+.5*Math.sin(gig.beats*1.57+o.z+o.x*.19)+gig.hit*.4):o.teacher?.7*Math.max(0,Math.sin(t*1.36)):0
      cast.person(o,t)
    }
    model.players?.(cast,t)
    cast.end()
  }
  return {actors,actorGeo}
}

function insideView(model){
  const {renderer}=V,{X,Z,dome}=model
  const group=new T.Scene(),camera=new T.PerspectiveCamera(66,1,.041,110)
  const low=touchScreen||innerWidth<=740
  const depthSize=Math.min(renderer.capabilities.maxTextureSize,low?1024:2048)
  const shadow=new T.WebGLRenderTarget(depthSize,depthSize,{minFilter:T.NearestFilter,magFilter:T.NearestFilter,generateMipmaps:false})
  shadow.depthTexture=new T.DepthTexture(depthSize,depthSize,T.UnsignedIntType)
  const light=new T.OrthographicCamera(-18,18,19,-19,.1,82)
  const sunDir=new T.Vector3(-1,dome?2.42:.294,dome?.48:.327).normalize()
  light.position.copy(sunDir).multiplyScalar(43);light.lookAt(0,0,0);light.updateMatrixWorld()
  const mirror=new T.PerspectiveCamera()
  const target=new T.WebGLRenderTarget(520,310)
  const contact=roomContact(model)
  const shader=roomLighting()
  const uniforms={
    sunMap:{value:shadow.depthTexture},px:{value:1/depthSize},sunDir:{value:sunDir},
    sunSpace:{value:new T.Matrix4().multiplyMatrices(light.projectionMatrix,light.matrixWorldInverse)},
    contactMap:{value:contact},room:{value:new T.Vector2(X,Z)},night:{value:0},season,seconds:{value:0},
    renderSize:{value:new T.Vector2()},reflection:{value:null},showLight:{value:new T.Vector2(-1,0)}
  }
  const defines=model.hall?{HALL:1}:{}
  const solid=new T.ShaderMaterial({...shader,uniforms,defines})
  const outside=o=>o.mat==='garden'||o.mat==='skyglass'
  const floor=roomBatches(group,model.items.filter(o=>!outside(o)),solid)
  const signMaterials=[]
  for(const label of model.labels){
    const {x,y,z,w,h,angle}=label
    const m=new T.MeshBasicMaterial({map:roomSign(label),alphaTest:.26})
    const sign=new T.Mesh(new T.PlaneGeometry(w,h),m)
    sign.position.set(x,y,z);sign.rotation.y=angle
    group.add(sign);signMaterials.push(m)
  }
  const fans=model.fans.map(([x,y,z])=>{
    const g=new T.Group()
    for(let i=0;i<3;i++){
      const a=i*Math.PI*2/3
      const f=new T.Mesh(new T.BoxGeometry(.682,.028,.139),new T.MeshBasicMaterial({color:0x747269}))
      f.position.set(.392*Math.cos(a),0,-.392*Math.sin(a));f.rotation.y=a;g.add(f)
    }
    g.position.set(x,y,z);group.add(g);return g
  })
  const wisps=[]
  for(const [x,y,z] of model.steam)for(let i=0;i<4;i++){
    const fog=new T.Mesh(new T.SphereGeometry(1,10,7),new T.MeshBasicMaterial({transparent:true,opacity:.083,depthWrite:false,color:0xfff9ed}))
    group.add(fog);wisps.push({fog,x,y,z,i})
  }
  const actorMat=new T.ShaderMaterial({...shader,uniforms,defines:{...defines,PERSON:1},side:T.DoubleSide})
  const {actors,actorGeo}=roomCrowd(model,group,actorMat)
  actors(0)
  group.overrideMaterial=new T.MeshDepthMaterial({side:T.DoubleSide,colorWrite:false})
  floor.visible=false
  renderer.setRenderTarget(shadow)
  renderer.render(group,light)
  renderer.setRenderTarget(null)
  floor.visible=true
  group.overrideMaterial.dispose();group.overrideMaterial=null
  roomBatches(group,model.items.filter(outside),solid)
  const beams=[]
  if(model.hall)for(const [i,c] of [0x499cff,0xffc14e,0xff5076].entries()){
    const light=new T.Mesh(new T.CylinderGeometry(.096,1.32,5.52,30,1,true),new T.MeshBasicMaterial({color:c,transparent:true,opacity:.074,depthWrite:false,blending:T.AdditiveBlending}))
    light.rotation.x=.298;light.position.set((i-1)*4.5,3.32,-8.43)
    group.add(light);beams.push(light)
  }
  const tray=model.food?roomTray():null
  if(tray){
    const key=new T.DirectionalLight(0xfff0cf,2.31)
    key.position.set(-4,7,3)
    group.add(new T.HemisphereLight(0xfdfcfe,0xd1a078,1.83),key)
    camera.add(tray)
  }
  group.add(camera)
  const dir=new T.Vector3(),bright=new T.Color(0xb7e1fa),dim=new T.Color(0x172f4a)
  group.background=bright.clone()
  let lastMirror='',stamp=-1
  function render(pos,t,night){
    const aspect=innerWidth/innerHeight
    uniforms.seconds.value=t
    camera.aspect=aspect;camera.fov=pos.fov||clamp(68+(1-aspect)*17,58,86)
    camera.position.set(pos.x,pos.y,pos.z)
    camera.rotation.set(pos.pitch,-pos.a,0,'YXZ')
    const editor=$('lampDesk')
    if(editor.open){
      // Keep the real 3D lantern in the free part of the screen while drawing.
      const r=editor.getBoundingClientRect(),bottom=r.width>innerWidth*.88
      const w=bottom?innerWidth:r.left,h=bottom?r.top:innerHeight
        const distance=2.12*innerHeight/Math.max(90,Math.min(w*1.23,h))
      camera.fov=53
      camera.position.set(0,2.058,-2.647+distance)
      camera.rotation.set(-.049,0,0)
      camera.setViewOffset(innerWidth,innerHeight,(innerWidth-w)*.5,(innerHeight-h)*.5,innerWidth,innerHeight)
    }else if(pos.gig||pos.meal||pos.clay){
      const focus=pos.gig||pos.meal||pos.clay
      camera.setViewOffset(innerWidth,innerHeight,(.5-focus.sx)*innerWidth,(.5-focus.sy)*innerHeight,innerWidth,innerHeight)
    }else if(camera.view?.enabled)camera.clearViewOffset()
    camera.updateProjectionMatrix();camera.updateMatrixWorld()
    group.background.copy(bright)
    if(season.value===2)group.background.setRGB(1,.437,.202)
    if(season.value===3)group.background.setRGB(.365,.491,.613)
    group.background.lerp(dim,night)
    uniforms.night.value=night
    renderer.getDrawingBufferSize(uniforms.renderSize.value)
    for(const m of signMaterials)m.color.setRGB(1,1,1).multiplyScalar(1-night*.218)
    for(const f of fans)f.rotation.y=t*1.6
    const gig=pos.gig
    uniforms.showLight.value.set(gig?gig.spot:-1,gig?gig.pulse:0)
    beams.forEach((b,i)=>{
      b.material.opacity=gig?(gig.spot===i?.145+.05*gig.pulse:.05):pos.spot===i?.36:pos.spot<0?.084+.035*Math.cos(i*2+t*2):.021
      b.rotation.z=gig&&gig.spot!==i?.21*Math.sin(t*1.65+i):0
    })
    for(const {fog,x,y,z,i} of wisps){
      const age=(t*.62+i*.25)%1,s=.075+age*.151
      fog.position.set(x+Math.sin(age*5+i)*.137,y+.39*age,z+.124*Math.cos(i+age*3))
      fog.material.opacity=.089*Math.sin(age*Math.PI)
      fog.scale.set(s,s*1.45,s)
    }
    actors(t,gig)
    const pose=[pos.x,pos.y,pos.z,pos.pitch,pos.a,aspect,night,season.value].map(x=>x.toFixed(3)).join(',')
    if(!lastMirror||t<stamp||t-stamp>.51||(pose!==lastMirror&&t-stamp>(low?.065:.027))){
      const w=low?288:576,h=Math.min(672,Math.round(w/aspect))
      if(target.width!==w||target.height!==h)target.setSize(w,h)
      mirror.projectionMatrix.copy(camera.projectionMatrix)
      camera.getWorldDirection(dir)
      mirror.position.copy(camera.position);mirror.position.y*=-1
      dir.y*=-1;mirror.lookAt(dir.add(mirror.position))
      floor.visible=false
      uniforms.reflection.value=null
      renderer.setRenderTarget(target)
      renderer.render(group,mirror)
      renderer.setRenderTarget(null)
      uniforms.reflection.value=target.texture
      floor.visible=true
      lastMirror=pose;stamp=t
    }
    const portrait=aspect<.76
    if(tray){
      tray.show(pos.dish)
      tray.position.set(0,-.292+Math.sin(t*2.56)*.002,-.523)
      tray.rotation.set(.185,-.053,0)
      tray.scale.setScalar(portrait?.716:.964)
    }
    if(pos.clay)pos.clay.render(pos.clay.distance)
    else renderer.render(group,camera)
  }
  function dispose(){
    const all=new Set([shadow,target,contact,solid,actorMat])
    group.traverse(o=>{
      if(o.isInstancedMesh)all.add(o)
      if(o.geometry&&!actorGeo.has(o.geometry))all.add(o.geometry)
      if(o.material){
        all.add(o.material)
        if(o.material.map)all.add(o.material.map)
      }
    })
    for(const item of all)item.dispose()
  }
  return {render,dispose,camera,group}
}
// Shared metres and coordinates for Blender geometry and live sports.
function arenaModel(model,site,{box,dot,disk,panel,block,chair,person,clock}){
  const {X,Z,H,zones}=model,{type,color,accent,an}=site
  const white='fff8df',ink='243842',metal='65737a',pi=Math.PI
  model.sport=type
  function hoopRing(x,y,z,r,thick,c,half=0){
    const n=r>1?52:22
    for(let j=0;j<(half?n/2:n);j++){
      const a=2*pi*(j+.5)/n+(half<0?pi/2:-pi/2)
      box(x+Math.sin(a)*r,y,z+Math.cos(a)*r,2.06*r*Math.tan(pi/n),thick,thick,c,'',a)
    }
  }
  // Steel roof trusses. Repeated diagonal webs span across the court.
  for(let z=-Z+2;z<Z;z+=4){
    box(0,H-1.25,z,2*X,.118,.178,metal,'metal')
    for(let i=-X+1;i<X;i+=2){
      box(i,H-.865,z,2.135,.072,.098,metal,'metal',0,0,(i%4===1||i%4===-3)?.381:-.381)
    }
    for(const s of [-1,1])box(s*(X-.25),H*.448,z,.337,H*.896,.53,an?color:'c7c7bd')
  }
  if(type==='badminton'){
    badmintonHall(model,site,{box,disk,panel,person,chair})
  }else if(type==='hoop'){
    // Maple floor strips, marked lanes, regulation-height baskets and stands.
    for(let i=0;i<78;i++)box(-8.856+i*.23,.006,0,.23,.012,30.4,['d6a05f','d69e5c','dba966','ddab6a','d9a669'][i%5],'wood')
    box(0,.021,0,15,.014,.073,white)
    disk(0,.021,0,3.54,.012,color)
    hoopRing(0,.04,0,1.83,.063,white)
    for(const s of [-1,1]){
      box(7.5*s,.019,0,.078,.014,28,white)
      box(0,.019,14*s,15,.014,.08,white)
      box(0,.025,11.06*s,4.88,.02,5.78,color)
      box(0,.044,8.2*s,4.89,.013,.068,white)
      for(const g of [-1,1])box(2.45*g,.044,11.1*s,.061,.018,5.81,white)
      hoopRing(0,.046,8.2*s,1.81,.058,white)
      hoopRing(0,.033,12.45*s,6.721,.066,white,-s)
      const z=12.45*s
      box(0,.854,s*14.692,1.363,1.68,1.02,color,'linen')
      box(0,2.21,s*14.71,.28,2.63,.28,ink,'metal')
      box(0,3.462,s*13.913,.22,.231,1.817,metal,'metal')
      box(0,3.428,z+s*.434,1.81,1.071,.061,white)
      for(const i of [-1,1]){
        box(i*.298,3.239,z+s*.394,.041,.463,.017,'ce3d20')
        box(0,3.239+i*.217,z+s*.394,.63,.037,.017,'ce3d20')
      }
      box(0,3.047,z+s*.274,.139,.087,.232,'ce3d20')
      hoopRing(0,3.05,z,.243,.036,'ec5224')
      for(let i=0;i<14;i++){
        const a=pi*i/7
        box(.204*Math.sin(a),2.868,z+.204*Math.cos(a),.012,.354,.013,white,'',a,.171)
      }
      hoopRing(0,2.698,z,.17,.011,white)
      block(0,s*14.7,1.44,1.12)
      for(let r=0;r<4;r++){
        const x=s*(9.601+r*.854),h=.41*(r+1)
        box(x,h/2,0,.85,h,27.2,'9c9994')
        for(let j=-16;j<=16;j++)if(Math.abs(j)>1){
          box(x,h+.168,j*.8,.562,.316,.638,ink)
          box(x,h+.352,j*.8,.636,.07,.661,r===1?accent:color)
          box(x+s*.293,h+.57,j*.8,.084,.526,.674,r===1?accent:color)
          if((j*19+r*7+s)%5===0)person(x,j*.8,-s*pi/2,'',h-.053,true)
        }
      }
      block(s*10.986,0,3.69,27.3)
      panel(s*7,5.18,-Z+.154,5.83,1.51,s<0?'热 爱 上 场':'全 场 好 球',color)
    }
    box(0,6.762,-17.73,6.687,1.921,.217,ink)
    panel(0,6.762,-17.614,6.497,1.858,an?'安宁   /   三球挑战':'龙泉路   /   三球挑战','183848','ffda70')
    person(3.604,-8.114,pi+.14,'teacher')
    person(-5.212,2.8,.552)
    zones.push({kind:'event',x:0,z:-7.102,r:2.48})
  }else if(type==='rally'){
    panel(0,3.384,-9.786,7.15,1.113,site.name+'    /    乒乓球社',color)
    for(const x of [-5,0,5])for(const z of [-3,3]){
      if(!x&&z>0)continue
      box(x,.729,z,1.525,.062,2.74,an?'1c6890':'246053')
      for(const s of [-1,1]){
        box(x+.749*s,.764,z,.021,.008,2.74,white)
        box(x,.764,z+1.36*s,1.524,.008,.02,white)
        for(const side of [-1,1]){
          box(x+.594*s,.357,z+.932*side,.086,.713,.085,metal)
          disk(x+.594*s,.046,z+.932*side,.094,.085,ink,'',0,pi/2)
        }
      }
      box(x,.765,z,.016,.005,2.74,white)
      box(x,.837,z,1.83,.154,.019,'1b3247')
      box(x,.912,z,1.83,.013,.021,white)
      block(x,z,1.74,2.793)
      person(x-.3,z-2.04,pi)
      if(x)person(x+.16,z+1.837,.115)
    }
    for(const side of [-1,1]){
      const x=side*2.462
      for(let i=-2;i<=2;i++)box(x,.391,i*2.423,.057,.775,2.373,color,'linen')
      block(x,0,.072,11.96)
      for(let i=0;i<5;i++)chair(side*(4.5+i*.719),-8.92,-1,0,color)
    }
    clock(-6.27,3.45,-9.61)
    zones.push({kind:'event',x:0,z:-.82,r:2.15})
  }else{
    box(0,.012,0,16.42,.021,25.1,'149ec0','pool')
    block(0,0,16.51,25.2)
    for(const s of [-1,1]){
      box(0,.064,s*12.75,16.83,.123,.365,'e1ebeb','tile')
      box(8.37*s,.064,0,.31,.123,25.48,'d9e6e1','tile')
      for(let i=0;i<29;i++){
        const x=-8.055+.574*i
        box(x,4.453,s*8.329,.491,.533,.024,[accent,'fffdf0',color][i%3],'linen')
      }
      for(let i=0;i<12;i++)chair(s*10.5,-16.1+i*.7,-1,0,color)
      person(s*10.23,-4.83,-s*pi/2)
      box(s*10.643,1.82,-4.86,.09,3.64,.06,metal)
      hoopRing(s*10.56,.361,-2.722,.326,.123,'ee7944')
    }
    for(let i=-3;i<=3;i++)for(let j=0;j<85;j++){
      dot(i*2.698,.090,-12.247+j*.292,.127,.135,.271,Math.abs(42-j)>32?'e64b35':j%10<5?color:accent)
    }
    for(let i=0;i<6;i++){
      const x=(i-2.5)*2.69
      box(x,.369,-13.184,.534,.732,.578,white,'tile')
      box(x,.774,-13.184,.85,.088,.899,color)
      panel(x,.42,-12.879,.454,.414,String(i+1),color)
    }
    panel(0,5.618,-17.731,12.942,1.985,site.name.split('').join(' ')+'     /     '+site.title,color)
    clock(8.161,5.579,-17.417)
    zones.push({kind:'event',x:0,z:13.31,r:1.59})
  }
}

function indoorMatch(kind,scene,finish){
  const hoop=kind==='hoop',pool=kind==='pool',total=hoop?3:6
  const ui=$('indoorMatch'),hit=$('trialInput'),note=$('trialNote'),tally=$('trialTally')
  const track=$('trialTrack'),zone=$('trialZone'),marker=$('trialMarker')
  const label=roomEvents[kind][0],world=new T.Group()
  const cam={x:0,y:1.56,z:0,pitch:0,a:0}
  let phase='off',time=0,round=0,points=0,current=0,target=0,miss=0,flight=0,speed=0,travel=0,restartDelay=0
  const pi=Math.PI
  scene.add(world);world.visible=false
  const sun=new T.DirectionalLight(0xfff6df,2.04)
  sun.position.set(-5,8,4)
  world.add(sun,new T.HemisphereLight(0xfffcfa,0xc7b19e,1.76))
  function part(parent,geom,color,x=0,y=0,z=0){
    const item=new T.Mesh(geom,new T.MeshStandardMaterial({color,roughness:.51}))
    item.position.set(x,y,z);parent.add(item);return item
  }
  function oval(parent,color,x,y,z,w,h,d){
    const item=part(parent,new T.SphereGeometry(1,24,16),color,x,y,z)
    item.scale.set(w,h,d);return item
  }
  let ball,bat,shadow
  const ducks=[]
  if(pool){
    for(const [i,c] of [0xffc623,0x37cbb8,0xf88283].entries()){
      const bird=new T.Group()
      oval(bird,c,0,.205,0,.36,.258,.468)
      oval(bird,c,0,.532,-.21,.284,.267,.282)
      oval(bird,0xef691e,0,.47,-.47,.177,.063,.144)
      oval(bird,c,0,.341,.394,.124,.097,.166)
      if(!i){
        oval(bird,0xe95031,0,.638,-.211,.273,.05,.271)
        oval(bird,0xe95031,0,.661,.04,.08,.067,.076)
        oval(bird,0xe95031,-.059,.604,.101,.041,.122,.044).rotation.z=-.61
        oval(bird,0xe95031,.076,.649,.115,.113,.034,.063).rotation.z=.386
      }
      const wing=[]
      for(const s of [-1,1]){
        oval(bird,0x251d23,s*.209,.578,-.395,.036,.045,.044)
        wing.push(oval(bird,i?0xe8ffff:0xffe480,s*.321,.231,.065,.082,.138,.256))
      }
      const wakes=[]
      for(let j=0;j<4;j++){
        const ring=part(bird,new T.RingGeometry(.46,.478,42),0xfffceb)
        ring.rotation.x=-pi/2;ring.material.transparent=true;ring.material.depthWrite=false
        wakes.push(ring)
      }
      world.add(bird);ducks.push({bird,wakes,wing})
    }
  }else{
    ball=part(world,new T.SphereGeometry(hoop?.124:.029,32,24),hoop?0xec7328:0xffc635)
    if(hoop){
      for(const [a,b] of [[0,0],[0,pi/2],[pi/2,0]])part(ball,new T.TorusGeometry(.123,.004,6,42),0x502e1d).rotation.set(a,b,0)
      for(const x of [-.076,.076])part(ball,new T.TorusGeometry(.097,.0038,6,42),0x502e1d,x).rotation.y=pi/2
    }else{
      bat=new T.Group();world.add(bat)
      part(bat,new T.CylinderGeometry(.083,.083,.016,26),0x981c31).rotation.x=pi/2
      part(bat,new T.BoxGeometry(.039,.143,.024),0xb8804f,0,-.132)
    }
    shadow=part(world,new T.CircleGeometry(hoop?.145:.052,24),0x142937)
    shadow.material.transparent=true;shadow.material.opacity=.33;shadow.rotation.x=-pi/2
  }
  function begin(){
    hit.onclick=trigger
    $('trialExit').onclick=$('trialReturn').onclick=close
    current=flight=0
    phase='ready';time=round=points=travel=speed=0
    $('play').classList.add('inTrial');ui.hidden=false;world.visible=true
    $('trialLabel').textContent=label
    tally.textContent=M.school
    note.textContent=pool?'你是小黄鸭。连续点按，先游到对岸！':hoop?'指针落在绿色区时出手，共投三球。':'球在身前弹起后，趁指针进入绿色区回击。'
    hit.textContent=pool?'出发':'开始挑战'
    hit.disabled=false
    track.hidden=$('trialReturn').hidden=true
    hit.focus({preventScroll:true})
    draw()
  }
  function close(){
    phase='off';world.visible=false;ui.hidden=true
    hit.onclick=$('trialExit').onclick=$('trialReturn').onclick=null
    $('play').classList.remove('inTrial')
    draw()
  }
  function result(){
    phase='done';track.hidden=true
    // Taps on the last stroke can land after the finish line.
    restartDelay=.7
    hit.disabled=true
    $('trialReturn').hidden=false
    hit.textContent='再来一次'
    const score=pool?Math.max(.01,time).toFixed(2)+' 秒':points+' / '+total
    const text=pool?(time<10.6?'小黄鸭第一名！':'冲线啦，下一次再快一点'):points===total?'全中！漂亮':hoop?'三球挑战完成':'接发球训练完成'
    tally.textContent=score
    note.textContent=text
    finish(label+' · '+score)
  }
  function reset(){
    time=current=0
    phase='play';hit.disabled=false;track.hidden=false
    target=pool?.95:hoop?[.58,.414,.691][round]:.825
    const margin=hoop?.086:.153
    zone.style.left=(pool?0:100*(target-margin))+'%'
    zone.style.width=(pool?0:margin*200)+'%'
    note.textContent=pool?'保持节奏，连续点「划水」':hoop?'看准绿色区，点一下投篮':'来球了，等第二次弹跳再回拍'
    hit.textContent=pool?'划水':hoop?'投篮':'挥拍'
    if(!pool)tally.textContent=(round+1)+' / '+total+'    ·    命中 '+points
  }
  function swing(){
    const error=current-target
    phase='flight';flight=0;hit.disabled=true
    miss=hoop?error*1.19:Math.abs(error)>.153?1:0
    const ok=hoop?Math.abs(miss)<.104:!miss
    if(ok)points++
    if(!hoop)sound.cue(ok?'pass':'bounce',.34,1.38)
    note.textContent=hoop?'球出手了…':ok?'好球！':error<0?'出拍早了':'慢了一拍'
  }
  function trigger(){
    if(hit.disabled)return
    if(phase==='ready'||phase==='done'){
      round=points=speed=travel=0
      $('trialReturn').hidden=true
      reset()
    }else if(phase==='play'){
      if(pool){
        speed=Math.min(4.24,speed+1.175)
        sound.cue('pass',.16,1.3)
      }else swing()
    }
  }
  function race(dt){
    if(phase==='play'){
      speed=.88+(speed-.88)*Math.exp(-dt*1.4)
      travel=Math.min(21,travel+speed*dt);current=travel/21
      tally.textContent=time.toFixed(1)+' 秒    ·    '+Math.round(current*100)+'%'
      zone.style.width=current*100+'%'
      if(travel>=21)result()
    }
    const progress=phase==='ready'?0:time
    ducks.forEach(({bird,wakes,wing},i)=>{
      const d=i?Math.min(21,progress*(i===1?21/10.6:1.71)+.09*Math.sin(progress*3)):travel
      bird.position.set(-4.05+i*2.7,.034,10.5-d)
      bird.rotation.z=.065*Math.sin(7*time+i)
      wing.forEach((w,k)=>{w.rotation.z=(k?1:-1)*.63*Math.sin(time*12)})
      wakes.forEach((ring,k)=>{
        const v=(time*1.46+.25*k)%1
        ring.scale.setScalar(.65+v*1.2)
        ring.position.set(0,.034,v*1.4)
        ring.material.opacity=.44*(1.-v)
      })
    })
    const before=phase==='ready'||phase==='done'
    const a=before?2.61+.1*Math.sin(time):1.17+.23*Math.sin(travel*.22)
    const radius=before?2.45:3.95
    cam.x=-4.05-radius*Math.sin(a);cam.z=10.5-travel+radius*Math.cos(a)
    cam.y=before?1.08:2.08;cam.pitch=before?-.301:-.368;cam.a=a
  }
  function shoot(){
    const f=Math.min(1.12,flight),q=f/1.12
    let h=1.75+6.6547*f-4.905*f*f,z=-7.83-4.62*q
    if(phase==='flight'){
      if(flight>=1.12){
        const u=flight-1.12,ok=Math.abs(miss)<.104
        if(u<.3&&hit.textContent!=='下一球'){
          hit.textContent='下一球'
          sound.cue(ok?'net':'rim',.52)
          note.textContent=ok?'空心入网！':miss<0?'差一点，再晚些出手':'出手晚了，试试提前一点'
        }
        z+=ok?-u:2.47*u
        h=3.05+(ok?-4.3:1.832)*u-4.905*u*u
        if(h<.128)h=.128+Math.abs(h+.128)*.23
      }
    }else{h=1.524;z=-7.82}
    ball.position.set(phase==='flight'?miss*q:.128,h,z)
    ball.rotation.x=-flight*8
    shadow.position.set(ball.position.x,.067,z)
    cam.x=0;cam.y=1.59;cam.z=-6.308;cam.pitch=.157;cam.a=0
  }
  function receive(){
    const x=.423*Math.sin(round*2.63+.445)
    const u=phase==='ready'?0:phase==='flight'?target:current
    let z=-4.37+u*4.078,h=.806+1.73*(u-.192)*(u-.646)*2.41
    const lift=(t,a,b)=>.802+4.147*(t-a)*(b-t)
    if(u>.192)h=lift(u,.192,.646)
    if(u>.646)h=lift(u,.646,.986)
    if(phase==='flight'){
      const k=flight/.69
      z+=k*(miss?1.97:-3.98)
      h=miss?1.-flight*1.6:lift(k,-.096,.682)
      if(!miss&&k>.682)h=lift(k,.682,1.12)
    }
    ball.position.set(x*.81,h,z)
    bat.position.set(x+.06,.94,-1.021-(phase==='flight'?.27*Math.sin(Math.min(pi,flight*11)):0))
    bat.rotation.set(-.207,.176,-.736+Math.sin(Math.min(pi,flight*11))*.65)
    shadow.position.set(x*.81,.774,z)
    shadow.visible=Math.abs(z+3)<1.37
    cam.x=0;cam.y=1.551;cam.z=.342;cam.a=0;cam.pitch=-.244
  }
  function frame(dt){
    if(phase!=='done')time+=dt
    else if(hit.disabled&&(restartDelay-=dt)<=0)hit.disabled=false
    if(pool)race(dt)
    else{
      if(phase==='play'){
        current=hoop?1-Math.abs(1-time*(.633+round*.079)%2):Math.min(1,time/(2.34-round*.122))
        if(!hoop&&current===1)swing()
      }else if(phase==='flight'){
        flight+=dt
        if(flight>=(hoop?1.88:.76)){
          if(++round===total)result()
          else reset()
        }
      }
      if(phase!=='flight')flight=0
      if(hoop)shoot();else receive()
    }
    marker.style.left=(current*100)+'%'
    return cam
  }
  function key(e){
    if(e.code==='Escape')close()
    if(['Space','KeyE'].includes(e.code)){
      e.preventDefault()
      if(!e.repeat)trigger()
    }
  }
  return {begin,frame,key,close,get active(){return phase!=='off'}}
}
// Public points and the exterior pedestrian coordinates stay with the map.
// The smaller room scenes are built on demand and released on leaving the door.
const roomPictures={}
const roomIcons={pottery:'clay',lantern:'lantern',salon:'book',market:'food',food:'food',class:'school',library:'book',hall:'spark',gallery:'scenery',service:'label',hoop:'spark',rally:'spark',pool:'spark',laundry:'spark',parcel:'label',lounge:'spark',glasshouse:'scenery',bakery:'food'}
const roomEvents={
  pottery:['校园陶艺社','去陶轮','拉坯做陶器'],
  lantern:['手绘花灯','去画灯','画一盏灯'],
  salon:['算24点','去牌桌','挑战24点'],
  market:['花摊经营','去花摊','当一日店长'],
  laundry:['衣物分类','去洗衣机','洗衣挑战'],
  parcel:['取件记忆','去自提柜','记码取件'],
  glasshouse:['养一盆花','去花架','照料花草'],
  lounge:['九宫翻灯','去游戏桌','点亮九宫格'],
  bakery:['鲜花饼工坊','去料理台','做鲜花饼'],
  hoop:['三球挑战','去罚球线','练习投篮'],
  rally:['接发球训练','去球台','接发球挑战'],
  pool:['小黄鸭竞速','去泳池','小黄鸭竞速'],
  hall:['舞台灯光师','去控制台','开始彩排'],
  gallery:['画展寻色','看画展','给画取名'],
  service:['失物招领','去服务台','帮忙认领']
}
const lessons={
  物流管理:[
    ['迎新仓有 30 只小象玩偶，送来两箱，每箱 10 只，又发了 26 只。现在还有多少？',['4 只','24 只','46 只'],1,'30 + 2 × 10 − 26 = 24。还有两打小象等新同学。'],
    ['两箱同款鲜花饼都合格，一箱明天到期，另一箱下周到期。先发哪箱？',['明天到期的','下周到期的','先发包装亮的'],0,'先到期先出库，留给仓库里另一箱的时间就更宽裕。']
  ],
  摄影:[
    ['社员起跳投篮，想看清篮球离手的一瞬，哪档快门更容易定格？',['1 秒','1/30 秒','1/1000 秒'],2,'快门开放时间越短，运动留下的拖影通常越少。'],
    ['给蓝花楹拍特写，机位、焦距和对焦距离不动，哪档光圈更容易虚化背景？',['f/2','f/8','f/16'],0,'光圈值越小，实际光圈越大。浅景深让远处的宿舍化成一片柔光。']
  ],
  大学英语:[
    ['交换生问 Where is the library? 你该怎么指路？',['I love books.','Turn left at the gate.','Yes, I am.'],1,'Turn left at the gate. 意思是在大门处左转。'],
    ['同学跑来借笔，哪句最像在礼貌地开口？',['A pen is blue.','I am a pen.','May I borrow your pen?'],2,'用 May I 开头就能礼貌地征求对方同意。']
  ],
  电子商务:[
    ['校园文创店今天有 8 笔订单，共收 160 元。平均每单多少钱？',['20 元','8 元','16 元'],0,'160 ÷ 8 = 20。别把一单三张的明信片按三单算。'],
    ['一款帆布包有蓝黄两色，各分大小两个号。每个组合单独记库存，一共几项？',['2 项','3 项','4 项'],2,'蓝大、蓝小、黄大、黄小。每个能单独买到的组合都是一个库存单位。']
  ],
  平面设计:[
    ['在明亮的米白纸上印演出日期，哪个字色更容易看清？',['淡黄','深蓝','米白'],1,'明暗对比足够，站在公告栏三步外也能看清。'],
    ['同学把所有字都做成一样大，海报看不出重点。第一步怎么改？',['突出主标题','再加三行字','去掉所有空白'],0,'先让人看到主题，再去找时间地点。留白也能帮内容分组。']
  ],
  工程管理:[
    ['舞台搭建 2 小时，完工后才可以调灯 1 小时，再联排 2 小时。最少需要多久？',['2 小时','3 小时','5 小时'],2,'三道工序必须按顺序做，所以时间相加。'],
    ['两组同时干活，海报要 3 天，徽章要 5 天。两样都完成，最早要等几天？',['3 天','5 天','8 天'],1,'两组互不耽误，等做得较慢的那组完工就行。']
  ],
  新闻写作:[
    ['群里传出晚会改期的截图，你负责写校报。先做什么？',['立刻转发','找主办方核实','给截图加滤镜'],1,'先确认来源、最新日期和地点，免得大家搬着小板凳扑空。'],
    ['哪一句是可以在记分牌上核对的事实？',['蓝队赢了 3 分','比赛太好看了','蓝队最有气势'],0,'把可以复核的比分和观众感受分开写，读者就能自己判断。']
  ],
  旅游管理:[
    ['参观图书馆 20 分钟，步行 8 分钟，逛画展 15 分钟。几点能从 9 点开始的活动中出来？',['9 点 35 分','9 点 38 分','9 点 43 分'],2,'20 + 8 + 15 = 43。转场的时间也算在行程里。'],
    ['雨天，原本的草坪分享会需要转场。哪种安排更稳妥？',['再加一段露天徒步','确认室内容量并通知集合点','不改集合信息'],1,'先把场地和人数对上，再把路线告诉大家。']
  ],
  古典文学:[
    ['“两个黄鹂鸣翠柳”里，诗人用哪一个字写柳树的颜色？',['翠','鸣','黄'],0,'黄鹂是明黄，柳树是翠绿。两处颜色挨在一起，春天就来了。'],
    ['接上杜甫这句“两个黄鹂鸣翠柳”，下一句是哪句？',['春眠不觉晓','白日依山尽','一行白鹭上青天'],2,'两个对一行，黄鹂对白鹭。抬头看看安宁的天空吧。']
  ],
  国际贸易:[
    ['模拟港口一个月出口 90 万，进口 65 万，单位相同。净出口是多少？',['155 万','25 万','−25 万'],1,'净出口等于出口额减进口额。'],
    ['在模拟贸易里，甲国把咖啡豆卖给乙国。站在乙国看，这批咖啡豆属于什么？',['进口','出口','国内调拨'],0,'同一批货，对卖方国家是出口，对买方国家是进口。']
  ],
  高等数学:[
    ['黑板上 y = x²。当 x = 3 时，切线的斜率是多少？',['3','9','6'],2,'先求导得到 2x，再代入 3。'],
    ['跑步记录图中，横轴是时间，纵轴是累计路程。平直的水平线表示什么？',['突然加速','这段时间没前进','一直在上坡'],1,'路程的变化率为零。大概是在树下等跑友。']
  ],
  地图制图:[
    ['比例尺 1∶10 000 的地图上，图书馆和餐厅相距 2 厘米。实地直线距离约多少？',['200 米','20 米','2 千米'],0,'2 × 10 000 厘米 = 200 米。出门还要看围栏和校门。'],
    ['在上北下南的地图里，你从篮球场往正西走，手指应往哪边挪？',['上','右','左'],2,'左西右东。把地图转过来时，记得先看指北针。']
  ],
  策划写作:[
    ['招募合唱团的海报最后只剩一行，想让读者马上行动，填什么？',['往届团员人数','报名方式和截止时间','打印店的位置'],1,'感兴趣的同学要先知道去哪儿报名、什么时候截止。'],
    ['布置场地需要志愿者，哪句分工最清楚？',['小林周五四点到礼堂摆好十把椅子','有人记得摆一下','布置得好看些'],0,'谁、何时、何地、做什么，一句说全。']
  ],
  信息管理:[
    ['两位同学恰好同名，哪一项更适合区分他们的借书记录？',['姓名','所在楼层','唯一学号'],2,'用唯一标识来关联记录，同名也不会还错书。'],
    ['表里一行记录一本书，列名是书名、作者和类别。新增一本书应增加什么？',['一列','一行','一个标题页'],1,'行对应记录，列对应字段。新书只要补上一行就好。']
  ],
  数据分析:[
    ['收集到食堂五个窗口的排队时间，想看哪一个最快，用什么图最直观？',['柱状图','校园路线图','课程表'],0,'柱子一样宽，时间越短就画得越矮。'],
    ['同一张小票录入了两次。统计总额前要怎么处理？',['乘二','核对单号，删除重复记录','把两笔都删掉'],1,'保留一份真实记录，别让同学明明只吃了一碗，却在表里吃了两碗。']
  ],
  程序设计:[
    ['从 0 开始给三位同学编号，最后一位是几号？',['3','2','1'],1,'编号依次是 0、1、2。'],
    ['让每一位同学都收到一条通知，最适合用哪个结构？',['立即退出','只执行一次','遍历名单的循环'],2,'逐个处理名单，让最后一个进群的同学也收到通知。']
  ],
  市场营销:[
    ['夜跑社要招募新成员，哪种宣传方式更容易让想跑步的同学看到？',['在操场办试跑','在空教室贴海报','把传单留在仓库'],0,'把试跑体验带到大家经常跑步的地方。'],
    ['50 人来试跑，其中 10 人报名，报名转化率是多少？',['10%','20%','50%'],1,'10 ÷ 50 = 20%。']
  ],
  管理学:[
    ['三个人同时订场地，却没人借话筒。最先该补什么？',['第四个场地','一份分工表','更长的通知'],1,'说清每件事由谁负责，才能发现遗漏。'],
    ['开幕前一小时突然下雨，大家有备用教室。先做什么？',['重新设计海报','继续往草地搬椅子','确认备用场地，通知变更'],2,'确认方案能用，再让大家知道要去哪儿。']
  ],
  经济学:[
    ['雨天突然降温，更多同学想吃热米线。价格不变时，哪条曲线向右移动？',['供给曲线','需求曲线','两条都不动'],1,'大家更想吃米线，同一价格下愿意买的份数增加了。'],
    ['黑板上写着 Qd = 120 − 2P。把价格 P 从 10 调到 15，需求量会怎样？',['多 10 份','少 5 份','少 10 份'],2,'原来是 100 份，现在是 90 份。沿着同一条需求曲线，价格每增加 1，需求量减少 2。']
  ],
  会计学:[
    ['社团收回同学之前借走的 50 元。总资产发生了什么变化？',['总额不变','增加 50 元','减少 50 元'],0,'现金多了 50 元，应收款少了 50 元。两项都是资产。'],
    ['小店有 3000 元资产，欠货款 800 元。所有者权益是多少？',['3800 元','2200 元','800 元'],1,'用资产减负债，3000 − 800 = 2200 元。']
  ],
  统计学:[
    ['四位同学到教室分别用了 3、4、5、28 分钟。谁更能代表多数人的通勤时间？',['平均数 10','最大值 28','中位数 4.5'],2,'有一位同学绕去取了快递。中位数受这次绕路影响较小。'],
    ['只在球场调查同学是否喜欢打球，最可能遇到什么问题？',['抽样偏差','数据太多','单位不同'],0,'在球场出现的同学可能本来就偏爱运动。可以在不同地点、时段随机调查。']
  ],
  计算机:[
    ['要用二分查找在一排学号中找人，通常先要做什么？',['把学号打乱','按学号排序','全部转成汉字'],1,'比较中间项后，只有排过序才能确定排除哪一半。'],
    ['从 1 到 31 猜一个整数，每次会提示偏大、偏小或正确。第一次猜哪个最均衡？',['1','31','16'],2,'猜 16，剩下的两边都恰好有 15 个数。']
  ]
}
const roomShelves=[
  ['一碗米线的账本','经济','一张小票夹在书里，上面有一行铅笔字。','窗口只剩最后一碗米线。你把它让给赶早课的同学，自己慢悠悠吃完一块饵块。那天学到的第一个经济学词，叫机会成本。'],
  ['风穿过窗格','文学','有人把一片银杏叶压在第七页，叶柄恰好指向这几行。','窗外的风把树影吹到桌面，又替我翻过一页。你在对面睡着了，我把书往左挪了半寸，让那束光停在书脊。'],
  ['两段去图书馆的路','地理','扉页上画着两条没有比例尺的路线。','在龙泉路，跟着树荫走到广场。在安宁，从高处认出圆形屋顶。两条路最后都停在一盏台灯旁。画地图的人把这里标作“终于有座”。'],
  ['第十一次编译','技术','书背贴着一张褪色的便签，写着“先把报错读完”。','同学说他今天修了十个问题。我问第十一个呢？他说第十一个是忘了吃饭。我们合上电脑，在餐厅关门前赶上了最后一锅米线。']
]
const roomVisits={}
function roomStamps(){
  try{Object.assign(roomVisits,JSON.parse(localStorage.getItem('ynufe.room.v1')||'{}'))}catch{}
  return roomVisits
}
function visitRoom(site){
  if($('roomGuide').open)$('roomGuide').close()
  if(!game.active)game.enter(byName(site.name))
  game.rooms.enter(site)
}
function visitBadminton(){
  visitRoom(openRooms.find(r=>r.type==='hoop'))
  game.rooms.openRacket()
}
function visitConcert(){
  visitRoom(openRooms.find(r=>r.type==='hall'))
  game.rooms.openConcert()
}
function roomKeywords(site){
  const activity=site.type==='food'?site.topic[1]+' · 掌勺日':site.type==='hall'?'校园歌手大赛 · 灯光彩排':
    roomEvents[site.type]?.[0]||(site.type==='class'?site.topic+'小课':'找书自习')
  const tags=site.type==='food'?'食堂掌勺日 打饭 做饭 配菜 浇汁':site.type==='hall'?'校园音乐节 校园乐队接力 舞台抓拍 摄影 舞台灯光师 开始彩排':
    site.type==='hoop'?'羽毛球 羽球擂台 扣杀':site.home?'宿舍 公共空间 社区':''
  const words=[site.title,activity,roomEvents[site.type]?.[2],tags,site.topic].flat().filter(Boolean).join(' ')
  return {activity,words}
}
function setupRooms(){
  const guide=$('roomGuide')
  const filters=$('roomFilters')
  const search=$('roomSearch')
  let chosen=[]
  function filter(){
    const key=searchKey(search.value)
    let count=0
    for(const card of $('roomChoices').children){
      card.hidden=(chosen.length&&!chosen.includes(card.dataset.kind))||!card.dataset.words.includes(key)
      if(!card.hidden)count++
    }
    $('roomEmpty').hidden=count>0
    guide.scrollTop=0
  }
  search.oninput=filter
  for(const [title,kinds] of Object.entries({全部:[],吃饭:['food'],学习:['class','library','salon'],文体:['hall','gallery','hoop','rally','pool','lantern','pottery'],社区:['laundry','parcel','glasshouse','lounge','bakery'],服务:['service','market']})){
    if(kinds.length&&!openRooms.some(r=>kinds.includes(r.type)))continue
    const b=document.createElement('button')
    b.textContent=title
    b.onclick=()=>{
      for(const tab of filters.children)tab.setAttribute('aria-pressed',String(tab===b))
      chosen=kinds
      filter()
    }
    filters.append(b)
  }
  $('cats').insertAdjacentHTML('afterbegin','<button id="mapRooms" class="category" aria-haspopup="dialog">'+ico('door')+'进楼</button>')
  $('roomGuideClose').onclick=()=>guide.close()
  guide.onclick=e=>{if(e.target===guide){
    const b=guide.getBoundingClientRect()
    if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)guide.close()
  }}
  guide.onclose=()=>{if(game.active)game.resetInput();draw()}
  $('mapRooms').onclick=$('roomTrip').onclick=$('roomWhere').onclick=()=>{
    if(game.active)game.resetInput()
    const stamps=roomStamps(),cards=$('roomChoices')
    const done=openRooms.filter(s=>stamps[M.school+s.name]).length
    $('roomCampus').textContent=M.school+'   /   已体验 '+done+' 处，共 '+openRooms.length+' 处'
    cards.replaceChildren()
    for(const site of openRooms){
      const b=document.createElement('button')
      const art=roomPictures[(AN?'an':'lq')+site.id]
      const {activity,words}=roomKeywords(site)
      const stars=site.type==='food'?kitchenBest(site):0
      b.style.setProperty('--roomTone','#'+site.color)
      b.innerHTML='<span class="roomPhoto">'+(art?'<img alt="" loading="lazy" src="'+art+'">':ico(roomIcons[site.type]))+'<em>'+byName(site.name).zone+'</em></span>'+
        '<span class="roomCaption"><b>'+site.name+'</b><small>'+activity+'</small></span>'+
        (stars?'<i>掌勺 '+'★'.repeat(stars)+'</i>':stamps[M.school+site.name]?'<i>✓ 已体验</i>':'')+'<span class="roomGo">'+ico('arrow')+'</span>'
      b.dataset.room=site.name
      b.dataset.kind=site.type
      b.dataset.words=searchKey([site.name,words,byName(site.name).zone].join(' '))
      b.onclick=()=>visitRoom(site)
      cards.append(b)
    }
    search.value=''
    filters.firstElementChild.click()
    guide.showModal();guide.scrollTop=0
  }
}
function campusInteriors(P,F,keys,stick,resetInput,outside,resume){
  const guide=$('roomGuide'),sheet=$('roomSheet'),layer=$('roomLayer')
  const pos={x:0,z:0,y:1.6,a:0,pitch:0,dish:null}
  let site,model,room,clock,near,seat,standing,book,route,aim,timer,night,step
  const length=(p,q)=>Math.hypot(q.x-p.x,q.z-p.z)
  let trial,craft,concert,kitchen,pottery,racket
  function stagePhoto(){return concert?.photo}
  const api={get doors(){return doors},get active(){return !!room},get busy(){return $('lampDesk').open||!sheet.hidden||guide.open||!!trial?.active||!!concert?.active||!!kitchen?.active||!!pottery?.active||!!racket},openRacket,pauseRacket(){racket?.pause()},get ceramic(){return pottery?.active?pottery.name:null},openPottery,enter,exit,look,key,tick,nearby,atDoor,pos,openConcert,stagePhoto,openKitchen}
  const doors=openRooms.map(info=>{
    const p=byName(info.name),[x,z]=M.nodes[p.node]
    const a=p.a*D,offset=(p.style==='ling'?24:p.style==='roundHall'?58:p.name==='梧桐餐厅'?21:p.d/2)+3.35
    const front=F.nearby(p.x-offset*Math.sin(a),p.y+offset*Math.cos(a),.87,8.5)
    const entries=[[x,z]]
    if(front&&Math.hypot(front[0]-x,front[1]-z)>5)entries.push(front)
    return {info,p,entries}
  })
  function atDoor(){
    return closestDoor(7.1)?.p
  }
  function closestDoor(dist){
    let best
    for(const door of doors)for(const [x,z] of door.entries){
      const d=Math.hypot(P.x-x,P.z-z)
      if(d<dist){dist=d;best={...door,x,z,dist}}
    }
    return best
  }
  function nearby(badge){
    const best=closestDoor(36)
    if(!best)return
    const {p,info,x,z,dist}=best
    if(dist>=7.1&&dist<36)badge('door-'+p.name,x,z,F.level(x,z)+2.53,'进楼 · '+p.name,'doorway')
    if(dist<7.1)return ['进入'+p.name,()=>enter(info,true)]
  }
  function enter(info,onFoot=false){
    racket?.exit()
    if(!sheet.hidden)close()
    pottery?.dispose();pottery=null
    kitchen?.dispose();kitchen=null
    concert?.close();concert=null
    trial?.close()
    if(room)room.dispose()
    const {p,entries}=doors.find(d=>d.info===info)
    const [x,z]=onFoot?[P.x,P.z]:entries.at(-1)
    outside(p,[x,z,2*x-p.x,2*z-p.y])
    site=info
    model=roomModel(site)
    room=insideView(model)
    if(info.type==='pottery')pottery=ceramicWorkshop(room,site,resetInput,finish)
    if(info.type==='lantern'){
      craft=paperLight(game.lights.pattern)
      craft.obj.position.set(0,2.01,-2.647);room.group.add(craft.obj)
    }
    trial=model.sport?indoorMatch(model.sport,room.group,finish):null
    $('roomConcert').hidden=site.type!=='hall'
    $('roomCook').hidden=site.type!=='food'
    $('roomRacket').hidden=site.type!=='hoop'
    clock=step=timer=0;night=view.night
    near=seat=standing=book=route=aim=null
    Object.assign(pos,{x:0,z:model.Z-2.65,y:1.62,a:0,pitch:model.dome?.36:site.type==='hall'?.048:-.036,dish:null,spot:-1})
    $('play').classList.add('indoors')
    layer.hidden=false;sheet.hidden=true
    $('roomEmblem').innerHTML=ico(roomIcons[site.type])
    $('roomEmblem').style.background='#'+site.color
    $('roomDistrict').textContent=M.school+' · '+p.zone
    $('roomName').textContent=site.name
    $('roomMessage').hidden=true
    $('roomStand').hidden=true
    $('roomKeys').textContent=touchScreen?'左侧摇杆移动 · 滑动环顾 · 轻点提示可带路':'WASD 移动  ·  拖动环顾  ·  E 互动  ·  Esc 出楼'
    V.canvas.setAttribute('aria-label',site.name+'室内三维漫游')
    resetInput();resume()
  }
  function openPottery(){
    if(!pottery||api.busy)return
    route=null;pottery.open()
  }
  function openRacket(){
    if(site.type!=='hoop'||api.busy)return
    route=null
    racket=badmintonMatch(site,resetInput,finish,()=>{racket=null})
  }
  function openKitchen(){
    if(!model.food||api.busy||pos.dish!==null)return
    route=null
    kitchen??=canteenShift(room,site,resetInput,finish)
    kitchen.open()
  }
  function openConcert(){
    if(site.type!=='hall'||api.busy)return
    route=null
    concert??=campusConcert(room.group,site,resetInput,finish)
    concert.open()
  }
  function exit(){
    if(!room)return
    racket?.exit()
    pottery?.dispose();pottery=null
    kitchen?.dispose();kitchen=null
    concert?.close();concert=null
    if(!sheet.hidden)close()
    trial?.close();trial=null
    if($('lampDesk').open)$('lampCancel').click()
    resetInput();room.dispose();room=null;craft=null
    layer.hidden=true;sheet.hidden=true
    $('play').classList.remove('indoors','sitting')
    V.canvas.setAttribute('aria-label',M.school+'三维场景')
    sound.duck(false);resume()
  }
  function message(text,delay=3){
    $('roomMessage').hidden=false;$('roomMessage').textContent=text
    timer=clock+delay
  }
  function finish(text){
    const marks=roomStamps()
    if(!marks[M.school+site.name]){
      marks[M.school+site.name]=true
      try{localStorage.setItem('ynufe.room.v1',JSON.stringify(marks))}catch{}
      message(text+' · 体验已点亮',3.5)
    }else message(text)
    sound.cue('point',.42)
  }
  function close(){
    sheet.classList.remove('stageDesk','lampGame','numberGame')
    pos.spot=-1
    sheet.hidden=true;resetInput();draw()
  }
  function show(tag,title,words,options){
    resetInput();route=null
    $('roomTag').textContent=tag;$('roomTitle').textContent=title
    $('roomWords').textContent=words
    const box=$('roomOptions')
    box.replaceChildren()
    for(const [text,fn] of options){
      const b=document.createElement('button')
      b.textContent=text;b.onclick=fn
      box.append(b)
    }
    sheet.hidden=false;sheet.firstElementChild.scrollTop=0
    $('roomClose').focus({preventScroll:true})
  }
  function quiz(index=0){
    const [question,options,right,why]=lessons[site.topic][index]
    const tag=site.topic+'  /  随堂练习 '+(index+1)+' / 2'
    show(tag,question,'',options.map((s,i)=>[s,()=>{
      const ok=right===i
      if(ok)sound.cue('point',.36,1.07)
      const next=ok?(index===1?['下课啦',()=>{close();finish(site.topic+'小课完成')}]:['下一题',()=>quiz(index+1)]):['再想想',()=>quiz(index)]
      show(tag,ok?'答对啦':'差一点',why,[next])
    }]))
  }
  function readBook(){
    const [title,tag,first,last]=roomShelves[book]
    show(tag+'  /  校园短篇',title,first+'\n\n'+last,[['合上书',()=>{
      book=null;close();finish('读完了《'+title+'》')
    }]])
  }
  function borrow(n){
    const [title,tag,hint]=roomShelves[n]
    show(site.title+'  ·  '+tag,'《'+title+'》',hint,[['借阅这本',()=>{
      book=n;close()
      if(seat)readBook()
      else message('带上书，找张空椅子坐下读')
    }],['换一本',()=>browse()]])
  }
  function browse(){
    show('阅览室  /  选书','今天读什么？','四篇校园小故事，借到书后去阅览桌坐下。',roomShelves.map(([title],i)=>[title,()=>borrow(i)]))
  }
  function sit(zone){
    standing={...pos};seat=zone;route=null
    Object.assign(pos,{x:seat.x,z:seat.z,y:1.231+(seat.y||0),a:seat.dir<0?Math.PI:0,pitch:site.type==='class'?.054:-.193})
    $('play').classList.add('sitting')
    $('roomStand').hidden=false
    resetInput()
  }
  function stand(){
    Object.assign(pos,standing,{dish:pos.dish})
    seat=null;standing=null;resetInput()
    $('play').classList.remove('sitting')
    $('roomStand').hidden=true
  }
  function numbers(){
    const puzzles=[
      [[8,4,2,6],'先算 8 ÷ 4，再加 2，最后乘 6。'],
      [[7,3,8,2],'先算 7 − 3，再乘 8 − 2 的结果。'],
      [[9,5,2,3],'从 9 里减去 5，再乘 2 和 3。'],
      [[3,7,2,2],'先算 7 + 3 + 2，再乘最后一张 2。'],
      [[2,3,4,6],'把 6 加 4，减掉 2，最后乘 3。']
    ]
    const [start,hint]=puzzles[Math.floor(Math.random()*puzzles.length)]
    const history=[]
    let cards=start,first=-1,op=''
    sheet.classList.add('numberGame')
    function deal(note=''){
      const done=cards.length===1&&cards[0]===24
      if(done){
        sheet.classList.remove('numberGame')
        show('博士沙龙  /  24 点','刚好二十四！',history.map(h=>h.text).join('\n'),[['收牌',()=>{close();finish('24 点挑战成功')}]])
        return
      }
      const prompt=cards.length===1?'还差一点，撤一步试试':first<0?'选一张牌':op?cards[first]+' '+op+' ？':'选一个运算符'
      const choices=cards.map((v,i)=>[String(v),()=>{
        if(first===i){first=-1;op='';deal();return}
        if(!op){first=i;deal();return}
        const a=cards[first],n=op==='+'?a+v:op==='−'?a-v:op==='×'?a*v:a/v
        if(!Number.isInteger(n)||n<0){deal('本桌只收非负整数，试试换一下顺序。');return}
        history.push({cards,text:a+' '+op+' '+v+' = '+n})
        cards=cards.filter((_,j)=>j!==first&&j!==i).concat(n)
        first=-1;op='';sound.cue('point',.29);deal()
      }])
      for(const sign of ['+','−','×','÷'])choices.push([sign,()=>{op=sign;deal()}])
      choices.push(['撤一步',()=>{first=-1;op='';cards=history.pop()?.cards||start;deal()}],['从头看提示',()=>{history.length=0;first=-1;op='';cards=start;deal(hint)}])
      show('博士沙龙  /  凑出 24 点',prompt,note||history.map(h=>h.text).join('　')||'依次点数字、符号、另一个数字。用完四张牌，最后只留一个 24。',choices)
      const buttons=$('roomOptions').children
      for(let i=0;i<cards.length+4;i++){
        const b=buttons[i],digit=i<cards.length
        b.disabled=cards.length===1||(!digit&&first===-1)
        b.setAttribute('aria-pressed',String(digit?i===first:b.textContent===op))
        if(!digit)b.classList.add('sign')
      }
      buttons[cards.length].style.gridColumnStart='1'
      buttons[cards.length+4].disabled=!history.length&&first<0
    }
    deal()
  }
  function flowers(){
    const rush=[['早八遇上阵雨',3,5],['午间社团招新',7,10],['傍晚毕业合影',10,14]]
    let total=0,sold=0,left=0
    function shift(i){
      const [title,lo,hi]=rush[i],demand=lo+Math.floor(Math.random()*(hi-lo+1))
      show('博远楼  /  花摊经营  '+(i+1)+' / 3',title,
        '预计能卖 '+lo+' 到 '+hi+' 束。每束进价 3 枚校币，卖 5 枚。余花送给路过的同学，本场不回收成本。\n当前结余 '+total+' 枚，目标 36 枚。备几束？',
        [4,8,12].map(n=>['备 '+n+' 束  ·  成本 '+3*n,()=>{
          const q=Math.min(demand,n),profit=5*q-3*n
          total+=profit;sold+=q;left+=n-q
          const last=i===2
          const story=demand>n?'卖光了，还有 '+(demand-n)+' 人没买到。':q===n?'刚好卖完，最后一束被班长买走了。':'剩下的 '+(n-q)+' 束送给了路过的同学。'
          sound.cue('point',.29)
          show('花摊账本  /  '+title,'本场'+(profit<0?'亏了 ':'赚了 ')+Math.abs(profit)+' 枚校币',
            '卖出 '+q+' 束，收入 '+5*q+' 枚，成本 '+3*n+' 枚。'+story+'\n'+(last?'今天卖出 '+sold+' 束，送出 '+left+' 束。'+(total>=36?'达成目标！':'明天再试试。'):'还剩 '+(2-i)+' 场。')+'结余 '+total+' 枚。',
            [[last?'收摊':'下一场',()=>{if(last){close();finish('今日花摊结余 '+total+' 枚校币')}else shift(i+1)}]])
        }]))
    }
    shift(0)
  }
  function venue(zone){
    if(site.type==='pottery'){openPottery();return}
    if(site.type==='lantern'){
      resetInput()
      lightDesigner(craft,game.lights.pattern,code=>{
        game.lights.keep(code)
        finish('花灯已点亮')
        const next=where=>{close();exit();game.lights.begin(where)}
        show('星灯夜游会  /  '+site.title,'带上这盏灯，走吧！','步行时可以提灯。灯光秀的最后一幕会出现你刚画的图案。',[
          ['去逛夜市',()=>next('tour')],['看灯光秀',()=>next('show')],['留在工坊',close]
        ])
      })
      return
    }
    if(site.type==='salon'){numbers();return}
    if(site.type==='market'){flowers();return}
    if(site.home){residenceActivity(site,show,text=>{close();finish(text)},sheet);return}
    if(trial){resetInput();trial.begin();return}
    if(site.type==='hall'){
      sheet.classList.add('stageDesk')
      pos.a=0;pos.pitch=.155
      const lamps=['左灯','中灯','右灯'],first=Math.floor(Math.random()*3)
      const order=[first,(first+1+AN)%3,(first+2-AN)%3]
      const guide=order.map(i=>lamps[i]).join(' → ')
      const start=()=>show(site.name+'  /  导演提示','记住亮灯次序',guide,[['开始控灯',()=>light(0)]])
      function light(k){
        show('《'+site.topic+'》  /  第 '+(k+1)+' 束光','下一束灯打在哪儿？',
          k?order.slice(0,k).map(i=>lamps[i]).join(' → '):'按刚才的顺序点亮三束灯。',
          lamps.map((v,i)=>[v,()=>{
            pos.spot=i
            if(i!==order[k]){
              show('舞台提示','再试一次',guide,[['重新控灯',()=>{pos.spot=-1;light(0)}]])
              return
            }
            sound.cue('point',.28,.89+i*.145)
            if(k===2)show(site.title,'全场亮灯！',guide,[['谢幕',()=>{close();finish('灯光彩排完成')} ]])
            else light(k+1)
          }]))
      }
      start();return
    }
    const art=site.type==='gallery'
    const n=art?zone.n:Math.floor(Math.random()*3)
    const clues=art?[
      ['月亮从山后升起，水面被夜色染成了蓝色。','湖上月'],
      ['橘色的太阳停在左边山头，水里亮起一片金色。','落日熔金'],
      ['一簇簇紫色树冠，正赶上昆明的花期。','蓝花楹来信']
    ]:[
      ['一位同学刚从田径场回来。他说，杯子是橙色的，盖子上还挂着小铃铛。','橙色保温杯'],
      ['同学在图书馆听完讲座，落下了一本画着小猫的蓝色本子。','蓝皮笔记本'],
      ['同学说自己雨天把绿色的长柄伞忘在食堂了。','绿色长柄伞']
    ]
    const tag=art?site.title:'校园服务站',ask=art?'为这幅画挑个名字':'哪件东西符合描述？'
    const choose=()=>show(tag,ask,clues[n][0],clues.map((e,i)=>[e[1],()=>{
      if(i===n){close();finish(art?'作品标签已挂好 · '+e[1]:'物归原主 · '+e[1])}
      else show(tag,'细节没对上',clues[n][0],[['重新选择',choose]])
    }]))
    choose()
  }
  function action(){
    if(api.busy)return
    route=null
    if(seat){
      if(site.type==='food'){
        const text=site.topic[pos.dish]
        pos.dish=null
        stand();finish(text+' · 光盘成功')
      }else if(site.type==='class')quiz()
      else if(book===null)browse()
      else readBook()
      return
    }
    if(!near)return
    switch(near.kind){
      case 'exit':exit();break
      case 'event':venue(near);break
      case 'seat':sit(near);break
      case 'teacher':quiz();break
      case 'counter':{
        const i=near.n
        show(site.name+'  ·  0'+(i+1)+' 窗口',site.topic[i],['现做点心，配一杯热茶。','汤底已经煮开，趁热吃。','主食配两样时蔬，盛得刚刚好。'][i],[['端上餐盘',()=>{
          pos.dish=i;close()
          message('取餐成功 · 找张空桌坐下')
        }]])
        break
      }
      case 'shelf':borrow(near.n);break
      case 'desk':browse();break
    }
  }
  function free(x,z){
    if(Math.abs(x)>model.X-.497||Math.abs(z)>model.Z-.596)return false
    if(model.food&&z<-model.Z+3.39)return false
    for(const q of model.walls){
      if(Math.abs(q.x-x)<q.w*.5+.216&&Math.abs(q.z-z)<q.d*.5+.216)return false
    }
    return true
  }
  // Breadth-first search on a small local grid. Stop within reach, not inside a desk.
  function lead(){
    if(route){route=null;return}
    if(!aim)return
    const size=.246,seen=new Set(),queue=[{x:pos.x,z:pos.z,i:0,j:0}]
    for(let k=0;k<queue.length;k++){
      const p=queue[k]
      if(length(p,aim)<Math.min(1.59,aim.r-.14)){
        route=[]
        for(let a=p;a.prev;a=a.prev)route.push(a)
        if(!route.length)route=null
        resetInput();return
      }
      for(const [a,b] of [[0,-1],[-1,0],[1,0],[0,1]]){
        const i=p.i+a,j=p.j+b,key=i*256+j
        const x=pos.x+i*size,z=pos.z+j*size
        if(!seen.has(key)&&free(x,z)){
          seen.add(key);queue.push({x,z,i,j,prev:p})
        }
      }
    }
    message('试试从过道接近')
  }
  function look(dx,dy){
    route=null
    pos.a+=dx;pos.pitch=clamp(pos.pitch-dy,-1.17,1.493)
  }
  function key(e){
    if(racket){racket.key(e);return}
    if(pottery?.active){pottery.key(e);return}
    if(kitchen?.active){kitchen.key(e);return}
    if(concert?.active){concert.key(e);return}
    if(trial?.active){trial.key(e);return}
    if(e.code==='Escape'){
      e.preventDefault()
      if(!sheet.hidden)close()
      else if(seat)stand()
      else exit()
      return
    }
    if(api.busy)return
    if(e.code==='KeyE'||e.code==='KeyG'){
      e.preventDefault()
      if(!e.repeat)(e.code==='KeyG'?$('roomWhere').click():action())
      return
    }
    if(['KeyW','KeyA','KeyS','KeyD','ArrowLeft','ArrowRight','ArrowUp','ArrowDown','ShiftLeft','ShiftRight'].includes(e.code)){
      e.preventDefault();keys.add(e.code);route=null
    }
  }
  function move(dt){
    const held=k=>keys.has(k)?1:0
    const horizontal=held('KeyD')-held('KeyA')
    const forward=held('KeyW')-held('KeyS')+held('ArrowUp')-held('ArrowDown')+stick.y
    const turn=held('ArrowRight')-held('ArrowLeft')+stick.x
    const x0=pos.x,z0=pos.z
    if(Math.abs(turn)+Math.abs(forward)+Math.abs(horizontal)>.06)route=null
    pos.a+=turn*dt*1.84
    if(seat){sound.stop();return}
    if(route){
      let dist=3.38*dt
      while(route.length&&dist>0){
        const q=route.at(-1),d=length(pos,q)||1e-6,k=Math.min(1,dist/d)
        pos.x+=(q.x-pos.x)*k;pos.z+=(q.z-pos.z)*k;dist-=d
        if(k===1)route.pop()
      }
      const at=route.length>5?route.at(-6):aim
      pos.a+=delta(pos.a,Math.atan2(at.x-pos.x,pos.z-at.z))*(1-Math.exp(-dt*8))
      pos.pitch*=Math.exp(-dt*5)
      if(!route.length)route=null
    }else{
      const stepSize=dt*(held('ShiftLeft')||held('ShiftRight')?4.19:2.584)/Math.max(1,Math.hypot(forward,horizontal))
      const dx=(Math.sin(pos.a)*forward+Math.cos(pos.a)*horizontal)*stepSize
      const dz=(-Math.cos(pos.a)*forward+Math.sin(pos.a)*horizontal)*stepSize
      if(free(pos.x+dx,pos.z))pos.x+=dx
      if(free(pos.x,pos.z+dz))pos.z+=dz
    }
    const d=Math.hypot(pos.x-x0,pos.z-z0)
    step+=d*5.29
    const lift=model.tiers&&Math.abs(pos.x)<6.05?(pos.z<5.605?clamp(Math.floor((pos.z+3.7)/1.55)+1,0,6):clamp(6-Math.floor((pos.z-5.6)/.29),0,6))*.1:0
    pos.y+=(1.62+lift+(d>.002?Math.sin(step)*.024:0)-pos.y)*(1-Math.exp(-23*dt))
    if(dt>0)sound.motion(0,d/dt,dt,false,.51)
  }
  function prompts(){
    const food=site.type==='food',lecture=site.type==='class'
    $('roomCook').hidden=!food||pos.dish!==null||!!route
    const event=roomEvents[site.type]
    const desired=event?'event':food?(pos.dish===null?'counter':'seat'):lecture?'teacher':book===null?'desk':'seat'
    const seeking=event?event[1]:desired==='seat'?'去空座':food?'去取餐':lecture?'找老师':'去借书'
    const seek=$('roomSeek'),act=$('roomAction')
    let best=Infinity,nearest=Infinity
    near=aim=null
    if(!seat)for(const spot of model.zones){
      const d=length(pos,spot)
      if(spot.kind===desired&&d<best){best=d;aim=spot}
      if(d>spot.r||(spot.kind==='counter'&&pos.dish!==null)||spot.kind==='seat'&&food&&pos.dish===null)continue
      const cost=d+(spot.kind===desired?-.43:0)
      if(cost<nearest){near=spot;nearest=cost}
    }
    let hint=''
    if(seat)hint=food?'吃完'+site.topic[pos.dish]:lecture?'开始听课':book===null?'选一本书':'翻开书'
    else if(near){
      if(near.kind==='counter')hint='取餐 · '+site.topic[near.n]
      else if(near.kind==='event')hint=event[2]
      else hint={seat:lecture?'入座听课':food?'坐下吃饭':'坐下自习',desk:'借一本书',teacher:'参加随堂练习',shelf:'翻看书架',exit:'走出'+site.name}[near.kind]
    }
    act.hidden=!hint||!!route
    if(hint&&act.lastElementChild.textContent!==hint)act.lastElementChild.textContent=hint
    seek.hidden=!aim||!!near&&near.kind===desired&&!route
    if(!seek.hidden){
      const instruction=route?'带路中 · 停止':seeking+'  '+Math.ceil(best)+' m'
      if($('roomInstruction').textContent!==instruction)$('roomInstruction').textContent=instruction
      $('roomBearing').style.transform='rotate('+(Math.atan2(aim.x-pos.x,pos.z-aim.z)-pos.a-Math.PI/2)+'rad)'
      seek.title=route?'停止自动带路':'点击自动带路'
    }
  }
  function tick(dt){
    sound.duck(true)
    if(racket){racket.tick(dt);draw();return}
    if(kitchen?.active||pottery?.active){
      clock+=dt
      room.render((pottery||kitchen).frame(dt),clock,night)
      draw()
      return
    }
    if(concert?.active){
      const cam=concert.frame(dt)
      room.render(cam,cam.gig.time,1)
      concert.afterRender()
      draw()
      return
    }
    if(!api.busy){clock+=dt;move(dt);prompts()}
    if(clock>=timer)$('roomMessage').hidden=true
    night+=(view.night-night)*(1-Math.exp(-dt*5.4))
    if(trial?.active){
      clock+=dt
      room.render(trial.frame(dt),clock,night)
    }else{
      if(craft)craft.obj.rotation.y=.21*Math.sin(clock*.83)
      room.render(pos,clock,night)
    }
    draw()
  }
  $('roomExit').onclick=exit
  $('roomConcert').onclick=openConcert
  $('roomRacket').onclick=openRacket
  $('racketTrip').onclick=visitBadminton
  $('roomCook').onclick=openKitchen
  $('roomClose').onclick=close
  $('roomAction').onclick=action
  $('roomSeek').onclick=lead
  $('roomStand').onclick=stand
  sheet.onclick=e=>{if(e.target===sheet)close()}
  return api
}
// Perspective flyover of the actual game meshes. The soft distant landscape
// closes the edge of the illustrated map; it has no labels or walkable points.
function campusSurroundings(meta,night){
  const group=new T.Group()
  group.add(campusSky(night))
  const terrain=new T.PlaneGeometry(10400,10400,171,171)
  terrain.rotateX(-Math.PI/2)
  const pos=terrain.getAttribute('position')
  for(let i=0;i<pos.count;i++){
    const x=pos.getX(i),z=pos.getZ(i)
    const slope=clamp((Math.hypot(x,z)-1120)/1250,0,1)
    const detail=.42*Math.sin(x*.008+Math.sin(z*.003))+.31*Math.sin(z*.01+x*.002)+.16*Math.cos(x*.023+z*.015)
    const foothill=AN?clamp((Math.abs(z)-405)/440,0,1)**2*(91+80*detail):0
    pos.setY(i,-2.3+slope*slope*(335+265*detail)+foothill)
  }
  terrain.computeVertexNormals()
  const vertexShader=`
    varying vec3 p,n,tint;
    #ifdef FOREST
      attribute float flowers;
      uniform float season;
    #endif
    void main(){
      mat4 m=modelMatrix;
      tint=vec3(1.);
      #ifdef USE_INSTANCING
        m=m*instanceMatrix;
        tint=instanceColor;
        #ifdef FOREST
          if(season==1. && flowers>.5)tint=vec3(.74,.508,.97)*(.84+tint.g*.26);
        #endif
      #endif
      p=(m*vec4(position,1.)).xyz;
      n=normalize(mat3(m)*normal);
      gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
    }`
  const fragmentShader=`
    varying vec3 p,n,tint;
    uniform float night;
    uniform float season;
    float hash(vec2 uv){
      vec3 h=fract(vec3(uv.xyx)*.1031);
      h+=dot(h,h.zyx+33.33);
      return fract((h.x+h.y)*h.z);
    }
    float noise(vec2 p){
      vec2 k=floor(p),f=fract(p);f=f*f*(3.-2.*f);
      return mix(mix(hash(k),hash(k+vec2(0,1)),f.y),
                 mix(hash(k+vec2(1,0)),hash(k+vec2(1)),f.y),f.x);
    }
    void main(){
      vec3 N=normalize(n),c;
      float d=distance(p,cameraPosition);
      float lit=max(0.,dot(N,normalize(vec3(-.66,1.,.66))));
      #ifdef FOREST
        float shade=clamp(.38+.62*N.y+.23*lit,.12,1.);
        float canopy=.62*noise(p.xz*1.48+p.y*.73)+.38*noise(p.xz*.33);
        c=tint*(.652+.37*shade+.394*(canopy-.5));
        c+=vec3(.092,.069,.026)*lit*lit;
        c*=mix(vec3(1.),vec3(.23,.326,.47),night);
      #elif defined(USE_INSTANCING)
        float side=step(.5,abs(N.x));
        vec2 uv=vec2(mix(p.x,p.z,side),p.y);
        float glass=step(.37,fract(uv.y/3.55))*step(.25,fract(uv.x/3.18));
        glass*=1.-step(.1,N.y);
        c=mix(tint,vec3(.32,.44,.49),.67*glass)*(.74+.28*lit);
        c*=mix(vec3(1.),vec3(.23,.36,.54),night);
        c+=vec3(.89,.598,.243)*night*glass*step(.69,hash(floor(uv/vec2(3.18,3.55))));
      #else
        float tree=.54*noise(p.xz*.026)+.29*noise(p.xz*.12)+.17*noise(p.xz*.329);
        float field=.66*noise(p.xz*.0032)+.34*noise(p.xz*.0147);
        c=mix(vec3(.135,.257,.21),vec3(.553,.596,.321),tree*tree+.37*field);
        #ifndef GREEN
          vec2 lanes=abs(fract(p.xz/vec2(98.,88.)+.5)-.5);
          c=mix(c,vec3(.431,.452,.44),.78*(1.-smoothstep(.04,.062,min(lanes.x,lanes.y)))*(1.-smoothstep(0.,130.,p.y)));
        #endif
        c*=.814+lit*.436;
        c*=mix(vec3(1.),vec3(.205,.319,.46),night);
      #endif
      float fog=1.-exp(-pow(max(0.,d-114.)/1130.,1.53));
      c=mix(c,mix(vec3(.806,.863,.884),vec3(.087,.147,.223),night),fog*.953);
      if(season==2.)c=mix(mix(c*vec3(1.12,.842,.76),vec3(.921,.539,.429),.116+.46*fog),c,night);
      if(season==3.)c=mix(c*vec3(.76,.86,.96),mix(vec3(.68,.79,.87),vec3(.145,.183,.273),night),.16+.72*fog);
      gl_FragColor=vec4(c,1.);
    }`
  const mat=new T.ShaderMaterial({uniforms:{night,season},vertexShader,fragmentShader,defines:AN?{GREEN:1}:{}})
  const ground=new T.Mesh(terrain,mat)
  ground.position.set(890,0,690);group.add(ground)
  const outline=meta.outline
  function inside(x,z){
    let hit=false
    for(let i=0,j=outline.length-1;i<outline.length;j=i++){
      const [ax,az]=outline[i],[bx,bz]=outline[j]
      if((az>z)!==(bz>z)&&x<ax+(z-az)*(bx-ax)/(bz-az))hit=!hit
    }
    return hit
  }
  let state=3411
  const rand=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296)
  const blocks=[]
  for(let i=-5;i<=22;i++)for(let j=-7;j<=21;j++){
    const x=98*i+49,z=88*j+44
    if(rand()<(AN?.974:.374)||Math.hypot(x-890,z-690)>1430)continue
    if([-52,0,52].some(a=>[-48,0,48].some(b=>inside(x+a,z+b))))continue
    const height=AN?12+rand()*12:13+rand()**1.64*61
    const tint=rand()*.17
    for(let k=-1;k<=1;k++)blocks.push([x+k*26,z,height*(.77+rand()*.4),tint])
  }
  const suburbs=new T.InstancedMesh(new T.BoxGeometry(),mat,blocks.length)
  const obj=new T.Object3D()
  blocks.forEach(([x,z,h,tint],i)=>{
    obj.position.set(x,h/2-3,z)
    obj.scale.set(15+rand()*3.5,h,43+rand()*25)
    obj.updateMatrix();suburbs.setMatrixAt(i,obj.matrix)
    suburbs.setColorAt(i,new T.Color(.587+tint,.563+tint,.535+tint))
  })
  group.add(suburbs)
  // Cluster crowns around the original tree transforms. Keep this extra detail
  // out of the walking collision grid and off the lightweight overview map.
  const crowns=[]
  const palette=['36643c','648134','81a245','315e41','2d6040','487343','976da1','ce747b','bd862e','568639','729034','6c9640']
  for(const g of meta.groups){
    if(!g.name.startsWith('树 · '))continue
    const variant=+g.name.slice(-2)
    if(variant===4||variant===5)continue
    const tint=new T.Color('#'+palette[variant]).convertLinearToSRGB()
    const density=touchScreen?3:6
    for(const [x,z,y,rot,sx,,sy] of g.instances){
      for(let i=0;i<density;i++){
        const a=rot+i*2.4,s=(1.44+rand()*.83)*sx
        const r=i===0?.27:(2.13+rand()*.74)*sx
        crowns.push([x+meta.ox+Math.sin(a)*r,y+sy*(i===0?9.55:6.17+rand()*2.89),meta.oy-z+Math.cos(a)*r,s,tint,[1,6,7,8,11].includes(variant)])
      }
    }
  }
  const grove=new T.Color(.241,.396,.194)
  for(let i=0;i<(AN?5800:1900);i++){
    const x=rand()*2010-103,z=rand()*1380-45
    if(inside(x,z)||!AN&&(Math.abs(x%98-49)<36&&Math.abs(z%88-44)<31))continue
    const canopy=Math.sin(x*.041+z*.047)+Math.cos(z*.031-x*.007)
    if(canopy<-.79)continue
    const r=(AN?6.47:3.35)+rand()*(AN?8.16:3.51)
    crowns.push([x,r*.38-2,z,r,grove])
  }
  const foliage=new T.InstancedMesh(new T.IcosahedronGeometry(1,0),new T.ShaderMaterial({uniforms:{night,season},vertexShader,fragmentShader,defines:{FOREST:1}}),crowns.length)
  const rgb=new T.Color()
  foliage.geometry.setAttribute('flowers',new T.InstancedBufferAttribute(Float32Array.from(crowns,c=>c[5]?1:0),1))
  crowns.forEach(([x,y,z,r,col],i)=>{
    obj.position.set(x,y,z)
    obj.rotation.set(rand()*.44,rand()*6.28,rand()*.39)
    obj.scale.set(r*1.21,r*(.76+rand()*.46),r)
    obj.updateMatrix();foliage.setMatrixAt(i,obj.matrix)
    foliage.setColorAt(i,rgb.copy(col).multiplyScalar(.738+.32*rand()))
  })
  group.add(foliage)
  return group
}

function campusFlight(){
  const stations=(AN?[
    ['图书馆',207,27,-19],['钟楼',141,29,38],['鹏云楼3',151,35,12],['诚远楼',175,39,-23],
    ['木莲餐厅',176,38,19],['海桐餐厅',179,41,-17],['田径场',242,50,4],['安宁1号门',156,19,-13]
  ]:[
    ['凌云楼',170,26,-31],['图书馆',172,32,41],['海棠餐厅',144,40,66],['银杏餐厅',138,43,69],
    ['南院田径场',235,48,19],['卓远楼',181,34,-46],['梧桐餐厅',144,42,-41],['春园',190,43,-9],['南院1号门',131,18,27]
  ]).map(([name,r,e,a])=>({p:byName(name),r,e:e*D,a:a*D}))
  const api={active:false,key,tick,get dark(){return targetLight>.5}}
  const pad=$('airPad'),points=new Map(),cam=new T.PerspectiveCamera(54,1,.77,6800)
  const state={x:0,z:0,y:0,a:0,e:0,r:0}
  const presets=stations.length
  let index=0,now=0,last=0,spin=false,trip,light=0,targetLight=0,tap
  function stop(){
    trip=null
    rotating(false)
  }
  function rotating(value){
    spin=value
    $('airOrbit').innerHTML=ico(spin?'pause':'tour')+(spin?'暂停':'环绕')
    $('airOrbit').setAttribute('aria-pressed',String(spin))
    draw()
  }
  function above(){
    return state.e>1.469
  }
  function go(id,first=false){
    index=id===presets?presets:(id+presets)%presets
    const {p,r,e,a}=stations[index],inside=roomOf(p)
    const desired={x:p.x,z:p.y,y:Math.min(18,Math.max(3,p.z*.363)),r:r*(mobile()?1.24:1),e,a:state.a+delta(state.a,a)}
    if(first||reduced){
      Object.assign(state,desired);trip=null
    }else{
      const distance=Math.hypot(p.x-state.x,p.y-state.z)
      trip={start:{...state},desired,elapsed:0,duration:clamp(1.51+distance*.0011,1.54,3.05),lift:Math.min(distance*.21,166)}
    }
    $('airPick').value=index
    $('airName').textContent=p.name
    $('airCount').textContent=p.zone+'   /   '+(index<presets?(index+1)+' · '+presets:'自选地点')
    $('airLand').innerHTML=ico(inside?'door':'walk')+(inside?'进楼':'落地')
    draw()
  }
  function visit(p,first=false){
    let i=stations.findIndex(s=>s.p===p)
    if(i<0){
      i=presets
      stations[i]={p,r:clamp(1.84*Math.max(p.w,p.d),124,354),e:36*D,a:p.a*D}
      $('airPick').options[i]=new Option(p.name,String(i))
    }
    go(i,first)
  }
  function adjust(scale){
    stop()
    state.r=clamp(state.r*scale,96,845);draw()
  }
  function lightToggle(){
    targetLight=targetLight?0:1
    $('airLight').innerHTML=ico(targetLight?'sun':'moon')
    draw()
  }
  function orbit(dx,dy){
    stop()
    state.a+=dx*.0052;state.e=clamp(state.e+dy*.0049,.264,1.569)
    draw()
  }
  function start(){
    if(api.active)return
    const dest=selected||stations.find(s=>s.p.zone===zone)?.p||stations[0].p
    cancel();closePanel()
    api.active=true;last=0;now=0
    document.body.classList.add('inAir')
    $('airView').hidden=false
    $('airSchoolName').textContent=M.school
    $('airLight').innerHTML=ico(view.night>.5?'sun':'moon')
    light=targetLight=view.night>.5?1:0
    V.setAir(true)
    visit(dest,true);rotating(!reduced)
    $('airExit').focus({preventScroll:true})
  }
  function exit(land){
    const {p}=stations[index]
    points.clear();stop();api.active=false
    $('airView').hidden=true
    document.body.classList.remove('inAir')
    V.setAir(false)
    if(targetLight!==view.night){
      view.night=targetLight;document.body.classList.toggle('dark',!!targetLight)
      $('night').innerHTML=ico(targetLight?'sun':'moon')
      $('night').title=targetLight?'切换日景':'切换夜景'
      $('night').setAttribute('aria-label',$('night').title)
    }
    if(land){
      const inside=roomOf(p)
      if(inside)visitRoom(inside)
      else game.enter(p,gateViews[p.name]?'gate':null)
    }else $('flight').focus({preventScroll:true})
    draw()
  }
  function tick(t){
    const dt=last?clamp((t-last)*.001,0,.086):.016
    last=t;now+=dt
    if(trip){
      const {start,desired,duration,lift}=trip
      const u=Math.min(1,(trip.elapsed+=dt)/duration),v=u*u*(3-2*u)
      for(const k in state)state[k]=start[k]+(desired[k]-start[k])*v
      state.r+=Math.sin(v*Math.PI)*lift
      if(u===1)trip=null
    }else if(spin)state.a+=.049*dt
    light+=(targetLight-light)*(1-Math.exp(-dt*4.6))
    if(Math.abs(targetLight-light)<.001)light=targetLight
    cam.aspect=innerWidth/innerHeight;cam.fov=mobile()?63:49;cam.updateProjectionMatrix()
    const {x,y,z,e,r,a}=state
    const h=Math.max(56,y+Math.sin(e)*r)
    cam.position.set(x+r*Math.sin(a)*Math.cos(e),h,z+r*Math.cos(a)*Math.cos(e))
    cam.lookAt(x,y,z)
    V.flyover(cam,light,now)
    $('airAngle').lastChild.textContent=above()?'斜看':'俯视'
    if(spin||trip||light!==targetLight||!reduced&&season.value===3)draw()
  }
  function key(e){
    if(e.code==='Escape'){exit(false);return}
    if(e.target.matches('select')||e.ctrlKey||e.metaKey||e.altKey)return
    if(e.code==='ArrowLeft')go(index-1)
    else if(e.code==='ArrowRight')go(index>=presets-1?0:index+1)
    else if(e.code==='ArrowUp'||e.code==='Equal')adjust(.864)
    else if(e.code==='ArrowDown'||e.code==='Minus')adjust(1.158)
    else if(e.code==='Space'&&e.target===document.body)rotating(!spin)
    else return
    e.preventDefault()
  }
  $('flight').onclick=start
  $('airExit').onclick=()=>exit(false)
  $('airLand').onclick=()=>exit(true)
  $('airLight').onclick=lightToggle
  $('airOrbit').onclick=()=>rotating(!spin)
  $('airAngle').onclick=()=>{stop();state.e=above()?stations[index].e:1.569;draw()}
  $('airPrev').onclick=()=>go(index-1)
  $('airNext').onclick=()=>go(index>=presets-1?0:index+1)
  $('airIn').onclick=()=>adjust(.78)
  $('airOut').onclick=()=>adjust(1.28)
  $('airPick').innerHTML=stations.map(({p},i)=>'<option value="'+i+'">'+p.name+'</option>').join('')
  $('airPick').onchange=e=>{go(+e.target.value);e.target.blur()}
  pad.oncontextmenu=e=>e.preventDefault()
  pad.onpointerdown=e=>{
    pad.setPointerCapture(e.pointerId)
    tap=points.size===0&&e.button===0?[e.clientX,e.clientY]:null
    points.set(e.pointerId,[e.clientX,e.clientY]);stop()
  }
  pad.onpointermove=e=>{
    if(!points.has(e.pointerId))return
    const [x,y]=points.get(e.pointerId)
    if(tap&&Math.hypot(e.clientX-tap[0],e.clientY-tap[1])>6)tap=null
    if(points.size===1)orbit(e.clientX-x,e.clientY-y)
    else{
      const [,q]=Array.from(points).find(([k])=>k!==e.pointerId)
      const a=Math.hypot(x-q[0],y-q[1]),b=Math.hypot(e.clientX-q[0],e.clientY-q[1])
      if(a>6&&b>6)adjust(a/b)
    }
    points.set(e.pointerId,[e.clientX,e.clientY])
  }
  pad.onpointerup=pad.onpointercancel=pad.onlostpointercapture=e=>{
    if(e.type==='pointerup'&&tap){
      const p=byName(V.hit(e.clientX,e.clientY,cam))
      if(p)visit(p)
    }
    tap=null;points.delete(e.pointerId)
  }
  pad.onwheel=e=>{e.preventDefault();adjust(Math.exp(clamp(e.deltaY*.001,-.41,.41)))}
  return api
}
// World-space particle volume follows the camera. Wrapped coordinates keep
// nearby petals anchored in the wind as the player walks past them.
function campusDrift({night,lampTime}){
  const g=new T.BufferGeometry()
  const points=new Float32Array(2000*3)
  let seed=903
  for(let i=0;i<points.length;i++)points[i]=(seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296
  g.setAttribute('position',new T.BufferAttribute(points,3))
  const mat=new T.ShaderMaterial({
    transparent:true,depthWrite:false,uniforms:{season,night,lampTime,height:{value:1}},
    vertexShader:`
      uniform float season,lampTime,height;
      varying float angle,opacity,light;
      void main(){
        bool rain=season==3.;
        float t=lampTime;
        float width=rain?23.:22.;
        float s=position.z;
        angle=s*14.+t*(1.17+2.1*position.x);
        vec3 breeze=rain?vec3(-1.47*t,-t*(9.+4.*s),-.21*t):
          vec3(-t*.88+.66*sin(angle),-t*(.57+s*.34)+.14*cos(angle),.32*t+sin(angle*.44)*.67);
        vec3 delta=mod(position*width+breeze-cameraPosition+width*.5,width)-width*.5;
        vec4 eye=modelViewMatrix*vec4(delta,1.);
        gl_Position=projectionMatrix*eye;
        float d=length(delta);
        opacity=(1.-smoothstep(.38,.5,d/width))*smoothstep(.56,1.91,d);
        light=s;
        gl_PointSize=clamp(height*projectionMatrix[1][1]*(rain?.117:.048+s*.044)/max(-eye.z,.6),2.,rain?45.:32.);
      }`,
    fragmentShader:`
      uniform float season,night;
      varying float angle,opacity,light;
      void main(){
        vec2 p=gl_PointCoord-.5;
        if(season==3.){
          float a=(1.-smoothstep(.0,.068,abs(p.x+.145*p.y)))*(1.-smoothstep(.24,.49,abs(p.y)));
          gl_FragColor=vec4(.815,.925,1.,a*opacity*.39);
        }else{
          vec2 q=mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*p;
          q.y/=max(.13,.58*abs(cos(angle*.74)));
          float a=1.-smoothstep(.32,.48,length(q));
          gl_FragColor=vec4(mix(vec3(.651,.482,.985),vec3(1.,.879,1.),light)*(1.-.37*night),a*opacity);
        }
      }`
  })
  const drift=new T.Points(g,mat)
  drift.frustumCulled=false
  drift.renderOrder=6
  return drift
}

const skies=['晴空','蓝花楹','晚霞','小雨']
function setupScenery(){
  const box=$('scenery'),choices=$('skyChoices'),key='ynufe.light.v1'
  choices.innerHTML=skies.map((v,i)=>'<button data-sky="'+i+'"><span></span>'+v+'</button>').join('')
  function select(i){
    season.value=i
    for(const b of choices.children)b.setAttribute('aria-pressed',String(+b.dataset.sky===i))
    for(const b of [$('airScene'),$('pScene')])b.title='校园光影 · '+skies[i]
    draw()
  }
  for(const b of choices.children)b.onclick=()=>{
    select(+b.dataset.sky)
    if(season.value===2){
      if(flight.active&&flight.dark)$('airLight').click()
      if(!flight.active&&view.night>.5)$('pLight').click()
    }
    try{sessionStorage.setItem(key,season.value)}catch{}
  }
  let saved=0
  try{saved=+sessionStorage.getItem(key)}catch{}
  select(skies[saved]?saved:0)
  $('pScene').onclick=$('airScene').onclick=()=>{
    game.resetInput()
    box.showModal()
    choices.children[season.value].focus({preventScroll:true})
  }
  $('sceneClose').onclick=()=>box.close()
  box.onkeydown=e=>e.stopPropagation()
  box.onclick=e=>{if(e.target===box)box.close()}
  box.onclose=()=>draw()
  campusPostcards()
}


// Export a new frame at the camera position the player chose. The HUD is HTML,
// so only the clean WebGL view goes into the card.
function campusPostcards(){
  const box=$('postcard'),image=$('postPreview'),themes=$('postThemes'),words=$('postWords')
  const lines=['给今天的云财，留一张照片。','风从教学楼吹来，下一站去哪里？','下次见面，一起再走一遍吧。','把这一刻寄给以后的我。']
  const print=document.createElement('canvas'),c=print.getContext('2d')
  let theme=0,index=0,photo,site,stamp,caption
  function compose(){
    const [paper,ink,tint]=[['#fffcef','#183d36','#137666'],['#fff4e4','#542e29','#bc482d'],['#112b41','#fffbe9','#ffce78']][theme]
    const tall=photo.height>photo.width
    const W=print.width=tall?1200:1920,H=print.height=tall?1920:1350
    const w=W-84,h=H-344,ratio=Math.max(w/photo.width,h/photo.height)
    const sw=w/ratio,sh=h/ratio
    c.fillStyle=paper;c.fillRect(0,0,W,H)
    c.imageSmoothingQuality='high'
    c.drawImage(photo,(photo.width-sw)/2,(photo.height-sh)/2,sw,sh,42,42,w,h)
    function text(str,x,y,size,color,bold,max=W-400){
      c.fillStyle=color
      c.font=(bold?'700 ':'500 ')+size+'px "Microsoft YaHei","PingFang SC",sans-serif'
      c.fillText(str,x,y,max)
    }
    text(caption,54,H-229,34,tint,true)
    text(site,52,H-135,74,ink,true)
    text(words.value||lines[index],55,H-57,39,ink,false,W-349)
    c.save()
    c.translate(W-169,H-147);c.rotate(-.17);c.strokeStyle=tint;c.lineWidth=5
    c.beginPath();c.arc(0,0,116,0,Math.PI*2);c.stroke()
    c.lineWidth=3;c.setLineDash([7,8])
    c.beginPath();c.arc(0,0,103,0,Math.PI*2);c.stroke()
    c.setLineDash([]);c.textAlign='center'
    text('云 财 漫 游',0,-43,26,tint,true)
    c.lineJoin='round';c.lineWidth=4;c.beginPath();c.moveTo(-48,0)
    for(const [x,y] of [[46,-26],[9,36],[-3,12],[46,-26],[-16,8],[-48,0],[-16,8],[-12,32],[-3,12]])c.lineTo(x,y)
    c.stroke()
    text(stamp,0,73,21,tint,true)
    c.restore()
    image.src=print.toDataURL('image/jpeg',.947)
    $('postSave').href=image.src
    $('postSave').download='云财漫游_'+M.school+'_'+site+'_'+stamp+'.jpg'
    for(const [i,b] of [...themes.children].entries())b.setAttribute('aria-pressed',String(i===theme))
  }
  function shoot(event){
    if($('scenery').open)$('scenery').close()
    game.resetInput()
    const shot=event?.currentTarget===$('gigSave')&&game.rooms.stagePhoto()
    const meal=event?.currentTarget===$('mealSnap')
    const kite=game.kites?.active,boat=game.boats?.active,clay=game.rooms?.ceramic
    $('postAgain').hidden=!!shot||meal||kite||boat||!!clay
    const dark=shot||(flight.active?flight.dark:view.night>.5)
    site=flight.active?$('airName').textContent:game.lights?.active?$('nightTitle').textContent:game.fair?.active?$('fairName').textContent:game.rooms?.active?$('roomName').textContent:$('hereTitle').textContent
    caption='云南财经大学   /   '+M.school+'   ·   '+(dark?'夜色':skies[season.value])
    if(meal)caption='食堂掌勺日   /   '+M.school+'   ·   '+document.querySelector('#mealMains [aria-pressed="true"] span').textContent
    if(clay){site=clay;caption='校园陶艺社   /   '+M.school+'   ·   '+$('roomName').textContent}
    if(game.traffic?.riding?.shuttle){site=game.shuttle.name;caption='环校小巴   /   '+M.school+'   ·   '+$('busNow').textContent}
    if(boat){site=game.boats.name;caption='湖畔遥控船赛   /   '+M.school+'   ·   '+game.boats.light}
    if(kite){site=game.kites.name;caption='校园风筝节   /   '+M.school+'   ·   '+game.kites.light}
    const now=new Date()
    stamp=[now.getFullYear(),now.getMonth()+1,now.getDate()].map(n=>('0'+n).slice(-2)).join('.')
    if(!words.value)words.value=lines[index]
    if(shot){
      photo=shot
      caption='校园音乐节   /   '+M.school+'   ·   舞台抓拍'
      compose();box.showModal();box.scrollTop=0
      return
    }
    const ratio=Math.max(V.renderer.getPixelRatio(),Math.min(3,Math.sqrt(2480000/(innerWidth*innerHeight))))
    V.renderer.setDrawingBufferSize(innerWidth,innerHeight,ratio)
    draw()
    requestAnimationFrame(()=>{
      photo=document.createElement('canvas')
      photo.width=V.canvas.width;photo.height=V.canvas.height
      photo.getContext('2d').drawImage(V.canvas,0,0)
      compose()
      box.showModal();box.scrollTop=0
      sound.cue('pass',.24,1.3)
    })
  }
  $('makeCard').onclick=$('fairPhoto').onclick=$('nightPhoto').onclick=$('gigSave').onclick=$('mealSnap').onclick=$('kiteSnap').onclick=$('boatSnap').onclick=$('busSnap').onclick=$('claySnap').onclick=shoot
  for(const [i,b] of [...themes.children].entries())b.onclick=()=>{theme=i;compose()}
  words.onchange=compose
  words.oninput=compose
  $('postChange').onclick=()=>{index=(index+1)%lines.length;words.value=lines[index];compose()}
  $('postAgain').onclick=()=>{box.close();if(!game.fair?.active&&!game.lights?.active)$('scenery').showModal()}
  $('postClose').onclick=()=>box.close()
  $('postPuzzle').onclick=()=>photoPuzzle(photo)
  box.onkeydown=e=>e.stopPropagation()
  box.onclose=()=>{
    photo=null;print.width=1
    image.removeAttribute('src');$('postSave').removeAttribute('href')
    V.resize();draw()
  }
}
// The exhibits share the outdoor campus, including lighting, weather and collision.
const fairPictures={}
const fairAliases={elephant:'小象 毕业照',paint:'画画 调色',guitar:'吉他 音乐会',swing:'荡秋千',coffee:'咖啡 拿铁 美式',wind:'风车花园 送风',bells:'敲钟 音管',bird:'望远镜 白鹭',post:'写信 邮筒',bike:'打气 修车'}
function campusFair(P,resetInput,visit,rideBike){
  const book=$('fairBook'),desk=$('fairDesk'),panel=$('fairActions')
  const title=$('fairPrompt'),tip=$('fairTip'),bar=$('fairMeter')
  const key='ynufe.fair.v1',marks={}
  try{Object.assign(marks,JSON.parse(localStorage.getItem(key)))}catch{}
  const wheel=V.scene.children.filter(x=>x.name.startsWith('风车叶片'))
  const swing=V.scene.getObjectByName('花间秋千坐板')
  for(const w of wheel)w.rotation.order='YXZ'
  if(swing)swing.rotation.order='YXZ'
  let site,t=0,wind=0,angle=0,amp=0,zoom=0,goal=0,score=0,progress=0,done=false,clock=0
  const rubbings={elephant:'象',paint:'湖',guitar:'弦',swing:'春',coffee:'豆',wind:'风',bells:'钟',bird:'鹭',post:'信',bike:'轮'}
  const completed=()=>M.commons.filter(q=>marks[q.key]).length
  const total=()=>Object.keys(rubbings).filter(k=>marks[k]).length
  function count(){
    $('fairCount').textContent=completed()+' / 5  ·  本校区'
    $('fairCampus').textContent=M.school+'    /    两校区已集 '+total()+' 枚'
  }
  count()
  function showBook(){
    const cards=$('fairCards')
    cards.replaceChildren()
    for(const q of M.commons){
      const b=document.createElement('button')
      b.dataset.fair=q.key
      b.innerHTML='<img src="'+fairPictures[q.key]+'" alt=""><span><b>'+q.name+'</b><small>'+q.place+'</small></span><i>'+rubbings[q.key]+'</i>'
      if(marks[q.key])b.className='marked'
      b.onclick=()=>{book.close();begin(q,true)}
      cards.append(b)
    }
    book.showModal();book.scrollTop=0
  }
  $('fairTrip').onclick=showBook
  $('fairClose').onclick=()=>book.close()
  book.onkeydown=e=>e.stopPropagation()
  book.onclick=e=>{if(e.target===book){
    const r=book.getBoundingClientRect()
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)book.close()
  }}
  function exit(){
    resetInput()
    site=null;desk.hidden=true
    $('play').classList.remove('visiting')
    draw()
  }
  $('fairBack').onclick=exit
  function options(labels,choose){
    panel.replaceChildren()
    for(const [i,label] of labels.entries()){
      const b=document.createElement('button')
      b.textContent=label
      b.onclick=()=>choose(i)
      panel.append(b)
    }
  }
  function win(msg,record=true){
    if(done)return
    done=true
    const was=marks[site.key]
    marks[site.key]=record
    try{localStorage.setItem(key,JSON.stringify(marks))}catch{}
    count()
    const tag='「'+rubbings[site.key]+'」'
    title.textContent=(was?'重游 ':total()===10?'十枚集齐！':completed()===5?'本校区集齐！':'收下印章 ')+tag
    tip.textContent=msg
    bar.hidden=true
    desk.classList.add('stamped')
    sound.cue('point',.32)
    const next=M.commons.find(q=>!marks[q.key])
    options([site.key==='bike'?'骑车出发':'回到路上',next?'去下一站':'翻集章册'],i=>{
      const bike=site.key==='bike'
      if(i&&next){begin(next,true);return}
      exit()
      if(i)showBook()
      else if(bike)rideBike()
    })
    // Don't turn a final tap on a moving challenge into an accidental warp.
    for(const button of panel.children)button.disabled=true
    progress=0
  }
  function sequence(question,labels,order,success,notes){
    title.textContent=question
    const clue=()=>order.map((n,i)=>i<score?'✓':labels[n]).join('  →  ')
    tip.textContent=clue()
    options(labels,i=>{
      if(notes)sound.strum(notes[i])
      else sound.cue('pass',.23,1.2+i*.13)
      if(order[score]!==i){
        score=0;tip.textContent='再来一遍   '+clue();return
      }
      if(++score===order.length)win(success)
      else tip.textContent=clue()
    })
  }
  function begin(q,fromBook){
    if(fromBook)visit([...q.meet,q.x,q.z])
    resetInput();P.speed=0
    site=q;t=zoom=goal=score=progress=0;done=false
    $('play').classList.add('visiting')
    desk.classList.remove('stamped','snapshot')
    desk.hidden=false
    $('fairPlace').textContent=M.school+'  ·  '+q.place
    $('fairName').textContent=q.name
    bar.hidden=true;bar.classList.remove('aim')
    const k=q.key
    if(k==='paint'){
      sequence('照着画布，从上往下调三种颜色',['山绿','湖蓝','日光金'],[2,0,1],'湖水留在画布上，风跟着你走。')
    }else if(k==='guitar'){
      sequence('给草地音乐会伴奏',['C','G','Am','F'],[0,1,2,3,0],'最后一声和弦响完，草地上有人喊再来一首。',[[262,330,392],[196,247,294],[220,262,330],[175,220,262]])
    }else if(k==='bells'){
      sequence('按谱敲响钟楼下的音管',['1','2','3','5','6'],[2,1,0,3,4],'最后一响飘过灵溪。下课啦！',[[523],[587],[659],[784],[880]])
    }else if(k==='coffee'){
      const cold=Math.random()<.5
      sequence(cold?'调一杯冰拿铁':'调一杯冰美式',['冰块','牛奶','清水','浓缩'],[0,cold?1:2,3],cold?'牛奶和浓缩分了层，杯壁挂着小水珠。':'一杯冰美式，留给赶早八的自己。')
    }else if(k==='post'){
      const mail=['给未来的我','给室友','给毕业那天']
      const words=['明年这个时候，你最想念哪一节课？','谢谢你每次帮我占靠窗的位子。','再去一次我们第一次见面的地方吧。']
      const previous=marks.post
      title.textContent=typeof previous==='number'?mail[previous-1]+' · 上次留下的信':'留下一封只在这台设备上的信'
      tip.textContent=typeof previous==='number'?words[previous-1]:'选个收件人，下一次路过可以重读。'
      options(mail,i=>win('已存进本地邮筒。'+words[i],i+1))
    }else if(k==='bird'){
      title.textContent='栏杆上停着谁？';tip.textContent='借用望远镜，看看它的羽毛和长嘴。'
      options(['举起望远镜'],()=>{
        goal=1;tip.textContent='它有细长的腿，站得笔直。'
        options(['灰鸽','白鹭','小麻雀'],i=>{
          if(i===1)win('找到了。把脚步放轻一点，别惊动它。')
          else tip.textContent='再仔细瞧瞧。白色羽毛、细腿，还有尖尖的喙。'
        })
      })
    }else if(k==='elephant'||k==='swing'){
      title.textContent=k==='elephant'?'给小象拍张毕业照':'把秋千荡高一点'
      tip.textContent=k==='elephant'?'指针进入绿色区时，按下快门。':'在绿色区用力两次。'
      bar.hidden=false;bar.classList.add('aim')
      options([k==='elephant'?'按快门':'用力摆'],()=>{
        if(Math.abs(progress-.5)>.174){tip.textContent='差一点。等指针回到绿色区。';return}
        if(k==='elephant'){
          desk.classList.add('snapshot');win('咔嚓！连学士帽上的穗子也拍清楚了。')
        }else{
          amp=.22+.1*score
          if(++score===2)win('花穗从发梢掠过，风把你推向春天。')
          else tip.textContent='好！再来一次。'
        }
      })
    }else{
      const bike=k==='bike'
      title.textContent=bike?'给自行车打气':'借一阵风，把三架风车都吹起来'
      tip.textContent=bike?'连续点按，让轮胎鼓起来。':'连续点按送风，留心叶片的转速。'
      bar.hidden=false
      options([bike?'打气':'送风'],()=>{
        progress=Math.min(1,progress+.172)
        if(!bike)wind=progress*5.75
        sound.cue('pass',.195,.78+progress*.51)
        if(progress>=1)win(bike?'车胎气足了，去田径场兜一圈吧。':'风车转得真快，广场上开出了彩色的花。')
      })
    }
    $('fairBack').focus({preventScroll:true})
    draw()
  }
  function animate(dt){
    clock+=dt
    amp*=Math.exp(-dt*.48);wind*=Math.exp(-dt*.421)
    angle+=dt*(.782+wind)
    if(swing)swing.rotation.x=(.048+amp)*Math.sin(clock*2.21)
    wheel.forEach((m,i)=>{m.rotation.z=angle*(.86+.187*i)+i})
  }
  function render(dt,night){
    t+=dt
    if(done){
      if(progress<.46&&(progress+=dt)>=.46)for(const b of panel.children)b.disabled=false
    }else if(!bar.hidden){
      if(bar.classList.contains('aim'))progress=.5-.5*Math.cos(t*2.71)
      else progress=Math.max(0,progress-dt*.118)
      bar.style.setProperty('--progress',100*progress+'%')
    }
    const q=site,aspect=innerWidth/innerHeight
    zoom+=(goal-zoom)*(1-Math.exp(-dt*4.5))
    const a=D*q.a,delta=.089*Math.sin(t*.469+.5),radius=Math.min(9.02,Math.max(4.721,3.645/aspect))
    const cx=q.x-radius*Math.sin(a+delta),cz=q.z+radius*Math.cos(a+delta)
    const c=V.eye
    c.position.set(cx,2.106+q.h,cz)
    const portrait=clamp((.88-aspect)*2.4,0,1)
    c.fov=(52+14*portrait)*(1-zoom)+(14.7+3.2*portrait)*zoom
    c.lookAt(q.x+(1.232*Math.cos(a)+1.17*Math.sin(a))*zoom,
             q.h+.89+zoom*.96,q.z+(1.232*Math.sin(a)-1.17*Math.cos(a))*zoom)
    c.updateMatrixWorld()
    V.viewGround(clock,night)
  }
  function nearby(badge){
    for(const q of M.commons){
      const d=Math.hypot(q.x-P.x,q.z-P.z)
      if(d>30)continue
      badge('fair'+q.key,q.x,q.z,q.h+3.69,(marks[q.key]?'✓ ':'集章 · ')+q.name,'exhibit')
      // Looking at the booth gives it priority over nearby random encounters.
      const facing=(q.x-P.x)*Math.sin(P.a)-(q.z-P.z)*Math.cos(P.a)>.88*d
      if(d<6.65)return [q.name,()=>begin(q,false),facing]
    }
  }
  function mini(c){
    for(const q of M.commons){
      c.fillStyle=marks[q.key]?'#1b785c':'#f48029';c.lineWidth=2;c.strokeStyle='white'
      c.beginPath();c.moveTo(q.x*2,q.z*2-11);c.lineTo(q.x*2+9,q.z*2)
      c.lineTo(q.x*2,q.z*2+11);c.lineTo(q.x*2-9,q.z*2);c.closePath();c.fill();c.stroke()
    }
  }
  return {get active(){return !!site},begin,nearby,render,animate,exit,mini,completed,total}
}
// Curve coordinates are in the same metre grid as the two walkable campuses.
function paperCourse(){
  const points=AN?[
    [779,37,814],[775,52,675],[776,68,563],[702,71,505],[613,61,560],
    [645,54,669],[839,52,668],[1058,44,612],[1286,58,697],[1422,52,810],[1371,47,880]
  ]:[
    [984,35,1114],[918,47,1018],[884,65,933],[776,67,868],[656,53,814],
    [700,58,681],[907,62,612],[1134,53,507],[1325,51,407],[1452,53,453],[1414,44,528]
  ]
  const curve=new T.CatmullRomCurve3(points.map(q=>new T.Vector3(...q)))
  curve.arcLengthDivisions=620
  return curve
}
function paperWing(){
  const model=new T.Group(),v=[],colors=[]
  function facet(a,b,c,hex){
    v.push(...a,...b,...c)
    const rgb=new T.Color(hex).toArray()
    colors.push(...rgb,...rgb,...rgb)
  }
  // Exposed folded keel, rising wingtips, printed bands and a vermilion nose.
  const nose=[0,.03,-3.38],spine=[0,-.78,1.83]
  const between=(a,b,k)=>a.map((x,i)=>x+(b[i]-x)*k)
  for(const s of [-1,1]){
    const root=[s*.23,.015,1.85],tip=[s*3.01,.413,2.704],up=[s*3.039,.883,2.77]
    const edge=between(nose,tip,.72)
    facet(nose,root,tip,s===1?0xfffcdf:0xfffffb)
    facet(nose,spine,root,s===1?0x929a9f:0xf2bb70)
    facet(tip,edge,up,0xe84829)
    const A=between(nose,root,.808),B=between(nose,tip,.73)
    const C=between(nose,root,.91),E=between(nose,tip,.855)
    for(const p of [A,B,C,E])p[1]+=.009
    facet(A,B,C,0x13958a);facet(B,C,E,0x13958a)
    const point=between(nose,tip,.209),crease=between(nose,root,.314)
    point[1]+=.013;crease[1]+=.013
    facet([0,.051,-3.39],point,crease,0xf45e2d)
    const fold=between(root,tip,.046)
    fold[1]+=.011
    facet(nose,fold,root,0xdda85c)
  }
  const geom=new T.BufferGeometry()
  geom.setAttribute('position',new T.Float32BufferAttribute(v,3))
  geom.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  model.add(new T.Mesh(geom,new T.MeshBasicMaterial({side:T.DoubleSide,vertexColors:true})))
  return model
}
function paperContest(hide,resetInput){
  const course=paperCourse(),world=new T.Group(),up=new T.Vector3(0,1,0),matrix=new T.Matrix4()
  const camera=new T.PerspectiveCamera(61,1,.138,6800),plane=paperWing()
  world.add(plane);world.visible=false;V.scene.add(world)
  const hud=$('paperGame'),dash=$('paperDash'),card=$('paperCard'),pause=$('paperPause')
  const tally=$('paperTally'),hint=$('paperHint'),praise=$('paperPraise')
  const lanes=[...$('paperLanes').children],laneNames=['左','中','右']
  const keyName='ynufe.paper.'+(AN?'an':'lq'),best=[0,0]
  const route=AN?'灵溪湖畔线':'龙泉路跨院线'
  const gates=[],wakes=[]
  const options=AN?[[0,1,0,-1,1,0,1,-1,0,1],[-1,1,0,-1,1,0,1,-1,0,-1,1,0]]:[[0,-1,1,0,-1,0,1,0,-1,1],[1,0,-1,1,0,-1,1,0,1,-1,0,1]]
  let phase='off',mode=0,elapsed=0,clock=0,speed=0,locked=0,lane=0,offset=0,roll=0,hits=0,chain=0,streak=0,index=0,ttl=0,swipe
  const centre=new T.Vector3(),direction=new T.Vector3(),lateral=new T.Vector3(),flat=new T.Vector3(),look=new T.Vector3()
  function sample(u){
    course.getPointAt(u,centre)
    course.getTangentAt(u,direction)
    lateral.crossVectors(direction,up).normalize()
    flat.copy(direction);flat.y=0;flat.normalize()
  }
  function build(){
    const basic=(color)=>new T.MeshBasicMaterial({color})
    const edge=basic(0x96421c),aqua=basic(0x008b79),gold=basic(0xffb51c),cream=basic(0xfffbc9)
    const hoop=new T.TorusGeometry(7.1,.64,10,60)
    const rim=new T.TorusGeometry(7.1,.446,7,64)
    const flash=new T.TorusGeometry(7.1,.482,7,8,Math.PI/7)
    const jewels=new T.OctahedronGeometry(.918)
    for(let i=0;i<12;i++){
      const root=new T.Group(),spinner=new T.Group()
      const front=new T.Mesh(rim,gold)
      front.position.z=.442
      root.add(new T.Mesh(hoop,edge),front,spinner)
      for(let j=0;j<4;j++){
        const a=j*Math.PI/2
        const mark=new T.Mesh(flash,cream)
        mark.position.z=.497;mark.rotation.z=a-.226
        const star=new T.Mesh(jewels,aqua)
        star.position.set(8.18*Math.cos(a),8.18*Math.sin(a),.15)
        star.rotation.z=a
        spinner.add(mark,star)
      }
      world.add(root);gates.push({root,spinner})
    }
    for(const s of [-1,1]){
      const points=new Float32Array(28*3),g=new T.BufferGeometry()
      g.setAttribute('position',new T.BufferAttribute(points,3))
      const l=new T.Line(g,new T.LineBasicMaterial({color:0xfffcdd,transparent:true,opacity:.61,depthWrite:false}))
      l.frustumCulled=false
      world.add(l)
      wakes.push({s,l,points,v:new T.Vector3()})
    }
  }
  function records(){
    for(let i=0;i<2;i++)try{best[i]=Number(localStorage.getItem(keyName+i))||0}catch{}
    $('paperBest').textContent=best[0]||best[1]?'巡游 '+best[0]+' · 竞速 '+best[1]:'穿环赛 · '+route
  }
  records()
  function showCard(label,heading,desc,start,other){
    dash.hidden=pause.hidden=true;card.hidden=false
    $('paperClub').textContent=label
    $('paperTitle').textContent=heading
    $('paperTip').textContent=desc
    $('paperStart').textContent=start;$('paperFast').textContent=other
    $('paperStart').focus({preventScroll:true})
    draw()
  }
  function line(n){
    lane=clamp(n,-1,1)
    for(const [i,b] of lanes.entries())b.setAttribute('aria-pressed',String(lane===i-1))
  }
  function reset(m){
    mode=m
    elapsed=index=hits=chain=streak=offset=roll=ttl=locked=0
    speed=1/(m?24:34)
    line(0);praise.textContent=''
    for(const [i,g] of gates.entries()){
      g.root.visible=false;g.root.scale.setScalar(1);g.finished=false
      if(i>=options[m].length)continue
      g.u=(i+1)/(options[m].length+.756)
      g.lane=options[m][i]
      sample(g.u)
      g.root.position.copy(centre).addScaledVector(lateral,g.lane*11)
      g.root.quaternion.setFromRotationMatrix(matrix.lookAt(centre,look.copy(centre).add(direction),up))
    }
    $('paperCourse').textContent=M.school
    tally.textContent=route
    $('paperProgress').firstElementChild.style.width='0%'
  }
  function enter(){
    hide();resetInput()
    if(!gates.length)build()
    hud.hidden=false
    $('play').classList.add('paperFlight')
    V.setPlay(false);V.setAir(true)
    sound.duck(false)
    world.visible=true;clock=0;phase='ready'
    reset(0)
    showCard('纸飞机社  /  '+route,'从校门飞过云财',touchScreen?'点左、中、右，或横滑换线，穿过金色圆环。':'用 A / D 或左右键换线，也可以点选航线。空格暂停。','巡游 · 10 环','竞速 · 12 环')
  }
  function start(m){
    reset(m)
    phase='go';card.hidden=true;pause.hidden=dash.hidden=false
    pause.focus({preventScroll:true});updateScore()
    draw()
  }
  function suspend(){
    if(phase!=='go')return
    phase='pause';swipe=null;sound.duck(true)
    showCard('纸飞机社  /  已暂停','停在云上','已经穿过 '+hits+' 个圆环。','继续飞','重新出发')
  }
  function finish(){
    const record=hits>best[mode]
    phase='end';locked=.48
    if(record){
      best[mode]=hits
      try{localStorage.setItem(keyName+mode,hits)}catch{}
      $('paperBest').textContent='巡游 '+best[0]+' · 竞速 '+best[1]
    }
    showCard(route+'  /  '+(mode?'竞速':'巡游'),hits===options[mode].length?'完美穿环！':record?'飞出新纪录！':'顺利抵达',hits+' / '+options[mode].length+' 环   ·   最长连中 '+streak+'   ·   个人最佳 '+best[mode],'再飞一次','回到校园')
    sound.cue('point',.45,1.156)
  }
  function exit(){
    phase='off';world.visible=false;hud.hidden=true;swipe=null
    $('play').classList.remove('paperFlight')
    V.setAir(false);V.setPlay(true)
    sound.duck(false);resetInput();draw()
  }
  function choose(fast){
    if(locked>0)return
    if(phase==='ready')start(fast?1:0)
    else if(phase==='pause'){
      sound.duck(false)
      if(fast)start(mode)
      else{phase='go';card.hidden=true;pause.hidden=dash.hidden=false;pause.focus({preventScroll:true});draw()}
    }else if(phase==='end'){if(fast)exit();else start(mode)}
  }
  function updateScore(){
    tally.textContent=hits+' / '+options[mode].length+' 环'
    const next=options[mode][index]
    hint.textContent=next===undefined?'终点就在前方':mode?'竞速 · 看准圆环换线':'下一环   ·   '+laneNames[next+1]+'线'
    for(const b of lanes)b.classList.toggle('target',!mode&&+b.dataset.side===next)
  }
  function cross(g){
    const dx=Math.abs(offset-11*g.lane)
    g.finished=true;g.passed=dx<=6.47
    if(g.passed){
      hits++;chain++;streak=Math.max(streak,chain)
      praise.textContent=chain>=2?chain+' 连中':dx<1.35?'正中圆心！':'穿环成功'
      sound.cue('point',.36,1+Math.min(chain*.051,.45))
    }else{chain=0;praise.textContent='擦肩而过'}
    ttl=.83;praise.classList.toggle('missed',!g.passed)
    index++;updateScore()
  }
  function tick(dt,night){
    if(phase==='pause')dt=0
    clock+=dt;locked-=dt
    if(phase==='go'){
      elapsed=Math.min(elapsed+dt,1/speed)
      const diff=(index===options[mode].length?0:lane*11)-offset
      offset+=diff*(1-Math.exp(-dt*5.8))
      roll+=(clamp(-diff*.074,-.68,.68)-roll)*(1-Math.exp(-dt*9.4))
      $('paperProgress').firstElementChild.style.width=(elapsed*speed*100)+'%'
    }
    const u=Math.min(1,elapsed*speed)
    for(let i=0;i<options[mode].length;i++){
      const g=gates[i],d=g.u-u
      if(!g.finished&&d<=0)cross(g)
      g.root.visible=d>-.015&&d<.223
      if(!g.root.visible)continue
      g.spinner.rotation.z=.48*clock
      if(g.finished&&g.passed)g.root.scale.setScalar(1+Math.min(1,-d*117))
    }
    if(phase==='go'&&u>=.99999)finish()
    ttl-=dt
    praise.style.opacity=clamp(ttl*4,0,1)
    sample(u)
    const aspect=innerWidth/innerHeight,portrait=aspect<.9
    const lean=course.getTangentAt(Math.min(u+.014,1)).dot(lateral)
    plane.scale.setScalar(portrait?clamp(aspect*1.41,.49,.85):1)
    plane.position.copy(centre).addScaledVector(lateral,offset)
    plane.position.y+=.306*Math.sin(3.14*clock)
    plane.quaternion.setFromRotationMatrix(matrix.lookAt(centre,look.copy(centre).add(direction),up))
    plane.rotateZ(roll-lean*.86+.052*Math.sin(clock*1.87))
    plane.rotateX(.059+.035*Math.cos(clock*3.14))
    plane.updateMatrixWorld()
    // Two wing-tip wakes follow the actual bank and lateral motion.
    for(const {l,s,v,points} of wakes){
      l.visible=phase==='go'
      if(!l.visible)continue
      v.set(s*2.98,.501,2.696).applyMatrix4(plane.matrixWorld)
      if(elapsed<=dt)for(let j=0;j<points.length;j+=3)v.toArray(points,j)
      points.copyWithin(3,0,points.length-3)
      v.toArray(points);l.geometry.attributes.position.needsUpdate=true
    }
    camera.aspect=aspect;camera.fov=portrait?66:51
    // Looking into the next bend keeps the hoop in frame on a narrow phone.
    if(u<.999){
      course.getPointAt(Math.min(1,u+.047),flat).sub(centre)
      flat.y=0;flat.normalize()
    }
    camera.position.copy(centre).addScaledVector(flat,portrait?-16.8:-19.1).addScaledVector(lateral,offset*.97)
    camera.position.y+=portrait?9.15:10.69
    look.copy(centre).addScaledVector(flat,26).addScaledVector(lateral,offset*.76)
    look.y-=3.22;look.y+=clamp(direction.y*14,-1.48,2.15)
    camera.lookAt(look)
    camera.rotateZ(.116*roll-lean*.135)
    camera.updateProjectionMatrix()
    V.flyover(camera,night,clock)
    if(phase!=='pause')draw()
  }
  function key(e){
    if(e.code==='Escape'){exit();return}
    if(e.repeat)return
    if(e.code==='Space'||e.code==='Enter'){
      e.preventDefault()
      if(phase==='go')suspend();else choose(false)
      return
    }
    if(phase!=='go')return
    if(['KeyA','ArrowLeft'].includes(e.code))line(lane-1)
    if(['KeyD','ArrowRight'].includes(e.code))line(lane+1)
  }
  $('paperTrip').onclick=enter;$('paperExit').onclick=exit
  $('paperStart').onclick=()=>choose(false);$('paperFast').onclick=()=>choose(true)
  pause.onclick=suspend
  for(const b of lanes)b.onclick=()=>line(+b.dataset.side)
  hud.onpointerdown=e=>{
    if(phase!=='go'||e.target.closest('button'))return
    swipe={id:e.pointerId,x:e.clientX}
    hud.setPointerCapture(e.pointerId)
  }
  hud.onpointermove=e=>{
    if(swipe?.id!==e.pointerId||phase!=='go')return
    const move=e.clientX-swipe.x
    if(Math.abs(move)>31){line(lane+Math.sign(move));swipe.x=e.clientX}
  }
  hud.onpointerup=hud.onpointercancel=()=>{swipe=null}
  document.addEventListener('visibilitychange',()=>{if(document.hidden)suspend()})
  return {get active(){return phase!=='off'},key,tick,exit}
}
// Only common areas are accessible. No bedroom layout or personal information
// is inferred from the buildings. Each entrance retains its own activity stamp.
function residenceRooms(points,start,an){
  const uses=[['laundry','共享洗衣房'],['parcel','自助取件区'],['glasshouse','花草工坊'],['lounge','共享客厅'],['bakery','鲜花饼工坊']]
  const paint=[['216870','e1a344'],['974834','e3b754'],['31517e','c98b56'],['47704e','d39a82'],['714564','cf9959'],['2a7564','c66349'],['545d78','e99641']]
  return points.filter(p=>p.kind==='住宿').map((p,i)=>{
    const [type,title]=uses[(i+(an?2:0))%uses.length]
    const [color,accent]=paint[(i+(an?4:0))%paint.length]
    return {name:p.name,type,title,color,accent,an,id:start+i,home:true,unit:i}
  })
}

function communalRoom(model,site,{box,dot,disk,panel,block,chair,person,clock,plant,table,notebook,mug,lightRing,rand}){
  const {X,Z,zones}=model,{name,type,title,color,accent,unit}=site
  const pi=Math.PI,wood=site.an?'d4aa78':'bc824d',dark='263b42',white='fff6dd',steel='a3b3ba'
  const side=unit%2?-1:1,back=-Z+.21
  const linen=[accent,color,'f2d597','cc795b','7197c2','efe7da']
  const code=(unit%9+1)*100+13
  function sofa(x,z,w,c){
    block(x,z,w+.05,1.116)
    box(x,.249,z,w,.418,1.007,c,'linen')
    box(x,.714,z-.42,w,.725,.212,c,'linen',0,-.13)
    for(const s of [-1,1]){
      box(x+s*(w/2-.103),.542,z,.181,.61,.971,c,'linen')
      box(x+s*(w*.5-.518),.763,z-.076,.502,.516,.178,s>0?accent:white,'linen',0,-.23,s*.26)
    }
  }
  function parcel(x,y,z,w){
    box(x,y+w*.336,z,w,w*.672,w*.746,'c68b58')
    box(x,y+w*.338,z,w*.14,w*.68,w*.75,'eac591')
    box(x+.142*w,y+.443*w,z+.379*w,w*.377,.151*w,.012,white)
  }
  function bloom(x,y,z,c,s=1){
    plant(x,z,.56*s,y)
    for(let j=0;j<6;j++){
      const a=j*2.399
      dot(x+Math.sin(a)*.128*s,y+s*(.75+rand()*.143),z+Math.cos(a)*.128*s,.159*s,.152*s,.151*s,c)
    }
  }
  function cake(x,z,y){
    disk(x,y+.043,z,.234,.084,'d99245')
    disk(x,y+.085,z,.211,.017,'f1c680')
    for(let j=0;j<5;j++){
      const a=j*2*pi/5
      dot(x+.044*Math.sin(a),y+.098,z+.044*Math.cos(a),.037,.016,.079,'c85c4c',a)
    }
  }
  // Wood baffles and an inset sign occupy the full far wall.
  box(0,1.825,back,2*X-.28,3.65,.149,color)
  for(let i=-18;i<=18;i++){
    const x=i*X/19
    if(Math.abs(x)<3.94)continue
    box(x,1.612,back+.106,.135,3.225,.166,wood,'wood')
  }
  panel(0,3.132,back+.103,7.48,.658,name+'    /    '+title,color)
  box(0,2.728,back+.157,7.343,.064,.139,accent,'glow')
  clock(side*(X-1.084),3.449,back+.27)
  block(0,back+.676,2*X,1.387)
  for(const s of [-1,1]){
    plant((X-.914)*s,Z-2.06,1.11)
    plant((X-.971)*s,back+2.282,1.34)
  }
  let target=back+2.337
  if(type==='laundry'){
    for(let i=-3;i<=3;i++)for(let row=0;row<2;row++){
      const x=i*1.157,y=.669+row*1.267,z=back+.706
      box(x,y,z,1.114,1.235,.98,'e8e7de','metal')
      box(x,y+.435,z+.498,1.016,.233,.05,color,'metal')
      box(x-.191,y+.435,z+.532,.29,.087,.029,accent,'glow')
      for(const [j,c] of ['637783','2c3c48','6b929b'].entries())disk(x,y-.119,z+.526+.041*j,.817-.104*j,.069,c,'metal',pi/2)
      for(let n=0;n<4;n++){
        dot(x+.153*Math.cos(n),y-.217+Math.sin(n)*.1,z+.638,.242,.159,.033,linen[(i+row+n+7)%6],0,0,n)
      }
      disk(x+.353,y+.442,z+.549,.118,.054,steel,'metal',pi/2)
    }
    for(const s of [-1,1]){
      const x=3.471*s
      table(x,-.326,3.103,1.386)
      block(x,-.326,3.103,1.386)
      for(let k=-1;k<=1;k++)for(let j=0;j<3;j++)box(x+.728*k,.831+j*.14,-.219,.622,.122,.751,linen[(j+k+5)%6],'linen',rand()*.25)
      for(let j=0;j<5;j++)mug(x+.374*j-.675,.764,-.859,linen[j])
      person(x+s*.704,.879,s*.243)
    }
  }else if(type==='parcel'){
    for(let j=0;j<4;j++)for(let i=-6;i<=6;i++){
      const x=.75*i,y=.392+j*.62
      box(x,y,back+.58,.718,.595,.798,Math.abs(i)===1||!i?accent:(j+i)%3?white:'b5d4cf','metal')
      box(x+.217,y+.026,back+.995,.091,.138,.026,dark)
      box(x+.217,y+.055,back+1.012,.066,.029,.025,'a5ffdd','glow')
      if(!i)panel(x,y,back+1,.325,.156,String(code+1-j),dark)
    }
    for(const s of [-1,1]){
      const x=s*3.989
      for(let j=0;j<3;j++){
        box(x,.072+j*.76,-1.217,2.494,.067,2.059,wood,'wood')
        for(let i=-1;i<=1;i++)for(let k=0;k<2;k++)parcel(x+.753*i,.11+j*.76,-1.608+.783*k,.51+rand()*.18)
      }
      for(const u of [-1,1])for(const v of [-1,1])box(x+u*1.201,1.094,-1.217+v*.996,.067,2.176,.067,dark,'metal')
      block(x,-1.217,2.58,2.134)
      person(x-s*.944,1.046,.12*s)
    }
    panel(0,2.318,back+1.019,2.176,.41,'凭码取件',color)
  }else if(type==='glasshouse'){
    for(let j=0;j<3;j++){
      const y=.23+j*.786
      box(0,y,back+.756,9.579,.093,.953,wood,'wood')
      for(let i=-7;i<=7;i++)bloom(i*.621,y+.051,back+.797,linen[(i+j+8)%6],.734)
    }
    for(const s of [-1,1]){
      for(const t of [-1,1]){
        const x=s*4.167,z=t*1.181-.452
        box(x,.352,z,2.516,.7,2.073,wood,'wood')
        box(x,.709,z,2.312,.037,1.852,'604344')
        block(x,z,2.516,2.073)
        for(let i=0;i<8;i++)bloom(x+i%4*.529-.833,.747,z+Math.floor(i/4)*.79-.411,['f9d042','b38bd9','ff8f94'][i%3],1+rand()*.64)
      }
      person(s*2.257,.916,-s*pi/2)
    }
    table(0,-2.754,2.481,1.067);block(0,-2.754,2.481,1.067)
    for(const k of [-1,0,1])bloom(.688*k,.76,-2.712,['ee794c','ee9ab6','9276bd'][k+1],1.231)
    target=-1.504
  }else if(type==='bakery'){
    for(let i=-3;i<=3;i++){
      const x=1.277*i
      box(x,1.221,back+.629,1.266,2.336,1.096,'799190','metal')
      for(const y of [.632,1.804]){
        box(x,y,back+1.192,1.106,.848,.065,'394a52')
        box(x,y-.063,back+1.232,.951,.492,.071,'e69745','glow')
        box(x,y+.327,back+1.296,.921,.053,.069,steel,'metal')
        for(let k=-1;k<=1;k++)cake(x+.282*k,back+1.307,y-.154)
      }
    }
    for(const s of [-1,1]){
      const x=s*3.65
      box(x,.494,-.348,2.693,.976,2.54,wood,'wood')
      box(x,1.021,-.348,2.847,.108,2.621,white,'tile')
      block(x,-.348,2.87,2.716)
      box(x,1.111,-.324,1.629,.062,1.671,dark,'metal')
      for(let i=0;i<12;i++)cake(x+i%4*.341-.496,-.809+Math.floor(i/4)*.448,1.151)
      for(let j=0;j<3;j++)mug(x+s*1.081,1.082,j*.383-.742,linen[j+1])
      person(x,.988,0,'vendor')
    }
    table(0,-3.27,3.326,1.074);block(0,-3.27,3.326,1.074)
    for(let k=0;k<5;k++)cake(.419*k-.861,-3.114,.77)
    target=-2.068
  }else{
    box(0,1.438,back+.264,5.863,2.26,.151,dark)
    for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)box(i*.677,1.445+j*.681,back+.364,.607,.618,.074,(i+j+unit)%2?accent:'caebe8','glow')
    lightRing(0,3.629,-.058,1.786,28)
    for(const s of [-1,1]){
      sofa(s*3.389,-3.54,3.355,s===1?color:'398888')
      person(s*3.348,-3.43,pi,'',0,true)
      table(3.324*s,-1.933,2.024,.989,0,.475)
      block(3.324*s,-1.933,2.024,.989)
      mug(3.324*s,.483,-2.037,accent);notebook(3.663*s,.483,-1.937)
    }
    disk(0,.017,-.531,3.72,.025,color,'linen')
    table(0,-.427,1.814,1.815);block(0,-.427,1.814,1.815)
    for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)box(i*.418,.799,-.441+j*.418,.38,.078,.38,(i+j+unit)%2?accent:'ecedcf')
    target=1.195
  }
  // The side table and waiting corner change sides in neighbouring buildings.
  const x=side*(X-2.39)
  sofa(x,3.472,3.201,color)
  person(x,3.514,pi,'',0,true)
  table(-x,3.882,2.682,1.239)
  block(-x,3.882,2.682,1.239)
  for(const k of [-1,1]){
    chair(-x+.746*k,4.752,1,0,color)
    block(-x+.746*k,4.752,.53,.581)
    notebook(-x+.704*k,.764,4.014)
  }
  mug(-x,.77,3.76,accent)
  zones.push({kind:'event',x:0,z:target,r:2.286})
}

function residenceActivity(site,show,finish,sheet){
  const {name,type,title,unit}=site,tag=name+'  /  '+title
  const random=n=>Math.floor(Math.random()*n)
  if(type==='lounge'){
    // A press flips one square and its orthogonal neighbours. Each starting
    // layout is a short reversible sequence of valid moves from all lit.
    const cells=Array(9).fill(true)
    let turns=0
    const start=(unit+random(9))%9,next=(start+2+unit%5)%9
    function flip(i){
      for(let j=0;j<9;j++)if(Math.abs(i%3-j%3)+Math.abs(Math.floor(i/3)-Math.floor(j/3))<=1)cells[j]=!cells[j]
    }
    function reset(){cells.fill(true);flip(start);flip(next);turns=0}
    function update(){
      if(cells.every(Boolean)){finish('灯全亮了！用了 '+turns+' 步');return}
      show(tag,'点亮九宫格','每次点亮或熄灭这一格和上下左右四格。已走 '+turns+' 步。',cells.map((lit,i)=>[lit?'亮':'暗',()=>{
        turns++;flip(i);sound.cue('pass',.23,1.1+i*.068);update()
      }]).concat([['重新开始',()=>{reset();update()}],['看提示',()=>{
        reset();update()
        $('roomWords').textContent='从左到右、从上到下数。先点第 '+(start+1)+' 格，再点第 '+(next+1)+' 格。'
      }]]))
      cells.forEach((lit,i)=>{
        const b=$('roomOptions').children[i]
        b.setAttribute('aria-pressed',String(lit));b.setAttribute('aria-label','第 '+(i+1)+' 格，'+b.textContent)
      })
    }
    sheet.classList.add('lampGame');reset();update();return
  }
  if(type==='parcel'){
    const a=(unit%9+1)*100+13,b=random(3),code=a+1-b
    const pickup=()=>show(tag,'刚才的取件码是？','找出属于你的那一格。',[a-1,a+1,a].map(n=>[String(n),()=>{
      if(n===code)finish('自提柜打开了 · 收到室友寄来的手绘地图')
      else show(tag,'柜门没有打开','再回去看一眼短信吧。',[['重看取件码',read]])
    }]))
    function read(){show(tag,'有一个新包裹','游戏取件码为 '+code+'，请凭这个号码取件。',[['去开柜',pickup]])}
    read();return
  }
  if(type==='bakery'){
    const steps=['揉面','放玫瑰馅','收口压模','烘烤']
    function bake(n){
      const options=[2,0,3,1].filter(i=>i>=n)
      show(tag,'做一盘鲜花饼',n?steps.slice(0,n).join(' → ')+'。下一步呢？':'从和面开始，别急着开烤箱。',options.map(i=>[steps[i],()=>{
        if(i!==n){$('roomWords').textContent='别忘了先'+steps[n]+'。';return}
        if(n===3)finish('出炉啦 · 留一块给同桌')
        else{sound.cue('pass',.23,1+.08*n);bake(n+1)}
      }]))
    }
    bake(0);return
  }
  const laundry=type==='laundry'
  const tasks=laundry?[
    ['白衬衫','白衣篮'],['深蓝色牛仔裤','深色篮'],['白色纯棉袜','白衣篮'],['黑色运动衫','深色篮'],['洗标写着手洗的围巾','手洗篮']
  ]:[
    ['小木牌画着一滴水','一勺水'],['小木牌画着两滴水','两勺水'],['花盆上写着今天已浇水','先不浇'],['花盆写着还差一勺','一勺水']
  ]
  const labels=laundry?['白衣篮','深色篮','手洗篮']:['一勺水','两勺水','先不浇']
  const first=random(tasks.length)
  function solve(i){
    const [subject,answer]=tasks[(first+i)%tasks.length]
    show(tag+'  ·  '+(i+1)+' / 3',subject,laundry?'选一个合适的衣篮。':'按这盆花的记录卡补水。',labels.map(option=>[option,()=>{
      if(option!==answer){$('roomWords').textContent=laundry?'再看看颜色和洗标。':'再确认一次今天的浇水记录。';return}
      if(i===2)finish(laundry?'衣服分好了 · 口袋里还有一张饭卡':'三盆花都照料好了')
      else{sound.cue('pass',.22,1+i*.125);solve(i+1)}
    }]))
  }
  solve(0)
}
// The two student studios keep the existing room ids and share the player's drawing.
function lampStudio(an,id){
  return {id,an,type:'lantern',name:an?'明远楼':'思成楼',title:an?'星图设计室':'花灯社',
    color:an?'20486e':'8b303b',accent:an?'63d9db':'efa638',topic:['画灯','手绘花灯','游园会']}
}
function studioModel(model,site,{box,disk,panel,person,block,plant,chair,table,notebook,mug,lightRing,rand}){
  const {an,color,title}=site,{X,Z,H,zones}=model
  const trim='dfad61',frame=an?'27435a':'733527',paper='ffe6b2'
  const tints=an?['56ceef','f6b54c','f87f9e','68f3cd']:['ff6236','ffc259','f8879a','f59c36']
  function lamp(x,y,z,r,index){
    const ink=tints[index%4]
    disk(x,(H+y+r)/2,z,.021,H-y-r,frame)
    for(let i=-4;i<=4;i++){
      const w=1.64*r*Math.sqrt(1-(i/5.4)**2)
      disk(x,y+i*r*.184,z,w,.194*r,ink,'glow')
      if(i%2===0)disk(x,y+(i+.48)*r*.184,z,w+.006,.018,trim,'metal')
    }
    for(const s of [-1,1])disk(x,y+s*r*.847,z,.94*r,.131*r,frame,'wood')
    disk(x,y-1.23*r,z,.067*r,.68*r,trim)
    disk(x,y-1.59*r,z,.193*r,.5*r,'c63833')
  }
  function wheel(x,y,z,r,turn,tint){
    for(let i=0;i<44;i++){
      const a=(i+.5)*Math.PI/22
      box(x+r*Math.cos(a),y+r*Math.sin(a)*Math.cos(turn),z+r*Math.sin(a)*Math.sin(turn),.145*r,.035,.048,tint,'glow',0,turn,a+Math.PI/2)
    }
  }
  box(0,2.53,-9.73,17.69,5,.14,an?'0e2344':'61283e','linen')
  for(const k of [-1,1]){
    const x=k*5.93
    box(x,2.544,-9.477,5.716,4.971,.298,frame,'wood')
    for(let i=0;i<15;i++)box(x+(i-7)*.38,2.58,-9.281,.091,4.829,.13,trim,'metal')
    for(const z of [-6.51,6.253])plant(k*7.622,z,1.48)
    for(let row=0;row<3;row++){
      const z=-3.57+row*3.275
      table(x*.823,z,3.414,1.43,0,.821,an?'ae9374':'bb7949')
      block(x*.823,z,3.465,1.511)
      for(let j=-1;j<=1;j++){
        const u=x*.823+j*.934
        chair(u,z+.978,1,0,frame);block(u,z+.978,.52,.53)
        if((j+row+k)%2===0)person(u,z+1.003,0,'',0,true)
        notebook(u,.826,z+.328)
        if(an){
          box(u,1.186,z-.274,.775,.478,.061,frame,'metal')
          box(u,1.186,z-.239,.731,.423,.016,'234e78','glow')
          box(u,1.011,z-.278,.097,.371,.074,'cbbd9a','metal')
          for(let q=0;q<5;q++)box(u-.267+q*.126,1.181+.094*Math.cos(q*1.7+j+row),z-.227,.052,.065,.014,tints[(q+row)%4],'glow')
        }else{
          mug(u-.26,.822,z-.394,trim)
          for(let q=0;q<3;q++)disk(u-.28+.024*q,1.157,z-.39,.02,.472+rand()*.12,frame,'',.039,.112*(q-1))
          for(let q=0;q<4;q++)disk(u+.042+.079*q,.864,z-.159,.081,.486,tints[q],'linen',Math.PI/2)
        }
      }
    }
  }
  if(an){
    // Three orbital rings in the studio, with a constellation on the back wall.
    const orbs=[[1.72,.31,'ecbc6b'],[1.285,-.61,'6fd8fa'],[.939,.087,'ff788e']]
    for(const [r,a,c] of orbs){
      wheel(0,2.714,-6.193,r,a,c)
      disk(r*.821,2.714+r*.571*Math.cos(a),-6.193+r*.571*Math.sin(a),.223,.178,c,'glow',Math.PI/2)
    }
    for(let i=0;i<95;i++){
      const x=(rand()-.5)*6.41,y=.72+rand()*3.977,r=.034+.083*rand()
      disk(x,y,-9.632,r,.021,tints[i%4],'glow',Math.PI/2)
    }
    for(const x of [-5,0,5])lightRing(x,4.443,2,1.84,30)
    lightRing(0,4.47,-4.39,2.41,38)
    disk(0,.161,-6.25,3.49,.326,'213853','metal')
    disk(0,.633,-6.25,.282,.857,trim,'metal')
    block(0,-6.25,3.47,3.451)
    for(let j=0;j<3;j++)for(let k=0;k<7;k++)lamp(-6.49+k*2.17,3.102+.381*Math.cos(j+k),-4.726+4.272*j,.259,j+k)
  }else{
    wheel(0,2.47,-9.457,2.143,0,'ffc867')
    for(let j=0;j<5;j++){
      const z=-6.27+j*2.904
      for(let i=-4;i<=4;i++){
        const y=3.527+.176*Math.sin(i*2+j*.69)
        lamp(i*1.729,y,z,.345+.076*((i+j+4)%3),4+i+j)
      }
    }
    for(const k of [-1,1]){
      box(k*2.386,1.406,-7.17,.133,2.807,.193,trim,'wood')
      for(let j=0;j<5;j++)box(k*2.386,1.035+.33*j,-7.119,1.087,.057,.248,trim,'metal')
      block(k*2.386,-7.17,1.111,.4)
    }
  }
  panel(0,2.44,an?-5.433:-9.254,an?2.014:3.832,an?.658:1.19,title,color,paper)
  for(const s of [-1,1])panel(s*5.86,2.525,-9.116,3.79,.84,s>0?'星灯夜游会':an?'灵溪星社':'新阳灯市',color,paper)
  table(0,-2.843,4.243,1.716,0,.931,frame)
  block(0,-2.843,4.28,1.767)
  box(0,.484,-2.051,4.099,.802,.127,color,'linen')
  panel(0,.54,-1.975,2.823,.44,an?'把星光画在纸上':'为自己做一盏灯',color,paper)
  person(-1.534,-4.027,Math.PI)
  for(const k of [-1,1]){
    notebook(k*1.364,.932,-2.353)
    for(let i=0;i<4;i++)disk(k*(.96+i*.265),.971,-3.014,.224,.085,tints[i])
    plant(k*2.645,-3.23,.747)
  }
  // Lit project table and event stop are shared by the WebGL and Blender exports.
  disk(0,.991,-2.647,1.06,.113,trim,'metal')
  disk(0,1.057,-2.647,.963,.026,paper,'glow')
  zones.push({kind:'event',x:0,z:-1.17,r:1.92})
}

const lampInks=['#472541','#ffde78','#ff6963','#61e4cd','#ffeeda','#cf9aff']
const lampSize=13
function lampPattern(n){
  const tiles=Array(169).fill('0')
  const lines=[
    ['022000220','211202112','211121112','211111112','021111120','002111200','000212000','000020000'],
    ['00000100000','00001310000','00013331000','00013331000','11133433111','01333333310','00133433100','00133333100','01331013310','01310001310','01000000010'],
    ['500000005','550000055','522555225','522222225','244222442','240222042','422414224','022222220','002222200'],
    ['00000000001','00000000141','00000014410','00001444410','00144414410','14444144100','01111444100','00031441000','00300141000','00000011000','00000001000']
  ][n]
  lines.forEach((line,j)=>[...line].forEach((t,i)=>{tiles[(j+Math.floor((13-lines.length)/2))*13+i+Math.floor((13-line.length)/2)]=t}))
  return tiles.join('')
}

// Four paper faces share a texture. The mesh also follows the hand of a walking player.
function paperLight(code){
  const obj=new T.Group(),art=document.createElement('canvas')
  art.width=art.height=384
  const ctx=art.getContext('2d')
  const skin=new T.CanvasTexture(art)
  skin.colorSpace=T.SRGBColorSpace
  skin.anisotropy=4
  function paint(dots){
    const g=ctx.createRadialGradient(192,195,8,192,192,241)
    g.addColorStop(0,'#bd5845');g.addColorStop(.68,'#822d36');g.addColorStop(1,'#44152b')
    ctx.fillStyle=g;ctx.fillRect(0,0,384,384)
    for(let i=0;i<384;i+=4){
      ctx.fillStyle=i%8?'#ffe69011':'#2104110d';ctx.fillRect(0,i,384,1)
    }
    ctx.strokeStyle='#ffcc67';ctx.lineWidth=3
    ctx.strokeRect(15,15,354,354)
    for(const x of [18,342])for(const y of [18,342])ctx.strokeRect(x,y,24,24)
    for(let i=0;i<dots.length;i++)if(+dots[i]){
      const col=lampInks[+dots[i]]
      ctx.fillStyle=col;ctx.shadowColor=col;ctx.shadowBlur=13
      ctx.fillRect(37+24*(i%13),37+24*Math.floor(i/13),22.5,22.5)
    }
    ctx.shadowBlur=0
    skin.needsUpdate=true
  }
  paint(code)
  const square=new T.PlaneGeometry(.694,.683),panel=new T.MeshBasicMaterial({map:skin})
  const trim=new T.MeshBasicMaterial({color:0xffbb50}),red=new T.MeshBasicMaterial({color:0x983729}),dark=new T.MeshBasicMaterial({color:0x542932})
  function put(g,m,x,y,z){
    const part=new T.Mesh(g,m)
    part.position.set(x,y,z);obj.add(part)
    return part
  }
  const pole=new T.BoxGeometry(.04,.76,.04)
  for(let i=0;i<4;i++){
    const a=Math.PI*.5*i,x=Math.sin(a),z=Math.cos(a)
    put(square,panel,x*.342,0,z*.342).rotation.y=a
    put(pole,trim,(x+z)*.344,0,(z-x)*.344)
  }
  for(const sign of [-1,1]){
    put(new T.BoxGeometry(.81,.078,.81),dark,0,.375*sign,0)
    put(new T.BoxGeometry(.845,.024,.845),trim,0,.409*sign,0)
  }
  const top=put(new T.CylinderGeometry(.251,.583,.139,4),red,0,.48,0)
  top.rotation.y=Math.PI/4
  put(new T.CylinderGeometry(.063,.124,.119,8),trim,0,.576,0)
  put(new T.TorusGeometry(.151,.013,5,24,Math.PI),trim,0,.58,0)
  put(new T.CylinderGeometry(.014,.018,.183,7),trim,0,-.505,0)
  put(new T.SphereGeometry(.061,8,6),trim,0,-.61,0)
  put(new T.CylinderGeometry(.046,.091,.244,10),red,0,-.776,0)
  return {obj,paint}
}


function lightDesigner(craft,code,save){
  const sheet=$('lampDesk'),canvas=$('lampGrid'),ink=$('lampInk')
  const ctx=canvas.getContext('2d'),pens=[],undo=[]
  const saveBtn=$('lampSave')
  let pick=1,stroke,cursor=-1,dots=code.split('')
  function drawPanel(){
    const n=canvas.width/lampSize
    ctx.fillStyle='#291c32';ctx.fillRect(0,0,canvas.width,canvas.height)
    for(let i=0;i<dots.length;i++){
      const x=i%lampSize*n,y=Math.floor(i/lampSize)*n
      ctx.fillStyle=lampInks[+dots[i]]
      ctx.beginPath();ctx.roundRect(x+1.45,y+1.45,n-2.9,n-2.9,4);ctx.fill()
      if(i===cursor){
        ctx.strokeStyle='white';ctx.lineWidth=2.6;ctx.strokeRect(x+1,y+1,n-2,n-2)
      }
    }
    const value=dots.join('')
    craft.paint(value)
    $('lampUndo').disabled=!undo.length
    saveBtn.disabled=!dots.some(v=>v!=='0')
    saveBtn.textContent=saveBtn.disabled?'画一笔再点亮':'点亮我的花灯'
  }
  const choose=i=>{
    pick=i
    for(let j=0;j<pens.length;j++)pens[j].setAttribute('aria-pressed',String(i===j))
  }
  ink.replaceChildren()
  for(const i of [1,2,3,4,5,0]){
    const b=document.createElement('button')
    b.setAttribute('aria-label',['橡皮擦','金黄','珊瑚红','青绿','暖白','紫藤'][i])
    if(i)b.style.backgroundColor=lampInks[i]
    else b.innerHTML=ico('eraser')
    b.onclick=()=>choose(i)
    ink.append(b);pens[i]=b
  }
  choose(1)
  const checkpoint=()=>{if(undo.length===40)undo.shift();undo.push(dots.join(''))}
  $('lampUndo').onclick=()=>{if(undo.length)dots=undo.pop().split('');drawPanel()}
  $('lampClear').onclick=()=>{checkpoint();dots.fill('0');drawPanel()}
  for(const b of $('lampPresets').children)b.onclick=()=>{
    checkpoint();dots=lampPattern(+b.dataset.motif).split('');drawPanel()
  }
  const at=e=>{
    const r=canvas.getBoundingClientRect()
    return [clamp(Math.floor((e.clientX-r.left)*13/r.width),0,12),clamp(Math.floor((e.clientY-r.top)*13/r.height),0,12)]
  }
  // Consume the pen stroke so a touch browser doesn't treat the next tap as a fling stop.
  canvas.ontouchstart=canvas.ontouchmove=e=>e.preventDefault()
  canvas.onpointerdown=e=>{
    if(stroke||e.button>0)return
    canvas.setPointerCapture(e.pointerId)
    const [x,y]=at(e)
    checkpoint();stroke={x,y,id:e.pointerId}
    cursor=-1
    dots[x+y*13]=String(pick);drawPanel()
  }
  canvas.onpointermove=e=>{
    if(!stroke||stroke.id!==e.pointerId)return
    const [x,y]=at(e)
    const dx=x-stroke.x,dy=y-stroke.y,steps=Math.max(Math.abs(dx),Math.abs(dy))
    if(!steps)return
    for(let i=1;i<=steps;i++){
      const u=stroke.x+Math.round(dx*i/steps),v=stroke.y+Math.round(dy*i/steps)
      dots[u+v*13]=String(pick)
    }
    stroke.x=x;stroke.y=y;drawPanel()
  }
  canvas.onpointerup=canvas.onlostpointercapture=canvas.onpointercancel=e=>{if(stroke?.id===e.pointerId)stroke=null}
  canvas.onkeydown=e=>{
    const delta={ArrowLeft:-1,ArrowRight:1,ArrowUp:-13,ArrowDown:13}
    if(!delta[e.code]&&!['Space','Enter','Backspace'].includes(e.code))return
    e.preventDefault()
    if(cursor<0)cursor=84
    if(delta[e.code])cursor=clamp(cursor+delta[e.code],0,168)
    else{checkpoint();dots[cursor]=e.code==='Backspace'?'0':String(pick)}
    drawPanel()
  }
  function close(){
    sheet.close()
    document.body.classList.remove('makingLamp')
    craft.paint(code)
    canvas.ontouchstart=canvas.ontouchmove=null
    for(const prop of ['onpointerdown','onpointermove','onpointerup','onpointercancel','onlostpointercapture','onkeydown'])canvas[prop]=null
    $('lampUndo').onclick=$('lampClear').onclick=$('lampCancel').onclick=saveBtn.onclick=null
    sheet.oncancel=null
    for(const b of [...pens,...$('lampPresets').children])b.onclick=null
  }
  $('lampCancel').onclick=close
  sheet.oncancel=e=>{e.preventDefault();close()}
  saveBtn.onclick=()=>{
    code=dots.join('');close();save(code)
  }
  drawPanel()
  document.body.classList.add('makingLamp')
  sheet.showModal();sheet.scrollTop=0
}
// The two tables are baked into the campus mesh. Moving parts use booth-local metres.
function festivalStall(mode,q,height,camera,finish){
  const group=new T.Group(),eye=V.eye,area=$('nightCatch'),power=$('ringPower')
  group.position.set(q.x,height,q.z);group.rotation.y=-q.a*D
  V.live.add(group)
  const sphere=new T.SphereGeometry(1,18,12),paint=new Map()
  function piece(parent,geometry,col,x,y,z){
    if(!paint.has(col))paint.set(col,new T.MeshMatcapMaterial({color:col}))
    const part=new T.Mesh(geometry,paint.get(col))
    part.position.set(x,y,z);parent.add(part)
    return part
  }
  function oval(parent,col,x,y,z,w,h,d){
    const part=piece(parent,sphere,col,x,y,z)
    part.scale.set(w,h,d)
    return part
  }
  function loop(parent,r,size,col,x,y,z){
    const part=piece(parent,new T.TorusGeometry(r,size,8,56),col,x,y,z)
    part.rotation.x=Math.PI/2
    return part
  }
  const note=str=>{$('nightNote').textContent=str}
  const score=str=>{$('nightScore').textContent=str}
  const timer=str=>{$('nightTimer').textContent=str}
  const scene=mode==='rings'?hoops():pond()
  function tick(dt,t){
    const aspect=innerWidth/innerHeight
    // Tuck the portrait camera underneath the signboard.
    if(aspect<1.16)camera(q,[0,1.59,2.96],[0,.45,.904],2*Math.atan(1.222/aspect)/D)
    else camera(q,[0,3.15,2.48],[0,.803,.941],2*Math.atan(Math.max(.79,1.083/aspect))/D)
    group.updateMatrixWorld()
    scene.tick(dt,t)
  }
  function dispose(){
    V.live.remove(group)
    const garbage=new Set()
    group.traverse(o=>{if(o.material){garbage.add(o.material);garbage.add(o.geometry)}})
    for(const g of garbage)g.dispose()
    area.onpointerdown=area.onpointermove=area.onpointerup=area.onpointercancel=null
    power.onpointerdown=power.onpointerup=power.onlostpointercapture=power.onpointercancel=power.onkeydown=power.onkeyup=null
    document.removeEventListener('keyup',up)
    $('ringLeft').onclick=$('ringRight').onclick=$('fishPlay').onclick=null
  }
  function up(e){if(e.code==='Space')scene.release?.()}
  document.addEventListener('keyup',up)
  return {tick,dispose,key:scene.key,cancel:scene.cancel}

  function hoops(){
    const targets=[[-1.34,.91,0xf28653],[1.34,.91,0xc195ff],[0,.033,0xffd259],[-1.21,-.927,0x68ead6],[1.21,-.927,0xf383ac]]
    const prizes=targets.map(([x,z,col],i)=>{
      const toy=new T.Group()
      toy.position.set(x,1.153,z);group.add(toy)
      oval(toy,col,0,0,0,.219,.217,.189)
      oval(toy,col,0,-.15,0,.133,.138,.14)
      for(const s of [-1,1]){
        const tall=i===1||i===4
        oval(toy,col,s*.127,tall?.216:.16,0,.068,tall?.134:.074,.061).rotation.z=-s*.25
        oval(toy,0xffdfc9,s*.13,tall?.229:.164,.041,.036,tall?.088:.042,.026)
        oval(toy,0x392132,s*.083,.031,.174,.024,.034,.02)
        oval(toy,0xff7070,s*.128,-.017,.15,.033,.019,.017)
      }
      oval(toy,0xfff4cc,0,-.033,.183,.06,.047,.024)
      oval(toy,0x552c26,0,-.016,.203,.022,.015,.014)
      const mark=loop(group,.371,.031,0x77ffb6,x,.866,z)
      mark.visible=false
      return {toy,x,z,mark}
    })
    const hoop=loop(group,.323,.032,0xffc144,0,1.243,1.49)
    const guide=loop(group,.323,.022,0xffc144,0,.93,.97)
    guide.material=new T.MeshBasicMaterial({color:0xffd968,depthTest:false,transparent:true,opacity:.92})
    const line=$('ringLine').firstElementChild
    let lane=0,depth=0,holding=false,flight=0,gap=0,hits=0,left=5,pick,elapsed=0
    function sync(){
      score('命中 '+hits+' / 3')
      timer('剩 '+left+' 圈')
      power.disabled=!!flight||!!gap
      power.textContent=holding?'松开投圈':flight?'飞行中':'按住蓄力 · 松开投圈'
    }
    function aim(){
      const x=lane*(1.348-.14*depth),z=1.22-depth*2.46
      pick=prizes.find(p=>!p.mark.visible&&Math.hypot(p.x-x,p.z-z)<.328)
      guide.position.set(x,.907,z)
      guide.material.color.setHex(pick?0x6affc0:0xffe89a)
      line.style.left=depth*100+'%'
      line.style.background=pick?'#6affc0':'#ffda74'
    }
    function turn(d){
      if(flight||gap)return
      lane=clamp(lane+d,-1,1);aim()
    }
    function press(){
      if(holding||flight||gap)return
      elapsed=0;holding=true;sync()
      note('光圈变绿时松手')
    }
    function release(){
      if(!holding)return
      holding=false;flight=.001;left--;guide.visible=false
      sound.cue('pass',.28,1.24);sync()
    }
    function cancel(){
      if(holding){holding=false;depth=0;aim();sync()}
    }
    $('ringLeft').onclick=()=>turn(-1);$('ringRight').onclick=()=>turn(1)
    const choose=e=>turn(Math.round((e.clientX/innerWidth-.5)*3.5)-lane)
    area.onpointerdown=e=>{if(e.button===0){area.setPointerCapture(e.pointerId);choose(e)}}
    area.onpointermove=e=>{if(area.hasPointerCapture(e.pointerId))choose(e)}
    power.onpointerdown=e=>{if(e.button===0){power.setPointerCapture(e.pointerId);press()}}
    power.onpointerup=release;power.onpointercancel=power.onlostpointercapture=cancel
    power.onkeydown=e=>{if(e.code==='Enter'){e.preventDefault();press()}}
    power.onkeyup=e=>{if(e.code==='Enter')release()}
    function key(e){
      if(e.code==='Space'){e.preventDefault();if(!e.repeat)press()}
      if(['ArrowLeft','KeyA'].includes(e.code))turn(-1)
      if(['ArrowRight','KeyD'].includes(e.code))turn(1)
    }
    function tick(dt,t){
      for(const [i,p] of prizes.entries()){
        p.toy.rotation.y=.173*Math.sin(t*2+i)
        p.toy.position.y=1.149+.018*Math.sin(t*3+i)+(p.mark.visible?.092:0)
      }
      if(flight){
        if(!dt)return
        flight+=dt
        const u=Math.min(1,flight/.658),goal=guide.position
        hoop.position.set(lane*.74*(1-u)+goal.x*u,1.32-.431*u+2.93*u*(1-u),1.419+(goal.z-1.419)*u)
        hoop.rotation.z=Math.sin(u*Math.PI*2)*.22
        if(u===1){
          if(pick){pick.mark.visible=true;hits++;note('套中啦！换一只试试')}
          else note('差一点，等光圈变绿')
          sound.cue(pick?'point':'rim',pick?.36:.22,1.3)
          gap=.69;flight=0;sync()
        }
      }else if(gap){
        gap=Math.max(0,gap-dt)
        if(!gap){
          if(!left){finish(hits);return}
          guide.visible=true;depth=0;aim();sync()
        }
      }else{
        if(holding){
          elapsed+=dt;depth=.5-.5*Math.cos(elapsed*2.73)
          aim()
        }
        hoop.position.set(lane*.74,1.32+.034*Math.sin(t*3),1.419)
      }
    }
    sync();aim();note('左右选一列，蓄力控制远近')
    return {tick,key,release,cancel}
  }

  function pond(){
    const pool=new T.Mesh(new T.PlaneGeometry(4.312,3.48),new T.ShaderMaterial({
      uniforms:{clock:{value:0}},transparent:true,depthWrite:false,
      vertexShader:'varying vec2 st;void main(){st=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader:`varying vec2 st;uniform float clock;
        void main(){
          vec2 p=st*vec2(23.,18.);
          float a=sin(p.x+sin(p.y*1.34+clock))+cos(p.y+cos(p.x*.77+clock*.86));
          float b=sin(p.y*1.46+clock*.85+sin(p.x*1.63));
          float caustic=pow(1.-abs(sin(a*1.45+b+clock*.29)),5.);
          vec3 deep=mix(vec3(.047,.348,.438),vec3(.102,.59,.611),1.-length(st-.5));
          gl_FragColor=vec4(deep+vec3(.37,.54,.399)*caustic,.79);
        }`
    }))
    pool.rotation.x=-Math.PI*.5;pool.position.y=.767;group.add(pool)
    const fish=[]
    for(let i=0;i<9;i++){
      const koi=new T.Group(),tail=new T.Group(),main=[0xff7541,0xffeece,0xffbf3e,0xfdf2db][i%4]
      const spot=i%4===0?0xffe6b9:0xf35a34
      const scale=.884+.065*(i%5)
      koi.scale.setScalar(scale);group.add(koi)
      oval(koi,main,0,0,0,.119,.094,.235)
      oval(koi,spot,0,.071,.069,.082,.036,.091)
      oval(koi,i%2?0x423748:spot,.034,.059,-.085,.061,.037,.058)
      tail.position.z=-.174;koi.add(tail)
      for(const s of [-1,1]){
        oval(koi,0x18222c,s*.063,.044,.167,.018,.022,.018)
        oval(koi,spot,s*.135,.008,.017,.073,.021,.033).rotation.y=s*.61
        oval(tail,main,s*.041,0,-.082,.041,.024,.105).rotation.y=-s*.427
      }
      const shadow=oval(group,0x11616a,0,.773,0,.119,.004,.204)
      fish.push({koi,tail,shadow,screen:new T.Vector3(),lift:0,t:i*1.89,speed:.427+.058*(i%5)})
    }
    for(const [x,z,r] of [[-1.83,-1.42,.257],[-1.52,-1.54,.16],[1.918,.89,.178],[1.711,.731,.113]]){
      const leaf=piece(group,new T.CircleGeometry(r,22,0,5.78),0x5dba74,x,.781,z)
      leaf.rotation.x=-Math.PI*.5
      if(r>.17)for(let i=0;i<6;i++){
        const a=i*Math.PI/3
        oval(group,0xffabbf,x+.056*Math.sin(a),.818,z+.056*Math.cos(a),.038,.03,.072).rotation.y=a
      }
    }
    const net=new T.Group();group.add(net);net.visible=false
    loop(net,.316,.022,0xffdb75,0,0,0)
    oval(net,0xeab967,.49,0,.263,.32,.032,.032).rotation.y=-.517
    const silk=new T.Mesh(new T.SphereGeometry(.291,16,10,0,Math.PI*2,Math.PI*.5,Math.PI*.5),new T.MeshBasicMaterial({color:0xfff4ca,wireframe:true,transparent:true,opacity:.206}))
    silk.scale.y=.421;net.add(silk)
    const ripple=loop(group,.22,.009,0xd8fff4,0,.783,0)
    ripple.visible=false
    let hits=0,left=20,gap=0,started=false,selected=0
    const ray=new T.Raycaster(),plane=new T.Plane(new T.Vector3(0,1,0),-height-.854)
    function scoop(x,y){
      if(gap||left<=0)return
      const hit=new T.Vector3()
      ray.setFromCamera(new T.Vector2(x/innerWidth*2-1,1-y/innerHeight*2),eye)
      if(!ray.ray.intersectPlane(plane,hit))return
      group.worldToLocal(hit)
      if(Math.abs(hit.x)>2.32||Math.abs(hit.z)>1.91)return
      started=true
      let chosen,best=Math.max(21,Math.min(innerWidth,innerHeight)*.053)
      for(const f of fish){
        const d=Math.hypot(x-f.screen.x,y-f.screen.y)
        if(d<best&&!f.lift){chosen=f;best=d}
      }
      if(chosen){
        chosen.lift=.001;hits++
        hit.copy(chosen.koi.position)
        note(hits===6?'灯笺到手！再挑战一下纪录':'捞到一尾，轻轻放回水里')
        score('捞到 '+hits+' / 6')
      }else note('往游动方向提前一点')
      sound.cue(chosen?'point':'net',.22,chosen?1.57:.94)
      gap=.559
      net.position.set(hit.x,.801,hit.z);net.visible=true
      ripple.position.set(hit.x,.791,hit.z);ripple.visible=true
    }
    area.onpointerdown=e=>{if(e.button===0)scoop(e.clientX,e.clientY)}
    const focus=loop(group,.277,.014,0xffdb86,0,.9,0)
    focus.visible=false
    function select(d){selected=(selected+d+fish.length)%fish.length;focus.visible=true}
    function cast(){
      if(!focus.visible){select(0);note('方向键换鱼，空格下网');return}
      const v=fish[selected].screen;scoop(v.x,v.y)
    }
    $('fishPlay').onclick=()=>{cast();$('fishPlay').textContent='向右换鱼 · 点击下网'}
    $('fishPlay').innerHTML=ico('koi')+'选鱼下网'
    function key(e){
      if(['ArrowLeft','KeyA'].includes(e.code))select(-1)
      if(['ArrowRight','KeyD'].includes(e.code))select(1)
      if(e.code==='Space'){e.preventDefault();if(!e.repeat)cast()}
    }
    function tick(dt,t){
      pool.material.uniforms.clock.value=t
      for(const [i,f] of fish.entries()){
        const {koi,shadow,screen}=f
        if(f.lift){
          f.lift+=dt
          if(f.lift>.728)f.lift=0
        }else f.t+=dt*f.speed
        const a=f.t,x=Math.sin(a)*(1.776-.08*(i%3)),z=Math.cos(1.38*a+i)*1.251
        const lift=f.lift?.496*Math.sin(Math.PI*f.lift/.728):0
        const yaw=Math.atan2(1.728*Math.cos(a),-1.727*Math.sin(1.38*a+i))
        koi.position.set(x,.866+lift,z);koi.rotation.y=yaw
        f.tail.rotation.y=.46*Math.sin(t*10+i)
        shadow.position.set(x+.042,.775,z+.034);shadow.rotation.y=yaw
        if(i===selected)focus.position.set(x,.884,z)
        screen.copy(koi.position).applyMatrix4(group.matrixWorld).project(eye)
        screen.set((screen.x+1)*.5*innerWidth,(1-screen.y)*.5*innerHeight,0)
      }
      if(gap){
        gap=Math.max(0,gap-dt)
        net.position.y=.8+.407*Math.sin(Math.PI*(.559-gap)/.7)
        ripple.scale.setScalar(1+(.559-gap)*2.46)
        if(!gap)net.visible=ripple.visible=false
      }
      if(started&&left>0){
        left=Math.max(0,left-dt);timer(Math.ceil(left)+' 秒')
        if(!left)finish(hits)
      }
    }
    score('捞到 0 / 6');timer('20 秒');note('点一下游鱼下网，首次下网开始计时')
    return {tick,key}
  }
}
// Dynamic world-space drone formations. Text and the player's lamp never leave the browser.
function skyShow(q,camera,code,initial,save,mark){
  const root=new T.Group(),letter=$('skyLetter'),field=$('skyText')
  root.position.set(q.x,q.h,q.z);root.rotation.y=-q.a*D;V.live.add(root)
  const count=1300,tau=Math.PI*2,duration=7.2
  const titles=['一  ·  山茶初绽','二  ·  星环漫游','三  ·  夜空来信','四  ·  我的花灯']
  const palette=['#ffe5a3','#ff719b','#66f4ee','#fff3de','#c4a0ff'].map(rgb)
  const inks=lampInks.map(rgb)
  function rgb(hex){
    const c=new T.Color(hex).convertLinearToSRGB()
    return [c.r,c.g,c.b]
  }
  function lights(n){
    const g=new T.BufferGeometry()
    const pos=new T.BufferAttribute(new Float32Array(n*3),3)
    const tint=new T.BufferAttribute(new Float32Array(n*3),3)
    g.setAttribute('position',pos);g.setAttribute('tint',tint)
    const mat=new T.ShaderMaterial({
      transparent:true,depthWrite:false,blending:T.AdditiveBlending,uniforms:{scale:{value:1}},
      vertexShader:`attribute vec3 tint;varying vec3 ink;uniform float scale;
      void main(){
        ink=tint;vec4 p=modelViewMatrix*vec4(position,1.);
        gl_Position=projectionMatrix*p;
        gl_PointSize=clamp(scale/max(1.,-p.z),2.,52.);
      }`,
      fragmentShader:`varying vec3 ink;void main(){
        float d=length(gl_PointCoord-.5)*2.;
        float glow=exp(-d*d*7.4);
        gl_FragColor=vec4(ink*(.43*glow+1.18*exp(-d*d*86.)),1.);
      }`
    })
    const points=new T.Points(g,mat)
    points.frustumCulled=false;root.add(points)
    return {g,mat,pos,tint,update(n,scale){
      g.setDrawRange(0,n)
      mat.uniforms.scale.value=scale
      pos.needsUpdate=tint.needsUpdate=true
    }}
  }
  const drones=lights(count),stars=lights(72*5*6)
  const bursts=[]
  let message=initial||'晚安云财',viewpoint=0,part=0,clock=0,elapsed=0
  let lastShot=-1,old=new Float32Array(count*3),oldColor=new Float32Array(count*3)
  const rand=i=>{const u=Math.sin(i*83.394)*983.639;return u-Math.floor(u)}
  function textPoints(text){
    const cells=[...text],w=30*cells.length
    const image=document.createElement('canvas')
    image.width=w;image.height=34
    const ctx=image.getContext('2d')
    ctx.font='bold 27px "Microsoft YaHei", "PingFang SC", sans-serif'
    ctx.textBaseline='middle';ctx.textAlign='center'
    for(let i=0;i<cells.length;i++)ctx.fillText(cells[i],30*i+15,18,29)
    const pixels=ctx.getImageData(0,0,w,34).data,out=[],s=Math.min(1.3,78/w)
    for(let y=0;y<34;y++)for(let x=0;x<w;x++){
      if(pixels[(y*w+x)*4+3]>92)out.push([(x-w/2)*s,(17-y)*s,0,y<17?palette[3]:palette[0]])
    }
    return out
  }
  let text=textPoints(message)
  const tiles=[...code].flatMap((p,i)=>p==='0'?[]:[[(i%13-6)*3.6,(6-Math.floor(i/13))*3.6,inks[p]]])
  function shape(i,t){
    const u=i/count,a=u*tau,spin=.114*t
    if(part===0){
      // Five overlapping petals, each folded out of the display plane.
      if(i<1100){
        const k=Math.floor(i/220)*tau/5+spin,f=i%220,b=(f%110)/110*tau
        const r=(f<110?1:.722),l=(1.14+Math.cos(b))*r*13,w=Math.sin(b)*r*9.4
        return [l*Math.sin(k)+w*Math.cos(k),l*Math.cos(k)-w*Math.sin(k),5*Math.cos(b+spin),f<110?palette[1]:palette[3]]
      }
      const r=Math.sqrt((i-1100)/200)*6,b=i*2.4
      return [r*Math.cos(b),r*Math.sin(b),6-r,palette[0]]
    }
    if(part===1){
      if(i<810){
        const y=2*i/810-1,r=Math.sqrt(1-y*y)*16.3,b=i*2.39996+t*.315
        return [r*Math.cos(b),y*16.3,r*Math.sin(b),Math.abs(y+.18)<.21?palette[4]:palette[2]]
      }
      const r=i%3===0?32:27.5,b=a*9+t,x=r*Math.cos(b),y=.32*r*Math.sin(b)
      return [x*.94+y*.34,y*.94-x*.34,r*Math.sin(b),i%3===0?palette[0]:palette[3]]
    }
    if(part===2){
      if(i<Math.min(1190,text.length))return text[Math.floor(i*text.length/Math.min(1190,text.length))]
      const b=i*2.4+t*.122
      return [35.8*Math.sin(b),19.1*Math.cos(b),.7*Math.sin(4*b),i%2?palette[4]:palette[2]]
    }
    if(i<1016){
      const [x,y,col]=tiles[i%tiles.length],r=1.52*Math.sqrt(rand(i+47)),b=2.4*i
      return [x+r*Math.cos(b),y+r*Math.sin(b),.45*Math.sin(i),col]
    }
    const side=Math.floor((i-1016)/61),l=((i-1016)%61/60-.5)*48
    if(i>=1260){const b=(i-1260)*Math.PI/39;return [5*Math.cos(b),24+5*Math.sin(b),0,palette[0]]}
    return [side===0?l:side===1?24:side===2?-l:-24,side===0?24:side===1?-l:side===2?-24:l,0,palette[0]]
  }
  function start(next){
    old.set(drones.pos.array);oldColor.set(drones.tint.array)
    clock=0;part=next%4
    $('skyPart').textContent=titles[part];$('skyNext').innerHTML=ico('right')+(part===3?'重播':'下一幕')
  }
  for(let i=0;i<count;i++){
    drones.pos.setXYZ(i,(rand(i)-.5)*80,40+rand(i+1)*39,-61+rand(i+2)*20)
    drones.tint.setXYZ(i,.14,.28,.36)
  }
  start(0)
  function burst(auto=false){
    if(bursts.length>=6||elapsed-lastShot<.3)return
    const i=Math.floor(elapsed*23)+bursts.length
    lastShot=elapsed
    const side=i%2?-1:1
    bursts.push({x:side*(24+rand(i)*15),y:65+rand(i+12)*34,z:-93+rand(i+10)*23,
      tint:palette[i%5],age:0,speed:14+rand(i+9)*6})
    if(!auto)sound.cue('pass',.236,1.1)
  }
  function fireworks(dt,size){
    let n=0
    for(let j=bursts.length-1;j>=0;j--){
      const f=bursts[j]
      f.age+=dt
      if(f.age>2.1){bursts.splice(j,1);continue}
      for(let i=0;i<72;i++){
        const b=2.4*i,v=i/36-1,r=Math.sqrt(1-v*v)*f.speed
        for(let k=0;k<5;k++){
          const age=Math.max(0,f.age-k*.037),d=(1-Math.exp(-age*1.5))*.836
          const fade=(1-k*.184)*(1-age/2.1)
          stars.pos.setXYZ(n,f.x+r*d*Math.sin(b),f.y+v*d*f.speed-5.6*age*age,f.z+r*d*Math.cos(b))
          stars.tint.setXYZ(n++,f.tint[0]*fade,f.tint[1]*fade,f.tint[2]*fade)
        }
      }
    }
    stars.update(n,size*.94)
  }
  function tick(dt){
    elapsed+=dt;clock+=dt
    if(clock>duration)start(part+1)
    const point=[[0,53,18],[12,36,43],[-21,30,63]][viewpoint]
    const dist=Math.hypot(point[0],point[1]+74,point[2]-74)
    const half=Math.max(46.2,47.9*innerHeight/innerWidth)
    const fov=2*Math.atan(half/dist)/D
    camera(q,[point[0]+Math.sin(elapsed*.189)*2.3,point[1],point[2]],[0,-71,innerWidth>innerHeight?67:62],fov)
    const size=V.canvas.height*dist/half*1.42
    for(let i=0;i<count;i++){
      const [x,y,z,col]=shape(i,elapsed),k=i*3
      let p=clamp((clock-rand(i)*.57)/1.86,0,1)
      p=p*p*(3-2*p)
      const arc=Math.sin(p*Math.PI),pulse=.93+.07*Math.sin(i+elapsed*3.85)
      drones.pos.setXYZ(i,old[k]*(1-p)+x*p+arc*5*Math.cos(i),
        old[k+1]*(1-p)+(74+y*.929-z*.37)*p+arc*(7+9*rand(i+32)),
        old[k+2]*(1-p)+(-74+y*.37+z*.929)*p+arc*7*Math.sin(i))
      const f=1-p,g=p*pulse
      drones.tint.setXYZ(i,oldColor[k]*f+col[0]*g,oldColor[k+1]*f+col[1]*g,oldColor[k+2]*f+col[2]*g)
    }
    drones.update(count,part===2?size*.814:part===3?size*.89:size)
    if(part===3&&clock>2.47)mark()
    if(clock>2.9&&elapsed-lastShot>2.24)burst(true)
    fireworks(dt,size)
    $('skyMeter').value=(part+clock/duration)/4
  }
  $('skyNext').onclick=()=>start(part+1)
  $('skyView').onclick=()=>{viewpoint=(viewpoint+1)%3}
  $('skyBurst').onclick=()=>burst()
  $('skyMessage').onclick=()=>{field.value=message;field.oninput();letter.showModal();field.select()}
  $('letterCancel').onclick=()=>letter.close()
  for(const b of $('skyExamples').children)b.onclick=()=>{field.value=b.textContent;field.oninput()}
  field.oninput=()=>{$('letterOk').disabled=!field.value.trim()}
  field.onkeydown=e=>{if(e.code==='Enter'&&!e.isComposing)$('letterOk').click()}
  $('letterOk').onclick=()=>{
    const next=field.value.trim().slice(0,6)
    if(!next)return
    text=textPoints(next);message=next;save(next)
    letter.close();start(2)
  }
  function dispose(){
    V.live.remove(root)
    for(const obj of [drones,stars]){obj.mat.dispose();obj.g.dispose()}
    for(const btn of [...$('skyKeys').children,...$('skyExamples').children,$('letterOk'),$('letterCancel')])btn.onclick=null
    field.oninput=field.onkeydown=null
  }
  return {tick,dispose}
}
// The same plaza is used on foot, at the booths and from the roof cameras.
function nightFestival(P,cast,resetInput,travel){
  const q=M.festival,eye=V.eye,studio=openRooms.find(s=>s.type==='lantern')
  const bar=$('nightFair'),result=$('nightResult'),menu=$('nightMenu')
  const keyName='ynufe.lights.v1'
  let saved
  try{saved=JSON.parse(localStorage.getItem(keyName))}catch{}
  const data={
    code:/^[0-5]{169}$/.test(saved?.code)&&/[1-5]/.test(saved.code)?saved.code:'',
    message:typeof saved?.message==='string'?saved.message.slice(0,6):'',
    carry:!!saved?.carry,rings:clamp(+saved?.rings||0,0,5),fish:clamp(+saved?.fish||0,0,150),show:!!saved?.show
  }
  const store=()=>{try{localStorage.setItem(keyName,JSON.stringify(data))}catch{}}
  const pattern=()=>data.code||lampPattern(0)
  const names={tour:'夜游路书',rings:'好运套圈',fish:'锦鲤小池',show:'星空灯光秀'}
  let mode='',time=0,stopped=false,activity
  const hinge=new T.Group(),lamp=paperLight(pattern())
  hinge.scale.setScalar(.46);lamp.obj.position.y=-.728
  hinge.add(lamp.obj);hinge.visible=false;V.live.add(hinge)
  function ambient(){
    hinge.visible=false
    P.handLight=data.carry&&!P.mode&&!mode&&!game.traffic.riding?hinge:null
  }
  function keep(code){
    data.code=code;data.carry=true;lamp.paint(code);store()
  }
  function credits(){
    const done=[!!data.code,data.rings>=3,data.fish>=6,data.show]
    $('nightCount').textContent='灯笺  '+done.filter(Boolean).length+' / 4'
    $('nightMaker').textContent=data.code?'再画一盏':studio.name+' · '+studio.title
    $('nightRings').textContent=data.rings?'最佳 '+data.rings+' / 5':'五投 · 中三圈'
    $('nightFish').textContent=data.fish?'最佳 '+data.fish+' 尾':'二十秒 · 捞六尾'
    $('nightAir').textContent=data.show?'再许个心愿':'写心愿 · 放烟花'
    for(const [i,b] of [...$('nightTickets').children].entries())b.classList.toggle('lit',done[i])
    $('nightCarry').innerHTML=ico('lantern')+(data.carry?'收起花灯':'提上花灯')
    $('nightCarry').setAttribute('aria-pressed',String(data.carry))
  }
  function panel(tag,title,words,buttons){
    stopped=true;result.hidden=false
    $('nightResultTag').textContent=tag;$('nightResultTitle').textContent=title;$('nightResultWords').textContent=words
    const options=$('nightOptions')
    options.replaceChildren()
    for(const [label,fn] of buttons){
      const b=document.createElement('button')
      b.textContent=label;b.onclick=fn;options.append(b)
    }
    options.firstChild.focus({preventScroll:true})
  }
  function finish(score){
    const rings=mode==='rings',passed=score>=(rings?3:6)
    const record=score>data[mode]
    data[mode]=Math.max(score,data[mode]);store()
    const summary=rings?'五投中了 '+score+' 圈':'轻轻捞起又放回了 '+score+' 尾锦鲤'
    panel(names[mode]+(record?'  ·  新纪录':''),passed?'收下一张灯笺！':'再试一次吧',summary+'。'+(passed?'下一站去看灯光秀吧。':rings?'瞄准时等光圈变绿再松手。':'点在鱼头稍靠前的位置。'),[
      ['再玩一次',()=>begin(mode)],['换个摊位',()=>begin(rings?'fish':'rings')],['去看灯光秀',()=>begin('show')],['回到夜市',()=>begin('tour')]
    ])
    sound.cue(passed?'point':'rim',.25)
  }
  function resume(){
    stopped=false;result.hidden=true
    document.activeElement?.blur()
    draw()
  }
  function pause(){
    if(!mode||mode==='tour'||stopped||$('skyLetter').open||$('postcard').open)return
    activity?.cancel?.()
    panel(q.place,'暂停一下',names[mode]+' · 进度已暂停',[
      ['继续',resume],['重新开始',()=>begin(mode)],['回到夜市',()=>begin('tour')],['步行离开',exit]
    ])
  }
  function clear(){
    activity?.dispose();activity=null
    result.hidden=true;stopped=false;resetInput()
  }
  function exit(){
    clear();mode='';bar.hidden=true
    $('play').classList.remove('nightOut')
    if($('skyLetter').open)$('skyLetter').close()
    sound.duck(false);draw()
  }
  const world=(s,u,v,y)=>[s.x+Math.cos(s.a*D)*u-Math.sin(s.a*D)*v,q.h+y,s.z+Math.sin(s.a*D)*u+Math.cos(s.a*D)*v]
  function camera(s,from,to,fov){
    eye.position.set(...world(s,...from))
    eye.fov=fov;eye.lookAt(...world(s,...to))
    eye.aspect=innerWidth/innerHeight;eye.updateProjectionMatrix();eye.updateMatrixWorld()
  }
  function begin(next='tour'){
    if(next==='design'){exit();visitRoom(studio);return}
    clear()
    const booth=q.stops[next]
    mode=next;time=0
    travel(booth?[...booth.meet,booth.x,booth.z]:[...q.entrance,q.x,q.z])
    sound.stop();sound.duck(true)
    $('play').classList.add('nightOut');bar.hidden=false
    $('nightPlace').textContent=M.school+' · '+q.place
    $('nightTitle').textContent=names[mode]
    menu.hidden=mode!=='tour'
    $('nightPause').hidden=$('nightHome').hidden=mode==='tour'
    $('nightArena').hidden=!booth;$('nightShow').hidden=mode!=='show'
    if(booth){
      $('ringPlay').hidden=mode!=='rings';$('fishPlay').hidden=mode!=='fish'
      activity=festivalStall(mode,booth,q.h,camera,finish)
    }else if(mode==='show'){
      activity=skyShow(q,camera,pattern(),data.message,msg=>{
        data.message=msg;store()
      },()=>{if(!data.show){data.show=true;store()}})
    }else credits()
    document.activeElement?.blur();draw()
  }
  function nearby(badge){
    for(const [id,s] of Object.entries(q.stops)){
      const dist=Math.hypot(P.x-s.x,P.z-s.z)
      if(dist>28)continue
      if(dist>6)badge('night-'+id,s.x,s.z,q.h+4.77,names[id],'festival')
      if(dist<6.8&&Math.hypot(P.x-s.meet[0],P.z-s.meet[1])<3.64)return [names[id],()=>begin(id)]
    }
    if(Math.hypot(P.x-q.entrance[0],P.z-q.entrance[1])<3.65||Math.hypot(P.x-q.x,P.z-q.z)<4.8)return ['星灯夜游会',()=>begin()]
  }
  function mini(c){
    c.fillStyle='#d63f48';c.strokeStyle='#ffed94';c.lineWidth=2.5
    c.beginPath();c.arc(q.x*2,q.z*2,9,0,Math.PI*2);c.fill();c.stroke()
  }
  function key(e){
    if(e.code==='Escape'){
      e.preventDefault()
      if(stopped&&$('nightOptions').firstChild.textContent==='继续')resume()
      else if(mode==='tour')exit()
      else begin()
    }else if(!stopped)activity?.key?.(e)
  }
  const guests=[[-3.9,1.1,1,0xf4565b],[-2.8,.8,-1,0xffbd57],[3.3,-2.9,-1.5,0x67daca],[2.08,-2.56,1.23,0xe396ca],[-1.8,-10,2.57,0xd6a565],[5.3,3.3,3,0xb4ccee]].map(([u,v,a,color])=>{
    const [x,h,z]=world(q,u,v,.006)
    return {x,h,z,a:a-q.a*D,color:new T.Color(color)}
  })
  function tick(dt){
    if(stopped||$('skyLetter').open||$('postcard').open)dt=0
    time+=dt
    cast.begin()
    if(mode==='tour'){
      const tall=innerWidth<innerHeight
      camera(q,[-.68+1.27*Math.sin(time*.125),12.63+1.03*Math.cos(time*.144),2.172],[0,-10,tall?2.32:1.86],tall?76:55)
      for(const [i,g] of guests.entries())cast.person(g,time+i)
    }else activity.tick(dt,time)
    cast.end();V.viewGround(time,1);draw()
  }
  $('nightTrip').onclick=$('nightHome').onclick=()=>begin()
  $('nightGo').onclick=$('nightExit').onclick=exit
  $('nightPause').onclick=pause
  $('nightCarry').onclick=()=>{data.carry=!data.carry;store();credits()}
  for(const b of $('nightTickets').children)b.onclick=()=>begin(b.dataset.visit)
  document.addEventListener('visibilitychange',()=>{if(document.hidden)pause()})
  return {get active(){return !!mode},get pattern(){return pattern()},ambient,begin,exit,tick,nearby,mini,keep,key}
}
// Times are seconds on the playing recording, independent of the frame rate.
const stageSongs=[
  {id:'spring',title:'Goodbye to Spring',by:'Josh Woodward · 真人演唱',file:'stage-spring.mp3',bpm:120,offset:.25,end:25.6,last:23.9},
  {id:'lake',title:'湖边的风',by:'木吉他与钢琴 · 器乐',file:'stage-lake.mp3',bpm:96,offset:.287,end:30,last:27.7},
  {id:'city',title:'放学别走',by:'放克铜管 · 器乐',file:'stage-city.mp3',bpm:120,offset:.467,end:26.5,last:23.6},
  {id:'carefree',title:'Carefree',by:'Kevin MacLeod · 器乐',file:'carefree.mp3',bpm:96,offset:.402,end:26,last:24.2}
]
function stageChart(song,mode='sing'){
  const beat=60/song.bpm,at=i=>song.offset+i*beat
  const notes=[],rounds=[],limit=Math.floor((song.last-song.offset)/beat)
  const start=Math.ceil((1.9-song.offset)/beat)
  const pattern=song.id==='city'?'L.R.LLR.RL.LRR.L':song.id==='lake'?'L.R.L.RR.R.L.LR.':song.id==='carefree'?'L.L.R.R.LR.L.RL.':'L.R.L.R.L.RR.LR.'
  if(mode==='sing'){
    for(let i=start;i<=limit;i++){
      const mark=pattern[(i-start)%pattern.length]
      if(mark!=='.')notes.push({t:at(i),lane:mark==='L'?0:1})
    }
  }else if(mode==='echo'){
    // The band plays a phrase. The player repeats it after a one-beat handoff.
    const motifs=[[0,1,2],[2,0,1],[1,0,1,2],[0,2,2,1],[2,1,0,1,2],[1,0,2,1,0]]
    const rotate=Math.max(0,stageSongs.findIndex(s=>s.id===song.id))%3
    let i=start-1
    for(const motif of motifs){
      if(i+2*motif.length>limit)break
      const lanes=motif.map(l=>(l+rotate)%3)
      const answer=i+lanes.length+1
      rounds.push({demo:at(i),reply:at(answer),lanes})
      lanes.forEach((lane,k)=>notes.push({t:at(answer+k),lane}))
      i=answer+lanes.length+1
    }
  }else if(mode==='photo'){
    const order=[1,0,2,1,2,0,1,0,2,1]
    const step=Math.max(5,Math.ceil(2.9/beat))
    for(let i=start+1;i<=limit;i+=step)notes.push({t:at(i),lane:order[notes.length%order.length]})
  }
  return {mode,beat,notes,rounds,end:song.end}
}
function stageJudge(chart){
  const photo=chart.mode==='photo',window=photo?.39:Math.min(.218,chart.beat*.46)
  const stats={perfect:0,good:0,miss:0,extra:0,combo:0,best:0,points:0}
  const notes=chart.notes
  let next=0
  function advance(t){
    const from=next
    while(next<notes.length&&t>notes[next].t+window)next++
    if(next>from){stats.miss+=next-from;stats.combo=0}
    return next-from
  }
  function tap(lane,t){
    advance(t)
    const note=notes[next]
    if(!note)return 'done'
    if(t<note.t-window||(!photo&&note.lane!==lane)){
      stats.combo=0;stats.extra++
      return t<note.t-window?'early':'wrong'
    }
    const perfect=Math.abs(t-note.t)<=(photo?.147:.092)
    const grade=perfect?'perfect':'good'
    next++;stats[grade]++;stats.combo++
    stats.best=Math.max(stats.best,stats.combo)
    stats.points+=perfect?100:72
    return grade
  }
  const score=()=>Math.max(0,Math.round((stats.points-stats.extra*18)/Math.max(1,notes.length)))
  return {tap,advance,score,stats,get next(){return next}}
}

function stageTempo(samples,rate){
  const n=Math.min(6000,Math.floor(samples.length*200/rate))
  const flux=new Float32Array(n),power=[0,0,0]
  let bass=0,mid=0,total=0
  // Separate bass, mids and treble before measuring onsets every 5 ms.
  for(let i=0;i<n;i++){
    const bands=[0,0,0]
    const end=Math.round((i+1)*rate/200)
    for(let k=Math.round(i*rate/200);k<end;k++){
      const v=samples[k]
      bass+=.024*(v-bass);mid+=.3*(v-mid)
      bands[0]+=bass*bass;bands[1]+=(mid-bass)**2;bands[2]+=(v-mid)**2
    }
    for(let b=0;b<3;b++){
      const value=Math.log1p(95*bands[b])
      flux[i]+=[.1,.5,1][b]*Math.max(0,value-power[b])
      power[b]=value
    }
    total+=flux[i]
  }
  if(total<.01)return {bpm:100,offset:0}
  // Multiple-beat correlation separates the pulse from syncopation.
  const ac=new Float32Array(970)
  for(let lag=74;lag<ac.length;lag++){
    let sum=0
    for(let i=lag;i<n;i++)sum+=(flux[i]-total/n)*(flux[i-lag]-total/n)
    ac[lag]=sum/n
  }
  let best=-Infinity,period=120,offset=0
  for(let lag=76;lag<=160;lag+=.125){
    let score=0
    for(let b=1;b<=6;b++){
      const j=Math.round(lag*b)
      score+=(ac[j]+.55*(ac[j-1]+ac[j+1]))/Math.sqrt(b)
    }
    if(score>best){period=lag;best=score}
  }
  let strongest=-1
  for(let k=0;k<period;k++){
    let sum=0
    for(let i=k;i<n-1;i+=period)sum+=flux[Math.round(i)]
    if(sum>strongest){strongest=sum;offset=k/200}
  }
  return {bpm:12000/period,offset}
}
// A temporary set inside the two existing halls. Its resources belong to insideView.
function concertStage(group){
  const set=new T.Group()
  set.name='校园音乐节 · 舞台';set.visible=false;group.add(set)
  const canvas=document.createElement('canvas')
  canvas.width=1184;canvas.height=532
  const c=canvas.getContext('2d'),map=new T.CanvasTexture(canvas)
  map.colorSpace=T.SRGBColorSpace;map.generateMipmaps=false;map.minFilter=T.LinearFilter
  const led=new T.Mesh(new T.PlaneGeometry(11.89,5.35),new T.MeshBasicMaterial({map}))
  led.position.set(0,3.911,-11.50);set.add(led)
  const lips=[],drums=new T.Group(),drumLeds=[]
  set.add(drums)
  const mesh=(geo,color,x,y,z)=>{
    const o=new T.Mesh(geo,new T.MeshBasicMaterial({color}))
    o.position.set(x,y,z);drums.add(o)
    return o
  }
  for(const [i,col] of [0x76dfff,0xffda70,0xff7caa].entries()){
    const x=(i-1)*4.5
    const lip=new T.Mesh(new T.SphereGeometry(1,12,6),new T.MeshBasicMaterial({color:0x682235}))
    lips.push(lip);set.add(lip)
    for(const s of [-1,1]){
      mesh(new T.CylinderGeometry(.023,.031,.787,8),0x302844,x+s*.313,1.155,-9.005)
      mesh(new T.BoxGeometry(.128,.037,.357),0x171231,x+s*.313,.78,-9.005)
    }
    mesh(new T.BoxGeometry(.94,.118,.379),0x2a2143,x,1.574,-9.005).rotation.x=.16
    for(const s of [-1,1]){
      mesh(new T.CylinderGeometry(.172,.178,.055,24),0x423760,x+s*.224,1.666,-9.005).rotation.x=.16
      mesh(new T.CylinderGeometry(.147,.147,.02,24),0xd5caec,x+s*.224,1.698,-9.002).rotation.x=.16
    }
    drumLeds.push(mesh(new T.BoxGeometry(.861,.044,.041),col,x,1.541,-8.813))
  }
  const frames=[],lamps=[]
  function part(x,y,z,w,h,d,color,tilt=0){frames.push([x,y,z,w,h,d,color,tilt])}
  for(const side of [-1,1]){
    for(let k=0;k<5;k++){
      const x=side*(2.01+k*.39),h=.58+.7*Math.cos(.7*k)**2
      part(x,.747+h*.5,-10.38,.074,h,.074,k%2?'#d6f8ff':'#ffbf58')
    }
    for(let k=0;k<2;k++){
      const x=side*(1.61+k*1.25)
      part(x,.911,-8.414,.81,.36,.55,'#1b183a',-.27)
      for(let r=0;r<3;r++)part(x,.824+r*.079,-8.114-r*.022,.726,.027,.03,'#393457',-.27)
      part(x+.28,.808,-8.107,.056,.018,.03,'#77fdde')
    }
    for(let k=0;k<3;k++){
      const geo=new T.TorusGeometry(1.47-.111*k,k===0?.039:.021,6,52,Math.PI*1.78)
      const rim=new T.Mesh(geo,new T.MeshBasicMaterial({color:['#ffcc76','#ff7b8d','#ecd7fa'][k]}))
      rim.position.set(side*4.5,2.35,-10.096-k*.06);rim.rotation.z=-1.24
      set.add(rim)
    }
    for(let k=0;k<3;k++){
      const x=side*(.89+1.22*k)
      part(x,.84,-10.62,.346,.22,.363,'#25233c')
      const beam=new T.Mesh(new T.CylinderGeometry(.60,.064,4.9,14,1,true),
        new T.MeshBasicMaterial({color:['#ff5a87','#ffc555','#79ddff'][k],blending:T.AdditiveBlending,transparent:true,opacity:.114,depthWrite:false}))
      beam.position.set(x,3.315,-10.62)
      set.add(beam);lamps.push({beam,k,side,x})
    }
  }
  for(let i=0;i<65;i++)part((i-32)*.164,.463,-7.636,.126,.045,.036,i%5===0?'#ffda99':'#fa81a5')
  const batch=new T.InstancedMesh(new T.BoxGeometry(),new T.MeshBasicMaterial(),frames.length)
  const dummy=new T.Object3D()
  frames.forEach(([x,y,z,w,h,d,color,a],i)=>{
    dummy.position.set(x,y,z);dummy.rotation.x=a;dummy.scale.set(w,h,d);dummy.updateMatrix()
    batch.setMatrixAt(i,dummy.matrix);batch.setColorAt(i,new T.Color(color))
  })
  set.add(batch)
  const palettes=[
    ['#1d1453','#862783','#ff5e78','#ffcb6d'],
    ['#09185a','#136ca4','#53d0cf','#efdfa4'],
    ['#250c55','#7131b2','#ff6368','#ffdf73'],
    ['#202458','#226394','#1bc0b6','#fadc99']
  ]
  let last=''
  function paint(gig){
    const {time:t,pulse,mode,theme}=gig
    const id=theme+mode+gig.playing+Math.floor(t*14)
    if(last===id)return
    last=id
    const [sky,sea,coral,gold]=palettes[theme%4]
    const bg=c.createLinearGradient(0,0,182,520)
    bg.addColorStop(0,sky);bg.addColorStop(.55,sea);bg.addColorStop(1,coral)
    c.fillStyle=bg;c.fillRect(0,0,1184,532)
    c.save();c.translate(592,243)
    for(let j=0;j<2;j++){
      c.save();c.scale(j?1:-1,1)
      const sun=c.createRadialGradient(418,-47,0,418,-47,213)
      sun.addColorStop(0,coral+'c9');sun.addColorStop(1,coral+'00')
      c.fillStyle=sun;c.fillRect(200,-246,401,498)
      for(let k=0;k<22;k++){
        c.strokeStyle=gold+'88';c.lineWidth=k%5===0?3:1
        c.beginPath();c.arc(482,-86,30+8*k+3*Math.sin(t*1.7+k*.5),0,Math.PI*2);c.stroke()
      }
      for(let k=0;k<13;k++){
        const h=14+(.42+.58*pulse)*Math.abs(79*Math.cos(k*.6+t*4))
        c.fillStyle=k%4?gold:coral
        c.fillRect(357+k*17,54-h*.5,9,h)
      }
      c.restore()
    }
    for(let k=0;k<63;k++){
      const x=(k*173%1177)-592,y=(k*127%305)-225
      if(Math.abs(x)<330&&y> -141)continue
      const r=(3+2*Math.sin(t*1.78+k))*(k%4===1?2:.72)
      c.fillStyle='#fff4da'
      c.beginPath();c.moveTo(x-r,y);c.lineTo(x,y-r*2);c.lineTo(x+r,y);c.lineTo(x,y+r*2);c.fill()
    }
    for(let j=0;j<4;j++){
      c.fillStyle=[coral+'ab',gold+'d3',sea,sky][j]
      c.beginPath();c.moveTo(-595,303)
      for(let x=-595;x<620;x+=8)c.lineTo(x,124+j*34+Math.sin(.010*x+t+j)*24+Math.sin(.014*x-t)*16)
      c.lineTo(613,303);c.fill()
    }
    c.textAlign='center';c.textBaseline='middle';c.fillStyle=gold
    if(!gig.playing){
      c.font='bold 26px Arial'
      c.fillText('Y N U F E    /    L I V E',0,-123)
      c.font='900 83px "Microsoft YaHei",sans-serif'
      c.transform(1,-.039,-.072,1,0,-39)
      const name={sing:'校园歌手大赛',echo:'乐队接力',photo:'舞台抓拍'}[mode]
      c.fillStyle=sky;c.fillText(name,3,7)
      c.fillStyle='#fffae6';c.fillText(name,0,0)
      c.font='bold 24px "Microsoft YaHei",sans-serif'
      c.fillStyle=gold;c.fillText(AN?'安 宁  ·  鹏 云 舞 台':'龙 泉 路  ·  汇 文 舞 台',0,78)
    }else{
      for(let i=-22;i<=22;i++){
        const h=12+Math.abs(Math.cos(i*.23+t)*Math.sin(i*.18-3*t)*55)*(gig.envelope+gig.pulse*.44)
        c.fillStyle=i%3?'#ffe6baad':gold
        c.fillRect(i*14-4,-97-h*.5,8,h)
      }
      c.fillStyle='#fff9e1'
      c.font='900 italic 46px Arial'
      if(mode!=='photo')c.fillText('YNUFE  LIVE',0,10)
      for(let i=0;i<13;i++){
        c.lineWidth=1.8;c.strokeStyle=gold+'55'
        c.beginPath();c.arc(0,217,181+i*7+7*pulse,Math.PI,Math.PI*2);c.stroke()
      }
    }
    c.restore();map.needsUpdate=true
  }
  function render(gig){
    gig.lips=lips
    drums.visible=gig.playing&&gig.mode==='echo'
    for(const [i,lip] of lips.entries()){
      lip.visible=gig.playing&&!drums.visible
      const openness=(i===gig.spot?1:.67)*gig.envelope
      lip.scale.set(.034+.005*openness,.008+.027*openness,.009)
      drumLeds[i].scale.y=i===gig.spot?1+1.44*gig.pulse:1
    }
    paint(gig)
    for(const {beam,k,side,x} of lamps){
      const a=side*(.12+.27*Math.sin(gig.time*1.326+k*.91))
      beam.rotation.z=a;beam.position.x=x-2.45*Math.sin(a)
      beam.material.opacity=.066+gig.pulse*.042+gig.hit*.062
    }
  }
  return {set,render}
}

function concertCamera(gig,menu,photo){
  const {time:t}=gig,aspect=innerWidth/innerHeight,wide=aspect>1.18
  const portrait=aspect<.85
  let center=0
  let z=menu?(portrait?-2.26:.15):portrait?-4.24:-2.83
  let fov=menu?(portrait?69:51):portrait?65:45
  if(photo){
    center=photo.center
    z=portrait?-5.63:-4.8
    fov=portrait?58:40
  }
  if(gig.mode==='echo'&&!menu&&!portrait){
    z=-1.76;fov=51
  }
  const sweep=Math.sin(t*(menu?.43:.64))*(portrait?.46:1.44)
  const x=center*.62+sweep
  const y=menu?2.04+.31*Math.cos(t*.64):1.79+.35*Math.sin(t*.52)
  const target=photo?1.82:menu?2.87:2.08
  const reach=z+9.24
  gig.sx=menu&&wide?.5-($('gigTicket').offsetWidth+30)/(innerWidth*2):.5
  gig.sy=menu?(wide?.49:clamp((innerHeight-$('gigTicket').offsetHeight-26)/(2*innerHeight)+.034,.233,.46)):photo?.48:wide?.384:.377
  return {x,z,y,a:Math.atan2(center-x,reach),pitch:Math.atan2(target-y,Math.hypot(center-x,reach)),fov,spot:gig.spot,gig}
}
// The music clock owns timing. Rendering and input sample it independently.
function campusConcert(group,site,resetInput,finish){
  const box=$('concert'),stage=concertStage(group),pads=$('gigPads')
  const programs={
    sing:['校园歌手大赛','音符碰到横线时按对应一侧。按节奏计分，可跟唱，不开麦。','登台参赛'],
    echo:['乐队接力','先看乐队亮灯。轮到你时，跟着拍点按原顺序回放。','加入乐队'],
    photo:['舞台抓拍','镜头自动跟拍。两道取景框重合时按快门，留下最佳照片。','拿起相机']
  }
  const bank=new Map(),local=stageSongs.slice(),buttons=$$('[data-gig]',box)
  const gig={time:0,beats:0,hit:0,pulse:0,pose:0,spot:1,mode:'sing',theme:0}
  const intro='选择有权使用的本机歌曲，仅在设备上播放'
  let phase='off',mode='sing',index=0,song=local[0],serial=0,take,applause
  let chart,judge,buffer,t=0,reaction=-1,hit=-1,echoIndex=-1,light=-1,shown=-1
  let bestDelta=Infinity,photo,shutter=false,download
  const keyName=()=>['ynufe.stage.v1',M.school,mode,song.id].join(':')
  function record(score){
    if(song.id==='local')return 0
    let best=0
    try{
      best=Number(localStorage.getItem(keyName()))||0
      if(score>best)localStorage.setItem(keyName(),String(score))
    }catch{}
    return best
  }
  function change(state){
    phase=state;box.dataset.state=phase;box.dataset.program=mode
    gig.playing=phase==='live'||phase==='pause'
    const paused=phase==='pause',playing=phase==='live'
    const summary=phase==='result'
    box.hidden=phase==='off'
    $('gigTicket').hidden=playing||paused
    $('gigMenu').hidden=summary;$('gigSummary').hidden=!summary
    $('gigLive').hidden=!playing;$('gigRest').hidden=!paused
    $('gigPause').hidden=!playing
    $('gigStart').disabled=phase==='loading'
    $('gigHeading').textContent=programs[mode][0]
  }
  function menu(note){
    serial++;stop();resetInput()
    change('menu')
    song=local[index];gig.mode=mode;gig.theme=index
    gig.time=0;gig.spot=1;gig.pose=gig.hit=0
    photo=null;shutter=false;bestDelta=Infinity
    $('gigHint').textContent=programs[mode][1]
    $('gigStart').textContent=programs[mode][2]
    $('gigTitle').textContent=song.title
    $('gigArtist').textContent=song.by
    $('gigTrack').textContent='0'+(index+1)+' / 0'+local.length
    $('gigTempo').textContent=Math.round(song.bpm)+' BPM · '+Math.round(song.end)+' 秒'
    $('gigBest').textContent=song.id==='local'?'本机曲目':record()?'最高 '+record()+' 分':'未挑战'
    $('gigRecord').style.setProperty('--disc',['#fa6849','#119481','#a654e0','#ce8520','#496bee'][index])
    $('gigNote').textContent=note||(sound.musicOff?'当前音乐已静音，可点右上方开启':intro)
    buttons.forEach(b=>b.setAttribute('aria-pressed',String(mode===b.dataset.gig)))
  }
  async function load(file,progress,signal){
    if(bank.has(file))return bank.get(file)
    const decoded=await sound.stageBuffer(file,progress,signal)
    bank.set(file,decoded)
    return decoded
  }
  async function pick(){
    const file=$('gigFile').files[0]
    $('gigFile').value=''
    if(!file||phase!=='menu')return
    if(file.size>12*1024*1024)return menu('请选 12 MB 以内的音频，推荐 MP3')
    const rev=++serial
    change('loading');$('gigNote').textContent='正在本机分析节奏…'
    try{
      const data=await sound.stageBuffer(file)
      if(rev!==serial)return
      const end=Math.min(30,data.duration)
      if(end<14)return menu('歌曲太短了，请选至少 14 秒的音频')
      const tempo=stageTempo(data.getChannelData(0),data.sampleRate)
      local[4]={id:'local',title:file.name.replace(/\.[^.]+$/,''),file:'local',by:'我的选曲 · 估算节拍',...tempo,end,last:end-1.5}
      bank.set('local',data);index=4;menu('仅播放前 '+Math.round(end)+' 秒，退出礼堂即清除')
    }catch{if(rev===serial)menu('浏览器读不了这首歌，试试 MP3 或 WAV')}
  }
  function stop(){
    download?.abort();download=null
    take?.stop();applause?.stop()
    take=applause=null
  }
  function leave(){
    if(phase==='off')return
    serial++;stop();change('off')
    bank.delete('local');local.length=4;index=Math.min(index,3);song=local[index]
    buffer=photo=null;shutter=false
    $('gigFile').value='';$('gigTitle').textContent=''
    $('gigPausedTitle').textContent=''
    stage.set.visible=false;resetInput();sound.stage(false)
    $('play').classList.remove('inConcert')
    window.removeEventListener('blur',pause)
    document.removeEventListener('visibilitychange',hide)
    box.querySelector('.openSound').removeEventListener('click',pause,true)
  }
  function hide(){if(document.hidden)pause()}
  function open(){
    resetInput();sound.stage(true)
    stage.set.visible=true
    $('play').classList.add('inConcert')
    $('gigHall').textContent=site.name+' · 音乐节'
    window.addEventListener('blur',pause)
    document.addEventListener('visibilitychange',hide)
    box.querySelector('.openSound').addEventListener('click',pause,true)
    menu()
  }
  function pause(){
    if(phase!=='live')return
    t=Math.min(chart.end,take.time())
    stop();resetInput();change('pause')
    $('gigPausedTitle').textContent=song.title+' · '+Math.max(0,Math.ceil(chart.end-t))+' 秒'
  }
  function resume(){
    if(chart.end-t<.05){complete();return}
    change('live')
    take=sound.playStage(buffer,t,chart.end,false,song.id==='local'?.53:1)
  }
  function controls(){
    pads.replaceChildren()
    const echo=mode==='echo',camera=mode==='photo'
    $('gigEcho').hidden=!echo;$('gigFocus').hidden=!camera
    $('gigEcho').replaceChildren()
    const names=echo?['蓝','金','红']:camera?['快门']:['左','右']
    const keys=echo?['A','S','D']:camera?['空格']:['A','D']
    names.forEach((name,lane)=>{
      const p=document.createElement('button')
      p.className='gigPad'
      p.setAttribute('aria-label',name)
      p.innerHTML='<span class="gigLane"><i></i><i></i><i></i><i></i></span><span>'+name+'<kbd>'+keys[lane]+'</kbd></span>'
      p.onpointerdown=e=>{if(e.button===0){e.preventDefault();tap(lane)}}
      p.onclick=e=>{if(!e.detail)tap(lane)}
      pads.append(p)
    })
    $('gigReaction').textContent=''
    $('gigPoints').textContent='0 分';$('gigStreak').textContent='';$('gigLeft').textContent=''
  }
  async function start(){
    if(!['menu','result'].includes(phase))return
    const rev=++serial
    stop();change('loading');$('gigNote').textContent='正在准备音频…'
    download=new AbortController()
    try{
      const data=await load(song.file,value=>{
        if(rev===serial)$('gigNote').textContent='正在载入歌曲 '+Math.floor(value*100)+'% · 可以切歌'
      },download.signal)
      if(rev!==serial)return
      load('stage-cheers.mp3').catch(()=>{})
      buffer=data;chart=stageChart(song,mode);judge=stageJudge(chart)
      t=0;reaction=hit=-1;light=shown=echoIndex=-1
      photo=null;shutter=false;bestDelta=Infinity
      gig.time=gig.hit=gig.pose=0;gig.spot=1
      controls();resume()
      if(document.hidden||$('soundPanel').open)pause()
    }catch{if(rev===serial)menu('歌曲加载失败，请重试、切歌或使用本机音频')}
  }
  function complete(){
    stop();judge.advance(chart.end)
    const s=judge.stats,score=judge.score(),best=record(score)
    const quality=score>=90?0:score>=75?1:score>=55?2:3
    const rank={sing:['校园十佳歌手','人气歌手','新声入围','再练一首'],echo:['默契满分','节奏主力','乐队新秀','再听一遍'],photo:['封面摄影师','舞台特写奖','现场观察员','等下一个瞬间']}[mode][quality]
    change('result')
    $('gigStamp').textContent=(score>best&&song.id!=='local'?'个人新高 · ':'')+programs[mode][0]
    $('gigScore').textContent=score+' 分'
    $('gigRank').textContent=rank
    $('gigStats').textContent='精准 '+s.perfect+'　命中 '+s.good+'　漏拍 '+s.miss+'　连击 '+s.best+(s.extra?'　误触 '+s.extra:'')
    const rivals=AN?[['豆包',88],['嘉木',76],['阿岚',60]]:[['小满',87],['周弦',73],['小麦',56]]
    const place=1+rivals.filter(([,p])=>p>score).length
    $('gigReview').textContent=mode==='sing'?'模拟赛第 '+place+' 名 · '+rivals.map(([n,p])=>n+' '+p).join(' / '):mode==='echo'?(quality<2?'鼓点合上了，今晚的返场留给你。':'跟着金色拍点回放，记住灯亮的先后。'):photo?'已留下最接近高光时刻的一帧，做张明信片吧。':'等两道取景框重合，再按快门。'
    $('gigSave').hidden=!photo
    if(score>=55)finish(rank+' · '+score+' 分')
    if(score&&bank.has('stage-cheers.mp3'))applause=sound.playStage(bank.get('stage-cheers.mp3'),0,quality===0?4.9:2.3,true,.76)
    gig.spot=1;gig.pose=0;gig.hit=score?.92:0
  }

  function message(tag,when){
    reaction=when
    $('gigReaction').textContent=tag
  }
  function tap(lane){
    if(phase!=='live'||!pads.children[lane])return
    const when=take.time()
    judge.advance(when)
    const note=chart.notes[judge.next]
    const grade=judge.tap(lane,when)
    if(grade==='done')return
    if(grade==='perfect'||grade==='good'){
      hit=when;light=lane
      if(mode==='echo')gig.spot=lane
      const photoMode=mode==='photo'
      if(photoMode&&Math.abs(when-note.t)<bestDelta){
        bestDelta=Math.abs(when-note.t);shutter=true
      }
      sound.cue(photoMode?'pass':mode==='echo'?'bounce':'net',photoMode?.24:.145,mode==='echo'?.8+lane*.28:1.37)
      message(grade==='perfect'?(photoMode?'定格高光':'精准！'):(photoMode?'拍到了':'好拍'),when)
    }else message(grade==='wrong'?'换一边':'稍早了',when)
  }
  function lanes(){
    const look=1.34
    for(const [i,pad] of [...pads.children].entries()){
      const lane=pad.firstElementChild
      let shown=0
      for(let k=judge.next;k<chart.notes.length;k++){
        const n=chart.notes[k],dt=n.t-t
        if(dt>look)break
        if(n.lane!==i)continue
        const bar=lane.children[shown++]
        bar.hidden=false;bar.style.bottom=dt*100/look+'%'
      }
      for(;shown<lane.children.length;shown++)lane.children[shown].hidden=true
    }
    $('gigPrompt').textContent=t<2?'音符到横线时，按左或右':judge.next===chart.notes.length?'谢幕，听听掌声':'跟着节拍，落在线上'
  }
  function echo(){
    const i=chart.rounds.findLastIndex(r=>t>=r.demo-chart.beat*.55)
    const r=chart.rounds[Math.max(0,i)],track=$('gigEcho')
    if(shown!==i){
      track.replaceChildren()
      for(const lane of r.lanes)track.append(document.createElement('i'))
      shown=i
    }
    const demo=Math.floor((t-r.demo)/chart.beat),response=(t-r.reply)/chart.beat
    const teaching=response<-.65
    const cue=teaching?demo:Math.round(response)
    const playing=teaching&&demo>=0&&demo<r.lanes.length
    if(playing){
      gig.spot=r.lanes[demo]
      if(echoIndex!==i*10+demo){
        echoIndex=i*10+demo
        sound.cue('bounce',.34,.8+gig.spot*.28)
      }
    }
    $('gigPrompt').textContent=teaching?'先听我演奏':response>r.lanes.length-.46?'下一段准备':'该你了，按刚才的顺序'
    for(const [k,dot] of [...track.children].entries()){
      dot.className=teaching&&k<=demo?'lit lane'+r.lanes[k]:!teaching&&k===cue?'beat':''
      dot.textContent=teaching&&k<=demo?['蓝','金','红'][r.lanes[k]]:k+1
    }
    if(playing)light=r.lanes[demo]
    return playing
  }
  function follow(){
    const notes=chart.notes
    const near=notes.reduce((a,b)=>Math.abs(t-a.t)<Math.abs(t-b.t)?a:b)
    const dt=t-near.t
    const next=notes.findIndex(n=>n.t>t)
    let center=(near.lane-1)*4.5
    if(next>0){
      const a=notes[next-1],b=notes[next],u=clamp((t-a.t-.35)/(b.t-a.t-.7),0,1)
      center=(a.lane-1+(b.lane-a.lane)*u*u*(3-2*u))*4.5
    }
    gig.spot=near.lane;gig.pose=Math.max(0,1-Math.abs(dt)*1.9)
    $('gigFocus').lastElementChild.style.transform='scale('+(1+clamp(-dt*.88,-.52,1.2))+')'
    $('gigFocus').classList.toggle('locked',Math.abs(dt)<.39)
    $('gigPrompt').textContent=Math.abs(dt)<.39?'现在，按快门！':'等取景框重合'
    return {center}
  }
  function frame(dt){
    const playing=phase==='live'
    let target=null,demo=false
    if(playing){
      if($('soundPanel').open)pause()
      else{
        t=take.time()
        if(judge.advance(t))message('错过一拍',t)
        if(t>=chart.end)complete()
        else{
          gig.time=t
          gig.hit=clamp(1-(t-hit)*1.81,0,1)
          if(mode==='sing')lanes()
          if(mode==='echo')demo=echo()
          if(mode==='photo')target=follow()
          for(const [i,pad] of [...pads.children].entries())pad.classList.toggle('flash',i===light&&(demo||t-hit<.15))
          if(t-reaction>.47)$('gigReaction').textContent=''
          $('gigPoints').textContent=judge.score()+' 分'
          $('gigStreak').textContent=judge.stats.combo+' 连击'
          $('gigLeft').textContent=Math.ceil(chart.end-t)+' s'
          $('gigProgress').firstElementChild.style.transform='scaleX('+clamp(t/chart.end,0,1)+')'
        }
      }
    }else if(phase!=='pause'){
      gig.time+=dt;gig.hit=Math.max(0,gig.hit-dt*.47)
    }
    gig.beats=(gig.time-song.offset)*song.bpm/60
    gig.pulse=Math.pow(.5+.5*Math.cos(gig.beats*Math.PI*2),3)
    gig.envelope=0
    if(gig.playing&&buffer){
      const audio=buffer.getChannelData(0),at=Math.floor(t*buffer.sampleRate)
      let sum=0
      for(let k=at;k<Math.min(at+1600,audio.length);k+=8)sum+=audio[k]*audio[k]
      gig.envelope=clamp(Math.sqrt(sum/200)*6.8-.12,0,1)
    }
    stage.render(gig)
    return concertCamera(gig,phase==='result'||phase==='menu'||phase==='loading',target)
  }
  function afterRender(){
    if(!shutter)return
    shutter=false
    photo??=document.createElement('canvas')
    photo.width=V.canvas.width;photo.height=V.canvas.height
    photo.getContext('2d').drawImage(V.canvas,0,0)
  }
  function key(e){
    const code=e.code
    if(code==='Escape'||code==='KeyP'&&['pause','live'].includes(phase)){
      e.preventDefault()
      if(!e.repeat){
        if(phase==='live')pause()
        else if(phase==='pause')resume()
        else if(phase==='result')menu()
        else leave()
      }
    }else if(phase==='live'){
      const lanes={KeyA:0,ArrowLeft:0,KeyD:mode==='echo'?2:1,ArrowRight:mode==='echo'?2:1,KeyS:1,ArrowDown:1,Space:0}
      if(code in lanes){
        e.preventDefault()
        if(!e.repeat&&(mode!=='photo'||code==='Space'))tap(lanes[code])
      }
    }
  }
  for(const b of buttons)b.onclick=()=>{mode=b.dataset.gig;menu()}
  $('gigPrev').onclick=()=>{index=(index+local.length-1)%local.length;menu()}
  $('gigNext').onclick=()=>{index=(index+1)%local.length;menu()}
  $('gigLocal').onclick=()=>{if(phase==='loading')menu();$('gigFile').click()}
  $('gigFile').onchange=pick
  $('gigStart').onclick=$('gigReplay').onclick=start
  $('gigPause').onclick=pause;$('gigResume').onclick=resume
  $('gigBack').onclick=$('gigAnother').onclick=()=>menu()
  $('gigLeave').onclick=leave
  $('gigExit').onclick=()=>phase==='live'?pause():leave()
  return {open,close:leave,frame,key,afterRender,get photo(){return photo},get active(){return phase!=='off'}}
}
// A round serving station in the aisle. All table meshes share the lifetime of the room.
function kitchenTable(room,site){
  const table=new T.Group(),bowl=new T.Group()
  table.position.set(0,.88,-4.5);table.visible=false;table.add(bowl);room.add(table)
  const pi=Math.PI,clay='#f9f0d9',glaze='#'+site.color
  const [,soupName,riceName]=site.topic
  const fill=new T.MeshPhongMaterial({shininess:16,specular:0x292523})
  const box=new T.BoxGeometry(),ball=new T.SphereGeometry(1,12,8),disk=new T.CylinderGeometry(1,1,1,42)
  const foliage=new T.Object3D(),rice=new T.Group(),noodles=new T.Group(),ladle=new T.Group()
  const sides=Array.from({length:4},()=>new T.Group())
  bowl.add(rice,noodles,...sides);table.add(ladle)
  function put(parent,geo,color,x,y,z,w=1,h=1,d=1){
    const m=new T.Mesh(geo,new T.MeshPhongMaterial({color,shininess:22,specular:0x382f25}))
    m.position.set(x,y,z);m.scale.set(w,h,d);parent.add(m)
    return m
  }
  function ring(parent,r,y,c,thick=.002){
    const m=put(parent,new T.TorusGeometry(r,thick,6,64),c,0,y,0)
    m.rotation.x=pi/2;return m
  }
  function batch(parent,geo,items){
    const set=new T.InstancedMesh(geo,fill,items.length)
    items.forEach(([c,x,y,z,w,h,d,a=0,b=0,roll=0],i)=>{
      foliage.position.set(x,y,z);foliage.scale.set(w,h,d)
      foliage.rotation.set(a,b,roll);foliage.updateMatrix()
      set.setMatrixAt(i,foliage.matrix);set.setColorAt(i,new T.Color(c))
    })
    parent.add(set)
  }
  // Lacquer tray, bamboo mat, chopsticks and a cup of dark tea.
  put(table,disk,'#77402c',0,-.037,0,.838,.074,.838)
  put(table,disk,'#b57749',0,.001,0,.817,.003,.817)
  put(table,disk,'#603223',0,-.44,0,.143,.824,.143)
  ring(table,.808,.001,'#e4ad68',.006)
  const lines=[]
  for(let n=-39;n<=39;n++){
    const z=n*.019
    lines.push([['#c68f53','#cd9355','#d49e63','#c68c4c'][Math.abs(n)%4],0,.003,z,Math.sqrt(.63-z*z)*2,.006,.0184])
  }
  batch(table,box,lines)
  put(table,box,site.an?'#194441':'#953326',0,.015,.013,.765,.024,.628)
  put(table,box,'#dbaf73',0,.029,.013,.746,.007,.608)
  const mat=[]
  for(let i=0;i<37;i++)mat.push([i%2?'#e3bb83':'#f6d39d',i*.02-.36,.033,.013,.019,.002,.605])
  for(const k of [-1,1]){
    mat.push(['#86442d',0,.0345,.013+k*.285,.735,.001,.008])
    for(let j=0;j<14;j++)mat.push(['#a76b3c',j*.051-.329,.035,.013+k*.27,.021,.001,.006])
  }
  batch(table,box,mat)
  // Contact shadows have soft edges that stay on the mat when the view moves.
  const shade=document.createElement('canvas');shade.width=shade.height=128
  const ctx=shade.getContext('2d'),g=ctx.createRadialGradient(64,64,0,64,64,64)
  for(const [p,a] of [[0,.9],[.56,.67],[.8,.24],[1,0]])g.addColorStop(p,'rgba(59,20,7,'+a+')')
  ctx.fillStyle=g;ctx.fillRect(0,0,128,128)
  const matShadow=new T.MeshBasicMaterial({map:new T.CanvasTexture(shade),transparent:true,depthWrite:false})
  for(const [x,z,w,h] of [[.012,.021,.472,.45],[-.297,-.156,.164,.157],[.304,.057,.099,.539]]){
    const m=new T.Mesh(new T.PlaneGeometry(w,h),matShadow)
    m.position.set(x,.036,z);m.rotation.x=-pi/2;table.add(m)
  }
  put(table,box,glaze,.304,.054,-.069,.094,.034,.034).rotation.y=.065
  const sticks=[]
  for(const k of [-1,1]){
    const x=.307+k*.013
    sticks.push(['#59241a',x,.074,.019,.013,.013,.461,.091,.056])
    for(const z of [.153,.16,.203])sticks.push(['#ffc45b',x+z*.056,.074-z*.091,.019+z,.014,.014,.004,.091,.056])
  }
  batch(table,box,sticks)
  const cup=new T.Group()
  cup.position.set(-.307,.036,-.165);table.add(cup)
  put(cup,new T.CylinderGeometry(.061,.046,.132,36),clay,0,.066,0)
  put(cup,disk,'#6f2e0d',0,.1325,0,.057,.001,.057);ring(cup,.060,.132,glaze,.003)
  ring(cup,.056,.089,glaze,.002)
  put(cup,ball,'#df923c',-.024,.134,-.026,.016,.0008,.004).rotation.y=.55
  // Foot ring, cobalt bands, the rolled lip and the inside of the porcelain bowl.
  bowl.position.y=.037
  const profile=[[0,0],[.105,0],[.111,.003],[.111,.014],[.14,.021],[.168,.038],[.19,.062],[.204,.091],[.215,.139],[.22,.144],[.22,.15],[.209,.15],[.201,.111],[.187,.075],[.165,.05],[.097,.027],[0,.027]]
  put(bowl,new T.LatheGeometry(profile.map(([x,y])=>new T.Vector2(x,y)),72),clay,0,0,0)
  ring(bowl,.22,.149,glaze,.0036);ring(bowl,.216,.136,glaze,.0019);ring(bowl,.203,.09,glaze,.0023)
  const petals=[]
  for(let i=0;i<22;i++)for(const k of [-1,1]){
    const a=(i*2+k*.24)*pi/22
    petals.push([glaze,.21*Math.sin(a),.112,.21*Math.cos(a),.006,.015,.0024,0,a,k*.54])
  }
  batch(bowl,ball,petals)
  // Keep the grains and ingredients deterministic when the station is reopened.
  let seed=1937+site.id
  function rand(){seed=Math.imul(48271,seed)>>>0;return seed/4294967296}
  put(rice,ball,'#fff1ce',0,.121,0,.199,.054,.199)
  const grains=[]
  for(let i=0;i<445;i++){
    const a=i*2.4,r=.193*Math.sqrt(i/445),y=.121+.054*Math.sqrt(1-(r/.199)**2)
    grains.push([['#fffaf2','#efddb9','#fff6df'][i%3],r*Math.sin(a),y,r*Math.cos(a),.007,.005,.012,0,rand()*pi])
  }
  batch(rice,ball,grains)
  const broth={'豆汤米线':'#d6a54b','罐罐米线':'#a23d19','豆花米线':'#d97031','大理饵丝':'#945521','凉拌卷粉':'#8a3218','过桥米线':'#bd711e','大酥牛肉面':'#813920','焖肉米线':'#a65923','小锅米线':'#b64c16'}
  const soup=put(noodles,disk,broth[soupName],0,.126,0,.198,.016,.198)
  const floats=[]
  if(soupName==='凉拌卷粉'){
    const rolls=[]
    for(let i=0;i<9;i++){
      const x=(i-4)*.036
      rolls.push([i%2?'#f4e0b6':'#fff1d0',x,.148,0,.021,Math.sqrt(.033-x*x)*1.78,.017,pi*.5,.08])
    }
    batch(noodles,new T.CylinderGeometry(1,1,1,12),rolls)
  }else for(let j=0;j<13;j++){
    const r=.048+j*.0084,a=rand()*pi*2
    const points=[]
    for(let n=0;n<33;n++){
      const t=2*pi*n/33+a,f=r*(.97+.06*Math.sin(5*t+a))
      points.push(new T.Vector3(Math.cos(t)*f+.021*Math.cos(a),.141+.007*Math.sin(4*t+a),Math.sin(t)*f+.026*Math.sin(a)))
    }
    const thick=soupName.includes('饵丝')?.007:soupName.includes('牛肉面')?.006:.0046
    put(noodles,new T.TubeGeometry(new T.CatmullRomCurve3(points,true),54,thick,5,true),j%2?'#ffdc93':'#fff7d9',0,0,0)
  }
  for(let i=0;i<69;i++){
    const a=i*2.4,r=.07+.122*rand(),k=.004*rand()+.002
    floats.push([i%3?'#ffb524':'#b54018',r*Math.cos(a),.138,r*Math.sin(a),k,.002,k])
  }
  batch(noodles,ball,floats)
  // Each main has its own centre topping, separate from the optional extras.
  function centre(parent,name){
    const pieces=[],blocks=[]
    for(let i=0;i<12;i++){
      const a=i*2.4,r=.085*Math.sqrt(i/12)
      const x=r*Math.cos(a),z=r*Math.sin(a),y=.178+(12-i)*.0016
      if(/洋芋|菠萝|豆花|焖肉|牛肉/.test(name)){
        const color=/洋芋/.test(name)?'#d08727':/菠萝/.test(name)?'#fbc535':/豆花/.test(name)?'#fff0c5':'#8c3917'
        blocks.push([color,x,y,z,.038,.032,.043,rand()*.4,a,.14])
        if(/菠萝/.test(name))pieces.push(['#b92e0a',x,y+.017,z,.009,.01,.008])
      }else if(/菇/.test(name)){
        pieces.push([i%3?'#633123':'#a66432',x,y+.008,z,.025,.015,.032,.2,a,.3])
        if(i%2)blocks.push(['#f0d1a4',x,y+.021,z,.006,.004,.021,0,a])
      }else if(i<5){
        const z0=(i-2)*.029
        const color=name.includes('烤肉')?'#ae4320':name.includes('鱼')?'#d4995b':name.includes('鸡')?'#e29944':'#ba5e2f'
        pieces.push([color,z0*.38,.181,z0,.073,.018,.024,.21,-.19,.14])
        if(name.includes('鱼'))blocks.push(['#823c1d',z0*.38,.199,z0,.019,.003,.004,0,-.8])
      }
    }
    if(pieces.length)batch(parent,ball,pieces)
    if(blocks.length)batch(parent,box,blocks)
  }
  centre(noodles,soupName);centre(rice,riceName)
  const garnish=[]
  for(let i=0;i<52;i++){
    const a=rand()*pi*2,r=rand()*.096
    garnish.push([['#32612b','#9cc439','#f1d177'][i%3],Math.cos(a)*r,.201+rand()*.006,r*Math.sin(a),.008,.005,.013,.2,a])
  }
  batch(bowl,box,garnish)
  const egg=sides[0]
  put(egg,ball,'#eba242',0,0,0,.082,.017,.071)
  put(egg,ball,'#fff7dc',0,.007,0,.08,.017,.07)
  put(egg,ball,'#ff9303',.006,.021,-.003,.036,.028,.035)
  put(egg,ball,'#fff9bb',-.006,.047,.001,.009,.002,.006)
  const leaves=[]
  for(let i=0;i<10;i++){
    const a=i*2.4,r=.054*rand()
    leaves.push([['#407320','#79ac23','#abc83a'][i%3],Math.cos(a)*r,.004*i,r*Math.sin(a),.028,.014,.057,.23,a,.24])
    leaves.push(['#d8ed71',Math.cos(a)*r,.004*i+.014,r*Math.sin(a),.003,.002,.044,.23,a,.24])
  }
  batch(sides[1],ball,leaves)
  const tofu=[]
  for(let j=0;j<6;j++){
    const x=j%3*.041-.04,z=Math.floor(j/3)*.043-.023
    tofu.push(['#d89636',x,0,z,.039,.036,.04,0,j*.12,.13])
    tofu.push(['#ffe3a1',x,.019,z,.035,.003,.035,0,j*.12,.13])
  }
  batch(sides[2],box,tofu)
  const cuts=[]
  for(let j=0;j<15;j++){
    const a=2.4*j,r=.052*Math.sqrt((j+1)/15)
    cuts.push([j%3?'#d6220b':'#ff5311',Math.cos(a)*r,.006*(j%4),Math.sin(a)*r,.016,.017,.016,1.5,a])
  }
  batch(sides[3],new T.TorusGeometry(.67,.31,6,12),cuts)
  const lift=[0,0,0,0]
  sides.forEach((g,i)=>{
    g.position.set(i%2?.086:-.086,.179,i>1?-.088:.091)
    g.rotation.set(i>1?.2:-.18,-.28,i%2?-.19:.19);g.visible=false
  })
  const sauce=new T.Group();bowl.add(sauce)
  const drops=[]
  for(let n=0;n<50;n++){
    const a=n*2.399,r=.061+.091*Math.sqrt((n+1)/50)
    drops.push([n%3?'#8b3416':'#bc5516',r*Math.sin(a),.182-.022*(r/.15)**2,r*Math.cos(a),.01,.005,.019,0,a])
  }
  batch(sauce,ball,drops)
  put(ladle,ball,'#516169',0,0,0,.071,.038,.069)
  put(ladle,ball,'#913916',0,.017,0,.068,.031,.063)
  put(ladle,box,'#99704a',.195,.105,0,.36,.023,.033).rotation.z=.46
  const stream=put(table,disk,'#c36b1b',0,.28,0,.006,.142,.006)
  const mist=[]
  for(let i=0;i<4;i++){
    const curve=new T.CatmullRomCurve3(Array.from({length:12},(_,j)=>new T.Vector3(Math.sin(j*.59+i)*.013,j*.01,0)))
    const plume=put(bowl,new T.TubeGeometry(curve,16,.003,5,false),'#fffbed',0,.19,0)
    plume.material.transparent=true;plume.material.depthWrite=false;mist.push(plume)
  }
  function frame(dt,t,amount,held){
    const flow=amount/100
    soup.position.y=.126+flow*.009
    sauce.visible=flow>0;sauce.scale.set(Math.sqrt(flow),1,Math.sqrt(flow))
    for(const [i,g] of sides.entries())if(g.visible){
      lift[i]=Math.min(1,lift[i]+dt*4.2)
      g.position.y=.179+.171*(1-lift[i])**2
      g.scale.setScalar(.76+lift[i]*.24+.09*Math.sin(lift[i]*pi))
    }
    mist.forEach((o,i)=>{
      const f=(t*.62+i*.25)%1
      o.position.set(.117*Math.sin(i*12+f),.204+.11*f,.112*Math.cos(i*8))
      o.material.opacity=.155*Math.sin(pi*f)
    })
    const offset=Math.sin(t*5.33)*.079
    ladle.visible=stream.visible=held
    ladle.position.set(offset+.04,.405,-.014)
    ladle.rotation.z=.566
    stream.position.x=offset
    const aspect=innerWidth/innerHeight
    const side=aspect>=1.14
    const sx=side?(innerWidth-$('mealDock').offsetWidth-12)/(2*innerWidth):.5
    const v=side?Math.max(.763,.79/(aspect*sx*2)):Math.max(1.09,.73/aspect)
    const angle=.736+Math.sin(t*.63)*.013,distance=.897
    return {x:0,z:table.position.z+distance*Math.cos(angle),a:0,y:1.024+distance*Math.sin(angle),pitch:-angle,
      fov:Math.atan(v/(2*distance))*360/pi,meal:{sx,sy:side?.528:.46}}
  }
  return {frame,visible:on=>table.visible=on,choose:i=>{noodles.visible=!i;rice.visible=!!i},
    extra(i,on){sides[i].visible=on;lift[i]=0}}
}
// Three orders per shift. The two mains come from this canteen's own menu.
const extraFood=['煎蛋','青菜','豆腐','辣椒']
const kitchenGuests=[
  ['早八小周','下课铃还没响，我的胃先打铃了。','这碗能把我从早八救回来！'],
  ['球场阿哲','刚跑完两圈，胃口领先我半圈。','下一场进球，算你一个助攻。'],
  ['摄影社小夏','等一下，筷子先别动，手机先吃。','今天的封面就它了。'],
  ['图书馆阿宁','复习到第三页，开始背菜单了。','这个重点，我记住了！'],
  ['校乐队小天','刚排完练，还缺点吃饭的节奏。','给今天的大厨来一段鼓掌独奏。'],
  ['社团小米','我不纠结了，今天听饭搭子的。','下回得带室友来蹲你的窗口。'],
  ['滑板社阿果','刹车还没学会，到食堂倒是很准。','这份我能稳稳端回去。'],
  ['选修课小陶','刚捏完一只碗，想给它找个榜样。','下次陶艺课照着这个捏！'],
  ['财务班小钱','算好了，今天还有一顿大餐的预算。','把这份快乐记到收入里。']
]
function kitchenOrder(id,round){
  const pick=(id+round*5)%kitchenGuests.length
  const base=(Math.floor(id/4)+round)%2,low=[21,46,71][(id*2+round)%3]
  const a=(id+round*3)%4,b=(a+1+id%3)%4
  return {guest:kitchenGuests[pick],base,low,high:low+15,extras:round===0?[a]:[a,b]}
}
function kitchenMark(order,dish,chosen,amount){
  if(dish!==order.base)return '主食没对上'
  const missing=order.extras.find(i=>!chosen.has(i))
  if(missing!=null)return '忘记加'+extraFood[missing]+'啦'
  if(chosen.size>order.extras.length)return '多放了一样配菜'
  return amount<order.low?'汤汁少了一点':amount>order.high?'汤汁多了一点':''
}
const mealScores=new Map()
function kitchenBest(site,stars=0){
  const k='ynufe.meal.1.'+site.name
  let best=Math.max(mealScores.get(k)||0,stars)
  try{
    const last=clamp(Number(localStorage.getItem(k))||0,0,3)
    best=Math.max(best,last)
    if(last<best)localStorage.setItem(k,String(best))
  }catch{}
  mealScores.set(k,best)
  return best
}
function kitchenPlaces(){return openRooms.filter(s=>s.type==='food')}
function visitKitchen(site){
  const list=kitchenPlaces()
  if(!site)site=list.find(s=>kitchenBest(s)<3)||list[0]
  visitRoom(site)
  game.rooms.openKitchen()
}
function canteenShift(room,site,resetInput,finish){
  const stage=kitchenTable(room.group,site)
  const screen=$('kitchen'),mains=$$('[data-main]',screen),extras=$$('[data-extra]',screen)
  const pour=$('mealPour'),food=site.topic.slice(1),chosen=new Set()
  let phase='off',order,seed,round,stars,dish,amount,held,started,pouring,t=0
  function state(next){
    phase=next;screen.dataset.state=next;screen.hidden=next==='off'
    $('mealActions').hidden=next!=='cook'
    $('mealReview').hidden=next!=='review'&&next!=='done'
    $('mealResume').hidden=next!=='pause'
    $('mealPause').hidden=next!=='cook'
    $('mealAgain').hidden=next!=='done'
    $('mealNext').textContent=next==='done'?'换个食堂':'下一单'
  }
  function readout(){
    $('mealLevel').style.width=amount+'%'
    const n=Math.round(amount)
    $('mealAmount').textContent=n+' ml'
    $('mealMeter').dataset.hit=n>=order.low&&n<=order.high?'yes':'no'
    $('mealReset').disabled=!amount
    $('mealServe').disabled=!amount||held
  }
  function choose(n){
    dish=n;mains.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===n)))
    stage.choose(n)
  }
  function toggle(n){
    if(chosen.has(n))chosen.delete(n);else chosen.add(n)
    extras[n].setAttribute('aria-pressed',String(chosen.has(n)))
    stage.extra(n,chosen.has(n))
  }
  function prepare(){
    state('cook');order=kitchenOrder(seed,round)
    for(const i of chosen)toggle(i)
    choose(0);amount=0;held=false
    $('mealGuest').textContent=order.guest[0]
    $('mealLine').textContent=order.guest[1]
    $('mealOrder').textContent=food[order.base]+'  ·  '+order.extras.map(i=>extraFood[i]).join(' ＋ ')
    $('mealDose').textContent='浇汁 '+order.low+'–'+order.high+' ml'
    $('mealTarget').style.left=order.low+'%'
    $('mealProgress').textContent='第 '+(round+1)+' / 3 单'
    $('mealStars').textContent='★'.repeat(stars)+'☆'.repeat(3-stars)
    readout()
  }
  function open(){
    resetInput();stage.visible(true);$('play').classList.add('inKitchen')
    $('mealHall').textContent=site.name+' · 掌勺日'
    for(const [i,b] of mains.entries())b.querySelector('span').textContent=food[i]
    seed=site.id+Math.floor(Math.random()*72);stars=round=0
    window.addEventListener('blur',pause)
    document.addEventListener('visibilitychange',hide)
    screen.querySelector('.openSound').addEventListener('click',pause,true)
    prepare()
  }
  function end(){
    if(phase==='off')return
    release();state('off');stage.visible(false);resetInput()
    $('play').classList.remove('inKitchen')
    window.removeEventListener('blur',pause)
    document.removeEventListener('visibilitychange',hide)
    screen.querySelector('.openSound').removeEventListener('click',pause,true)
    document.removeEventListener('keyup',up)
    if(pour.hasPointerCapture(pointer))pour.releasePointerCapture(pointer)
  }
  function hide(){if(document.hidden)pause()}
  function pause(){
    if(phase!=='cook')return
    release();state('pause')
  }
  function press(){
    if(held||phase!=='cook'||amount>=100)return
    held=true;started=t;readout();pouring=sound.cue('broth',.73)
  }
  function release(){
    if(!held)return
    held=false
    if(pouring){
      const now=pouring.node.context.currentTime
      pouring.amp.gain.setTargetAtTime(0,now,.016)
      pouring.node.stop(now+.08)
      pouring=null
    }
    if(t===started)amount=Math.min(100,amount+3)
    readout()
  }
  function up(e){if(e.code==='Space')release()}
  function serve(){
    if(phase!=='cook'||held||!amount)return
    const issue=kitchenMark(order,dish,chosen,Math.round(amount))
    if(!issue)stars++
    const last=round===2
    state(last?'done':'review')
    $('mealStars').textContent='★'.repeat(stars)+'☆'.repeat(3-stars)
    $('mealReviewTitle').textContent=issue||'刚刚好！'
    $('mealReply').textContent=issue?'这份我也带走了，下次记得看小票呀。':order.guest[2]
    $('mealStarsEnd').hidden=!last
    if(last){
      const best=kitchenBest(site,stars)
      const count=kitchenPlaces().filter(s=>kitchenBest(s)===3).length
      $('mealStarsEnd').textContent='本轮 '+stars+' 星  ·  本店最佳 '+best+' 星  ·  本校区满星 '+count+' / '+kitchenPlaces().length
      if(stars)finish('掌勺日 · '+stars+' 星')
    }
    sound.cue(issue?'bowl':'bell',.7)
  }
  function next(){
    if(phase==='review'){round++;prepare()}
    else if(phase==='done'){
      const list=kitchenPlaces(),i=list.indexOf(site)
      end();visitKitchen(list[(i+1)%list.length])
    }
  }
  let pointer=-1
  for(const [i,b] of mains.entries())b.onclick=()=>{choose(i);sound.cue('bowl',.55)}
  for(const [i,b] of extras.entries())b.onclick=()=>{toggle(i);sound.cue('bounce',.21,1.34)}
  pour.onpointerdown=e=>{
    if(e.button||held)return
    pointer=e.pointerId;pour.setPointerCapture(pointer);press()
  }
  pour.onlostpointercapture=pour.onpointerup=pour.onpointercancel=e=>{if(e.pointerId===pointer)release()}
  pour.onclick=e=>{if(!e.detail){press();release()}}
  $('mealServe').onclick=serve
  $('mealReset').onclick=()=>{release();amount=0;readout()}
  $('mealNext').onclick=next
  $('mealExit').onclick=end
  $('mealAgain').onclick=()=>{seed+=7;stars=round=0;prepare()}
  $('mealPause').onclick=pause
  $('mealResume').onclick=()=>state('cook')
  function key(e){
    if(e.code==='Escape'){e.preventDefault();if(!e.repeat)end();return}
    if(e.code==='KeyP'){
      if(!e.repeat){if(phase==='pause')state('cook');else pause()}
      return
    }
    if(phase!=='cook')return
    if(!['Digit1','Digit2','KeyA','KeyS','KeyD','KeyF','KeyR','Space','Enter'].includes(e.code))return
    e.preventDefault()
    if(e.repeat)return
    if(e.code==='Space'){document.addEventListener('keyup',up);press()}
    else if(e.code==='Enter')serve()
    else if(e.code==='KeyR')$('mealReset').click()
    else if(e.code.startsWith('Digit'))mains[+e.code.slice(-1)-1].click()
    else extras['ASDF'.indexOf(e.code.slice(-1))].click()
  }
  function frame(dt){
    if(phase==='pause')dt=0
    t+=dt
    if(held){
      amount=Math.min(100,amount+dt*45)
      if(amount===100)release()
      readout()
    }
    return stage.frame(dt,t,amount,held)
  }
  function dispose(){
    end()
    for(const b of $$('#mealDock button, #mealPause, #mealExit'))b.onclick=null
    pour.onpointerdown=pour.onlostpointercapture=pour.onpointerup=pour.onpointercancel=null
  }
  return {open,dispose,frame,key,get active(){return phase!=='off'}}
}
// Draw the silk in local kite coordinates. Each side is rigged to a flexible
// bowed spar, with a pair of free cloth ribbons and a load-bearing bridle.
const kiteNames=['云锦蝶','小锦鲤','报春燕']
const kiteTails=[['#0053aa','#3bddd4','#ffb541'],['#e7351e','#ff962e','#ffebbb'],['#133b68','#ff6654','#ffc653']]
function kiteSilk(kind){
  const pic=document.createElement('canvas');pic.width=pic.height=1024
  const c=pic.getContext('2d'),dark=['#0a2248','#8d2424','#102e50'][kind],cream='#fff5cc',gold='#ffbf55'
  c.translate(512,512);c.scale(1,-1);c.lineJoin=c.lineCap='round'
  function paint(path,color,edge,width=4){
    const p=new Path2D(path)
    if(color){c.fillStyle=color;c.fill(p)}
    if(edge){c.lineWidth=width;c.strokeStyle=edge;c.stroke(p)}
    return p
  }
  function oval(x,y,a,b,color,r=0){
    c.beginPath();c.ellipse(x,y,a,b,r,0,2*Math.PI);c.fillStyle=color;c.fill()
  }
  function gradient(colors){
    const g=c.createLinearGradient(0,-400,146,400)
    colors.forEach((v,i)=>g.addColorStop(i/(colors.length-1),v));return g
  }
  function eye(x,y,r){
    for(const [k,col] of [[1,dark],[.88,gold],[.77,cream],[.66,'#f56835'],[.51,dark],[.28,'#258bd0']])oval(x,y,k*r,k*r,col)
    oval(x-r*.18,y+r*.21,.145*r,.145*r,'#ffffff')
  }
  for(const s of [1,-1]){
    c.save();c.scale(s,1)
    if(kind===0){
      const wing=paint('M0 110 Q172 338 421 407 Q514 418 471 302 Q464 235 425 198 Q445 127 361 86 Q365 16 266 -11 Q344 -51 308 -134 Q276 -157 288 -197 Q250 -268 181 -244 Q163 -288 129 -273 Q91 -439 44 -399 Q78 -323 39 -252 L0 -126Z',dark,cream,5)
      c.save();c.clip(wing)
      const sea=gradient(['#065da1','#2387db','#29ede0','#0a78ca'])
      for(const shape of [
        'M18 82 Q137 280 374 358 Q277 251 77 113Z',
        'M45 81 C142 120 354 320 403 318 Q463 228 142 91Z',
        'M50 60 Q322 153 384 204 Q388 102 248 79 L75 43Z',
        'M37 32 L340 85 Q307 -2 199 16 L47 22Z',
        'M24 7 Q257 29 274 -86 Q241 -198 194 -186 Q143 -261 112 -208 Q61 -301 24 7Z'
      ])paint(shape,sea,'#126ea7',5)
      for(let i=0;i<12;i++){
        const a=i*.143+.03
        oval(372*Math.cos(a)+53,343-313*Math.sin(a),8,16,cream,-.44-i*.06)
      }
      paint('M75 154 Q194 264 357 324 Q256 287 123 155Z','#d2ffff')
      paint('M27 265 Q-5 172 17 100 C31 183 86 241 151 266',null,dark,7)
      for(let i=0;i<5;i++)oval(75+40*i,-65-191*Math.sin(.8+i*.46),9,15,i%2?cream:gold,.1+i*.34)
      eye(177,-108,65);eye(335,230,36)
      c.restore()
      paint('M7 117 Q40 283 107 294',null,dark,8);oval(108,294,10,14,gold,.3)
    }else if(kind===1){
      const fins=paint('M70 166 Q246 219 435 137 Q407 106 410 84 Q383 63 375 34 Q305 -36 122 -58 L8 -115Z',gradient(['#b70424','#fa3c19','#ffc545']),dark,8)
      c.save();c.clip(fins)
      for(let i=0;i<10;i++)paint('M91 146 Q268 '+(185-i*15)+' 435 '+(155-i*23),null,i%2?cream:gold,i%2?5:10)
      c.restore()
      paint('M15 -198 C103 -251 280 -225 337 -429 Q197 -341 78 -428 L0 -363Z','#ee341d',dark,9)
      for(let i=0;i<5;i++)paint('M34 -251 Q'+(115+i*17)+' -294 '+(99+i*47)+' -381',null,i%2?cream:gold,6)
      paint('M38 343 Q207 437 243 331 Q267 262 308 334',null,dark,12)
      paint('M38 343 Q207 437 243 331 Q267 262 308 334',null,gold,6)
    }else{
      paint('M0 104 Q162 250 474 343 Q426 286 397 227 L451 250 Q389 146 327 103 L378 110 Q275 -5 216 -41 L256 -47 Q138 -81 94 -125 L0 -111Z',gradient(['#091935','#0d3669','#1f6c85']),cream,6)
      for(let i=0;i<5;i++){
        const x=446-i*51,y=320-i*85
        paint('M67 '+(122-i*44)+' Q185 '+(181-i*37)+' '+x+' '+y+' Q'+(x*.76)+' '+(y-74)+' 85 '+(99-i*43)+'Z',[cream,'#34bfcb','#3da4c7','#117494','#6cdacf'][i],dark,6)
      }
      for(let i=0;i<6;i++)oval(105+i*41,128+i*22,6,7,gold)
      paint('M0 -83 C90 -177 171 -359 290 -438 Q108 -356 0 -231Z',dark,cream,6)
      paint('M54 -188 Q248 -440 233 -395 L75 -249Z','#ee563a')
      paint('M33 -214 Q68 -232 170 -343',null,gold,7)
    }
    c.restore()
  }
  if(kind===0){
    oval(0,-39,34,169,dark)
    for(let i=0;i<7;i++)oval(0,51-31*i,22-i*1.56,12,i%2?cream:gold)
    oval(0,114,41,59,dark);oval(0,117,18,38,'#009887');oval(0,144,11,20,cream)
  }else if(kind===1){
    const body=paint('M0 430 C246 430 219 10 67 -280 Q0 -323 -67 -280 C-219 10 -246 430 0 430Z',gradient(['#ffb225','#fff0c0','#fffdf1','#ff9228']),dark,11)
    c.save();c.clip(body)
    paint('M-14 444 Q-32 347 72 342 Q107 230 -6 204 C-171 253 -124 440 -14 444 M-204 115 Q-88 264 33 101 T201 146 L169 -142 Q51 -21 -90 -117 T-204 115 M-84 -237 Q-51 -97 124 -192 L91 -311 L-110 -307Z','#e73316')
    for(let row=0;row<=7;row++)for(let j=-3;j<4;j++){
      const x=j*56+row%2*28,y=110-row*44
      paint('M'+(x-30)+' '+y+' q30 -60 60 0',null,'#ffab34',5)
    }
    c.restore()
    paint('M-157 215 Q0 107 157 215',null,dark,8)
    for(const s of [-1,1])eye(s*120,304,46)
    paint('M-47 404 Q0 368 47 404',null,dark,9)
  }else{
    oval(0,13,109,223,dark);oval(0,12,81,177,cream)
    oval(0,140,91,87,dark);oval(0,87,69,57,'#ef502e')
    for(const s of [-1,1]){oval(s*60,158,14,12,cream);oval(s*60,158,7,9,dark)}
    paint('M-31 211 L0 273 L31 211Z',gold,dark,5)
    paint('M0 -97 Q-53 -37 0 23 Q53 -37 0 -97Z','#117996')
    oval(0,-31,11,18,cream)
  }
  c.globalCompositeOperation='source-atop'
  for(let i=-500;i<501;i+=4){
    c.fillStyle='rgba(255,243,207,.086)';c.fillRect(-512,i,1024,1)
    c.fillStyle='rgba(7,10,38,.05)';c.fillRect(i,-512,1,1024)
  }
  const texture=new T.CanvasTexture(pic);texture.colorSpace=T.SRGBColorSpace;texture.anisotropy=4
  return texture
}
function kiteFrame(kind){
  const root=new T.Group(),cloth=new T.PlaneGeometry(3.36,3.36,36,24)
  const {position:p}=cloth.attributes,colors=[]
  const bow=x=>.046-.179*Math.abs(x)+.079*Math.sin(Math.abs(x)*3.8)
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),y=p.getY(i),a=.899-.071*x+.087*Math.cos(x*5+y*2)
    p.setZ(i,bow(x)-y*y*.053)
    colors.push(a,a,a+.03)
  }
  cloth.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  root.add(new T.Mesh(cloth,new T.MeshBasicMaterial({map:kiteSilk(kind),side:T.DoubleSide,alphaTest:.38,vertexColors:true})))
  const wood=new T.MeshBasicMaterial({color:0x94512a})
  const spine=new T.Mesh(new T.CylinderGeometry(.012,.014,[.91,2.37,1.41][kind],8),wood)
  spine.position.set(0,0,-.07);root.add(spine)
  const rig=[]
  const knot=new T.Vector3(0,-.068,.401)
  for(const s of [-1,1]){
    const x=s*[1.1,1,.94][kind]
    const tip=new T.Vector3(x,[.62,.35,.45][kind],bow(x))
    rig.push(tip,knot,new T.Vector3(0,-.41,.053),knot)
  }
  root.add(new T.LineSegments(new T.BufferGeometry().setFromPoints(rig),new T.LineBasicMaterial({color:0xffda91,transparent:true,opacity:.75})))
  return root
}
function kiteRibbon(parent,s){
  const cloth=new T.PlaneGeometry(1,1,1,26)
  const {position:p}=cloth.attributes,cols=new T.BufferAttribute(new Float32Array(p.count*3),3)
  cloth.setAttribute('color',cols)
  const tail=new T.Mesh(cloth,new T.MeshBasicMaterial({side:T.DoubleSide,vertexColors:true}))
  tail.frustumCulled=false;parent.add(tail)
  const paint=kiteTails.map(c=>c.map(v=>new T.Color(v)))
  return (t,k,bank)=>{
    const [x,y]=[[.33,-.78],[.59,-1.10],[.66,-1.126]][k]
    for(let i=0;i<=26;i++){
      const f=i/26,a=t*3.72-f*9+s*1.18
      const mid=x*s+f*(s*.42+.31*Math.sin(a*.61)-bank*1.5)+.15*f*Math.cos(a)
      const depth=f*(.49*Math.sin(a)+.35)-.105
      const half=(.072-.037*f)*(.78+.26*Math.sin(a*.81))
      const col=paint[k][i%7===2?2:i%7<2?1:0]
      for(let j=0;j<2;j++){
        const side=j*2-1,index=i*2+j
        p.setXYZ(index,mid+side*half,y-f*(2.08+.09*Math.sin(a)),depth+side*.04*Math.cos(a))
        const d=.85+.14*Math.cos(a)+side*.07
        cols.setXYZ(index,col.r*d,col.g*d,col.b*d)
      }
    }
    p.needsUpdate=cols.needsUpdate=true
  }
}

// Floating meeting marker above the grass strip between lane one and the pitch.
function kiteMarkers(F){
  const model=kiteFrame(1),sites=[]
  for(const field of M.points.filter(p=>p.style==='track')){
    const anchor=new T.Vector3(-field.w*.058,0,-field.d*.33).applyAxisAngle(new T.Vector3(0,1,0),-field.a*D)
    const x=anchor.x+field.x,z=anchor.z+field.y,h=F.level(x,z)
    const fish=model.clone()
    fish.name='风筝节入口 · '+field.name
    fish.position.set(x,h+4.55,z);fish.scale.setScalar(.88)
    fish.rotation.order='YXZ';fish.visible=false
    V.live.add(fish)
    sites.push({field,x,z,h,fish,tails:[-1,1].map(s=>kiteRibbon(fish,s))})
  }
  return sites
}
function kiteField(F,cast){
  const scene=new T.Group(),flyers=[],designs=kiteNames.map((_,i)=>kiteFrame(i))
  scene.name='校园风筝节'
  const axis=new T.Vector3(0,1,0),v=new T.Vector3(),tmp=new T.Vector3()
  const {sin,cos,PI}=Math
  const wire=new T.LineBasicMaterial({color:0xfffcdd,transparent:true,opacity:.88,depthWrite:false})
  const wooden=new T.MeshBasicMaterial({color:0x953b22}),wheel=new T.TorusGeometry(.092,.015,6,20)
  V.live.add(scene)
  function local(x,y,z){return new T.Vector3(x,y,z).applyAxisAngle(axis,scene.rotation.y).add(scene.position)}
  function join(x,z,style,c,scale){
    const sail=new T.Group(),fan=new T.Group(),line=new T.BufferGeometry(),reel=new T.Mesh(wheel,wooden)
    sail.name=flyers.length?'同学的风筝':'我的风筝'
    const points=new T.BufferAttribute(new Float32Array(21*3),3)
    line.setAttribute('position',points)
    const string=new T.Line(line,wire)
    string.frustumCulled=false
    sail.scale.setScalar(scale);sail.add(fan)
    if(flyers.length)fan.add(designs[style].clone())
    else fan.add(...designs)
    const student={color:new T.Color(c),hair:['ponytail','bun','headband','bobHair',null,'ponytail','spectacles'][flyers.length]}
    student.limb=(s,foot,toe,wrist,angle)=>{
      if(s===1)wrist.copy(reel.position).sub(v.set(x,student.h-scene.position.y,z))
      else wrist.set(-.156,1.133,-.381)
      foot.z=s*.143;return {foot,toe,wrist,angle}
    }
    scene.add(sail,string,reel)
    flyers.push({sail,student,style,x,z,points,reel,tails:[-1,1].map(s=>kiteRibbon(sail,s))})
  }
  join(0,17,0,0xffb133,1)
  join(-13,8,1,0x098977,.84);join(16,4,2,0xed6943,.85)
  join(-6,-9,2,0x864fb0,.78);join(10,-17,0,0x2583cb,.81)
  join(-17,-28,0,0x2aa588,.72);join(19,-34,1,0xe5394c,.77)
  function open(p){
    scene.visible=true;scene.rotation.y=(90-p.a)*D
    scene.position.set(p.x,F.level(p.x,p.y),p.y)
    for(const {x,z,student} of flyers){
      const w=local(x,0,z)
      Object.assign(student,{x:w.x,z:w.z,h:F.level(w.x,w.z),a:-scene.rotation.y})
    }
    return local(0,0,17)
  }
  function string(f,t,bank,style){
    const {x,z,reel,points,sail,tails,student}=f
    reel.position.set(x+.26,student.h-scene.position.y+1.46+.065*sin(3*t),z-.394)
    reel.rotation.set(t*1.2,1.05,.11)
    const tip=tmp.set(0,-.068,.401).multiplyScalar(sail.scale.x).applyQuaternion(sail.quaternion).add(sail.position)
    const slack=tip.distanceTo(reel.position)*.039
    for(let j=0;j<=20;j++){
      const u=j*.05,dip=slack*4*u*(1-u)
      v.lerpVectors(reel.position,tip,u)
      points.setXYZ(j,v.x+.42*dip*sin(t+3*u),v.y-dip,v.z)
    }
    points.needsUpdate=true
    for(const tail of tails)tail(t,style,bank)
    cast.person(student,t)
  }
  const blossom=new T.Group(),petal=new T.SphereGeometry(1,18,9)
  blossom.name='追花目标'
  const pink=new T.MeshBasicMaterial({color:0xff5f82}),peach=new T.MeshBasicMaterial({color:0xffbdd1})
  for(let i=0;i<5;i++){
    const a=i*PI*.4
    for(const j of [-1,1]){
      const m=new T.Mesh(petal,j<0?pink:peach)
      m.position.set(.43*sin(a+j*.26),.43*cos(a+j*.26),0)
      m.scale.set(.194,.345,.096);m.rotation.z=-a-j*.34;blossom.add(m)
    }
  }
  const core=new T.Mesh(petal,new T.MeshBasicMaterial({color:0xffc133}))
  core.scale.set(.261,.261,.195);core.position.z=.054;blossom.add(core)
  const hoop=new T.Mesh(new T.TorusGeometry(1.03,.043,6,50),new T.MeshBasicMaterial({color:0xfff9c7}))
  blossom.add(hoop);scene.add(blossom)
  function render(t,k,x,y,z,bank,goal,flash,angle){
    cast.begin()
    for(const [i,f] of flyers.entries()){
      const m=f.sail,r=t+i*2.6
      if(!i){
        for(const [j,s] of designs.entries())s.visible=j===k
        m.position.set(x,y,z)
        m.rotation.set(angle+.054*sin(r*2.5),.147*sin(r*1.6)+bank*.47,bank+.077*sin(r*2.2),'YXZ')
      }else{
        m.position.set(f.x+Math.sign(f.x)*(3+2.2*cos(r*.55)),7+2*(i%4)+1.5*sin(.74*r),f.z-11+sin(r))
        m.rotation.set(.3+.2*sin(r),.5*cos(r*.53),.32*sin(.87*r),'YXZ')
      }
      string(f,r,i?m.rotation.z:bank,i?f.style:k)
    }
    cast.end()
    blossom.visible=!!goal
    if(goal){
      blossom.position.set(goal.x,goal.y,z-.67)
      blossom.rotation.set(angle,.04*sin(t*2),t*.91)
      blossom.scale.setScalar(1+.052*sin(t*5))
      hoop.scale.setScalar(1+flash*1.44)
      hoop.material.color.setHex(flash>0?0xffbd43:0xfff9c7)
    }
  }
  return {scene,open,render,local}
}
// The challenge and free flight share the same line, wind and two cameras.
const kiteCourse=[[-.74,.48],[.69,.77],[.8,-.55],[-.66,-.69],[-.08,.19]]
function kiteFestival(F,cast,go,resetInput){
  const hud=$('kiteFest'),card=$('kiteCard'),title=$('kiteTitle'),tip=$('kiteTip'),dock=$('kiteDock')
  const select=$$('[data-kite]'),lens=$('kiteLens'),pause=$('kitePause'),sky=$('kiteSun')
  const held=new Set(),pos=new T.Vector2(),speed=new T.Vector2(),eye=V.eye
  const light=['晴空','晚霞','星夜'],sunset=[0,2,0]
  const sites=kiteMarkers(F)
  function nearby(P,time,badge){
    let near
    for(const {field,x,z,h,fish,tails} of sites){
      const d=Math.hypot(P.x-x,P.z-z)
      fish.visible=d<120
      if(!fish.visible)continue
      fish.position.y=h+4.55+.29*Math.sin(time*1.85)
      fish.rotation.set(.2,Math.PI/2-field.a*D+Math.sin(time*1.26)*.37,.16*Math.cos(time*2))
      for(const tick of tails)tick(time,1,.12)
      if(d<28&&d>4.2)badge('kite-'+field.name,x,z,h+2.82,'校园风筝节','festival')
      if(d<=4.2)near=['放风筝',()=>enter(field)]
    }
    return near
  }
  let art,place,state='off',kind=0,t=0,elapsed,count,grab,homeLight,timeOfDay,zoom,ground,challenge,flash,launch
  const saveKey=()=> 'ynufe.kites.1.'+place.name
  function best(time){
    let record
    try{
      record=Number(localStorage.getItem(saveKey()))
      if(time&&(!record||record>time))localStorage.setItem(saveKey(),time.toFixed(2))
    }catch{}
    return record
  }
  function clear(){
    held.clear()
    if(grab&&hud.hasPointerCapture(grab.id))hud.releasePointerCapture(grab.id)
    grab=null;$('kitePad').hidden=true
  }
  function phase(s){
    state=s;hud.dataset.state=s;clear()
    hud.hidden=s==='off';card.hidden=s==='fly'
    dock.hidden=pause.hidden=s!=='fly'
    $('kiteOptions').hidden=s!=='menu'
    $('kiteChange').hidden=s==='menu'
    $('kiteFree').hidden=s==='pause'
    lens.hidden=s!=='fly'
    $('kiteStart').textContent=s==='pause'?'继续放飞':s==='end'?'再挑战一次':'追花挑战'
    $('kiteFree').textContent=s==='end'?'接着自由飞':'自由放飞'
    sound.duck(s==='pause')
    draw()
  }
  function choose(i){
    kind=i
    for(const [j,b] of select.entries())b.setAttribute('aria-pressed',String(j===i))
    title.textContent=kiteNames[i]
  }
  function menu(){
    phase('menu');launch=0;elapsed=count=flash=0;ground=false;zoom=0
    pos.set(0,0);speed.set(0,0)
    choose(kind)
    const record=best()
    tip.textContent=record?'追花最佳用时 '+record.toFixed(1)+' 秒 · 挑一只再试试':'挑一只风筝，去接住五朵花'
  }
  function setLight(i){
    timeOfDay=i%3;season.value=sunset[timeOfDay]
    sky.innerHTML=ico(['sun','scenery','moon'][timeOfDay])+'<span>'+light[timeOfDay]+'</span>'
    sky.setAttribute('aria-label',light[timeOfDay]+'，切换光影')
    draw()
  }
  function enter(field){
    if(state!=='off')return
    place=field||sites.reduce((a,b)=>Math.hypot(game.P.x-a.x,game.P.z-a.z)<Math.hypot(game.P.x-b.x,game.P.z-b.z)?a:b).field
    for(const s of sites)s.fish.visible=false
    art??=kiteField(F,cast)
    const p=art.open(place)
    go([p.x,p.z,place.x,place.y])
    $('play').classList.add('kiteFlight')
    $('kitePlace').textContent=place.name
    homeLight=season.value
    setLight(view.night>.5?2:homeLight===2?1:0)
    t=0;menu();draw()
  }
  function exit(){
    if(state==='off')return
    phase('off');art.scene.visible=false
    season.value=homeLight
    $('play').classList.remove('kiteFlight')
    resetInput();draw()
  }
  function flip(){
    ground=!ground
    lens.innerHTML=ico(ground?'drone':'walk')+(ground?'空中视角':'地面视角')
  }
  function start(mode){
    if(state==='end'&&mode)menu()
    if(state==='menu'){
      ground=true;flip();sound.cue('gust',.52)
    }
    if(state!=='pause')challenge=mode
    phase('fly')
    $('kiteSteps').hidden=!challenge
    $('kiteHelp').textContent=(touchScreen?'按住滑动':'拖动或按方向键')+(challenge?'，让风筝碰到花朵':'，向上放线，向下收线')
    draw()
  }
  function suspend(){
    if(state!=='fly')return
    phase('pause')
    title.textContent='放飞暂停'
    tip.textContent=challenge?'已接住 '+count+' / 5 朵花':'自由放飞 · '+kiteNames[kind]
  }
  function finish(){
    const record=best(elapsed)
    phase('end');sound.cue('bell',.61)
    title.textContent='五朵都接住了！'
    tip.textContent=elapsed.toFixed(1)+' 秒  ·  '+(!record?'首次完成':record>elapsed?'刷新最快纪录':'个人最佳 '+record.toFixed(1)+' 秒')
  }
  function key(e){
    const k=e.code
    if(['KeyW','KeyA','KeyS','KeyD','ArrowRight','ArrowLeft','ArrowUp','ArrowDown'].includes(k)){
      e.preventDefault()
      if(state==='fly')held.add(k)
      else if(!e.repeat&&state==='menu'){choose((kind+(/Left|KeyA/.test(k)?2:1))%3);sound.cue('silk',.57)}
      return
    }
    if(e.repeat)return
    if(k==='Escape'){e.preventDefault();exit()}
    else if(k==='KeyC'&&!lens.hidden)flip()
    else if(k==='KeyP'||k==='Space'){
      e.preventDefault()
      if(state==='fly')suspend();else start(true)
    }
  }
  function up(e){held.delete(e.code)}
  const down=(a,b)=>held.has(a)||held.has(b)?1:0
  function move(dt){
    let x=down('KeyD','ArrowRight')-down('KeyA','ArrowLeft')
    let y=down('KeyW','ArrowUp')-down('KeyS','ArrowDown')
    if(grab){x=grab.dx;y=grab.dy}
    const a=1-Math.exp(-dt*12)
    speed.x+=(x*1.07-speed.x)*a;speed.y+=(y*.82-speed.y)*a
    pos.x=clamp(pos.x+speed.x*dt,-1,1);pos.y=clamp(pos.y+speed.y*dt,-1,1)
  }
  function tick(dt){
    if(state==='pause'||$('postcard').open||$('soundPanel').open)dt=0
    t+=dt
    const flying=state==='fly'
    if(flying){
      if(launch<1)launch=Math.min(1,launch+dt*(reduced?5:.58))
      if(launch>.76)move(dt)
    }
    const u=launch*launch*(3-2*launch)
    zoom+=((ground&&state!=='menu'?1:0)-zoom)*(1-Math.exp(-dt*(reduced?45:5)))
    const aspect=innerWidth/innerHeight,short=aspect>1.23
    const range=clamp(aspect*7,2.8,6.5)
    const x=pos.x*range+.17*Math.sin(t*1.7)
    const y=3.39+(10.41+pos.y*4.6)*u+.145*Math.cos(t*1.55)
    const z=12.7-15.6*u+.24*Math.sin(.82*t)
    let goal
    if(challenge&&(flying||state==='pause')&&launch>=1){
      elapsed+=dt
      const [dx,dy]=kiteCourse[(count+(AN?2:0))%5]
      goal={x:range*dx*(AN?-1:1),y:13.8+dy*4.6}
      if(flash>0){
        flash=Math.max(0,flash-dt*3.55)
        if(flash===0){
          count++
          if(count===5)finish()
        }
      }else if(flying&&Math.hypot(x-goal.x,y-goal.y)<1.25){
        flash=1;sound.cue('point',.46,.92+count*.11)
      }
    }
    const showGoal=goal&&count<5?goal:null
    const bank=clamp(-speed.x*.42,-.4,.4)
    const height=Math.max(0,y-1.4)
    if(flying){
      $('kiteHeight').textContent=height.toFixed(1)+' 米'
      if(challenge){
        $('kiteTime').textContent=elapsed.toFixed(1)+' 秒'
        for(const [i,mark] of Array.from($('kiteSteps').children).entries())mark.classList.toggle('lit',i<count+(flash>0?1:0))
      }
    }
    const follow=challenge&&state!=='end'?.1:.78
    const y0=13.8+(y-13.8)*follow
    const camDist=challenge?17:10
    const far=short?49:clamp(56/aspect**.36,55,76)
    const mix=(a,b,f)=>a+(b-a)*f
    // Keep the full span clear of the controls on small phones and tablets.
    const seat=short?6.54:clamp(3.66/aspect,5.55,9.8)
    const cx=mix(short?-2.12:-1.4,mix(x*follow,.84,zoom),u)
    const cy=mix(2.13,mix(y0+3.16,1.21,zoom),u)
    const cz=mix(12.7+seat,mix(-2.9+camDist,21.41,zoom),u)
    const centreY=mix(short?3.38:2.41,mix(y0-.53,y0-4.85,zoom),u)
    eye.position.copy(art.local(cx,cy,cz))
    eye.fov=mix(short?43:58,mix(challenge?far:far-5,far-3,zoom),u)
    eye.lookAt(art.local(mix(short?1.86:0,x*follow*(1-zoom),u),centreY,z))
    const pitch=mix(.28,mix(-.18,.38,zoom),u)
    art.render(t,kind,x,y,z,bank,showGoal,flash,pitch)
    V.viewGround(t,timeOfDay===2?1:0)
    if(state!=='pause')draw()
  }
  for(const [i,b] of select.entries())b.onclick=()=>{choose(i);sound.cue('silk',.58)}
  hud.onpointerdown=e=>{
    if(state!=='fly'||grab||e.button||e.target.closest('button'))return
    grab={id:e.pointerId,x:e.clientX,y:e.clientY,dx:0,dy:0}
    hud.setPointerCapture(e.pointerId)
    const pad=$('kitePad')
    pad.style.left=grab.x+'px';pad.style.top=grab.y+'px';pad.hidden=false
    pad.firstElementChild.style.transform=''
  }
  hud.onpointermove=e=>{
    if(grab?.id!==e.pointerId)return
    const x=e.clientX-grab.x,y=e.clientY-grab.y,r=Math.max(39,Math.hypot(x,y))
    grab.dx=x/r;grab.dy=-y/r
    $('kitePad').firstElementChild.style.transform='translate('+36*grab.dx+'px,'+(-36*grab.dy)+'px)'
  }
  hud.onpointerup=hud.onpointercancel=hud.onlostpointercapture=e=>{if(e.pointerId===grab?.id)clear()}
  $('kiteTrip').onclick=()=>enter()
  $('kiteExit').onclick=exit;$('kiteChange').onclick=menu
  $('kiteStart').onclick=()=>start(true);$('kiteFree').onclick=()=>start(false)
  sky.onclick=()=>setLight(timeOfDay+1);lens.onclick=flip;pause.onclick=suspend
  hud.querySelector('.openSound').addEventListener('click',suspend,true)
  $('kiteSnap').addEventListener('click',clear,true)
  return {enter,exit,suspend,key,up,tick,nearby,get active(){return state!=='off'},
    get name(){return place.name+' · '+kiteNames[kind]},get light(){return light[timeOfDay]}}
}
// Local +Z is the bow. Bake each model's painted parts into one draw.
const boatNames=['汽笛号','蛋黄鸭','青梭号']
function paintedBoat(kind){
  const xyz=[],rgb=[],normal=[]
  const box=new T.BoxGeometry(),ball=new T.SphereGeometry(1,24,15),post=new T.CylinderGeometry(1,1,1,20)
  const white=0xfff3d7,navy=0x142c45,red=0xe53723,gold=0xffae29,blue=0x1b89ae,jade=0x05b9a1
  function set(g,c,x,y,z,w=1,h=1,d=1,ax=0,ay=0,az=0){
    const col=new T.Color(c),p=new T.Vector3(),n=new T.Vector3()
    const m=new T.Matrix4().compose(new T.Vector3(x,y,z),new T.Quaternion().setFromEuler(new T.Euler(ax,ay,az)),new T.Vector3(w,h,d))
    const nm=new T.Matrix3().getNormalMatrix(m)
    const {position,normal:norm}=g.attributes
    for(let i=0;i<(g.index?.count||position.count);i++){
      const j=g.index?g.index.getX(i):i
      p.fromBufferAttribute(position,j).applyMatrix4(m)
      n.fromBufferAttribute(norm,j).applyNormalMatrix(nm)
      xyz.push(p.x,p.y,p.z);normal.push(n.x,n.y,n.z);rgb.push(col.r,col.g,col.b)
    }
  }
  // Flared sides, a fine bow and a nearly square transom.
  function hull(x,w,d,y,paint){
    const outline=[[-.72,-.88],[-.91,-.77],[-1,.19],[-.91,.5],[-.57,.8],[0,1],[.57,.8],[.91,.5],[1,.19],[.91,-.77],[.72,-.88]]
    const path=new T.Shape(outline.map(([a,b])=>new T.Vector2(a*w,-b*d)))
    for(const [h,c,scale] of paint){
      const shell=new T.ExtrudeGeometry(path,{depth:h,bevelThickness:.012,bevelSize:.012,bevelSegments:1})
      set(shell,c,x,y,0,scale,scale,1,-Math.PI/2)
      y+=h
    }
  }
  const ring=(c,x,y,z,r,t,ry=0)=>set(new T.TorusGeometry(r,t,8,24),c,x,y,z,1,1,1,0,ry)
  if(kind===0){
    hull(0,.46,1,-.15,[[.20,navy,.86],[.135,red,.94],[.045,white,.98],[.075,navy,1],[.026,0xb4693c,.94]])
    for(let i=-4;i<=4;i++)set(box,0xe49352,i*.087,.335,-.19,.072,.014,1.11)
    set(box,white,0,.46,.15,.57,.24,.67)
    set(box,navy,0,.669,.15,.56,.235,.64)
    for(let s of [-1,1]){
      for(let z of [-.15,.055,.25,.445])set(box,white,s*.278,.674,z,.034,.209,.029)
      for(let z of [-.06,.15,.36])set(box,blue,s*.281,.685,z,.016,.133,.161)
      for(let z of [-.174,.474])set(box,blue,s*.127,.681,z,.204,.135,.016)
      set(box,white,0,.669,.15+s*.321,.035,.23,.025)
      for(let z of [-.57,.46]){
        ring(navy,s*.44,.206,z,.105,.039,Math.PI/2)
        set(post,0xf6c066,s*.44,.307,z,.013,.135,.013)
      }
      ring(red,s*.313,.47,.13,.112,.028,Math.PI/2)
      for(let j=0;j<4;j++){
        const a=j*Math.PI/2
        set(box,white,s*.313,.47+Math.cos(a)*.112,.13+Math.sin(a)*.112,.058,.061,.049,a)
      }
    }
    set(box,red,0,.792,.15,.71,.059,.76)
    set(box,white,0,.835,.15,.655,.042,.708)
    set(post,gold,0,.914,.192,.068,.125,.068)
    set(ball,white,0,.989,.192,.063,.052,.063)
    for(let [y,r,h,c] of [[.419,.17,.143,navy],[.687,.126,.409,red],[.762,.129,.073,white],[.9,.155,.089,navy],[.944,.111,.015,0x030d14]])set(post,c,0,y,-.398,r,h,r)
    for(let [y,z] of [[.403,.755],[.403,-.674]])set(post,navy,0,y,z,.045,.119,.045)
  }else if(kind===1){
    hull(0,.42,.91,-.14,[[.208,0xee7324,.88],[.085,0xffd437,1]])
    set(ball,0xffcd17,0,.345,-.083,.519,.403,.773)
    set(ball,0xffd538,0,.846,.341,.476,.459,.459)
    set(ball,0xff8027,0,.741,.758,.288,.089,.233)
    set(ball,0xe05416,0,.69,.756,.245,.072,.197)
    set(ball,0xffd434,0,.569,-.698,.22,.118,.257,.47)
    for(const s of [-1,1]){
      set(ball,navy,s*.282,.883,.699,.059,.077,.051)
      set(ball,0xffffff,s*.29,.915,.735,.019,.02,.018)
      set(ball,0xff8c52,s*.343,.763,.633,.075,.043,.046,0,s*.6)
      set(ball,0xffa61b,s*.433,.394,-.164,.13,.189,.372,.25)
      set(ball,0xffe558,s*.449,.418,-.166,.126,.156,.353,.25)
    }
    set(post,navy,0,1.237,.32,.329,.066,.329,.07)
    set(post,white,0,1.305,.322,.271,.117,.271,.07)
    set(ball,white,0,1.35,.322,.28,.042,.28)
    set(ball,gold,0,1.295,.6,.056,.054,.016)
    set(ball,red,0,.545,.267,.437,.084,.399)
    for(let s of [-1,1])set(ball,red,.257+s*.083,.517,-.074,.121,.086,.085,0,0,s*.4)
  }else{
    for(const s of [-1,1]){
      hull(s*.38,.137,1.12,-.11,[[.197,navy,.88],[.068,white,.97],[.107,jade,1]])
      set(box,navy,s*.367,.302,-.399,.074,.063,.798)
      set(box,gold,s*.369,.326,-.431,.04,.035,.687)
      set(box,navy,s*.31,.396,-.66,.05,.319,.099,-.31)
      ring(white,s*.37,.099,-.988,.08,.015)
    }
    set(box,navy,0,.147,-.16,.694,.115,1.305)
    hull(0,.311,.846,.182,[[.075,jade,.9],[.059,0xc6fae6,.98]])
    set(ball,navy,0,.313,.114,.218,.19,.451)
    set(ball,0x195c80,0,.322,.098,.215,.18,.416)
    set(box,jade,0,.536,-.718,1.095,.062,.23,.19)
    set(box,white,0,.57,-.731,.17,.016,.233,.19)
    for(let s of [-1,1])set(box,gold,s*.545,.55,-.72,.04,.142,.238,.19)
  }
  const geo=new T.BufferGeometry()
  for(const [k,a] of Object.entries({position:xyz,normal,color:rgb}))geo.setAttribute(k,new T.Float32BufferAttribute(a,3))
  return new T.Mesh(geo,new T.MeshPhongMaterial({vertexColors:true,shininess:26,specular:0x423c32}))
}

// A single low-resolution reflection pass restricted to the race pond.
// Reproject the mirror texture after perturbing the water normal, including
// the boat, the flags and the existing campus geometry above the waterline.
const waterY=.276 // Above the baked ripple strips on the original model.
function boatWater(parent,outline){
  const shore=new T.Shape(outline.map(([x,z])=>new T.Vector2(x,-z)))
  const mirror=new T.PerspectiveCamera(),target=new T.WebGLRenderTarget(1,1)
  const gaze=new T.Vector3(),plane=new T.Plane(),clip=new T.Vector4(),q=new T.Vector4()
  const uniforms={lake:{value:target.texture},mirrorPV:{value:new T.Matrix4()},clock:{value:0},dusk:{value:0},shade:{value:new T.Vector4()}}
  const material=new T.ShaderMaterial({uniforms,side:T.DoubleSide,vertexShader:`
    uniform mat4 mirrorPV;
    varying vec4 proj;
    varying vec3 pos;
    void main(){
      vec4 point=modelMatrix*vec4(position,1.);
      pos=point.xyz; proj=mirrorPV*point;
      gl_Position=projectionMatrix*viewMatrix*point;
    }`,fragmentShader:`
    varying vec4 proj;
    varying vec3 pos;
    uniform sampler2D lake;
    uniform vec4 shade;
    uniform float clock,dusk;
    void main(){
      vec2 p=pos.xz;
      vec2 d=p-shade.xy;
      float a=dot(d,shade.zw),b=dot(d,vec2(shade.w,-shade.z));
      float contact=1.-smoothstep(.53,1.16,length(vec2(a,b*1.85)));
      float t=clock;
      float w=sin(dot(p,vec2(.9,6.8))+t*2.1)+.42*sin(dot(p,vec2(3.8,-4.))+t*1.6);
      float u=sin(p.x*5.+p.y*5.2+t)+.52*sin(p.x*5.6-p.y*2.3-t*1.6);
      float v=sin(dot(p,vec2(13.2,21.2))+1.8*w-t*5.);
      float ripple=sin(length(d)*13.-5.*t)/(1.+length(d)*1.48);
      vec3 normal=normalize(vec3(.037*u+.021*v,1.,.054*w+.026*v)+vec3(d.x,0.,d.y)*.17*ripple);
      vec3 ray=normalize(pos-cameraPosition);
      float fresnel=pow(1.-clamp(-dot(ray,normal),0.,1.),3.);
      vec2 screen=proj.xy/proj.w*.5+.5;
      vec3 image=texture2D(lake,clamp(screen+normal.xz*vec2(.074,.251),.003,.997)).rgb;
      float night=step(1.5,dusk);
      vec3 pool=mix(vec3(.097,.646,.673),vec3(.074,.225,.348),night);
      if(dusk==1.)pool=vec3(.214,.511,.573);
      pool+=vec3(.041,.044,.03)*(u+.52*w+.33*v)*(.95-.58*night);
      vec3 sun=dusk==1.?normalize(vec3(-.86,.37,.27)):normalize(vec3(-.59,.94,.76));
      float glint=pow(max(dot(reflect(ray,normal),sun),0.),205.);
      vec3 tint=mix(pool,image,.26+.55*fresnel);
      tint+=vec3(1.,.87,.61)*glint*(.91-.55*night);
      tint+=vec3(.11,.13,.13)*smoothstep(1.41,1.82,w+.78*v);
      gl_FragColor=vec4(tint*(1.-.47*contact),1.);
    }`})
  const surface=new T.Mesh(new T.ShapeGeometry(shore),material)
  surface.rotation.x=-Math.PI/2
  surface.position.y=waterY
  parent.add(surface)
  surface.onBeforeRender=(renderer,scene,cam)=>{
    if(cam!==V.eye)return
    const edge=touchScreen?448:680
    target.setSize(Math.round(edge*Math.min(1,cam.aspect)),Math.round(edge*Math.min(1,1/cam.aspect)))
    mirror.position.copy(cam.position);mirror.position.y=2*surface.position.y-cam.position.y
    cam.getWorldDirection(gaze);gaze.y*=-1
    mirror.up.set(0,-1,0);mirror.lookAt(gaze.add(mirror.position));mirror.updateMatrixWorld()
    const m=mirror.projectionMatrix.copy(cam.projectionMatrix),e=m.elements
    uniforms.mirrorPV.value.multiplyMatrices(m,mirror.matrixWorldInverse)
    // Oblique near plane keeps the ground below the lake out of the mirror.
    plane.setComponents(0,1,0,-surface.position.y).applyMatrix4(mirror.matrixWorldInverse)
    clip.set(plane.normal.x,plane.normal.y,plane.normal.z,plane.constant)
    q.set(Math.sign(clip.x)/e[0],Math.sign(clip.y)/e[5],-1,(1+e[10])/e[14])
    clip.multiplyScalar(2/clip.dot(q))
    e[2]=clip.x;e[6]=clip.y;e[10]=clip.z+1;e[14]=clip.w
    const prev=renderer.getRenderTarget()
    surface.visible=false
    renderer.setRenderTarget(target)
    renderer.render(scene,mirror)
    renderer.setRenderTarget(prev)
    surface.visible=true
  }
  return (t,boat,light)=>{
    uniforms.clock.value=t;uniforms.dusk.value=light
    uniforms.shade.value.set(boat.x,boat.z,Math.cos(boat.a),Math.sin(boat.a))
  }
}

function boatScene(outline,course,cast){
  const world=new T.Group(),hulls=boatNames.map((_,i)=>paintedBoat(i))
  const key=new T.DirectionalLight(0xffefd5,2.2),fill=new T.HemisphereLight(0xfff9ed,0xbfe2ff,1.84)
  key.position.set(-4,8,3)
  world.name='湖畔遥控船赛';V.live.add(world);world.add(...hulls,key,fill)
  const water=boatWater(world,outline)
  const tube=new T.TorusGeometry(2.15,.103,10,64,Math.PI)
  const bulb=new T.SphereGeometry(.213,12,8)
  const ground=new T.CylinderGeometry(.244,.36,.54,12)
  const orange=new T.MeshPhongMaterial({color:0xff4b24})
  const white=new T.MeshBasicMaterial({color:0xfffae5})
  const amber=new T.MeshBasicMaterial({color:0xffd239})
  const pale=new T.MeshPhongMaterial({color:0x078d92})
  const gates=course.slice(1).map(([x,z],i)=>{
    const hoop=new T.Group(),arc=new T.Mesh(tube,white)
    hoop.position.set(x,.21,z)
    const [u,v]=course[i]
    hoop.rotation.y=Math.atan2(x-u,z-v)
    hoop.add(arc)
    for(let s of [-1,1]){
      const float=new T.Mesh(ground,orange)
      float.position.set(s*2.15,.151,0)
      const strip=new T.Mesh(ground,white)
      strip.scale.set(1.05,.21,1.05);strip.position.set(s*2.15,.127,0)
      hoop.add(float,strip)
    }
    for(let k=0;k<9;k++){
      const a=(k+1)*Math.PI/10
      const m=new T.Mesh(bulb,k%2?white:amber)
      m.position.set(Math.cos(a)*2.15,Math.sin(a)*2.15,0);m.scale.setScalar(.77)
      arc.add(m)
    }
    world.add(hoop)
    return {hoop,arc}
  })
  // Three connected foam ribbons follow the actual previous stern positions.
  const track=[],foam=new T.BufferGeometry(),steps=36,indices=[]
  const vertices=new T.BufferAttribute(new Float32Array(steps*18),3)
  const fades=new T.BufferAttribute(new Float32Array(steps*6),1)
  for(let i=0;i<steps-1;i++)for(let j=0;j<6;j+=2){
    const k=i*6+j;indices.push(k,k+1,k+6,k+6,k+1,k+7)
  }
  foam.setAttribute('position',vertices);foam.setAttribute('fade',fades);foam.setIndex(indices)
  const wake=new T.Mesh(foam,new T.ShaderMaterial({
    transparent:true,depthWrite:false,side:T.DoubleSide,
    vertexShader:`attribute float fade;varying vec3 uvw;
      void main(){uvw=vec3(position.xz,fade);gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec3 uvw;
      void main(){float spark=sin(uvw.x*23.+13.*uvw.y)*sin(uvw.x*41.-uvw.y*19.);
        gl_FragColor=vec4(.91,1.,.99,uvw.z*(.78+.32*spark));}`
  }))
  wake.frustumCulled=false;world.add(wake)
  function splash(t,dt,b){
    if(dt&&b.speed>.22&&(!track.length||t-track.at(-1).t>.026)){
      const c=Math.cos(b.a),s=Math.sin(b.a)
      track.push({x:b.x-.29*c,z:b.z-.29*s,c,s,t,speed:b.speed})
    }
    while(track.length>steps||track[0]?.t<t-1.05)track.shift()
    let i=0
    for(const m of track){
      const age=t-m.t,scale=Math.min(1,Math.sqrt(m.speed/8))*(1-age/1.06)
      for(const k of [-1,0,1]){
        const mid=k*(.4+age*(.36+m.speed*.156)+.034*Math.sin(22*m.t))
        const width=(k?.082:.162)*(.82+age*.69+.25*Math.sin(m.t*54+k))
        for(const s of [-1,1]){
          const d=mid+s*width
          vertices.setXYZ(i,m.x-m.s*d,waterY+.018,m.z+m.c*d)
          fades.setX(i++,scale*(k?.94:.57))
        }
      }
    }
    foam.setDrawRange(0,Math.max(0,track.length-1)*18)
    vertices.needsUpdate=fades.needsUpdate=true
  }
  function frame(t,dt,b,kind,light,index,flash){
    cast.begin();cast.person(game.P,t);cast.end()
    key.intensity=[2.28,2.04,.98][light];fill.intensity=[1.87,1.89,1.32][light]
    key.color.setHex([0xfff3de,0xffba81,0xbbdfff][light])
    for(const [i,m] of hulls.entries())m.visible=i===kind
    const hull=hulls[kind]
    hull.position.set(b.x,waterY+.004+.019*Math.sin(t*3.4)+b.speed*.005,b.z)
    hull.rotation.set(.031*Math.sin(t*3.7)-b.speed*.011,Math.PI/2-b.a,b.lean+.024*Math.cos(t*2.7),'YXZ')
    for(const [i,{hoop,arc}] of gates.entries()){
      hoop.visible=index!==null&&i>=index-1&&(i!==index-1||flash>0)
      arc.visible=i<=index
      arc.material=i===index?amber:pale
      hoop.position.y=waterY+.006+.034*Math.sin(t*3+i*4)
      hoop.scale.setScalar(i<index?1+(1-flash)*.28:1)
      arc.position.y=i<index?6*(1-flash)**2:.014
    }
    splash(t,dt,b);water(t,b,light)
    V.viewGround(t,light===2?1:0)
  }
  return {world,frame,clear:()=>{track.length=0}}
}
function boatVenue(){
  return AN?'观景亭5':'菁华湖'
}
function modelRegatta(F,cast,go,resetInput){
  const hud=$('boats'),pick=$('boatPick'),lens=$('boatLens'),pause=$('boatPause'),dial=$('boatNext')
  const msg=$('boatTip'),title=$('boatName'),eye=V.eye,held=new Set()
  const lightNames=['晴湖','霞光','月夜'],place=AN?'灵溪':'菁华湖'
  const [px,pz]=F.nearby(...(AN?[666,681]:[562,866.5]),1)
  const course=AN?[[661,668],[647,654],[666,640],[699,654],[732,642],[722,666],[679,663]]
                 :[[543,866],[533,858],[548,861],[565,857],[587,846],[581,857],[558,862]]
  // Stay between the bridge and the plaza. Use the actual Blender shoreline
  // for the southern bank and for the whole of Jinghua Lake.
  const outline=AN?[[631,632],[742,632],[742,675],[697,675],[652,681],[635,686]]:M.water[1]
  const edges=outline.map(([x,z],i)=>{
    const [u,v]=outline[(i+1)%outline.length]
    return {x,z,dx:u-x,dz:v-z}
  })
  function water(x,z){
    let inside=false
    for(const e of edges){
      const u=x-e.x,v=z-e.z,h=clamp((u*e.dx+v*e.dz)/(e.dx**2+e.dz**2),0,1)
      if((u-h*e.dx)**2+(v-h*e.dz)**2<1.35**2)return false
      if((v<0)!==(v<e.dz)&&u<e.dx*v/e.dz)inside=!inside
    }
    return inside
  }
  const b={},record='ynufe.boats.1.'+place
  let state='off',kind=0,art,t,elapsed,index,home,light,steer,grab,race,started,flash,shore,high,angle,zoom
  const delta=a=>Math.atan2(Math.sin(a),Math.cos(a))
  const marker=paintedBoat(1)
  marker.position.set(AN?666:562,.23,AN?674:862);marker.scale.setScalar(.87)
  marker.visible=false;V.live.add(marker)
  function nearby(P,time,badge){
    const d=Math.hypot(P.x-px,P.z-pz)
    marker.visible=d<85
    if(marker.visible){
      marker.rotation.set(.056*Math.cos(time*2),.48*Math.sin(time*.77),.061*Math.sin(time*2.4))
      if(d<28&&d>4.8)badge('regatta',px,pz,2.46,'湖畔遥控船赛','festival')
      if(d<=4.8)return ['玩遥控船',enter]
    }
  }
  function clear(){
    held.clear();steer=grab=null
    $('boatStick').hidden=true
  }
  function phase(s){
    state=s;hud.dataset.state=s;clear();sound.stop()
    hud.hidden=s==='off';pick.hidden=s==='run'
    lens.hidden=pause.hidden=$('boatDrive').hidden=s!=='run'
    $('boatKinds').hidden=s!=='menu'
    $('boatAgain').hidden=s==='menu';$('boatCruise').hidden=s==='pause'
    $('boatGo').textContent=s==='pause'?'继续驾驶':s==='done'?'再赛一圈':'开始计时赛'
    sound.duck(s==='pause')
    draw()
  }
  function choose(k){
    kind=k
    for(const [i,b] of $$('[data-boat]').entries())b.setAttribute('aria-pressed',String(k===i))
    title.textContent=boatNames[k]
  }
  function best(seconds){
    let v
    try{
      v=Number(localStorage.getItem(record))
      if(seconds&&(!v||seconds<v))localStorage.setItem(record,seconds.toFixed(2))
    }catch{}
    return v
  }
  function menu(){
    phase('menu');choose(kind);art.clear()
    const [[x,z],[u,v]]=course
    angle=Math.atan2(v-z,u-x)
    Object.assign(b,{x,z,a:angle,speed:0,lean:0})
    t=elapsed=flash=shore=zoom=0;index=1;high=started=race=false
    const v0=best()
    msg.textContent=v0?'本站最佳 '+v0.toFixed(2)+' 秒 · 试试打破纪录':'依次穿过 6 座浮标门，也可以自由兜风'
  }
  function setLight(i){
    light=i%3;season.value=light===1?2:0
    const sun=$('boatSun')
    sun.innerHTML=ico(['sun','scenery','moon'][light])+'<span>'+lightNames[light]+'</span>'
    sun.setAttribute('aria-label',lightNames[light]+'，切换光影')
    draw()
  }
  function enter(){
    if(state!=='off')return
    go([px,pz,marker.position.x,marker.position.z])
    art??=boatScene(M.water[AN?0:1],course,cast)
    art.world.visible=true;marker.visible=false
    home=season.value;setLight(view.night>.5?2:home===2?1:0)
    $('play').classList.add('onLake')
    $('boatPlace').textContent=place+(AN?' · 长线':' · 折返')
    menu()
  }
  function exit(){
    if(state==='off')return
    phase('off');art.world.visible=false;season.value=home
    $('play').classList.remove('onLake')
    resetInput();draw()
  }
  function camera(){
    high=!high;lens.innerHTML=ico(high?'boat':'drone')+(high?'跟船':'俯看')
  }
  function start(challenge){
    if(state==='done')menu()
    if(state==='menu'){
      race=challenge
      high=true;camera()
      dial.hidden=!race
      $('boatCount').hidden=!race
      sound.cue('bell',.55,1.36)
    }
    phase('run')
  }
  function suspend(){
    if(state!=='run')return
    phase('pause');title.textContent='靠水歇一会'
    msg.textContent=race?'通过 '+(index-1)+' / 6 座浮标门  ·  '+elapsed.toFixed(2)+' 秒':'自由兜风  ·  '+boatNames[kind]
  }
  function finish(){
    const v=best(elapsed)
    phase('done');sound.cue('bell',.65)
    b.speed=0;title.textContent='顺利冲线！'
    msg.textContent=elapsed.toFixed(2)+' 秒  ·  '+(!v?'首次完成':elapsed<v?'刷新本站纪录':'本站最佳 '+v.toFixed(2)+' 秒')
  }
  function aim(){
    if(state==='run'&&race){clear();steer=course[index]}
  }
  const axis=(a,b)=>held.has(a)||held.has(b)?1:0
  function move(dt){
    let turn=axis('KeyD','ArrowRight')-axis('KeyA','ArrowLeft')
    let gas=axis('KeyW','ArrowUp')
    if(turn)gas=gas||.62
    if(grab){turn=grab.x;gas=grab.gas}
    if(steer){
      const dx=steer[0]-b.x,dz=steer[1]-b.z
      const bend=delta(Math.atan2(dz,dx)-b.a)
      turn=clamp(bend*2.86,-1,1);gas=.77*Math.max(0,Math.cos(bend))
      if(Math.hypot(dx,dz)<.6)steer=null
    }
    if(axis('KeyS','ArrowDown'))gas=0
    if(gas||turn)started=true
    if(race&&started)elapsed+=dt
    b.a+=turn*dt*2.18
    b.lean+=(turn*.19-b.lean)*(1-Math.exp(-8*dt))
    const top=AN?12.5:9.4
    b.speed+=(gas*top-b.speed)*(1-Math.exp(-dt*(gas?3.23:6.5)))
    const dist=dt*b.speed,x=b.x+dist*Math.cos(b.a),z=b.z+dist*Math.sin(b.a)
    shore=Math.max(0,shore-dt)
    if(water(x,z)){b.x=x;b.z=z}
    else{
      b.speed=0;shore=1
      // Turn back into open water when coasting into a bank.
      if(!turn&&!steer)b.a+=Math.PI
    }
    if(race){
      const [x,z]=course[index],d=Math.hypot(x-b.x,z-b.z)
      if(d<2.03){
        if(steer===course[index])steer=null
        flash=.54;index++;sound.cue('point',.7,.72+.12*index)
        if(index===course.length){finish();return}
      }
    }
    sound.motion(5,b.speed,dt,false,.82)
  }
  const chart=$('boatChart').getContext('2d')
  const minX=Math.min(...outline.map(v=>v[0])),minZ=Math.min(...outline.map(v=>v[1]))
  const size=314/(Math.max(...outline.map(v=>v[0]))-minX)
  function plot(){
    const c=chart
    const X=x=>(x-minX)*size+17,Z=z=>(z-minZ)*size+19
    c.clearRect(0,0,348,182)
    c.beginPath()
    for(const [x,z] of outline)c.lineTo(X(x),Z(z))
    c.closePath();c.fillStyle='#1e778e';c.fill();c.lineWidth=3;c.strokeStyle='#70d6dc';c.stroke()
    if(race){
      c.beginPath();c.moveTo(X(b.x),Z(b.z))
      for(let i=index;i<course.length;i++)c.lineTo(X(course[i][0]),Z(course[i][1]))
      c.strokeStyle='#e0f1e1af';c.setLineDash([5,6]);c.stroke();c.setLineDash([])
      for(let i=index;i<course.length;i++){
        c.beginPath();c.arc(X(course[i][0]),Z(course[i][1]),i===index?10:5,0,Math.PI*2)
        c.fillStyle=i===index?'#ffd36e':'#c6f9ff';c.fill()
      }
    }
    c.save();c.translate(X(b.x),Z(b.z));c.rotate(b.a)
    c.fillStyle='#ff6849';c.strokeStyle='#fff'
    c.beginPath();c.moveTo(16,0);c.lineTo(-10,10);c.lineTo(-5,0);c.lineTo(-10,-10);c.closePath();c.fill();c.stroke();c.restore()
  }
  function info(){
    plot()
    const d=course[index],speed=(b.speed*3.6).toFixed(0)+' km/h'
    $('boatSpeed').textContent=speed
    if(race&&d){
      const dx=d[0]-b.x,dz=d[1]-b.z
      $('boatCount').textContent=(index-1)+' / 6 门  ·  '+elapsed.toFixed(1)+' 秒'
      $('boatMeters').textContent='第 '+index+' 门 · '+Math.ceil(Math.hypot(dx,dz))+' 米'
      $('boatArrow').style.transform='rotate('+(Math.atan2(dz,dx)-angle)+'rad)'
    }
    $('boatHint').textContent=shore?'到岸了，转向水面':flash>0?'通过！':steer?'正在驶向第 '+index+' 门':race?'点箭头领航，或'+(touchScreen?'按住左右滑动':'用方向键加速转弯'):(touchScreen?'按住水面行驶，左右滑动转弯':'按住鼠标转向，或用方向键驾驶')
  }
  function tick(dt){
    if(state==='pause')dt=0
    t+=dt;flash=Math.max(0,flash-dt)
    if(state==='run'){move(dt);if(state==='run')info()}
    const aspect=innerWidth/innerHeight,wide=aspect>1.22
    const showroom=state==='menu'||state==='done'
    const pitch=showroom?.32:0
    const showAngle=b.a+(state==='done'?-1:1)*(1.02+.31*Math.sin(t*.56))
    angle+=delta(b.a-angle)*(1-Math.exp(-dt*7.6))
    zoom+=((high?1:0)-zoom)*(1-Math.exp(-dt*5.2))
    if(showroom){
      const d=wide?Math.max(3.72,5.84/aspect):Math.max(3.61,2.02/aspect),lift=kind===1?.66:.46
      const dx=Math.cos(showAngle),dz=Math.sin(showAngle),shift=wide?d*aspect*(innerHeight<=540?.179:.153):0
      eye.fov=wide?43:60
      eye.position.set(b.x+d*dx+shift*dz,1.11+d*pitch,b.z+d*dz-shift*dx)
      eye.lookAt(b.x+shift*dz,lift+.21-(wide?0:d*.122),b.z-shift*dx)
    }else{
      const c=Math.cos(angle),s=Math.sin(angle),back=5.04+zoom*2.85+b.speed*.05
      const reach=2.67+zoom*1.7
      eye.fov=(wide?56:66)+3*zoom
      eye.position.set(b.x-c*back,2.79+10.9*zoom,b.z-s*back)
      eye.lookAt(b.x+c*reach,.63,b.z+s*reach)
    }
    art.frame(t,dt,b,kind,light,race?index-1:null,flash/.54)
    if(state!=='pause')draw()
  }
  function key(e){
    const k=e.code
    if(/^Key[WASD]$|^Arrow/.test(k)){
      e.preventDefault()
      if(state==='run'){steer=null;held.add(k)}
      else if(state==='menu'&&!e.repeat)choose((kind+(/Left|KeyA/.test(k)?2:1))%3)
    }else if(!e.repeat){
      if(k==='Escape'){e.preventDefault();exit()}
      if(k==='KeyC'&&!lens.hidden)camera()
      if(k==='KeyP'||k==='Space'){e.preventDefault();if(state==='run')suspend();else start(true)}
      if(k==='KeyF')aim()
    }
  }
  hud.onpointerdown=e=>{
    if(state!=='run'||grab||e.button||e.target.closest('button'))return
    clear();hud.setPointerCapture(e.pointerId)
    grab={id:e.pointerId,left:e.clientX,top:e.clientY,x:0,gas:1}
    const pad=$('boatStick')
    pad.style.left=grab.left+'px';pad.style.top=grab.top+'px';pad.hidden=false
    pad.firstElementChild.style.transform=''
  }
  hud.onpointermove=e=>{
    if(grab?.id!==e.pointerId)return
    grab.x=clamp((e.clientX-grab.left)/56,-1,1)
    grab.gas=clamp(1-(e.clientY-grab.top)/53,0,1)
    $('boatStick').firstElementChild.style.transform='translate('+grab.x*36+'px,'+(1-grab.gas)*29+'px)'
  }
  hud.onpointerup=hud.onlostpointercapture=hud.onpointercancel=e=>{if(grab?.id===e.pointerId)clear()}
  for(const [i,button] of $$('[data-boat]').entries())button.onclick=()=>{choose(i);sound.cue('pass',.39,1.04)}
  $('boatTrip').onclick=enter;$('boatExit').onclick=exit;$('boatAgain').onclick=menu
  $('boatGo').onclick=()=>start(true);$('boatCruise').onclick=()=>start(false)
  $('boatSun').onclick=()=>setLight(light+1);pause.onclick=suspend;lens.onclick=camera;dial.onclick=aim
  hud.querySelector('.openSound').addEventListener('click',suspend,true)
  $('boatSnap').addEventListener('click',()=>{clear();sound.stop()},true)
  return {enter,exit,nearby,key,up:e=>held.delete(e.code),suspend,tick,get active(){return state!=='off'},
    get name(){return place+' · '+boatNames[kind]},get light(){return lightNames[light]}}
}
// Cloudline, a fictional open-sided campus shuttle. Local forward is -Z.
function shuttleModel(cast,name){
  const ocean=AN?0xd84428:0x007871,ink=0x173847,cream=0xfff3ce,gold=0xffbb35,dark=0x1b2432
  const paint=V.parts.get('cart').m
  const lit=new T.MeshBasicMaterial(),glass=new T.MeshBasicMaterial({color:0xa0d3de,transparent:true,opacity:.116,depthWrite:false,side:T.DoubleSide})
  const cube=new T.BoxGeometry(),pipe=new T.CylinderGeometry(1,1,1,24),orb=new T.SphereGeometry(1,14,10)
  // Batch each type of part, then clone the assembled wheel and the signpost.
  function assemble(parts){
    const out=new T.Group(),groups=new Map(),ob=new T.Object3D()
    function put(shape,tint,x,y,z,w,h,d,ax=0,ay=0,az=0,mat=paint){
      const key=shape.id+'-'+mat.id
      if(!groups.has(key))groups.set(key,{shape,mat,items:[]})
      ob.position.set(x,y,z);ob.scale.set(w,h,d);ob.rotation.set(ax,ay,az);ob.updateMatrix()
      groups.get(key).items.push([ob.matrix.clone(),new T.Color(tint).convertLinearToSRGB()])
    }
    parts(put)
    for(const {shape,mat,items} of groups.values()){
      // Use the same sunlight, local shadows and per-instance dye as the cast.
      if(mat===paint&&!shape.hasAttribute('paint')){
        const rgba=new Uint8Array(4*shape.attributes.position.count)
        for(let i=3;i<rgba.length;i+=4)rgba[i]=13
        shape.setAttribute('paint',new T.BufferAttribute(rgba,4,true))
      }
      const mesh=new T.InstancedMesh(shape,mat,items.length)
      if(mat===paint)mesh.layers.enable(1)
      items.forEach(([m,c],i)=>{mesh.setMatrixAt(i,m);mesh.setColorAt(i,c)})
      out.add(mesh)
    }
    return out
  }
  function panel(parent,text,w,h,x,y,z,a,sign=false){
    const canvas=document.createElement('canvas')
    canvas.width=512;canvas.height=sign?216:108
    const g=canvas.getContext('2d')
    g.fillStyle=sign?(AN?'#a22f14':'#074c50'):'#0d2530';g.fillRect(0,0,512,canvas.height)
    g.textAlign='center';g.textBaseline='middle'
    if(sign){
      g.fillStyle='#ffcf61';g.font='bold 43px sans-serif';g.fillText(name,256,55)
    }
    g.fillStyle=sign?'#fffbee':'#ffdc74'
    g.font='bold 76px sans-serif';g.fillText(text,256,sign?141:57,472)
    const tex=new T.CanvasTexture(canvas);tex.colorSpace=T.SRGBColorSpace
    const mesh=new T.Mesh(new T.PlaneGeometry(w,h),new T.MeshBasicMaterial({map:tex}))
    mesh.position.set(x,y,z);mesh.rotation.y=a;parent.add(mesh)
  }
  const pole=assemble(put=>{
    put(pipe,ink,0,.09,0,.21,.18,.21)
    put(pipe,gold,0,.22,0,.082,.32,.082)
    put(pipe,ink,0,1.11,0,.048,1.87,.048)
    put(cube,cream,0,2.24,0,1.7,.79,.125)
    put(cube,gold,0,2.67,0,1.8,.094,.25)
  })
  function station(title){
    const ob=pole.clone()
    for(const s of [1,-1])panel(ob,title,1.61,.693,0,2.24,s*.066,s>0?0:Math.PI,true)
    V.live.add(ob);ob.visible=false
    return ob
  }
  const wheel=assemble(put=>{
    put(pipe,dark,0,0,0,.324,.184,.324,0,0,Math.PI/2)
    put(pipe,cream,0,0,0,.214,.194,.214,0,0,Math.PI/2)
    put(pipe,ocean,0,0,0,.152,.205,.152,0,0,Math.PI/2)
    put(pipe,gold,0,0,0,.082,.218,.082,0,0,Math.PI/2)
    for(let i=0;i<6;i++)put(pipe,ink,0,.18*Math.sin(i*1.047),.18*Math.cos(i*1.047),.02,.207,.02,0,0,Math.PI/2)
  })
  const car=assemble(put=>{
    const box=(...a)=>put(cube,...a)
    box(ink,0,.435,0,1.51,.21,3.54)
    box(cream,0,.593,0,1.576,.124,3.72)
    for(const k of [-1,1])box(cream,0,.841,1.228*k,1.789,.271,1.217)
    box(ocean,0,.49,0,1.82,.37,1.43)
    box(ink,0,.657,0,1.701,.035,3.62)
    for(const s of [-1,1]){
      box(ocean,0,.59,1.686*s,1.8,.54,.413)
      box(cream,0,.972,1.68*s,1.768,.274,.383)
      box(ink,0,.341,1.857*s,1.75,.124,.166)
      box(gold,0,.805,1.893*s,1.61,.039,.014)
      box(ink,0,.583,1.902*s,.92,.164,.035)
      for(let i=-1;i<=1;i++)box(0x6f9b9e,0,.57+.037*i,1.922*s,.774,.013,.009)
      for(const k of [-1,1]){
        put(pipe,ink,.659*k,.604,s*1.902,.135,.065,.135,Math.PI/2)
        put(pipe,s>0?0xff5339:0xfff2a4,.659*k,.604,s*1.94,.094,.018,.094,Math.PI/2,0,0,lit)
        box(ocean,s*.865,1.522,k*1.703,.086,1.006,.097,-k*.124)
        box(cream,s*.865,1.55,k*.585,.07,1.073,.081)
        box(gold,s*.892,.918,k*1.23,.036,.092,1.16)
        box(ocean,s*.909,.921,k*1.225,.041,.037,1.162)
        box(ink,s*.885,1.118,k*1.11,.077,.069,1.04)
        box(0x788780,s*.86,.755,1.139*k,.115,.085,.744)
      }
      box(0x526066,.896*s,.666,0,.097,.092,1.269)
      box(gold,.9*s,.723,0,.111,.032,1.268)
      box(ink,s*.939,1.628,-1.736,.285,.042,.045)
      box(ocean,s*1.069,1.548,-1.746,.147,.213,.067,0,-s*.28)
      box(0x9fdbdc,s*1.069,1.548,-1.719,.129,.178,.038,0,-s*.28)
      for(const t of [-1,0,1]){
        box(0x8f4629,.384*s,.965,t*.995,.658,.155,.499)
        box(0xcb7240,.384*s,1.191,t*.995+.209,.677,.546,.128,.12)
        box(cream,.384*s,1.402,t*.995+.25,.68,.055,.136,.12)
      }
      put(cube,0xffffff,0,1.555,1.721*s,1.662,.91,.026,-s*.127,0,0,glass)
    }
    box(ocean,0,2.107,0,1.897,.279,3.882)
    box(gold,0,2.24,0,1.92,.067,3.881)
    box(cream,0,2.305,0,1.859,.089,3.8)
    put(orb,cream,0,2.337,0,.929,.092,1.906)
    box(ocean,0,2.434,.18,1.03,.128,1.158)
    for(let i=-3;i<=3;i++)box(ink,0,2.506,.18+i*.125,.869,.022,.066)
    box(ink,0,1.113,-1.547,1.71,.069,.421)
    put(new T.TorusGeometry(.172,.021,8,24),dark,-.384,1.276,-1.38,1,1,1,-.64)
    box(dark,-.384,1.206,-1.468,.051,.202,.133,.56)
    box(gold,.786,1.564,.544,.047,.925,.047)
  })
  const wheels=[]
  for(const s of [-1,1]){
    panel(car,name,1.238,.247,0,2.102,1.944*s,s<0?Math.PI:0)
    panel(car,'云 财 漫 游',1.034,.218,.916*s,.505,0,s*Math.PI/2)
    for(const k of [-1,1]){
      const tire=wheel.clone()
      tire.position.set(.859*s,.313,1.118*k);wheels.push(tire);car.add(tire)
    }
  }
  car.name='环校小巴 · '+name;car.visible=false;V.live.add(car)
  const riders=[[-.384,.98,0x29617b,'spectacles'],[.384,.98,0xffc445],[-.38,0,0xf26344,'bun'],[.38,-.99,0x6396cd,'bobHair']].map(([s,f,tint,hair])=>[s,f,new T.Color(tint).convertLinearToSRGB(),hair])
  function show(c,t,inside){
    car.visible=true;car.position.set(c.x,c.h,c.z);car.rotation.y=-c.a
    for(const tire of wheels)tire.rotation.x=-c.along/.324
    cast.shadow(c.x,c.z,c.h,c.a,2.37,4.51)
    const {person,vec}=cast
    riders.forEach(([s,f,color,hair],i)=>{
      const x=c.x+s*Math.cos(c.a)+f*Math.sin(c.a),z=c.z+s*Math.sin(c.a)-f*Math.cos(c.a)
      person({x,z,a:c.a,h:c.h,hair,color,
        pose:hip=>{hip.set(0,1.072,0);return {tilt:-.05,arms:0}},
        limb:k=>({foot:vec(k*.124,.729,-.335),toe:.09,wrist:vec(k*.155,i?1.127:1.286,i?-.257:-.405),angle:0})},t,inside&&i===1)
    })
  }
  return {car,station,show}
}
// Scenic lines in the game, independent of actual transport services.
function shuttlePlaces(){
  return AN?['安宁1号门','鹏云楼4','观景亭5','图书馆','灵溪广场']:['南院1号门','凌云楼','博源广场','彩色球场','绿色球场']
}
function campusShuttle(F,paths,traffic,cast,P,go,say){
  const name=AN?'02 · 灵溪线':'01 · 南院线',key='ynufe.shuttle.'+Number(AN)
  const signs=shuttleModel(cast,name),ticket=$('busTicket'),bar=$('busBar'),bell=$('busBell')
  const points=AN?[[775,754],[706,760],[610,761],[625,700],[675,684],[716,683],[745,682],[750,622],[761,616],[780,614],[798,623],[805,681],[805,751],[793,754],[775,754]]
                 :[[909,1059],[935,1057],[955,1050],[949,1027],[938,983],[933,961],[904,967],[844,989],[810,975],[752,946],[712,932],[646,902],[668,959],[706,1054],[719,1062],[805,1059],[868,1059],[909,1059]]
  const line=paths.through(points,AN?1.78:2.3)
  const ids=AN?[0,1,4,8,11]:[0,6,9,12,15]
  const stops=shuttlePlaces().map((title,i)=>{
    const [x,z]=points[ids[i]]
    const gap=([u,v])=>Math.hypot(x-u,z-v)
    const k=i?line.pts.reduce((best,u,j)=>gap(u)<gap(line.pts[best])?j:best,0):0
    const along=line.dist[k],pole=signs.station(title)
    const q=[3.45,-3.45,2.81,-2.81,4.75,-4.75].map(side=>line.sample(along,side))
      .find(u=>F.valid(u.x,u.z,.62)&&!traffic.blocks(u.x,u.z,.45))
    pole.position.set(q.x,F.level(q.x,q.z),q.z);pole.rotation.y=-q.a
    return {...q,title,pole,along}
  })
  let marked=0,current=0,requested=false,depart=0,lens=0
  try{marked=Number(localStorage.getItem(key))||0}catch{}
  const tips=AN?[
    '走到校名石旁，拍张入校纪念照。',
    '换成滑板，沿若谷南路去兜风。',
    '附近有遥控船赛，可以试试蛋黄鸭。',
    '进图书馆，看看窗边还有没有空座。',
    '打开校园光影，试试落日里的灵溪。'
  ]:[
    '在校门旁，试试把明信片做成拼图。',
    '朝广场看，凌云楼就在前方。',
    '从这里步行，可以到图书馆。',
    '球场到了，来一场篮球赛吗？',
    '下一站回到校门，记得拍张合影。'
  ]
  const speaker=$('busVoice')
  let spoken=false
  function announce(){
    if(!spoken)return
    const title=stops[current].title.replace('1号','一号').replace('鹏云楼4','鹏云四号楼').replace('观景亭5','五号观景亭')
    const text=$('busNow').textContent.startsWith('停靠')?title+'到了。'+tips[current]:'下一站，'+next().title
    if(sound.announce(text)===false){
      say('设备暂无本地中文语音，可看屏幕报站')
      setVoice(false)
    }
  }
  function setVoice(on){
    spoken=on;speaker.setAttribute('aria-pressed',String(on))
    speaker.textContent=on?'报站中':'听报站'
    if(on)announce()
    else sound.announce('')
  }
  speaker.onclick=()=>setVoice(!spoken)
  const count=()=>stops.filter((_,i)=>marked&(1<<i)).length
  const next=()=>stops[(current+1)%stops.length]
  const left=c=>(next().along-c.along+line.len)%line.len
  function stamp(){
    marked|=1<<current
    try{localStorage.setItem(key,marked)}catch{}
    $('busStamps').textContent=count()===5?'全线集齐':count()+' / 5 站'
  }
  function open(){
    $('busLine').textContent=name
    $('busStops').replaceChildren()
    stops.forEach(({title},i)=>{
      const b=document.createElement('button')
      const done=marked&(1<<i)
      b.innerHTML='<i>'+('0'+(i+1))+'</i><b>'+title+'</b><small>'+(done?'已到访':'上车')+'</small>'+ico('right')
      b.onclick=()=>{ticket.close();board(i)}
      $('busStops').append(b)
    })
    ticket.showModal();ticket.scrollTop=0
  }
  $('busClose').onclick=()=>ticket.close()
  $('shuttleTrip').onclick=open
  function ring(set){
    requested=set
    bell.setAttribute('aria-pressed',String(set))
    bell.textContent=set?'已按铃 · 取消':'下一站下车'
  }
  bell.onclick=()=>{ring(!requested);sound.cue('point',.2,1.3)}
  $('busLens').onclick=()=>{
    if($('pView').getAttribute('aria-pressed')==='true')$('pView').click()
    lens=(lens+1)%3
    $('busLens').textContent=['跟车','侧拍','迎面'][lens]
  }
  function board(i=0){
    const s=stops[i]
    // Leave space around the passengers already on the sidewalk.
    const c={along:s.along,line,shuttle:api,speed:0,side:0,want:0,nextCheck:0}
    let clear=false
    for(const d of [0,-1.8,1.8,-3.6,3.6,-5.4,5.4,-7.2,7.2,-9,9]){
      c.along=(s.along+d+line.len)%line.len
      Object.assign(c,line.sample(c.along,0,2.6))
      if(!traffic.blocks(c.x,c.z,1.39)&&!traffic.people.some(p=>traffic.overlaps(c,p,.1))){clear=true;break}
    }
    go([s.x,s.z,c.x,c.z])
    if(!clear){say('站台有点挤，稍等一下再上车');return}
    traffic.mount(P,c)
    current=i;stamp();ring(false);depart=0;lens=0
    $('busLens').textContent='跟车'
    $('busCode').textContent=name
    $('busNow').textContent=''
    bar.hidden=false
    sound.cue('pass',.15,1.12)
  }
  function end(){
    bar.hidden=true;signs.car.visible=false
    if(!requested)sound.announce('')
  }
  function limit(c,t,dt){
    if(!depart)depart=t+2.5
    if(depart>t)return 0
    const d=left(c)
    const turn=Math.abs(delta(c.a,line.sample((c.along+7)%line.len,0,3).a))
    return Math.min(9.65/(1+turn*1.56),Math.sqrt(9*d),d/dt)
  }
  function update(c,t){
    const arrived=left(c)<.04||left(c)>line.len-.04
    if(arrived){
      current=(current+1)%stops.length
      c.speed=P.speed=0;depart=t+4.6
      stamp();sound.cue('point',.17,1.08)
    }
    const stopped=depart>t
    const info=stopped?'停靠 '+stops[current].title:('下一站 '+next().title)
    const sub=stopped?Math.ceil(depart-t)+' 秒后发车':c.speed<.2?'礼让中':Math.ceil(left(c))+' m'
    if($('busNow').textContent!==info){
      $('busNow').textContent=info
      $('busGuide').hidden=!stopped
      $('busGuide').textContent=stopped?tips[current]:''
      if(stopped)announce()
    }
    if($('busDist').textContent!==sub)$('busDist').textContent=sub
    return requested&&arrived
  }
  function nearby(time,badge){
    let action
    stops.forEach(({pole,x,z,title},i)=>{
      const d=Math.hypot(x-P.x,z-P.z)
      pole.visible=d<96&&(!traffic.riding||d>7)
      if(d<27&&!traffic.riding){
        if(d<5.4&&paths.clear([P.x,P.z],[x,z],.18))action=['乘环校小巴',()=>board(i)]
        else badge('bus'+i,x,z,3.03,'小巴 · '+title,'patrol')
      }
    })
    return action
  }
  function mini(g){
    if(traffic.riding?.shuttle){
      g.strokeStyle=AN?'#bf3c26':'#087879';g.lineWidth=5;g.beginPath()
      for(const [x,z] of line.pts)g.lineTo(x*2,z*2)
      g.stroke()
    }
    for(const s of stops){
      g.fillStyle='#ffca57';g.strokeStyle='#184947';g.lineWidth=3;g.beginPath()
      g.arc(s.x*2,s.z*2,8,0,2*Math.PI);g.fill();g.stroke()
    }
  }
  const api={open,board,nearby,mini,stops,limit,update,draw:signs.show,end,name,
    hide(){for(const s of stops)s.pole.visible=false},
    get angle(){return [.53,-1.38,2.62][lens]}}
  return api
}
// Choose the nearest usable entrance, not the building centre.
function nearbyPlaces(P,rooms,shuttle,pause,walk){
  const sheet=$('nearPlaces'),list=$('nearList'),tabs=[...$('nearTypes').children]
  let groups,fromLife=false
  const distance=([x,z])=>Math.hypot(P.x-x,P.z-z)
  function open(life){
    const places=rooms.doors.map(({info,entries})=>{
      const goal=entries.reduce((a,b)=>distance(a)<distance(b)?a:b)
      return {info,name:info.name,detail:roomKeywords(info).activity,goal,d:distance(goal)}
    }).sort((a,b)=>a.d-b.d)
    const line=shuttle.stops.map(({x,z,title},i)=>({
      i,goal:[x,z],d:distance([x,z]),name:title+'站',detail:shuttle.name
    })).sort((a,b)=>a.d-b.d)
    const food=places.filter(q=>q.info.type==='food')
    const picks=new Set([places[0],food[0],line[0]])
    const kind=q=>q.info?.home?'宿舍':q.info?.type
    const types=new Set([...picks].map(kind))
    for(const q of places){
      if(picks.size===6)break
      if(!types.has(kind(q))){types.add(kind(q));picks.add(q)}
    }
    groups=[[...picks].sort((a,b)=>a.d-b.d),places,food,line]
    fromLife=life
    pause(true)
    $('nearLocation').textContent=M.school+'  /  '+$('hereTitle').textContent
    show(0);sheet.showModal()
  }
  function close(leave=false){
    sheet.close()
    groups=null;list.replaceChildren()
    if(leave||!fromLife)pause(false)
  }
  function show(index){
    tabs.forEach((b,i)=>b.setAttribute('aria-pressed',i===index))
    list.replaceChildren()
    for(const q of groups[index]){
      const box=document.createElement('div'),r=q.info,art=r&&roomPictures[(AN?'an':'lq')+r.id]
      const picture=art?'<img alt="" loading="lazy" src="'+art+'">':ico(r?roomIcons[r.type]:'bus')
      const meters=Math.round(q.d),there=meters<4
      box.className='nearRow'
      box.innerHTML='<span class="nearArt">'+picture+'</span><div><b>'+q.name+'</b><small>'+q.detail+'</small>'+
        '<em>'+(there?'就在身边':meters+' m')+'</em></div>'+
        (there?'':'<button class="nearWalk">带路</button>')+'<button class="nearGo">'+(r?'进入':'乘车')+'</button>'
      const a=box.querySelector('.nearWalk')
      if(a){
        a.setAttribute('aria-label','带路去'+q.name)
        a.onclick=()=>{close(true);walk(q,q.goal)}
      }
      box.lastChild.setAttribute('aria-label',(r?'进入':'上车 · ')+q.name)
      box.lastChild.onclick=()=>{
        close(true)
        if(r)rooms.enter(r,there)
        else shuttle.board(q.i)
      }
      list.append(box)
    }
    list.scrollTop=0
  }
  tabs.forEach((b,i)=>b.onclick=()=>show(i))
  $('nearTrip').onclick=()=>open(true)
  $('nearTap').onclick=()=>open(false)
  $('nearClose').onclick=()=>close()
  sheet.oncancel=e=>{e.preventDefault();close()}
  sheet.onclick=e=>{
    if(e.target!==sheet)return
    const r=sheet.getBoundingClientRect()
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)close()
  }
}
// Extra court in the sports hall. +Z is the local player's service end.
function badmintonHall({X,Z,H},site,{box,disk,panel,person,chair}){
  const an=site.an,ink=an?'50213e':'163c5b',flag=an?'a33648':'1a6984'
  const gold='ffc95c',white='fffcea',steel='354e59'
  box(0,.002,0,2*X,.006,2*Z,an?'51538a':'30618c','floor')
  box(0,.01,0,7.8,.014,15.48,an?'208b7b':'218e78','floor')
  for(const s of [-1,1]){
    box(s*2.86,.021,0,.38,.004,13.4,'278674')
    for(const x of [2.59,3.05])box(s*x,.026,0,.047,.007,13.44,white)
    for(const z of [1.98,5.94,6.7])box(0,.026,s*z,6.13,.007,.045,white)
    box(0,.026,s*4.34,.044,.007,4.72,white)
    // Padded posts and a tensioned net with a slight dip at the centre.
    box(s*3.21,.112,0,.37,.19,.65,ink)
    disk(s*3.1,.82,0,.095,1.59,gold,'metal')
    disk(s*3.1,1.52,0,.106,.065,ink)
    for(let i=0;i<31;i++){
      const x=s*(i+.5)*.1,y=1.54+.03*(x/3.1)**2
      box(x,y,0,.104,.05,.035,white)
      box(x,y-.395,0,.009,.75,.008,'234050')
    }
    for(let i=0;i<8;i++)box(1.55*s,.816+i*.091,0,3.11,.009,.008,'234050','',0,0,s*.0096)
    for(let i=0;i<9;i++){
      const z=(i-4)*1.98
      box(5.4*s,.42,z,.1,.81,1.952,i%2?flag:ink,'linen')
      box(5.4*s,.84,z,.12,.044,1.966,gold)
    }
    for(let i=0;i<3;i++){
      const h=.41*(i+1),x=s*(6.48+i*.97)
      box(x,h/2,0,.95,h,18.2,steel)
      for(let j=-10;j<=10;j++){
        if(!j)continue
        box(x,h+.175,j*.841,.62,.35,.617,ink)
        box(x,h+.359,j*.841,.66,.068,.671,i===1?gold:flag)
        box(x+s*.303,h+.573,j*.841,.082,.535,.65,i===1?gold:flag)
        if((i*7+j*11+s)%4===0)person(x,j*.841,-s*Math.PI/2,'',h-.028,true)
      }
    }
    for(let j=0;j<4;j++){
      const x=(j+1.2)*1.83*s
      box(x,5.72,-10.566,1.58,4.15,.048,j%2?flag:ink,'linen')
      box(x,3.7,-10.525,1.58,.12,.04,gold)
      panel(x,5.66,-10.507,1.38,1.65,(s>0?'活力校园':'云财羽社')[s>0?j:3-j],j%2?flag:ink)
      if(j%2)person(x,-9.5,Math.PI)
    }
    for(const z of [-6,0,6])box(s*3.6,H-1.51,z,2.45,.093,.25,'fff8cd','glow')
    for(let j=0;j<4;j++)chair(s*(1.51+j*.79),-9.7,-1,0,flag)
    for(const j of [0,1,3])person(s*(1.51+j*.79),-9.7,Math.PI,'',0,true)
  }
  box(0,1.53,-10.69,19.1,3.06,.23,ink,'linen')
  panel(0,2.05,-10.535,7.31,1.31,an?'安 宁   ·   羽 球 擂 台':'龙 泉 路   ·   羽 球 擂 台',ink,gold)
  box(0,7.82,-10.567,19.16,.085,.085,steel,'metal')
  for(let j=0;j<6;j++){
    box((j-2.5)*2.13,.373,-8.34,2.11,.71,.067,j%2?flag:ink)
    panel((j-2.5)*2.13,.374,-8.296,1.89,.51,j%2?'校 园 联 赛':'云 财 漫 游',j%2?flag:ink)
  }
}

// Racket grip begins at the wrist. Its face follows the same swing as the arm.
function badmintonProps(group){
  const colors=new Map()
  function part(parent,geometry,color,x,y,z){
    if(!colors.has(color))colors.set(color,new T.MeshBasicMaterial({color,side:T.DoubleSide}))
    const mesh=new T.Mesh(geometry,colors.get(color))
    mesh.position.set(x,y,z);parent.add(mesh);return mesh
  }
  function racket(accent){
    const stick=new T.Group()
    part(stick,new T.CylinderGeometry(.013,.022,.42,8),0x162937,0,.15,0)
    part(stick,new T.CylinderGeometry(.024,.026,.129,8),accent,0,.005,0)
    const rim=part(stick,new T.TorusGeometry(.163,.018,6,36),accent,0,.518,0)
    rim.scale.y=1.24
    for(let i=-4;i<=4;i++){
      const k=i*.034,d=2*Math.sqrt(.16**2-k*k)
      part(stick,new T.BoxGeometry(.006,d*1.24,.004),0xfff9d9,k,.518,0)
      part(stick,new T.BoxGeometry(d,.006,.004),0xfff9d9,0,.518+k*1.24,0)
    }
    group.add(stick)
    return stick
  }
  const bird=new T.Group()
  part(bird,new T.SphereGeometry(.06,12,8),0xffcc3d,0,-.036,0)
  part(bird,new T.CylinderGeometry(.061,.059,.044,12),0xc43b22,0,.008,0)
  for(let i=0;i<12;i++){
    const a=i*Math.PI/6
    const feather=part(bird,new T.SphereGeometry(1,6,6),i%2?0xfffffb:0xfff3cb,.08*Math.sin(a),.113,.08*Math.cos(a))
    feather.scale.set(.034,.119,.015)
    feather.rotation.set(.33,a,0,'YXZ')
  }
  const marker=part(group,new T.RingGeometry(.27,.32,32),0xffef7b,0,.046,0)
  const shadow=part(group,new T.CircleGeometry(.136,20),0x14534d,0,.039,0)
  marker.rotation.x=shadow.rotation.x=-Math.PI/2
  bird.scale.setScalar(1.44)
  const tail=new T.Group()
  const glint=part(tail,new T.ConeGeometry(.063,.77,8),0xffef82,0,.61,0)
  glint.material.transparent=true;glint.material.opacity=.7;glint.material.depthWrite=false
  group.add(bird,tail)
  return {bird,marker,shadow,tail,sticks:[racket(0xffbe2c),racket(0x93f6fe)]}
}
// Short singles matches. The players cover the court and the user chooses placement, stroke and timing.
function badmintonMatch(site,reset,finish,leave){
  const model=roomModel({...site,type:'badminton',title:'羽球擂台'})
  const view=insideView(model)
  const {bird,sticks,shadow,marker,tail}=badmintonProps(view.group)
  const ui=$('racket'),card=$('racketCard'),panel=$('racketPlay'),banner=$('racketCall')
  const aim=[...$('racketAim').children],buttons=[...$('racketShots').children],rivals=[...$('racketRivals').children]
  const names=AN?['阿榆','小夏']:['阿辰','小陶']
  const team=[1,-1].map((s,i)=>({s,x:-.83*s,z:s*3.6,h:.031,a:i*Math.PI,sport:true,jersey:i?4:7,
    color:new T.Color(i?0xf75f41:0xffcb31).convertLinearToSRGB(),hair:i?'bun':'headband',phase:0,hit:-5,air:0}))
  const score=[0,0],vec=new T.Vector3(),up=new T.Vector3(0,1,0)
  let state='lobby',paused=false,level=0,clock=0,server=0,timer=0,flight,choice,side=-1,best=0,hits=0,lastSqueak=-5
  let follow=false,trackX=0
  const keyName=()=>'ynufe.racket.'+Number(AN)+'.'+level
  const contact=(p,high)=>new T.Vector3(p.x+.38*p.s,high?1.97:.99,p.z-.76*p.s)
  function choose(k){
    level=k
    rivals.forEach((b,i)=>b.setAttribute('aria-pressed',i===k))
    $('racketName').textContent=names[k]
    let record=0
    try{record=Number(localStorage.getItem(keyName()))||0}catch{}
    $('racketBest').textContent=names[k]+(k?' · 擅长追身扣杀':' · 适合练习回球')+(record?'  /  最长 '+record+' 拍':'')
  }
  function target(k){
    side=k
    aim.forEach((b,i)=>b.setAttribute('aria-pressed',i===k+1))
  }
  function showCard(){
    const end=state==='end'
    card.hidden=false;panel.hidden=true
    $('racketCam').hidden=$('racketPause').hidden=true
    $('racketTag').textContent=M.school+'  /  体育馆 · 单打'
    $('racketTitle').textContent=paused?'暂停休息':end?(score[0]>score[1]?'拿下比赛！':'再接再厉'):'羽球擂台'
    $('racketInfo').textContent=paused?'选左线或右线调动对手。来球太低时，用高远球拉回后场。':end?
      score.join(' ∶ ')+'　最长回合 '+best+' 拍':'自动跑位，先得 5 分获胜。选好方向，等白线进入黄区再挥拍。高球能扣杀，低球用吊球或高远球。'
    $('racketStart').textContent=paused?'继续比赛':end?'再打一场':'上场'
    $('racketRivals').hidden=paused;$('racketBest').hidden=paused
    banner.hidden=true
  }
  function updateScore(){
    $('racketHome').textContent=score[0];$('racketAway').textContent=score[1]
    $('racketCount').textContent=hits?hits+' 拍'+(hits>=9?' · 疲劳':''):'先得 5 分'
  }
  function ready(){
    state='serve';timer=0;hits=0;choice=flight=null;banner.hidden=true
    for(const p of team)Object.assign(p,{x:-.38*p.s,z:p.s*3.91,speed:0,hit:-5,air:0,lean:0,high:false})
    bird.position.copy(contact(team[server],false))
    bird.rotation.set(0,0,0)
    updateScore()
  }
  function begin(){
    if(!paused){score.fill(0);server=best=0;ready()}
    paused=false;card.hidden=true;panel.hidden=false;$('racketCam').hidden=$('racketPause').hidden=false
    reset()
  }
  function pause(){
    if(paused||state==='lobby'||state==='end')return
    paused=true;reset();showCard()
  }
  function exit(){
    view.dispose();reset()
    ui.hidden=true;$('play').classList.remove('inRacket')
    if(state==='end')finish('羽球擂台 '+score.join(' ∶ ')+'，最长 '+best+' 拍')
    leave()
  }
  function strike(i,type,lane,precise){
    const p=team[i],opponent=team[1-i],serve=state==='serve'
    p.high=!serve&&flight.high
    p.hit=clock;p.smash=type===2
    const high=type===0
    const depth=high?5.18:type===1?1.62:3.17
    const end=new T.Vector3(lane*(precise?2.04:1.22),high?1.97:.99,opponent.s*depth)
    const duration=(high?1.43:type===1?1.09:.75)+(precise?0:.21)+(i&&!level?.13:0)
    const start=contact(p,p.high)
    const arc=high?2.72:type===1?(p.high?.94:1.34):.72
    flight={i,start,end,duration,arc,high,type,age:0}
    state='flight';choice=null;hits++;best=Math.max(best,hits)
    updateScore()
    sound.cue(type===2?'smash':'racket',i?.39:.56,type===0?1.06:type===1?.88:1)
  }
  function swing(k){
    if(paused||buttons[k].disabled)return
    if(state==='serve'&&!server){strike(0,k,side,true);return}
    if(state!=='flight'||!flight.i||choice)return
    const u=flight.age/flight.duration
    if(u>=.32)choice={type:k,lane:side,precise:u>=.64}
  }
  function point(i){
    state='point';server=i;timer=0;score[i]++
    banner.textContent=(i?'对方得分':'好球！得分')+'   ·   '+hits+' 拍'
    banner.hidden=false
    sound.cue(i?'pass':'point',.28,i?.86:1.13)
    updateScore()
    try{
      if((Number(localStorage.getItem(keyName()))||0)<best)localStorage.setItem(keyName(),best)
    }catch{}
  }
  function run(p,x,z,speed,dt){
    const dx=x-p.x,dz=z-p.z,d=Math.hypot(dx,dz)
    const step=Math.min(d,speed*dt)
    if(p.speed>2.9&&d<.16&&clock-lastSqueak>1.4){
      lastSqueak=clock;sound.cue('squeak',p.s===1?.29:.21)
    }
    p.speed=step/dt;p.phase+=step*3.97
    p.lean=clamp(-dx*.09,-.126,.126)*p.s
    if(d){p.x+=dx*step/d;p.z+=dz*step/d}
  }
  function rally(dt){
    const f=flight,to=1-f.i,p=team[to],other=team[f.i]
    f.age+=dt
    const u=Math.min(1,f.age/f.duration)
    // Drag slows the shuttle down. Its nose follows the tangent of the flight.
    const k=u+.26*u*(1-u)
    bird.position.lerpVectors(f.start,f.end,k)
    bird.position.y+=4*f.arc*u*(1-u)
    vec.subVectors(f.start,f.end).multiplyScalar(1.26-.52*u)
    vec.y-=4*f.arc*(1-2*u)
    bird.quaternion.setFromUnitVectors(up,vec.normalize())
    const dx=f.end.x-.38*p.s,dz=f.end.z+.76*p.s
    const reaction=to?(level?.112:.18):.064
    // A deep clear followed by a crosscourt drop can catch a tired opponent.
    const fatigue=Math.min(3.92,Math.max(0,hits-3)*.244)
    const pace=to?Math.max(.52,(level?4.42:3.83)-fatigue):(level?5.59:6.42)-fatigue*.86
    run(p,dx,dz,f.age>reaction?pace:0,dt)
    run(other,-.38*other.s,3.95*other.s,f.age>.29?(to?2.2:level?1.26:.88):0,dt)
    if(u<1)return
    const reach=Math.hypot(dx-p.x,dz-p.z)
    if(reach<.35&&(to||choice)){
      p.x=dx;p.z=dz
      if(!to)strike(0,choice.type,choice.lane,choice.precise)
      else{
        const lane=Math.abs(other.x)>.85?-Math.sign(other.x):Math.random()<.5?-1:1
        const shot=f.high&&level&&Math.random()<.46?2:Math.random()<.48?1:0
        strike(1,shot,lane,level||Math.random()>.38)
      }
    }else if(to||f.age>f.duration+.135){
      state='fall';timer=0
    }
  }
  function step(dt){
    clock+=dt;timer+=dt
    if(state==='serve'&&server&&timer>1.25)strike(1,0,Math.random()<.5?-1:1,true)
    else if(state==='flight')rally(dt)
    else if(state==='fall'){
      bird.position.y=Math.max(.116,flight.end.y-3.8*timer-6*timer*timer)
      bird.position.z+=dt*2.82*team[1-flight.i].s
      if(bird.position.y<=.116)point(flight.i)
    }else if(state==='point'&&timer>1.74){
      if(score[server]>=5){state='end';choose(level);showCard()}
      else ready()
    }
  }
  function controls(){
    const serve=state==='serve'&&!server,incoming=state==='flight'&&flight.i===1
    const u=incoming?Math.min(1,flight.age/flight.duration):0
    const ready=serve||incoming&&!choice&&u>=.32
    buttons.forEach((b,k)=>b.disabled=!ready||(k===2&&(serve||!flight?.high)))
    $('racketTimer').style.setProperty('--beat',100*u+'%')
    const text=serve?'选方向 · 轻点高远球或吊球发球':state==='point'?'这一分结束':incoming?
      choice?(choice.precise?'击球已锁定':'出拍稍早'):(u>=.64?flight.high?'高球！可以扣杀':'低球！现在回击':'准备接球'):'观察对手 · 选落点'
    if($('racketHint').textContent!==text)$('racketHint').textContent=text
    $('racketBar').classList.toggle('now',u>=.64&&!choice)
  }
  model.players=(cast,t)=>{
    for(const [i,p] of team.entries()){
      const since=t-p.hit,stroke=clamp(since/.32,0,1)
      const reach=1-stroke,ready=state==='serve'&&i===server
      const angle=ready?-2.34:p.high?-.84+stroke*2.3:-2.34+stroke*2.58
      const swing=ready?1:reach
      p.air=p.smash&&reach?Math.sin(stroke*Math.PI)*.174:0
      p.limb=(k,foot,toe,wrist,yaw)=>{
        if(k===1){
          const y=1.27+((p.high?1.62:1.35)-1.27)*swing
          wrist.set(.38+.065*(1-swing),y,-.382-.012*swing)
          const r=sticks[i]
          r.position.set(p.x+p.s*wrist.x,p.h+p.air+y,p.z+p.s*wrist.z)
          r.rotation.set(angle*swing-.38*(1-swing),-p.a,-.41*(1-swing),'YXZ')
        }else wrist.set(-.415,1.04+.18*reach,-.265)
        if(p.speed<.1){foot.x=k*.206;foot.z=k*.107}
        return {foot,toe,wrist,angle:yaw}
      }
      cast.person(p,t)
    }
  }
  function tick(dt){
    if(!paused&&dt>0)step(dt)
    if(!card.hidden&&state!=='end')bird.visible=false
    else bird.visible=true
    tail.visible=state==='flight'&&bird.visible
    if(tail.visible){
      tail.position.copy(bird.position);tail.quaternion.copy(bird.quaternion)
      tail.scale.y=Math.min(.96,flight.age*5,Math.max(0,flight.duration-flight.age)*6)
    }
    shadow.visible=bird.visible
    shadow.position.set(bird.position.x,.04,bird.position.z)
    marker.visible=state==='flight'&&flight.i===1
    if(marker.visible)marker.position.set(flight.end.x,.045,flight.end.z)
    if(!panel.hidden)controls()
    const aspect=innerWidth/innerHeight,menu=state==='lobby'
    if(!paused)trackX+=(team[0].x-trackX)*(1-Math.exp(-dt*5.8))
    if(follow&&!menu){
      const x=trackX*.77+.76,z=11.26
      view.render({x,y:3.24,z,a:Math.atan2(-x,z),pitch:-.192,fov:aspect<.9?Math.max(65,Math.atan(.52/aspect)*2/D):51},clock,.08)
      return
    }
    const x=menu?(aspect<.9?3.43:-4.5)+.52*Math.sin(clock*.33):trackX*.28
    const z=menu?(aspect<.9?8.74:10):aspect<.72?13.2:14.08
    const y=menu?4.48:6.1
    const fov=aspect<.9?Math.max(63,Math.atan(.468/aspect)*2/D):menu?54:60
    view.render({x,y,z,a:Math.atan2(-x,z),pitch:menu?-.29:aspect<.72?-.4:-.469,fov},clock,.08)
  }
  function key(e){
    const k=e.code
    if(e.repeat)return
    if(k==='Escape'){e.preventDefault();if(paused||!card.hidden)exit();else pause();return}
    if(k==='Space'||k==='Enter'){
      e.preventDefault()
      if(!card.hidden)begin()
      else swing(0)
      return
    }
    if(k==='KeyP'){if(paused)begin();else pause();return}
    if(!card.hidden)return
    if(k==='KeyC')$('racketCam').click()
    if(k==='ArrowLeft'||k==='KeyA')target(-1)
    if(k==='ArrowDown'||k==='KeyS')target(0)
    if(k==='ArrowRight'||k==='KeyD')target(1)
    const i=['KeyJ','KeyK','KeyL'].indexOf(k)
    if(i!==-1)swing(i)
  }
  $('racketCam').setAttribute('aria-pressed','false')
  $('racketCam').onclick=()=>{
    follow=!follow
    $('racketCam').setAttribute('aria-pressed',follow)
  }
  rivals.forEach((b,i)=>b.onclick=()=>choose(i))
  aim.forEach((b,i)=>b.onclick=()=>target(i-1))
  buttons.forEach((b,i)=>b.onclick=()=>swing(i))
  $('racketExit').onclick=exit;$('racketStart').onclick=begin;$('racketPause').onclick=pause
  reset();$('play').classList.add('inRacket');ui.hidden=false
  choose(0);target(-1);showCard();updateScore()
  return {key,exit,tick,pause}
}
// The two studios are game spaces, not surveyed rooms. Only the foreground
// pot and the personal collection are dynamic; the rest exports to Blender.
function potteryRoom(an,id){
  return {id,an,type:'pottery',name:an?'德润园':'秋实楼',title:an?'灵溪陶坊':'拾泥社',
    color:an?'196566':'95412f',accent:an?'b6dec8':'efaf67',topic:['校园陶艺社','捏陶','拉坯','上釉','烧制','花瓶','收藏']}
}
function potteryStudio(model,site,tools){
  const {box,disk,dot,panel,person,block,plant,table,chair,notebook,lightRing,rand}=tools
  const {an,color,accent,title}=site
  const oak=an?'b78255':'9c5c38',pine=an?'e0c39a':'d39863',dark=an?'163e43':'4f3531',paper='fff0cf'
  const glaze=an?['81c1b1','f9edc9','428d94','2d4c77','e4bd7e']:['f3d3a4','b35636','3a7773','fef3d9','d9893d']
  function ware(x,y,z,i,h){
    const c=glaze[i%5],a=i%4,slip='cfac76'
    const w=h*[.63,.87,1.39,.52][a]
    disk(x,y+.071*h,z,w*.61,h*.14,slip)
    if(a===2){
      disk(x,y+.259*h,z,w*.75,h*.264,c,'metal')
      disk(x,y+.511*h,z,w*.891,h*.249,c,'metal')
      disk(x,y+.778*h,z,w,h*.302,c,'metal')
    }else{
      dot(x,y+h*.44,z,w,h*(a===1?.76:.72),w,c)
      disk(x,y+h*.756,z,w*.53,h*.39,c,'metal')
    }
    const d=w*(a===2?1.04:.65)
    disk(x,y+h*.949,z,d,h*.102,c,'metal')
    disk(x,y+h*.988,z,d*.966,h*.032,slip)
    disk(x,y+h*1.004,z,d*.82,.004,dark)
  }
  function rack(x,z,n){
    block(x,z,3.93,.73)
    box(x,1.839,z-.296,3.78,3.57,.077,an?'b7bea8':'dbc098','linen')
    for(const s of [-1,1])box(x+s*1.888,1.828,z,.113,3.636,.706,oak,'wood')
    for(let i=0;i<=4;i++){
      const y=.38+i*.789
      box(x,y,z,3.923,.085,.723,oak,'wood')
      box(x,y-.066,z+.277,3.788,.038,.075,paper,'glow')
      if(i<4)for(let k=0;k<5;k++)ware(x-1.452+k*.723,y+.043,z+.021,n+i*3+k,.34+.294*rand())
    }
  }
  for(const side of [-1,1]){
    rack(side*5.982,-9.14,side+3)
    plant(side*3.44,-8.97,1.238)
    for(let j=0;j<13;j++)box(side*(1.931+j*.149),2.22,-9.638,.055,4.298,.22,oak,'wood')
    for(let i=0;i<3;i++){
      const z=-4.68+i*4.786,x=side*(an&&i===1?5.855:5.333)
      table(x,z,3.98,1.54,0,.801,pine)
      block(x,z,4.01,1.558)
      for(const s of [-1,1]){
        const px=x+s*.983
        chair(px,z+.99,1,0,color);block(px,z+.99,.534,.54)
        disk(px,.854,z,.75,.106,dark,'metal')
        disk(px,.933,z,.65,.051,'ddb687','wood')
        ware(px,.963,z,i+1+(side+1)*3+s,.385+.181*rand())
        if(i===1||s===side&&i===0)person(px,z+.99,0,'',0,true)
        for(let j=0;j<3;j++){
          const u=px+(j-1)*.23
          disk(u,.843,z-.528,.204,.081,glaze[(j+i)%5])
          disk(u,.889,z-.528,.19,.017,glaze[(j-i+5)%5])
        }
      }
      notebook(x,.801,z+.298)
      for(let j=0;j<3;j++){
        const u=x+(j-1)*1.22
        box(u,4.198,z,.023,1.362,.023,dark)
        disk(u,3.515,z,.46,.219,color,'linen')
        disk(u,3.408,z,.511,.089,accent)
        disk(u,3.35,z,.386,.046,'ffdf8d','glow')
      }
    }
    // Hanging indigo or madder fabrics frame the work area.
    for(let j=0;j<3;j++){
      const x=side*(2.879+j*.66)
      box(x,3.37,-6.035,.632,1.786+(j%2)*.52,.034,j===1?color:accent,'linen')
      for(let k=0;k<4;k++)box(x,2.573-(j%2)*.26+k*.079,-6.008,.625,.024,.018,paper)
      disk(x,3.387,-6.003,.404,.022,paper,'',Math.PI/2)
      disk(x+side*.074,3.45,-5.99,.36,.024,j===1?color:accent,'',Math.PI/2)
    }
    box(side*3.532,4.273,-6.035,2.37,.053,.061,oak,'wood')
    plant(side*7.73,7.914,1.45)
    plant(side*2.49,.141,.87)
  }
  for(const h of [3.638,3.996])lightRing(0,h,-2.18,h<3.9?1.714:2.216,36)
  // Kiln alcove and a three-place shelf for the player's fired pieces.
  box(0,2.321,-9.596,3.743,4.59,.4,color,'linen')
  panel(0,3.774,-9.389,2.96,.896,title,color,paper)
  block(0,-8.3,3.22,2.089)
  for(let i=0;i<12;i++){
    const r=3.16-.012*(i-3)**2
    disk(0,.122+.241*i,-8.35,r,.232,i%2?'965233':'ad6741')
  }
  disk(0,3.002,-8.35,2.04,.216,oak)
  disk(0,3.132,-8.35,1.82,.054,dark,'metal')
  box(0,.861,-6.243,1.45,.136,1.122,'804227')
  block(0,-6.37,1.454,1.422)
  // Recessed arched kiln. An opening in the firebrick surrounds the plinth.
  const ember='fda154'
  disk(0,1.511,-6.673,1.327,.04,'592922','',Math.PI/2)
  box(0,1.107,-6.675,1.326,.831,.046,'592922')
  for(let j=0;j<12;j++){
    const a=(j+.5)*Math.PI/12
    box(.764*Math.cos(a),1.51+.764*Math.sin(a),-6.632,.237,.184,.186,j%2?'70351f':'874023','',0,0,a)
    box(.63*Math.cos(a),1.51+.63*Math.sin(a),-6.605,.034,.146,.078,ember,'glow',0,0,a)
  }
  for(let s of [-1,1])for(let k=0;k<4;k++){
    box(s*.768,.781+.21*k,-6.634,.246,.196,.178,'874023')
    box(s*.628,.781+.21*k,-6.602,.036,.188,.072,ember,'glow')
  }
  disk(0,.928,-6.131,1.02,.032,'553126','metal')
  table(0,-5.022,3.168,.883,0,.886,oak);block(0,-5.022,3.179,.895)
  for(let k=-1;k<=1;k++)disk(.951*k,.932,-5.022,.787,.089,an?'fff2cb':'60342a','wood')
  panel(0,.718,-4.541,1.526,.258,'我的作品架',color,paper)
  // Throwing wheel, slip bowl, wire cutters and brushes.
  table(0,-1.797,3.628,1.439,0,.861,pine);block(0,-1.797,3.648,1.463)
  box(0,.445,-1.104,3.391,.721,.089,color,'linen')
  panel(0,.481,-1.049,2.19,.388,'校园陶艺社',color,paper)
  for(const [y,d,h,c] of [[.943,1.309,.156,dark],[1.031,1.25,.051,accent],[1.072,1.137,.056,color],[1.122,1.07,.058,oak],[1.16,.99,.025,'aa9683']])
    disk(0,y,-1.797,d,h,c,'metal')
  for(let k=0;k<4;k++){
    const x=.752+k*.243
    disk(x,.917,-2.093,.224,.114,paper)
    disk(x,.974,-2.093,.182,.009,glaze[k],'metal')
    disk(-.85-k*.128,.884,-1.487,.031,.433,oak,'wood',Math.PI/2,.12*k)
  }
  disk(-1.35,1.006,-2.066,.277,.288,color)
  for(let j=-2;j<=2;j++){
    const u=-1.35+.054*j
    box(u,1.263,-2.066+.066*Math.cos(j),.024,.56,.024,pine,'wood',0,.124*j,-.09*j)
    dot(u+.026*j,1.54,-2.066+.066*Math.cos(j)+.035*j,.043,.086,.041,dark,0,.124*j,-.09*j)
  }
  notebook(1.275,.861,-1.434);ware(-.915,.861,-2.029,2,.226)
  person(-1.262,-2.933,Math.PI)
  model.zones.push({kind:'event',x:0,z:-.15,r:1.627})
}
// The editable profile runs from the foot to the lip. A second, inward
// facing sweep closes the inside of the piece, leaving a real open mouth.
const clayForms=['梅瓶','茶盏','花器']
const clayGlazes=[
  ['湖青','#c2ede0','#398a86','#104852','#fff4cc','#f2ae53'],
  ['青花','#fffcec','#e2edf5','#103e8b','#285d9f','#ac7830'],
  ['柿红','#ffb45d','#c54126','#722626','#ffe6bb','#ffcf69'],
  ['暮紫','#ae92cf','#302558','#211844','#eacde7','#f3c689']
]
const clayPatterns=['山水','海浪','落花','素面']
function clayBlank(shape){
  const values=[[.15,.152,.193,.226,.283,.307,.265,.132,.098,.113],
                [.127,.169,.236,.284,.31,.328,.341,.352,.361,.366],
                [.176,.227,.283,.302,.262,.187,.156,.173,.242,.257]][shape]
  const radii=Array.from({length:37},(_,i)=>{
    const k=Math.floor(i/4),s=i/4-k
    return values[k]*(1-s)+(values[k+1]||0)*s
  })
  return {shape,height:[.758,.31,.635][shape],radii,glaze:shape,pattern:shape}
}
function clayGeometry({radii,height}){
  const outer=[new T.Vector2(.001,0),new T.Vector2(radii[0]*.88,0),new T.Vector2(radii[0]*.88,.021)]
  const inner=[],slice=(height-.047)/36
  for(let i=0;i<=36;i++){
    const v=i/36
    const r=(radii[Math.max(0,i-1)]+radii[i]*2+radii[Math.min(36,i+1)])*.25
    const y=.035+slice*i
    outer.push(new T.Vector2(r,y))
    if(v*height>.029)inner.push(new T.Vector2(r-.027,y))
  }
  const lip=outer.at(-1)
  outer.push(new T.Vector2(lip.x-.003,lip.y+.008),new T.Vector2(lip.x-.013,height),new T.Vector2(lip.x-.024,lip.y+.008))
  const wall=outer.concat(inner.reverse(),[new T.Vector2(radii[0]*.59,.053),new T.Vector2(.001,.053)])
  const g=new T.LatheGeometry(wall,96),{position,uv}=g.attributes
  const tone=new T.BufferAttribute(new Float32Array(position.count*3),3)
  for(let j=0;j<position.count;j++){
    const f=position.getY(j)/height,k=j%wall.length
    const s=k<outer.length?.73+.27*Math.min(f*5,1):.24+.71*f*f
    uv.setY(j,k<outer.length?f:1.03)
    tone.setXYZ(j,s,s,s)
  }
  g.setAttribute('color',tone)
  return g
}
function clayPaint(texture,glaze,pattern){
  const canvas=texture.image,c=canvas.getContext('2d')
  const [,sky,bottom,ink,milk,gold]=glaze<0?['陶土','#d79367','#ac5a3e']:clayGlazes[glaze]
  c.save();c.scale(canvas.width/1536,canvas.height/640)
  const wash=c.createLinearGradient(0,0,0,640)
  wash.addColorStop(0,sky);wash.addColorStop(.21,sky);wash.addColorStop(.92,bottom)
  c.fillStyle=wash;c.fillRect(0,0,1536,640)
  function disk(x,y,r,col){
    c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fillStyle=col;c.fill()
  }
  function line(y,w,col){c.fillStyle=col;c.fillRect(0,y,1536,w)}
  if(glaze>=0){
    c.lineJoin=c.lineCap='round'
    if(pattern===0){
      for(let k=-1;k<3;k++){
        const x=k*768+199
        disk(x,210,58,gold)
        for(let j=0;j<4;j++){
          c.lineWidth=4;c.strokeStyle=milk;c.beginPath()
          const a=x+76+j*37,b=184-j*29+24*Math.sin(3*j)
          c.moveTo(a-15,b-9);c.quadraticCurveTo(a-3,b-8,a,b);c.quadraticCurveTo(a+4,b-10,a+14,b-12);c.stroke()
        }
      }
      for(let k=0;k<4;k++){
        c.fillStyle=[milk+'57',ink+'4d',ink+'84',ink+'db'][k]
        c.beginPath();c.moveTo(0,620)
        for(let x=0;x<=1536;x+=3){
          const a=x*Math.PI/384
          const y=296+k*69-82*Math.sin(a*2+k*2.83)-21*Math.sin(a*5+3*k)-12*Math.sin(a*12)-5*Math.cos(a*37+k)
          c.lineTo(x,y)
        }
        c.lineTo(1536,620);c.fill()
      }
      for(let j=0;j<6;j++){
        const x=72+j*256,y=369+48*(j%3)
        c.fillStyle=ink;c.fillRect(x-4,y-143,8,218)
        for(let a=0;a<8;a++){
          const w=11+a*7,b=y-167+a*21
          c.beginPath();c.moveTo(x,b);c.lineTo(x-w,b+48);c.lineTo(x+w,b+48);c.fill()
        }
      }
    }else if(pattern===1){
      // Keep the sun on the broad shoulder, just behind the first waves.
      for(let x=307;x<1536;x+=768){
        c.beginPath();c.ellipse(x,236,51,34,0,0,2*Math.PI);c.fillStyle=gold;c.fill()
        c.strokeStyle=gold;c.lineWidth=3
        c.beginPath();c.ellipse(x,236,59,40,0,0,2*Math.PI);c.stroke()
        for(const [dx,y,w] of [[-108,202,23],[84,180,18],[135,211,31]]){
          const a=x+dx
          c.strokeStyle=ink;c.lineWidth=5
          c.beginPath();c.moveTo(a-w,y-12)
          c.quadraticCurveTo(a-5,y-9,a,y);c.quadraticCurveTo(a+3,y-10,a+w,y-15);c.stroke()
        }
      }
      for(let j=0;j<6;j++)for(let k=-1;k<10;k++){
        const x=(k+(j%2)*.5)*192,y=361+j*58
        disk(x,y,112,j%2?ink:bottom)
        for(let r=17;r<112;r+=18){
          c.lineWidth=5;c.strokeStyle=r===107?gold:milk;c.beginPath();c.arc(x,y,r,Math.PI,2*Math.PI);c.stroke()
        }
      }
    }else if(pattern===2){
      for(let k=-1;k<3;k++){
        c.save();c.translate(768*k,0)
        c.lineWidth=8;c.strokeStyle=ink
        c.stroke(new Path2D('M35 566Q217 424 344 187M181 425Q339 395 421 267M386 309L536 282M297 277Q270 192 216 142'))
        for(const [x,y,r] of [[167,431,24],[224,143,41],[334,185,64],[272,294,43],[457,273,48],[532,297,33],[382,322,28],[610,427,31],[691,169,23],[227,231,22]]){
          for(let j=0;j<5;j++){
            const a=j*Math.PI*.4+x
            disk(x+Math.sin(a)*r*.63,y+Math.cos(a)*r*.63,r*.46,j%3===0?sky:milk)
          }
          disk(x,y,r*.29,gold);disk(x,y,r*.114,ink)
        }
        c.restore()
      }
    }
    line(3,9,gold);line(15,5,ink);line(42,3,gold)
    line(568,72,ink);line(562,8,gold);line(585,3,gold);line(614,26,'#ae7f57')
  }
  for(let i=0;i<320;i++){
    c.fillStyle=(i%2?'#ffffff':'#331801')+(glaze<0?'10':'05')
    c.fillRect(0,i*2,1536,.48+.43*Math.sin(i))
  }
  c.restore();texture.needsUpdate=true
}
function porcelain(hall){
  const card=document.createElement('canvas')
  card.width=hall?512:1536;card.height=hall?256:640
  const map=new T.CanvasTexture(card)
  map.colorSpace=T.SRGBColorSpace;map.anisotropy=4
  const gloss={value:1}
  const mat=new T.MeshPhongMaterial({map,shininess:63,vertexColors:true,side:T.DoubleSide})
  // Reflections of the tall gridded studio windows curve around the neck.
  mat.onBeforeCompile=s=>{
    s.uniforms.lacquer=gloss
    s.fragmentShader='uniform float lacquer;\n'+s.fragmentShader.replace('#include <opaque_fragment>',`
      vec3 rr=reflect(-normalize(vViewPosition),normal);
      vec2 st=vec2(atan(rr.x,rr.z),rr.y);
      float window=1.-smoothstep(.32,.396,abs(abs(st.x)-1.19));
      window*=smoothstep(-.37,-.31,st.y)*(1.-smoothstep(.68,.76,st.y));
      window*=smoothstep(.019,.053,abs(abs(st.x)-1.19))*smoothstep(.015,.048,abs(st.y-.29));
      float edge=pow(1.-clamp(dot(normal,normalize(vViewPosition)),.0,1.),4.);
      outgoingLight+=lacquer*(vec3(.157,.207,.224)*window+vec3(.27,.25,.205)*edge);
      #include <opaque_fragment>`)
  }
  const piece=new T.Mesh(new T.BufferGeometry(),mat)
  function shape(data){
    piece.geometry.dispose()
    piece.geometry=clayGeometry(data)
  }
  function surface(data,wet=false){
    gloss.value=wet?.036:1
    mat.shininess=wet?12:72
    mat.specular.setHex(wet?0x27201e:0x736c64)
    clayPaint(map,wet?-1:data.glaze,data.pattern)
  }
  return {piece,shape,surface}
}


// Render the near clay and the light-catching rim at native resolution after
// defocusing the distant room. Depth keeps the wheel and tools in focus.
function potteryLens(room){
  const {camera,group}=room,r=V.renderer
  const rt=new T.WebGLRenderTarget(1,1)
  rt.depthTexture=new T.DepthTexture(1,1,T.UnsignedIntType)
  const d={value:1},step={value:new T.Vector2()},size=new T.Vector2()
  const mat=new T.ShaderMaterial({
    uniforms:{behind:{value:rt.texture},depth:{value:rt.depthTexture},focus:d,px:step},
    vertexShader:`varying vec2 st;
      void main(){st=uv;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader:`uniform sampler2D behind,depth;
      varying vec2 st;uniform float focus;uniform vec2 px;
      void main(){
        float z=texture2D(depth,st).x;
        float dist=.041*110./(110.-z*(110.-.041));
        float amount=smoothstep(.43,2.9,abs(dist-focus));
        vec3 c=texture2D(behind,st).rgb;
        if(amount>.01){
          vec2 dir=vec2(.56,.828);
          for(int i=0;i<22;i++){
            dir=mat2(-.73737,.67549,-.67549,-.73737)*dir;
            c+=texture2D(behind,st+px*dir*sqrt(float(i)+1.)*amount).rgb;
          }
          c/=23.;
        }
        gl_FragColor=vec4(c*(1.-.206*amount),1.);
      }`
  })
  const screen=new T.Scene(),flat=new T.OrthographicCamera(-1,1,1,-1,0,2)
  const quad=new T.Mesh(new T.PlaneGeometry(2,2),mat)
  screen.add(quad)
  function render(distance){
    r.getDrawingBufferSize(size)
    const scale=Math.min(1,1060/Math.max(size.x,size.y))
    rt.setSize(Math.round(scale*size.x),Math.round(scale*size.y))
    d.value=distance;step.value.set(.0028*size.y/size.x,.0028)
    const original=group.background
    r.setRenderTarget(rt);r.render(group,camera)
    r.setRenderTarget(null);r.render(screen,flat)
    camera.layers.set(2);group.background=null
    r.autoClear=false;r.clearDepth();r.render(group,camera);r.autoClear=true
    camera.layers.set(0);group.background=original
  }
  return {render,dispose(){rt.dispose();quad.geometry.dispose();mat.dispose()}}
}
function visitPottery(){
  visitRoom(openRooms.find(q=>q.type==='pottery'))
  game.rooms.openPottery()
}
function ceramicWorkshop(room,site,resetInput,finish){
  const hud=$('pottery'),panel=$('clayPanel'),kbd=$('clayUndo'),rack=$('claySaved')
  const group=room.group,{shape,surface,piece}=porcelain(false)
  const lamp=new T.DirectionalLight(0xffecd3,2.16)
  lamp.position.set(-5,7,4)
  const fill=new T.HemisphereLight(0xdbefff,0xd59d79,1.86)
  group.add(lamp,fill,piece)
  piece.name='手拉坯'
  const turntable=new T.Group(),bronze=new T.MeshPhongMaterial({color:0xf3cf89})
  for(let i=1;i<=5;i++){
    const lip=new T.Mesh(new T.TorusGeometry(.09*i,.003,5,72),bronze)
    lip.rotation.x=Math.PI/2;turntable.add(lip)
  }
  const pin=new T.Mesh(new T.BoxGeometry(.032,.005,.061),bronze)
  pin.position.z=.418;turntable.add(pin)
  turntable.position.set(0,1.176,-1.797)
  group.add(turntable)
  const guide=new T.Mesh(new T.TorusGeometry(1,.012,8,84),new T.MeshBasicMaterial({color:0xffdd83,transparent:true,opacity:.9}))
  guide.rotation.x=Math.PI/2;guide.visible=false;group.add(guide)
  let guideFor=0
  const lens=potteryLens(room)
  const shade=new T.Mesh(new T.CircleGeometry(1,64),new T.MeshBasicMaterial({color:0x2e1811,transparent:true,opacity:.39,depthWrite:false}))
  shade.rotation.x=-Math.PI/2
  group.add(shade)
  const savedKey='ynufe.pottery.1'
  let saved=[]
  try{
    const items=JSON.parse(localStorage.getItem(savedKey))
    if(Array.isArray(items))saved=items.filter(p=>clayForms[p?.shape]&&clayGlazes[p.glaze]&&clayPatterns[p.pattern]&&p.height>=.28&&p.height<=.85&&p.radii?.length===37&&p.radii.every(r=>r>=.055&&r<=.415)).slice(0,3)
  }catch{}
  const slots=[-1,0,1].map(k=>{
    const vase=porcelain(true)
    vase.piece.position.set(.951*k,.98,-5.022)
    vase.piece.name='作品架 '+(k+2)
    group.add(vase.piece)
    return vase
  })
  let data,mode='outside',hold,history=[],speed=0,heat=0,level=20,angle=.53,post=false
  const label=p=>clayGlazes[p.glaze][0]+clayPatterns[p.pattern]+clayForms[p.shape]
  function collection(){
    rack.replaceChildren()
    for(const [i,v] of slots.entries()){
      const item=saved[i]
      v.piece.visible=!!item
      if(!item)continue
      v.shape(item);v.surface(item);v.piece.rotation.y=.25+2*i
      const btn=document.createElement('button')
      btn.textContent=label(item)
      btn.onclick=()=>{
        data=structured(item);history=[];angle=.28;measure();surface(data)
        $('clayResult').textContent=label(data)
        $('clayReceipt').textContent='作品架第 '+(i+1)+' 件 · '+size()
        phase('show')
      }
      rack.append(btn)
    }
    $('clayShelf').disabled=!saved.length
  }
  function structured(p){return {...p,radii:p.radii.slice()}}
  function size(){return '高 '+Math.round(100*data.height)+' 厘米 · 口径 '+Math.round(200*data.radii[36])+' 厘米'}
  function measure(){
    $('claySize').textContent=size()
    $('clayHeight').value=Math.round(data.height*100)
    $('clayLevel').value=level
    $('clayWidth').value=Math.round(data.radii[level]*1000)
    $('clayZone').textContent=level<10?'器足':level<26?'器身':'器口'
    kbd.disabled=!history.length
    shade.scale.setScalar(data.radii[0]*1.07)
    shade.position.copy(turntable.position);shade.position.y+=.004
    shape(data)
  }
  function select(){
    for(const [i,btn] of $$('[data-form]',hud).entries())btn.setAttribute('aria-pressed',String(i===data.shape))
    for(const [i,btn] of $$('[data-glaze]',hud).entries())btn.setAttribute('aria-pressed',String(i===data.glaze))
    for(const [i,btn] of $$('[data-pattern]',hud).entries())btn.setAttribute('aria-pressed',String(i===data.pattern))
    $('clayName').textContent=label(data)
    measure()
    surface(data,mode==='form'||mode==='outside')
  }
  function phase(s){
    mode=s;hold=null;post=false;hud.dataset.step=s
    hud.hidden=s==='outside'
    $('play').classList.toggle('makingClay',!hud.hidden)
    $('clayAdjust').hidden=s!=='form';$('clayColors').hidden=s!=='paint'
    $('clayFire').hidden=s!=='kiln';$('clayDone').hidden=s!=='show'
    $('clayRack').hidden=s!=='shelf'
    $('clayShelf').hidden=s==='kiln'||s==='shelf'
    $('claySnap').hidden=s==='kiln'||s==='shelf'
    $('clayAngle').hidden=s==='kiln'||s==='shelf'
    $('clayTitle').textContent=({form:'拉坯',paint:'上釉',kiln:'烧制',show:'出窑',shelf:'作品架'})[s]||''
    piece.position.copy(turntable.position)
    const layer=s==='outside'?0:2
    guide.layers.set(layer);guide.visible=false;guideFor=0
    piece.visible=s!=='shelf'
    lamp.layers.set(layer);fill.layers.set(layer)
    piece.layers.set(layer);shade.layers.set(layer)
    turntable.traverse(o=>o.layers.set(layer))
    for(let i=0;i<slots.length;i++){
      const m=slots[i].piece
      m.visible=!!saved[i]&&(s==='shelf'||s==='outside')
      m.layers.set(layer)
    }
    shade.visible=turntable.visible=s!=='shelf'&&s!=='kiln'
    if(s==='kiln')piece.position.set(0,.948,-6.13)
    piece.material.emissive.setHex(0)
    if(s!=='form')sound.stop()
    draw()
  }
  function open(){
    resetInput()
    phase('form');select()
  }
  function close(){
    if(mode==='outside')return
    phase('outside');speed=0;resetInput()
    if($('soundPanel').open)$('soundPanel').close()
  }
  function checkpoint(){
    history.push(structured(data))
    if(history.length>24)history.shift()
  }
  function sculpt(base,mid,value){
    const amount=value-base[mid]
    for(let j=0;j<=36;j++){
      const r=base[j]+amount*Math.exp(-((j-mid)**2)/40)
      data.radii[j]=clamp(r,j===0?.094:.062,.407)
    }
    level=mid;guideFor=.56;measure()
  }
  function glaze(){
    phase('paint');select();sound.cue('silk',.29,1.15)
  }
  function fired(){
    saved.unshift(structured(data));saved.length=Math.min(3,saved.length)
    let stored=true
    try{localStorage.setItem(savedKey,JSON.stringify(saved))}catch{stored=false}
    collection()
    phase('show')
    $('clayResult').textContent=label(data)
    $('clayReceipt').textContent=size()+(stored?' · 已上架':' · 仅本次保留')
    finish('新作出窑');sound.cue('bowl',.68,1.07)
  }
  function frame(dt){
    const hot=mode==='kiln'
    guideFor=Math.max(0,guideFor-dt)
    guide.visible=mode==='form'&&!post&&(guideFor>0||!!hold)
    if(guide.visible){
      guide.position.copy(turntable.position)
      guide.position.y+=.035+(data.height-.047)*level/36
      guide.scale.setScalar(data.radii[level]+.009)
    }
    speed+=((hold?2.9:mode==='form'?1.58:mode==='show'?.38:.55)-speed)*(1-Math.exp(-6*dt))
    angle+=dt*speed;turntable.rotation.y=piece.rotation.y=angle
    if(mode==='form')sound.motion(6,hold?.87:.42,dt,false,hold?.71:.22)
    if(hot){
      heat=Math.min(1,heat+dt/2.72)
      const glow=Math.sin(heat*Math.PI)
      piece.material.emissive.setRGB(1.62*glow,.37*glow*glow,.032*glow)
      $('clayMeter').value=heat
      $('clayHeat').textContent=heat<.35?'升温 · 釉面渐亮':heat<.73?'窑火正旺':'冷却 · 等待出窑'
      if(heat===1)fired()
    }
    // Frame the real pot in the area still visible above or beside the sheet.
    const rect=panel.getBoundingClientRect(),top=$('clayTop').getBoundingClientRect().bottom
    const side=rect.left>innerWidth*.35
    const w=post?innerWidth:side?rect.left:innerWidth
    const h=post?innerHeight:(side?innerHeight:rect.top)-top
    const sx=w*.5/innerWidth,sy=(post?0:top)/innerHeight+h*.5/innerHeight
    const shelf=mode==='shelf'
    const pitch=shelf?.09:mode==='kiln'?.13:high?.665:.276
    const wide=Math.max(...data.radii)*2
    const width=shelf?3.32:Math.max(.84,wide*1.24)
    const height=shelf?1.08:Math.max(.88,data.height+wide*Math.sin(pitch)*.76+.144)
    const field=Math.max(width*innerHeight/Math.max(w-34,115),height*innerHeight/Math.max(h-22,95))
    const distance=shelf?2.25:Math.min(mode==='kiln'?1.51:4.8,field/(2*Math.tan(21*D)))
    const fov=2*Math.atan(.5*field/distance)/D
    const lift=shelf?1.32:piece.position.y+data.height*.5
    const z=shelf?-5.022:piece.position.z
    return {x:0,z:z+distance*Math.cos(pitch),y:lift+distance*Math.sin(pitch),a:0,pitch:-pitch,fov,clay:{sx,sy,distance,render:lens.render}}
  }
  let high=false
  function attitude(){
    high=!high;$('clayAngle').innerHTML=ico(high?'walk':'drone')+'<span>'+(high?'平视':'俯看')+'</span>'
    draw()
  }
  function rewind(){
    if(!history.length)return
    data=history.pop();select()
  }
  function key(e){
    if(e.code==='Escape'){e.preventDefault();close();return}
    if(mode!=='form'||e.target.tagName==='INPUT')return
    if(e.code==='KeyZ'){rewind();return}
    if(!e.code.startsWith('Arrow'))return
    e.preventDefault()
    if(e.code==='ArrowUp'||e.code==='ArrowDown'){
      level=clamp(level+(e.code==='ArrowUp'?2:-2),0,36);measure()
    }else{
      if(!e.repeat)checkpoint()
      sculpt(data.radii.slice(),level,data.radii[level]+(e.code==='ArrowRight'?.009:-.009))
    }
  }
  const events=new AbortController()
  function bind(el,event,fn){el.addEventListener(event,fn,{signal:events.signal})}
  function button(id,fn){bind($(id),'click',fn)}
  bind(hud,'pointerdown',e=>{
    if(e.button||hold||e.target.closest('button,#clayPanel')||!['form','paint','show'].includes(mode))return
    const project=y=>new T.Vector3(0,piece.position.y+y,piece.position.z).project(room.camera)
    const a=project(0),b=project(data.height),cy=(1-b.y)*innerHeight*.5,h=(b.y-a.y)*innerHeight*.5
    const i=clamp(Math.round(36*(1-(e.clientY-cy)/h)),0,36)
    hold={id:e.pointerId,x:e.clientX,sign:e.clientX<(1+a.x)*innerWidth*.5?-1:1,
      start:angle,i,base:data.radii.slice(),scale:data.height/h}
    hud.setPointerCapture(e.pointerId)
    if(mode==='form'){level=i;measure()}
  })
  bind(hud,'pointermove',e=>{
    if(hold?.id!==e.pointerId)return
    const dx=e.clientX-hold.x
    if(mode==='form'){
      if(!hold.moved&&Math.abs(dx)<1)return
      if(!hold.moved){checkpoint();hold.moved=true}
      sculpt(hold.base,hold.i,hold.base[hold.i]+hold.sign*hold.scale*dx)
    }
    else angle=hold.start+.018*dx
  })
  for(const name of ['pointerup','lostpointercapture','pointercancel'])bind(hud,name,e=>{if(hold?.id===e.pointerId)hold=null})
  for(const [i,btn] of $$('[data-form]',hud).entries())bind(btn,'click',()=>{
    checkpoint();data=clayBlank(i);level=20;select();sound.cue('bowl',.46,.87+i*.08)
  })
  for(const name of ['clayHeight','clayWidth']){
    bind($(name),'pointerdown',checkpoint)
    bind($(name),'keydown',e=>{if(!e.repeat)checkpoint()})
  }
  bind($('clayHeight'),'input',e=>{data.height=+e.target.value/100;measure()})
  bind($('clayLevel'),'input',e=>{level=+e.target.value;guideFor=.87;measure()})
  bind($('clayWidth'),'input',e=>sculpt(data.radii.slice(),level,+e.target.value/1000))
  for(const type of ['glaze','pattern'])for(const [i,btn] of $$('[data-'+type+']',hud).entries())bind(btn,'click',()=>{
    data[type]=i;select();sound.cue('point',.34,.92+i*.097)
  })
  // Chrome can suppress the synthesized click just after a fast touch drag.
  bind(kbd,'pointerup',e=>{
    if(e.pointerType==='touch'&&kbd.contains(document.elementFromPoint(e.clientX,e.clientY)))rewind()
  })
  button('clayUndo',e=>{if(e.pointerType!=='touch')rewind()})
  button('clayNext',glaze);button('clayBack',open)
  button('clayBake',()=>{heat=0;phase('kiln');sound.cue('gust',.42,1.85)})
  button('clayNew',()=>{data=clayBlank((data.shape+1)%3);history=[];open()})
  button('clayAngle',attitude);button('clayExit',close);button('clayReturn',close)
  button('clayShelf',()=>{phase('shelf');sound.cue('bowl',.42,1.34)})
  button('clayResume',open)
  bind($('claySnap'),'click',()=>{post=true;sound.stop();hold=null})
  bind($('postcard'),'close',()=>{post=false})
  bind(hud.querySelector('.openSound'),'click',()=>{hold=null;sound.stop()})
  collection()
  data=clayBlank(site.an?2:0);measure();surface(data,true)
  piece.position.copy(turntable.position)
  high=true;attitude()
  function dispose(){close();events.abort();rack.replaceChildren();lens.dispose()}
  return {open,close,frame,key,dispose,get active(){return mode!=='outside'},
    get name(){return mode==='form'?clayForms[data.shape]+'素坯':label(data)}}
}

const AN=location.hash.split('/')[0]==='#anning'
const zones=AN?['灵溪','生活区','运动区']:['南院','北院','春园']
const northAngle=AN?44:47
const $=id=>document.getElementById(id)
const $$=(q,root=document)=>Array.from(root.querySelectorAll(q))
const svgPaths={
 racket:'M4 20L10 14M7 17L8 11M7 17L13 16M10 14C7 11 9 6 12 4S18 2 20 4 22 9 20 12 13 17 10 14ZM11 6L18 13M14 4L20 10M10 10L14 14M10 12L18 4M13 15L21 7',
 bus:'M4 17V6Q4 3 7 3H17Q20 3 20 6V17Q20 19 18 19H6Q4 19 4 17ZM4 7H20M4 13H20M7 16H8M16 16H17M6 19V21M18 19V21M12 7V13',
 puzzle:'M4 4h6a2 2 0 1 1 4 0h6v6a2 2 0 0 0 0 4v6h-6a2 2 0 0 0-4 0H4v-6a2 2 0 1 1 0-4Z',
 clay:'M8 3h8M9 4c1 3 0 4-3 7s-2 7 2 10h8c4-3 5-7 2-10s-4-4-3-7M6 12h12M5 16h14',
 boat:'M4 13V8h16v5M9 8V4h6v4M2 14l10-3 10 3-3 5M2 21q3 2 6-1 4 3 8 0 3 3 6 1M5 19l-3-5',
 kite:'M12 2L21 9L12 19L3 9ZM3 9H21M12 2V19M12 19Q12 23 8 21T3 22',
 mic:'M8.5 12.7a6 6 0 1 1 2.8 2.8l-6 6-2.8-2.8 6-6M11 6l7 7M5.5 15.8l2.7 2.7',
 note:'M9 17V5l11-2v12M9 8l11-2M9 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0M20 15a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
 eraser:'M3 12l9-9 9 9-9 9H8l-5-5zM7 8l9 9m-4 4h9',
  hoops:'M10 10C5 10 2 12 2 15s4 5 10 5 10-2 10-5-3-5-8-5M10 15V5a2 2 0 0 1 4 0v10M6 14c2 3 10 3 12 0',
  koi:'M2 12c6-8 12-7 16-2l4-4v12l-4-4c-4 5-10 6-16-2zM10 7c2 3 2 7 0 10M6.8 11.5v.1M11 6l4-3 1 5',
 lantern:'M8 5V3h8v2M5 6h14l2 4v4l-2 3H5l-2-3v-4zM8 19h8M12 19v3M10 6l-2 4v4l2 3m4-11 2 4v4l-2 3',
 plane:'M2 10L22 2l-8 20-3-9zM11 13L22 2M11 13l-3 6 4-3',
 scenery:'M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1M3 17l6-6 5 5 3-3 4 4M17 8a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
 drone:'M8 10l-4-4m12 4 4-4M8 14l-4 4m12-4 4 4M3 9a3 3 0 1 1 4-4m10 0a3 3 0 1 1 4 4M3 15a3 3 0 1 0 4 4m10 0a3 3 0 1 0 4-4M8 9h8v6H8zM11 12h2',
 door:'M3 21h18M5 21V4l10-2v19M15 5h4v16M11 12h.5',
 paw:'M12 10c-2 0-3 2-5 4-3 2-3 6 0 7 2 .6 3-1 5-1s3 1.6 5 1c3-1 3-5 0-7-2-2-3-4-5-4M3 8a1.8 2.55-23 1 0 2 4.6A1.8 2.55-23 1 0 3 8M21 8a1.8 2.55 23 1 1-2 4.6A1.8 2.55 23 1 1 21 8M7.7 2a1.9 2.8-12 1 0 1.2 5.5A1.9 2.8-12 1 0 7.7 2M16.3 2a1.9 2.8 12 1 1-1.2 5.5A1.9 2.8 12 1 1 16.3 2',
 album:'M4 3h15a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H4zM8 3v18M2 8h4m-4 8h4m5-3 2-2 2 2 2-3 2 3',
 save:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
 heart:'M12 21 4.2 13.2C-2 6.6 6 0 12 6c6-6 14 .6 7.8 7.2Z',
 speaker:'M3 9h4l5-4v14l-5-4H3zM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13',
 silent:'M3 9h4l5-4v14l-5-4H3zM16 9l6 6m0-6-6 6',
 tune:'M9 17V5l12-2v12M9 9l12-2M9 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0M21 15a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
 cup:'M5 7h14l-2 14H7L5 7ZM4 7V4h16v3H4Zm5 0 3 7 3-7M13 4l2-3h4',
 chat:'M20 6v8a3 3 0 0 1-3 3H9l-5 4v-4a3 3 0 0 1-2-3V6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3ZM6 10h.4M11 10h.4M16 10h.4',
 spark:'M12 2c1.4 6.6 3.4 8.6 10 10-6.6 1.4-8.6 3.4-10 10-1.4-6.6-3.4-8.6-10-10 6.6-1.4 8.6-3.4 10-10ZM19 2v4m-2-2h4M4 18v4m-2-2h4',
 bag:'M5 7h14l1 14H4L5 7Zm4 3V6a3 3 0 0 1 6 0v4M9 15h6',
 cycle:'M9 16a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM23 16a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM5 16l4-8 3.5 8H5ZM9 8h8l-4.5 8M19 16 16 5h-3M6 5h3',
 motor:'M7.6 17.5a2.8 2.8 0 1 1-5.6 0 2.8 2.8 0 1 1 5.6 0ZM22 17.5a2.8 2.8 0 1 1-5.6 0 2.8 2.8 0 1 1 5.6 0ZM1 14a7 7 0 0 1 9-2l1 4h3l2-8-2-4h-3M15 6l4-1v4l-3-1 3 9M3 9h6',
 board:'M1 12q2 3 4 3h14q2 0 4-3M8 19a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0ZM19 19a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0ZM12 2l-1 5-3 1 1 3h5l3-1-1-2-3-1 1-5',
 brake:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM9 8v8M15 8v8',
 cam:'M3 6h4l2-3h6l2 3h4a1 1 0 011 1v12a1 1 0 01-1 1H3a1 1 0 01-1-1V7a1 1 0 011-1ZM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
 moon:'M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z',
 sun:'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0M12 2v2m0 16v2m10-10h-2M2 12h2M5 5l1.7 1.7M19 19l-1.7-1.7M19 5l-1.7 1.7M5 19l1.7-1.7',
 help:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M9 9a3 3 0 1 1 5 2.24c-1.4 1.03-2 1.06-2 2.76M12 17h.01',
 expand:'M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5',
 shrink:'M3 8h5V3m8 0v5h5M3 16h5v5m8 0v-5h5',
 tour:'M6 4.4Q6 2 8.1 3.3L21 11q1.55 1 0 2L8 20.7Q6 22 6 19.5Z',
 route:'M6 17a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5M18 7a2.5 2.5 0 1 0 0-5 2.5 2.5 0 1 0 0 5M15.5 4.5h-10a3.5 3.5 0 0 0 0 7h12.8a4 4 0 0 1 0 8H8.5',
 search:'M18.7 10.8a7.9 7.9 0 1 1-15.8 0 7.9 7.9 0 1 1 15.8 0ZM16.7 16.7l4.5 4.5',
 close:'M5.8 5.8l12.4 12.4m0-12.4L5.8 18.2',
 aim:'M19.2 12a7.2 7.2 0 1 1-14.4 0 7.2 7.2 0 0 1 14.4 0M12 2v5m0 10v5m-10-10h5m10 0h5M12 12h.01',
 label:'M20.3 10c0 5-8.3 12-8.3 12S3.7 15 3.7 10a8.3 8.3 0 0 1 16.6 0ZM15 10a3 3 0 1 0-6 0 3 3 0 1 0 6 0Z',
 hide:'M2 2l20 20M7 4a8 8 0 0 1 12 10M5 6c-4 6 5 14 7 16l4-4',
 plus:'M12 4v16M4 12h16',minus:'M4 12h16',
 down:'M6 9l6 6 6-6',up:'M6 15l6-6 6 6',
 left:'M15 5l-7 7 7 7',right:'M9 5l7 7-7 7',
 layers:'M12 2 2 7l10 5 10-5-10-5ZM2 12l10 5 10-5M2 17l10 5 10-5',
 mouse:'M5 9a7 7 0 0 1 14 0v6a7 7 0 0 1-14 0ZM12 6v4',
 info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 7h.01M11 11h1v6m-1 0h2',
 school:'M2 8l10-5 10 5H2ZM3 18h18M2 21h20M5 11v4.3M10 11v4.3M14 11v4.3M19 11v4.3',
 food:'M4 3v5.5a3 3 0 1 0 6 0V3M7 3v18M19 21V3c-3 1-4.5 4-4.5 9H19',
 bed:'M3 5v15M3 16h18v4M3 12h18v4M6 12V8h4.5v4M13 12V8h5a3 3 0 0 1 3 3v1',
 sport:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M5 5l14 14M19 5 5 19M3 9a12 12 0 0 1 12 12M21 15A12 12 0 0 1 9 3',
 gate:'M3 21V7h18v14M1 21h22M8 21v-6a4 4 0 0 1 8 0v6M2 7l2-4h16l2 4M5 7v2h14V7',
 more:'M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 14h7v7h-7Z',
 book:'M12 6C9 4 5 4 2 5v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1v14',
 tree:'M12 21v-6M8 17H6a4.5 4.5 0 0 1-1-9 7 7 0 0 1 14 0 4.5 4.5 0 0 1-1 9h-2M12 15l4-4m-4 4-3-3',
 building:'M5 21V4l10-2v19M2 21h20M15 9h5v12M8 8h3M8 12h3M8 16h3',
 cross:'M9 3h6v6h6v6h-6v6H9v-6H3V9h6Z',
 swap:'M7 4v16l-4-4m14 4V4l4 4',
 pause:'M8.5 5v14M15.5 5v14',
 arrow:'M4 12h16m-6-6 6 6-6 6',
 flag:'M5 22V4l4-1 7 2 5-1v10l-5 1-7-2-4 1',
 walk:'M15.6 3.7a1.6 1.6 0 1 1-3.2 0 1.6 1.6 0 0 1 3.2 0M5 12l2-4 5-1 4 5 4 1M12 7l-2 7 4 2 2 5M9 15l-1 4-4 2'
}
const ico=k=>'<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="'+svgPaths[k]+'"/></svg>'
for(const el of $$('[data-icon]'))el.insertAdjacentHTML('afterbegin',ico(el.dataset.icon))
const kinds={
 教学:['school','教学楼','#a02945'],餐饮:['food','食堂','#d47a27'],住宿:['bed','宿舍','#5075bd'],
 运动:['sport','运动','#168367'],校门:['gate','校门','#435971'],文化:['book','文化','#784c98'],
 服务:['building','服务','#346e85'],景观:['tree','景观','#558440']
}
const paint=(k,name='')=>name==='校医院'?['cross','服务','#c64a53']:kinds[k]
const cap=p=>'<span class="bullet" style="--tint:'+paint(p.kind,p.name)[2]+'">'+ico(paint(p.kind,p.name)[0])+'</span>'
const D=Math.PI/180,clamp=(x,a,b)=>Math.max(a,Math.min(b,x)),mobile=()=>innerWidth<=740&&innerHeight>520
const delta=(a,b)=>Math.atan2(Math.sin(b-a),Math.cos(b-a))
const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches
const q=$('query')
let V,M,POI,ordered,thumbs,routeGraph,game,flight
const sound=campusAudio()
const openRooms=campusRooms(AN)
const roomOf=p=>openRooms.find(r=>r.name===p.name)
let selected,hover,category,route,mode='',zone='全景',showNames=true,folded=false,flat=false,tour,tween,focusIndex=-1
let noticeTimer,dirty=0
const view={x:900,y:700,z:7,a:0,e:42*D,span:850,night:0}
function tell(s){
  clearTimeout(noticeTimer);$('status').textContent=s
  noticeTimer=setTimeout(()=>$('status').textContent='',2450)
}
function tick(t){
  dirty=0
  if($('soundPanel').open||$('postcard').open)return
  if(flight?.active){flight.tick(t);return}
  if(game?.active){game.tick(t);return}
  if(tour&&!tour.paused)stepTour(t)
  if(tween){
    const u=clamp((t-tween.start)/tween.ms,0,1)
    const u2=u*u*(3-2*u)
    for(const k in tween.to){
      const s=tween.from[k],goal=tween.to[k]
      view[k]=k==='span'?s*(goal/s)**u2:s+(goal-s)*u2
    }
    view.span+=tween.bump*Math.sin(Math.PI*u)**2
    if(u>=1)tween=null
  }
  V.focus(selected?.name,hover?.name)
  V.frame(view,t)
  labels()
  drawRoute()
  drawMini()
  const nx=Math.sin(northAngle*D+view.a),ny=Math.cos(northAngle*D+view.a)*Math.sin(view.e)
  $('needle').style.transform='rotate('+Math.atan2(nx,ny)+'rad)'
  if(tween||tour&&!tour.paused)draw()
}
function draw(){
  if(!dirty)dirty=requestAnimationFrame(tick)
}
function cancel(){
  if(tour)endTour(false)
  if(tween?.to.night!==undefined)view.night=tween.to.night
  tween=null
}
function fly(to,ms=820,bump=0){
  cancel()
  if('a'in to)to.a=view.a+delta(view.a,to.a)
  if(!ms||reduced)Object.assign(view,to)
  else tween={from:{...view},to,ms,bump,start:performance.now()}
  draw()
}
function fit(xy,a,e,margin,z=6){
  const {l,r,t,b}=margin
  const c=Math.cos(a),s=Math.sin(a),p=Math.sin(e)
  const xs=xy.map(([x,y])=>c*x-s*y),ys=xy.map(([x,y])=>(s*x+c*y)*p)
  const width=Math.max(innerWidth*.36,innerWidth-l-r),height=Math.max(innerHeight*.28,innerHeight-t-b)
  const pixel=Math.max((Math.max(...xs)-Math.min(...xs))/width,(Math.max(...ys)-Math.min(...ys))/height)
  const xmid=(Math.max(...xs)+Math.min(...xs)+(r-l)*pixel)/2,ymid=(Math.max(...ys)+Math.min(...ys)+(b-t)*pixel)/2/p
  return {x:xmid*c+ymid*s,y:ymid*c-xmid*s,z,a,e,span:pixel*innerHeight}
}
const angles=AN?{'全景':-10,'灵溪':-11,'生活区':24,'运动区':34}:{'全景':10,'南院':8,'北院':34,'春园':18}
function preset(name=zone){
  const all=name==='全景',phone=mobile(),short=innerHeight<=560
  let a=angles[name]*D,e=46*D
  if(phone){a=(AN?all?78:96:all?102:name==='北院'?127:98)*D;e=54*D}
  if(flat)e=89.995*D
  const pts=all?M.outline:M.zones[zones.indexOf(name)]
  const box=phone?{l:13,r:47,t:202,b:129}:short?{l:32,r:64,t:69,b:15}:{l:30,r:80,t:all?145:160,b:all?86:105}
  return fit(pts,a,e,box,all?4:7)
}
function modeFlat(isFlat){
  flat=isFlat
  $('flat').textContent=flat?'3D':'2D'
  $('flat').classList.toggle('on',flat)
  $('flat').title=flat?'恢复立体视角':'切换俯视平面图'
  $('flat').setAttribute('aria-label',$('flat').title)
}
function activeZone(name){
  zone=name
  $$('[data-zone]').forEach(b=>{b.classList.toggle('on',b.dataset.zone===zone);b.setAttribute('aria-pressed',b.dataset.zone===zone)})
  gallery()
}
function setZone(name,ms=800){
  closePanel()
  activeZone(name)
  fly(preset(name),ms)
}
function focusView(p,near=true){
  const a=((AN?{'图书馆':19,'灵溪广场':8,'钟楼':-25,'田径场':52,'体育馆':32,'安宁1号门':12}:{'凌云楼':26,'图书馆':-11,'南院田径场':33,'北院体育场':51,'博源广场':-24,'菁华湖':23,'体育馆':-10,'卓远楼':64,'南院1号门':6,'新阳广场':18,'春园':18})[p.name]??(p.a>0?18-p.a:Math.min(58,18-p.a)))*D
  const e=flat?89.995*D:(p.style==='ling'?24:p.style==='library'?29:p.kind==='校门'?32:p.kind==='运动'||p.kind==='景观'?48:36)*D
  let x=p.x,y=p.y,z=flat?0:Math.max(1.5,p.z*.4)
  const width=Math.max(85,p.w,p.d)
  let span=Math.max(near?91:150,width*1.12,p.z*2.47)
  const phone=mobile(),off=phone?0:Math.min(innerWidth*.25,180)
  span=Math.max(span,width*(phone?1.47:1.72)*innerHeight/Math.max(100,innerWidth-2*off-80))
  if(phone)span=Math.max(240,span)
  if(p.name==='凌云楼'){x+=2;y+=6}
  const dx=off*span/innerHeight,dy=(phone?-15:26)*span/innerHeight/Math.sin(e)
  return {x:x-dx*Math.cos(a)-dy*Math.sin(a),y:y+dx*Math.sin(a)-dy*Math.cos(a),z,a,e,span}
}
function pan(dx,dy){
  const u=view.span/innerHeight,c=Math.cos(view.a),s=Math.sin(view.a)
  dy/=Math.sin(view.e)
  view.x-=u*(dx*c+dy*s);view.y-=u*(dy*c-dx*s)
  view.x=clamp(view.x,100,1715);view.y=clamp(view.y,90,1220)
}
function zoom(k,cx=innerWidth*.5,cy=innerHeight*.5,animate=true){
  cancel()
  const before={...view}
  const goal=clamp(view.span*k,35,Math.max(1850,preset('全景').span*1.45))
  pan((cx-innerWidth*.5)*(goal/view.span-1),(cy-innerHeight*.5)*(goal/view.span-1))
  const to={x:view.x,y:view.y,span:goal}
  Object.assign(view,before)
  fly(to,animate?285:0)
}
function rotate(yaw,tilt){
  if(flat&&Math.abs(tilt)>.002)modeFlat(false)
  view.a+=yaw;view.e=clamp(view.e+tilt,12*D,89.995*D)
}
function gestures(){
  const ptrs=new Map(),cv=V.canvas
  let dragging=false,origin=null,lastHit=0,multi=false
  cv.oncontextmenu=e=>e.preventDefault()
  cv.onpointerdown=e=>{
    if(game?.active)return
    if(e.button>2)return
    cancel();cv.setPointerCapture(e.pointerId)
    ptrs.set(e.pointerId,[e.clientX,e.clientY])
    origin=[e.clientX,e.clientY]
    if(ptrs.size===1){dragging=false;multi=false}
    else multi=true
    $('world').classList.add('drag')
  }
  cv.onpointermove=e=>{
    if(game?.active)return
    if(!ptrs.has(e.pointerId)){
      if(e.pointerType!=='mouse'||performance.now()-lastHit<45||tween||tour)return
      lastHit=performance.now()
      const p=POI.get(V.hit(e.clientX,e.clientY))
      if(p!==hover){hover=p;$('world').classList.toggle('hover',!!p);draw()}
      return
    }
    const [x,y]=ptrs.get(e.pointerId)
    const dx=e.clientX-x,dy=e.clientY-y
    if(!dragging&&Math.hypot(e.clientX-origin[0],e.clientY-origin[1])<3&&!multi)return
    dragging=true;hover=null
    if(ptrs.size>1){
      const [u,v]=Array.from(ptrs.entries()).find(([k])=>k!==e.pointerId)[1]
      const d1=Math.hypot(x-u,y-v),d2=Math.hypot(e.clientX-u,e.clientY-v)
      if(d1>4&&d2>4){
        zoom(d1/d2,(u+x)*.5,(v+y)*.5,false)
        rotate(delta(Math.atan2(y-v,x-u),Math.atan2(e.clientY-v,e.clientX-u)),dy*.003)
      }
    }else if(e.buttons===2||e.buttons===4||e.shiftKey||e.ctrlKey){
      rotate(dx*.005,dy*.005)
    }else pan(dx,dy)
    ptrs.set(e.pointerId,[e.clientX,e.clientY])
    draw()
  }
  cv.onpointerup=e=>{
    if(game?.active)return
    if(!dragging&&!multi&&e.button===0&&ptrs.has(e.pointerId)){
      const p=POI.get(V.hit(e.clientX,e.clientY))
      if(p)pick(p)
      else if(mode)closePanel()
    }
    ptrs.delete(e.pointerId)
    if(!ptrs.size)$('world').classList.remove('drag')
  }
  cv.onpointercancel=e=>{ptrs.delete(e.pointerId);$('world').classList.remove('drag')}
  cv.onpointerleave=()=>{hover=null;$('world').classList.remove('hover');draw()}
  cv.addEventListener('wheel',e=>{
    e.preventDefault()
    if(game?.active)return
    zoom(Math.exp(clamp(e.deltaY*(e.deltaMode===1?20:1)*.00155,-.49,.49)),e.clientX,e.clientY,false)
  },{passive:false})
  cv.ondblclick=e=>{if(!game?.active&&!V.hit(e.clientX,e.clientY))zoom(.58,e.clientX,e.clientY)}
  window.addEventListener('keydown',e=>{
    if(flight?.active){flight.key(e);return}
    if(game?.active||$('manual').open||$('roomGuide').open||e.ctrlKey||e.metaKey||e.altKey)return
    if(e.key==='Escape'){
      if(tour)endTour()
      else if(mode)closePanel()
      else q.blur()
      return
    }
    if(e.target.matches('input,select'))return
    if(e.key==='/'){e.preventDefault();q.focus();return}
    const k=e.key.toLowerCase()
    if(k==='r')setZone(zone)
    else if(k==='+'||k==='=')zoom(.71)
    else if(k==='-')zoom(1.4)
    else if(['arrowleft','arrowright','arrowup','arrowdown','q','e','w','a','s','d'].includes(k)){
      e.preventDefault();cancel()
      if(k==='q'||k==='e')rotate(k==='q'?-.075:.075,0)
      else pan(['arrowleft','a'].includes(k)?38:['arrowright','d'].includes(k)?-38:0,['arrowup','w'].includes(k)?38:['arrowdown','s'].includes(k)?-38:0)
      draw()
    }
  })
}
let pins=[],streetLabels=[]
function createLabels(){
  pins=ordered.map(p=>{
    const b=document.createElement('button'),[icon,,color]=paint(p.kind,p.name)
    b.className='pin';b.style.setProperty('--tint',color)
    b.title=p.zone+' · '+p.name
    b.innerHTML='<span class="label"><span class="badge">'+ico(icon)+'</span>'+p.name+'</span><span class="stem"></span><span class="ball"></span>'
    if(roomOf(p)){
      b.firstElementChild.insertAdjacentHTML('beforeend','<i class="openDoor" title="可进楼">'+ico('door')+'</i>')
    }
    b.onclick=()=>pick(p)
    b.onmouseenter=()=>{hover=p;draw()}
    b.onmouseleave=()=>{hover=null;draw()}
    $('markers').append(b)
    return {p,b,w:34+p.name.length*13+(roomOf(p)?19:0)}
  })
  for(const [n,x,y,a,limit] of (AN?[
    ['普融路',670,806,4,1150],['若谷南路',649,760,0,830],['若谷北路',936,498,2,830],
    ['安普路',448,570,0,740],['汇宁东路',1501,828,97,680],['汇安路',1260,686,-29,650],
    ['若谷东路',1153,588,80,610],['南岸小道',678,685,-4,460],['北岸小道',582,637,-19,460]]:[
    ['盘龙江',795,1118,0,1140],['龙泉路',734,583,-23,1080],['龙泉路',1007,435,-35,580],['盘江西路',1000,1086,0,430],
    ['汇新大道',595,918,-18,600],['汇通大道',604,774,67,470],['汇通大道',682,997,67,465],['博远路',823,920,73,370],
    ['致远路',938,875,73,370],['汇康路',1101,906,-17,530],['杏坛路',813,977,24,370],
    ['高教巷',1275,713,91,590],['财大步行街',865,707,58,730],['英华路',1259,396,-40,430],['知秋路',1397,461,-40,405],
    ['金色大道',1559,495,77,740],['汇理大道',1298,319,47,450],['丹华路',1390,336,48,340],
    ['云大龙泉住宅区',1057,650,-19,1820],['春园',553,548,0,2200]])){
    const el=document.createElement('span');el.className='maptext';el.textContent=n
    $('markers').append(el);streetLabels.push({n,x,y,a,limit,el})
  }
}
function labels(){
  const skip=[]
  for(const id of ['filters','dock','panel','mini','spots','tourPanel','zones']){
    const ob=$(id),r=ob.getBoundingClientRect()
    if(!r.width||!r.height)continue
    skip.push([r.left-7,r.top-4,r.right+7,r.bottom+4])
  }
  const avoids=(x,y,w,h)=>{
    const l=x-w/2,r=x+w/2,t=y-h,b=y
    if(l<6||r>innerWidth-6||t<$('zones').parentElement.offsetHeight+3||b>innerHeight-6)return false
    return !skip.some(([x0,y0,x1,y1])=>l<x1&&r>x0&&t<y1&&b>y0)
  }
  const active=selected?.name
  const density=view.span*(900/innerHeight),compact=mobile()
  let count=0
  const cap=tour?1:route?.path?0:density>800?(compact?7:14):density>450?16:22
  const list=active||category?pins.slice().sort((a,b)=>(b.p.name===active)-(a.p.name===active)||(b.p.kind===category)-(a.p.kind===category)||b.p.rank-a.p.rank):pins
  for(const {p,b,w} of list){
    const on=p.name===active
    b.hidden=true
    if(!on&&zone!=='全景'&&zone!==p.zone&&!mode&&view.span>355)continue
    if(!on&&(!showNames||count>=cap||tour||mode==='detail'&&density<254))continue
    if(category&&!on&&p.kind!==category)continue
    if(!on&&!category&&p.rank<(density>760?72:density>510?54:density>342?25:0))continue
    const [x,y0]=V.project(p.x,p.y,p.z)
    const y=y0-1
    if(!on&&!avoids(x,y,compact?w*.92:w,compact?39:49))continue
    if(on&&(!showNames&&mode!=='detail'&&!tour))continue
    if(!on&&density>600&&count&&skip.slice(-count).some(([l,t,r,v])=>Math.abs(x-(r+l)/2)<(compact?78:88)&&Math.abs(y-(v+t)/2)<60))continue
    if(on&&tour){continue}
    skip.push([x-w/2-7,y-(on?74:56),x+w/2+7,y+5])
    b.classList.toggle('active',on)
    b.style.left=Math.round(x)+'px';b.style.top=Math.round(y)+'px'
    b.hidden=false;count++
  }
  for(const {n,x,y,a,limit,el} of streetLabels){
    el.hidden=true
    if(!showNames||tour||route?.path||density>limit||category)continue
    const [u,v]=V.project(x,y,1.4)
    const s=(a*D+view.a)
    const tilt=Math.atan(Math.tan(s)*Math.sin(view.e))
    const w=16*n.length
    if(!avoids(u,v+9,w,22))continue
    skip.push([u-w/2,v-13,u+w/2,v+13])
    el.hidden=false;el.style.left=u+'px';el.style.top=v+'px'
    el.style.transform='translate(-50%,-50%) rotate('+tilt+'rad)'
    if(n==='云大龙泉住宅区'||n==='春园')el.style.opacity='.73'
  }
}
function mini(){
  const path=pts=>pts.map(p=>p.join(',')).join(' ')
  $('miniSvg').innerHTML='<polygon points="'+path(M.outline)+'" fill="#c9d3cc"/>'+M.zones.map(z=>'<polygon points="'+path(z)+'" fill="#91ba91"/>').join('')+
    M.roads.map(([,w,c])=>'<polyline points="'+path(c)+'" fill="none" stroke="#fffbef" stroke-width="'+w+'"/>').join('')+
    '<polyline points="'+path(M.river)+'" fill="none" stroke="#55afc0" stroke-width="22"/><polygon id="viewerRect" fill="#d3656638" stroke="#982741" stroke-width="12"/><circle id="viewerPoint" r="24" fill="#90213b" stroke="white" stroke-width="9"/>'
  $('miniSvg').onclick=e=>{
    const svg=$('miniSvg')
    const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse())
    if(mode==='detail')closePanel()
    fly({x:p.x,y:p.y,z:5},440)
  }
}
function drawMini(){
  $('mini').hidden=!!tour||view.span>480||mobile()||innerWidth<920||!!route
  if($('mini').hidden)return
  $('viewerPoint').setAttribute('cx',view.x)
  $('viewerPoint').setAttribute('cy',view.y)
  const c=Math.cos(view.a),s=Math.sin(view.a),w=view.span*innerWidth/innerHeight/2,h=view.span*.5/Math.sin(view.e)
  const box=[[-w,-h],[w,-h],[w,h],[-w,h]].map(([x,y])=>[view.x+c*x+s*y,view.y-s*x+c*y].join(','))
  $('viewerRect').setAttribute('points',box.join(' '))
  $('miniWord').textContent=AN?(view.x<1125?'灵溪':view.x>1270&&view.y>651?'运动区':'生活区'):view.x>1110&&view.y<662?'北院':view.x<700&&view.y<655?'春园':'南院'
}


const shorts={教学:'教学与实验',餐饮:'餐厅与食堂',运动:'运动场馆',住宿:'宿舍与住宅',校门:'出入口',服务:'办公与服务',文化:'文化场馆',景观:'庭园与广场'}
const closeBtn='<button class="square close" title="关闭" aria-label="关闭">'+ico('close')+'</button>'
const shortZone=p=>p.zone+' · '+shorts[p.kind]
const byName=name=>POI.get(name)
function gallery(){
  $('gallery').hidden=folded
  $('fold').title=folded?'展开地标':'收起地标'
  $('fold').lastElementChild.innerHTML=ico(folded?'up':'down')
  const row=AN?(zone==='运动区'?['体育馆','田径场','训练馆','安宁网球场','安宁2号门']:zone==='生活区'?['明远楼','木莲餐厅','怡华苑1','悦华苑1','海桐餐厅']:['图书馆','钟楼','鹏云楼1','安宁1号门','体育馆']):zone==='北院'?['卓远楼','体育文化中心','汇文礼堂','北院体育场','梧桐餐厅']:zone==='春园'?['博华楼','博思楼','春晖楼','春园1号门']:['凌云楼','图书馆','南院田径场','体育馆',zone==='南院'?'逸远楼':'卓远楼']
  $('gallery').innerHTML=row.map(n=>'<button data-pick="'+n+'"><img loading="lazy" alt="" src="'+thumbs[n]+'">'+n+'</button>').join('')
  bindPicks($('gallery'))
}
function bindPicks(parent){
  $$('[data-pick]',parent).forEach(b=>{
    b.onclick=()=>pick(byName(b.dataset.pick))
    b.onmouseenter=()=>{hover=byName(b.dataset.pick);draw()}
    b.onmouseleave=()=>{hover=null;draw()}
  })
}
function showPanel(type,bottom=false){
  mode=type;focusIndex=-1
  $('panel').hidden=!type
  $('panel').classList.toggle('bottom',bottom)
  $('panel').classList.toggle('route',type==='route')
  $('directions').classList.toggle('on',type==='route')
  document.body.classList.toggle('showPanel',!!type)
  $('spots').hidden=!!type
  $('panelHead').innerHTML=''
  $('list').innerHTML=''
  $('list').scrollTop=0
  $('clear').hidden=!q.value
  $('search').querySelector('kbd').hidden=!!q.value
  $$('#cats button').forEach(b=>b.classList.toggle('on',b.dataset.cat===category||b.dataset.cat==='more'&&type==='more'))
  draw()
}
function closePanel(restore=false){
  cancel()
  const was=mode
  route=null;selected=null;hover=null;category=''
  q.value='';q.blur()
  $('routeLine').replaceChildren()
  showPanel('')
  if(restore&&(was==='detail'||was==='route'))fly(preset(zone))
}
function head(title,desc=''){
  $('panelHead').innerHTML='<div class="row title"><h2>'+title+(desc?'　<small>'+desc+'</small>':'')+'</h2>'+closeBtn+'</div>'
  $('panelHead').querySelector('.close').onclick=()=>closePanel()
}
function result(p,tail=''){
  return '<button class="result" data-pick="'+p.name+'">'+cap(p)+'<span class="col"><strong>'+p.name+'</strong><small>'+shortZone(p)+(tail?' · '+tail:'')+'</small></span>'+ico('right')+'</button>'
}
function searchKey(s){
  return s.normalize('NFKC').toLowerCase().replace(/十二/g,'12').replace(/十一/g,'11').replace(/[一二三四五六七八九十]/g,d=>'零一二三四五六七八九十'.indexOf(d)).replace(/号楼|[\s·栋幢号#-]/g,'')
}
function find(val,articles){
  const key=searchKey(val)
  return articles.map(p=>{
    const a=searchKey(p.name)
    const aliases=searchKey([p.zone+p.name,p.keys,shorts[p.kind],p.kind,p.kind==='餐饮'?'食堂 美食 饭堂':p.kind==='教学'?'教学楼 教室':''].join(' '))
    const n=!key?1:a===key?10:a.startsWith(key)?8:a.includes(key)?6:aliases.includes(key)?5:searchKey(p.note).includes(key)?1:0
    return [p,n]
  }).filter(([,s])=>s).sort(([a,x],[b,y])=>y-x||(!key&&zone!=='全景'?(b.zone===zone)-(a.zone===zone):0)||b.rank-a.rank).map(([p])=>p)
}
function rows(hits,key=''){
  focusIndex=-1
  $('list').innerHTML=hits.length?hits.map(p=>{
    let extra=''
    if(key && !searchKey(p.name).includes(searchKey(key)))extra=p.keys.split(' ').find(k=>searchKey(k).includes(searchKey(key)))||''
    return result(p,extra)
  }).join(''):'<div class="nores">没有找到相关地点<br><small>试试“逸远楼”“东门”或“银杏”</small></div>'
  $('list').scrollTop=0
  bindPicks($('list'))
}
function search(){
  cancel()
  selected=null;route=null;hover=null
  $('routeLine').replaceChildren()
  if(q.value.trim())category=''
  showPanel('search')
  const list=find(q.value,category?ordered.filter(p=>p.kind===category):ordered)
  head(category?shorts[category]:q.value?'搜索结果':'全部地点',list.length+' 个地点')
  rows(list,q.value.trim())
}
function filter(k){
  if(category===k||(mode==='more'&&k==='more')){closePanel();return}
  closePanel()
  category=k
  if(k==='more'){
    showPanel('more')
    head('按用途查找')
    $('list').innerHTML='<div class="more-grid">'+Object.keys(kinds).map(kind=>'<button data-more="'+kind+'">'+cap({kind})+kinds[kind][1]+'</button>').join('')+'</div>'
    $$('[data-more]').forEach(o=>o.onclick=()=>filter(o.dataset.more))
  }else{
    search()
    if(!mobile())fly(fit(ordered.filter(p=>p.kind===k).map(p=>[p.x,p.y]).concat([[500,855],[1150,670]]),10*D,flat?89.995*D:44*D,{l:445,r:140,t:240,b:100}))
    else if(view.span<350)fly(preset(zone))
  }
}
function searchKeys(e){
  if(e.isComposing||e.keyCode===229)return
  const leaves=$$('.result',$('list'))
  if(!leaves.length)return
  if(e.key==='Enter'){
    e.preventDefault()
    leaves[Math.max(0,focusIndex)]?.click()
  }else if(e.key==='ArrowDown'||e.key==='ArrowUp'){
    e.preventDefault()
    focusIndex=clamp(focusIndex+(e.key==='ArrowUp'?-1:1),0,leaves.length-1)
    leaves.forEach((b,i)=>b.classList.toggle('focused',i===focusIndex))
    leaves[focusIndex].scrollIntoView({block:'nearest'})
    hover=byName(leaves[focusIndex].dataset.pick);draw()
  }
}
function describe(p){
  if(p.note)return p.note
  if(p.kind==='住宿')return p.zone+'的住宿楼。可按苑名和楼栋号查找，步行示意只到楼外。'
  return shortZone(p)
}
// The location name is sent only when the player follows the external map link.
function amapSearch(place){
  const url=new URL('https://uri.amap.com/search')
  url.search=new URLSearchParams({keyword:place,city:'昆明市',view:'map',src:'ynufe-campus-game',callnative:'0'})
  return url.href
}
function pick(p){
  if(!p)return
  if(route){
    const idx=route.input??(route.ends[0]?1:0)
    if(route.ends[1-idx]===p){tell('请选择两个不同的地点');return}
    route.ends[idx]=p
    route.input=route.ends[1-idx]?null:1-idx
    routePanel()
    return
  }
  const searched=searchKey(q.value)
  const shop=p.style==='alley'?M.market.stalls.find(s=>s.area===p.name):
    p.style==='market'&&searched?M.market.stalls.find(s=>
    [s.menu[0],s.menu[1],s.menu[8]].some(name=>name&&searchKey(name)===searched)):null
  cancel();q.value='';q.blur()
  selected=p;hover=null;category=''
  if(zone!==p.zone)activeZone(p.zone)
  showPanel('detail',true)
  const routes='<div class="pair"><button id="fromHere">'+ico('flag')+'从这里出发</button><button class="primary" id="toHere">'+ico('route')+'到这里去</button></div>'
  const img=thumbs[p.name]?'<img class="thumb" alt="" src="'+thumbs[p.name]+'">':''
  const content='<div class="detail">'+closeBtn+'<div class="preview"><div><div class="sub">'+cap(p)+shortZone(p)+'</div><h2>'+p.name+'</h2></div>'+img+'</div><p>'+describe(p)+(p.kind==='校门'?' 开放情况以现场为准。':'')+'</p>'+routes+'<button id="enterFrom" class="enterFrom">'+ico('walk')+(p.style==='track'?'进入跑道':M.courts.some(q=>q.name===p.name)?'进场看篮球':p.style==='five'?'进场看足球':'进入这里')+'</button>'+(p.style==='track'?'<button id="watchSoccer" class="enterFrom">'+ico('sport')+'进场看足球</button>':'')+'</div>'
  $('list').innerHTML=content
  const station=shuttlePlaces().indexOf(p.name)
  if(station>=0){
    $('enterFrom').insertAdjacentHTML('beforebegin','<button class="enterFrom" id="visitBus">'+ico('bus')+'在此搭乘环校小巴</button>')
    $('visitBus').onclick=()=>{game.enter(p);game.shuttle.board(station)}
  }
  if(p.name===boatVenue()){
    $('enterFrom').insertAdjacentHTML('beforebegin','<button class="enterFrom" id="visitBoat">'+ico('boat')+'湖畔遥控船赛</button>')
    $('visitBoat').onclick=()=>{game.enter(p);game.boats.enter()}
  }
  const inside=roomOf(p)
  const fair=M.commons.find(s=>s.place===p.name)
  if(p.style==='track'){
    $('enterFrom').insertAdjacentHTML('beforebegin','<button class="enterFrom" id="visitKite">'+ico('kite')+'校园风筝节</button>')
    $('visitKite').onclick=()=>{game.enter(p);game.kites.enter(p)}
  }
  if(p.name===M.festival.place){
    $('enterFrom').insertAdjacentHTML('beforebegin','<button class="enterFrom" id="visitNight">'+ico('lantern')+'星灯夜游会</button>')
    $('visitNight').onclick=()=>{game.enter(p);game.lights.begin('tour')}
  }
  if(fair){
    $('enterFrom').insertAdjacentHTML('beforebegin','<button class="enterFrom" id="visitFair">'+ico('scenery')+'集章 · '+fair.name+'</button>')
    $('visitFair').onclick=()=>{game.enter(p);game.fair.begin(fair,true)}
  }
  if(inside){
    if(inside.type==='pottery'){
      $('enterFrom').insertAdjacentHTML('beforebegin','<button class="enterFrom" id="visitClay">'+ico('clay')+'校园陶艺社</button>')
      $('visitClay').onclick=visitPottery
    }
    if(inside.type==='food'){
      $('enterFrom').insertAdjacentHTML('beforebegin','<button class="enterFrom" id="visitMeal">'+ico('food')+'食堂掌勺日</button>')
      $('visitMeal').onclick=()=>visitKitchen(inside)
    }
    if(inside.type==='hall'){
      $('enterFrom').insertAdjacentHTML('beforebegin','<button class="enterFrom" id="visitConcert">'+ico('mic')+'校园歌手大赛</button>')
      $('visitConcert').onclick=visitConcert
    }
    $('enterFrom').insertAdjacentHTML('beforebegin','<button class="enterFrom" id="enterRoom">'+ico('door')+'进楼 · '+inside.title+'</button>')
    $('enterRoom').onclick=()=>visitRoom(inside)
    $('enterFrom').innerHTML=ico('walk')+'到楼外看看'
  }
  const cat=catRoster.find(c=>c.an===AN&&c.place===p.name)
  if(cat){
    $('enterFrom').insertAdjacentHTML('afterend','<button class="enterFrom" id="findCat">'+ico('paw')+'找猫 · '+cat.name+'</button>')
    $('findCat').onclick=()=>{game.enter(p);game.cats.seek(cat)}
  }
  if(p.style==='market'||p.style==='alley'){
    $('enterFrom').textContent=shop?'去'+shop.menu[0]+'摊前':'从街口逛起'
    $('enterFrom').insertAdjacentHTML('afterend','<button class="enterFrom" id="menuFrom">'+ico('food')+'选一家店</button>')
    $('menuFrom').onclick=()=>{game.enter(p);$('life').click();game.market.book(true)}
  }
  if(gateViews[p.name]){
    $('enterFrom').textContent='去门边取餐点'
    $('enterFrom').insertAdjacentHTML('beforebegin','<button class="enterFrom" id="gateFront">'+ico('cam')+'从校门正面进入</button>')
    $('gateFront').onclick=()=>game.enter(p,'gate')
  }
  const teacher=teacherRoster().find(q=>q.place===p)
  if(teacher){
    $('list').firstElementChild.insertAdjacentHTML('beforeend','<button class="enterFrom" id="visitTeacher">'+ico('chat')+'找'+teacher.title+'聊聊 · '+teacher.subject+'</button>')
    $('visitTeacher').onclick=()=>game.enter(p,'faculty')
  }
  const kind=p.style==='track'||p.style==='five'?'football':M.courts.some(c=>c.name===p.name)?'basketball':''
  if(kind){
    const add=(type,title)=>{
      const b=document.createElement('button')
      b.className='enterFrom';b.dataset.join=type;b.innerHTML=ico('sport')+title
      b.onclick=()=>{
        game.enter(p,type)
        game.matches.open(type,type==='basketball'?M.courts.find(c=>c.name===p.name):p)
      }
      $('list').firstElementChild.append(b)
    }
    add(kind,kind==='football'?'加入足球赛':'加入篮球赛')
    if(p.style==='track')add('run','挑战百米短跑')
  }
  const amap=document.createElement('a')
  amap.id='mapLookup'
  amap.target='_blank';amap.rel='noopener noreferrer'
  const store=shop?.menu[8]
  amap.href=amapSearch(store?(shop.menu[9].includes('探访')?'云南财经大学 '+store:store):'云南财经大学'+M.school+' '+p.name)
  amap.textContent=store?'在高德地图搜索这家店 ↗':'在高德地图搜索此地点 ↗'
  $('list').firstElementChild.append(amap)
  const sorted=ordered.filter(v=>v!==p&&v.zone===p.zone).sort((a,b)=>Math.hypot(a.x-p.x,a.y-p.y)-Math.hypot(b.x-p.x,b.y-p.y))
  $('list').insertAdjacentHTML('beforeend','<div class="near">附近地点</div>'+sorted.slice(0,3).map(x=>result(x)).join(''))
  bindPicks($('list'))
  $('list').querySelector('.close').onclick=()=>closePanel()
  $('enterFrom').onclick=()=>game.enter(p,shop||null)
  if($('watchSoccer'))$('watchSoccer').onclick=()=>game.enter(p,'football')
  $('fromHere').onclick=()=>startRoute(p,null)
  $('toHere').onclick=()=>{
    const gate=AN?(p.zone==='运动区'?'安宁2号门':'安宁1号门'):p.zone==='北院'?'北院1号门':p.zone==='春园'?'春园1号门':'南院1号门'
    startRoute(p.name===gate?null:byName(gate),p)
  }
  const to=focusView(p)
  fly(to,930,Math.min(178,.22*Math.hypot(to.x-view.x,to.y-view.y)))
}
function graphData(){
  routeGraph=M.nodes.map(()=>[])
  for(const [u,v,name] of M.edges){
    const a=M.nodes[u],b=M.nodes[v],w=Math.hypot(a[0]-b[0],a[1]-b[1])
    routeGraph[u].push([v,w,name]);routeGraph[v].push([u,w,name])
  }
}
function shortest(a,b){
  const prev=new Int32Array(routeGraph.length).fill(-1),cost=new Float64Array(routeGraph.length).fill(Infinity)
  const street=[],pending=new Set([a.node])
  const external=new Set(['龙泉路','盘江西路','高教巷','财大步行街','南北院校外连接通道'])
  cost[a.node]=0
  while(pending.size){
    let v,best=Infinity
    for(const n of pending)if(cost[n]<best){best=cost[n];v=n}
    pending.delete(v)
    if(v===b.node)break
    for(const [i,len,name] of routeGraph[v]){
      const w=len*(external.has(name)&&a.zone===b.zone?2.1:1)
      if(best+w<cost[i]){
        prev[i]=v;street[i]=name;cost[i]=best+w;pending.add(i)
      }
    }
  }
  if(!Number.isFinite(cost[b.node]))return null
  const path=[],steps=[]
  let outside=false
  for(let n=b.node;n!==-1;n=prev[n]){
    path.push(M.nodes[n])
    if(external.has(street[n]))outside=true
    if(street[n]&&steps.at(-1)!==street[n])steps.push(street[n])
  }
  steps.reverse();path.reverse()
  return {path,steps,outside}
}
function startRoute(start=null,finish=null){
  closePanel()
  route={ends:[start,finish],input:start?finish?null:1:0}
  routePanel()
}
function routePanel(){
  $$('.endpoint').forEach(b=>b.remove())
  const ready=route.ends.every(Boolean)
  showPanel('route',ready)
  head('校园路线',ready?'从起点出发':'选择两处地点')
  const box=i=>'<label><b></b><input type="text" id="loc'+i+'" autocomplete="off" aria-label="'+(i?'终点':'起点')+'" placeholder="'+(i?'选择终点':'选择起点')+'" value="'+(route.ends[i]?.name||'')+'"><button data-del="'+i+'" aria-label="清空'+(i?'终点':'起点')+'">'+ico('close')+'</button></label>'
  $('panelHead').insertAdjacentHTML('beforeend','<div class="pathFields"><div>'+box(0)+box(1)+'</div><button id="swap" title="交换起终点" class="square" aria-label="交换起终点">'+ico('swap')+'</button></div>')
  $('routeLine').innerHTML=''
  route.path=null
  function choose(i,filterText){
    route.input=i
    $('panel').classList.remove('bottom')
    const a=ordered.filter(p=>p!==route.ends[1-i])
    rows(find(filterText,a),filterText)
  }
  for(let i of [0,1]){
    const input=$('loc'+i)
    input.onfocus=()=>{choose(i,'');input.select()}
    input.oninput=()=>choose(i,input.value)
    input.onkeydown=searchKeys
  }
  $$('[data-del]').forEach(b=>b.onclick=()=>{
    const i=Number(b.dataset.del);route.ends[i]=null;route.input=i;routePanel()
  })
  $('swap').onclick=()=>{route.ends.reverse();route.input=ready?null:route.ends[0]?1:0;routePanel()}
  if(ready){
    const [a,b]=route.ends,computed=shortest(a,b)
    if(!computed){$('list').innerHTML='<p class="note">两处地点暂时无法连接。</p>';return}
    Object.assign(route,computed)
    const names=route.steps.filter(s=>s!==a.name&&s!==b.name)
    const steps=[a.name,...names,b.name]
    $('list').innerHTML='<div id="itinerary"><h3>途经地点</h3><div class="roadList">'+steps.map(s=>'<span>'+s+'</span>').join('<em>→</em>')+'</div><div class="pair travelActions"><button id="fitPath" title="路线全览" aria-label="路线全览">'+ico('aim')+'</button><button id="follow">'+ico('tour')+'预览</button><button id="walkThere">'+ico('walk')+'步行</button><button id="rideThere" class="primary">'+ico('cycle')+'骑车</button></div><span class="notice">'+(route.outside||a.zone!==b.zone?'含校外路段。':'')+'模型示意路线，通行请以现场指引为准。</span></div>'
    $('fitPath').onclick=fitPath
    $('follow').onclick=followRoute
    $('walkThere').onclick=()=>game.depart(a,b,0)
    $('rideThere').onclick=()=>game.depart(a,b,1)
    $('routeLine').innerHTML='<polyline class="outline" fill="none" stroke="#fcffff" stroke-width="9" stroke-linejoin="round" stroke-linecap="round"/><polyline class="path" fill="none" stroke="#09746c" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/><polyline class="flowing" fill="none" stroke="#97f7cf" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="4 16"/>'
    for(const [i,p] of route.ends.entries()){
      const tag=document.createElement('div')
      tag.className='pin endpoint';tag.style.setProperty('--tint',i?'#a9203b':'#167762')
      tag.innerHTML='<div class="label"><b>'+(i?'终':'起')+'</b>'+p.name+'</div><div class="stem"></div><div class="ball"></div>'
      $('markers').append(tag)
    }
    fitPath()
  }else{
    $('panelHead').insertAdjacentHTML('beforeend','<div class="note">搜索地点，或在图中直接点选。</div>')
    choose(route.input,'')
    if(!mobile())$('loc'+route.input).focus()
    if(view.span<380)fly(preset(zone))
  }
}
function fitPath(){
  if(!route?.path)return
  const margin=mobile()?{l:58,r:76,t:222,b:291}:innerHeight<521?{l:358,r:92,t:118,b:60}:{l:435,r:129,t:222,b:97}
  const angle=mobile()?86*D:16*D
  const points=[...route.path,...route.ends.map(p=>[p.x,p.y])]
  const [x,y]=points[0]
  points.push([x-32,y-35],[x+32,y+35])
  fly(fit(points,angle,flat?89.995*D:60*D,margin,0))
}
function drawRoute(){
  const tags=$$('.endpoint')
  if(!route?.path){tags.forEach(b=>b.remove());return}
  const pts=route.path.map(([x,y])=>V.project(x,y,1.38))
  const points=pts.map(p=>p.map(v=>v.toFixed(1)).join(',')).join(' ')
  for(const line of $('routeLine').children)line.setAttribute('points',points)
  tags.forEach((b,i)=>{
    const [x,y]=pts[i?pts.length-1:0]
    b.style.left=x+'px';b.style.top=y+'px'
    b.hidden=!!tour
    if(i&&Math.abs(pts[0][0]-x)<118&&Math.abs(pts[0][1]-y)<55)b.querySelector('.stem').style.height='75px'
    else b.querySelector('.stem').style.height=''
  })
}


// Guided, interruptible orbits and a moving overhead view along the path graph.
function tourButtons(){
  const walking=!!tour.path
  const tourName=walking?'沿线查看 · '+route.ends[0].name+' → '+route.ends[1].name:tour.items[tour.index].name
  const p=walking?null:tour.items[tour.index]
  const key=walking?'步行示意 · 非实时导航':'校园漫游　'+(tour.index+1)+' / '+tour.items.length
  const prev=walking?'返回起点':'上一站',next=walking?'到达终点':'下一站'
  $('tourPanel').innerHTML='<div class="row"><div><div class="titleText">'+key+'</div><h2>'+tourName+'</h2></div><div class="row"><button class="square" title="'+prev+'" aria-label="'+prev+'" id="previous">'+ico('left')+'</button><button id="pause" class="square" aria-label="暂停">'+ico('pause')+'</button><button id="next" class="square" title="'+next+'" aria-label="'+next+'">'+ico('right')+'</button><button id="exit" class="square" aria-label="退出漫游">'+ico('close')+'</button></div></div>'+(p?'<p>'+describe(p)+'</p>':'')+'<div class="track"><div class="elapsed" id="elapsed"></div></div>'
  $('previous').onclick=()=>{if(walking)tour.start=performance.now();else gotoShot(tour.index-1);pauseTour(false)}
  $('next').onclick=()=>{if(walking)tour.start=performance.now()-tour.duration+200;else gotoShot(tour.index+1);pauseTour(false)}
  $('pause').onclick=()=>pauseTour(!tour.paused)
  $('exit').onclick=()=>endTour()
}
function beginTour(){
  $('tourPanel').hidden=false
  document.body.classList.add('playing')
  $('tour').innerHTML=ico('close')+'退出漫游'
  tourButtons()
  draw()
}
function followRoute(){
  cancel()
  const path=route.path.map(([x,y])=>new T.Vector2(x,y))
  const dist=[0]
  for(let i=1;i<path.length;i++)dist.push(dist[i-1]+path[i-1].distanceTo(path[i]))
  const total=dist.at(-1)
  tour={path,dist,total,paused:false,start:performance.now(),duration:clamp(total*34,6900,49000),from:{...view}}
  modeFlat(false)
  beginTour()
}
function endTour(reset=true){
  tour=null;selected=null
  $('tourPanel').hidden=true
  document.body.classList.remove('playing')
  $('tour').innerHTML=ico('tour')+'自动漫游'
  if(reset){
    if(route?.path)fitPath()
    else fly(preset())
  }
  draw()
}
function pauseTour(paused){
  if(!tour)return
  if(tour.paused!==paused){
    if(paused)tour.since=performance.now()
    else tour.start+=performance.now()-tour.since
  }
  tour.paused=paused
  $('pause').innerHTML=ico(paused?'tour':'pause')
  $('pause').setAttribute('aria-label',paused?'继续':'暂停')
  draw()
}
function gotoShot(idx){
  tour.index=(idx+tour.items.length)%tour.items.length
  tour.start=performance.now();tour.from={...view}
  const p=selected=tour.items[tour.index]
  const to=focusView(p)
  to.x=p.x;to.y=p.y+(p.name==='凌云楼'?6:0);to.z=p.z*.4
  to.e=Math.min(48*D,to.e+4*D)
  to.a-=.14
  to.span=Math.max(to.span*.88,p.w*(mobile()?1.43:1.16)*innerHeight/innerWidth)
  to.a=tour.from.a+delta(tour.from.a,to.a)
  tour.to=to;tour.lift=Math.min(368,Math.hypot(to.x-view.x,to.y-view.y)*.61)
  tourButtons()
}
function startTour(){
  if(tour){endTour();return}
  closePanel();modeFlat(false)
  const series=AN?{'全景':['安宁1号门','灵溪广场','图书馆','钟楼','诚远楼','鹏云楼2','修远楼','汇安步行街','体育馆','田径场'],
   '灵溪':['安宁1号门','图书馆','钟楼','鹏云楼4','灵溪二桥','齐远楼','修远楼'],
   '生活区':['安华苑1','木莲餐厅','汇安步行街','明远楼','悦华苑1','怡华苑2','海桐餐厅'],
   '运动区':['体育馆','训练馆','安宁篮球场','田径场','安宁2号门']}:{'全景':['南院1号门','凌云楼','图书馆','菁华湖','逸远楼','体育馆','南院田径场','卓远楼','汇文礼堂','博华楼'],
   '南院':['南院1号门','凌云楼','图书馆','博源广场','逸远楼','思成楼','体育馆','南院田径场'],
   '北院':['北院1号门','伍谢瑞芝实验楼','英华餐厅','卓远楼','汇文礼堂','体育文化中心','北院体育场'],
   '春园':['春园1号门','博华楼','春园','博思楼','春晖楼']}
  tour={items:series[zone].map(byName),duration:6900,paused:false}
  gotoShot(0)
  beginTour()
}
function stepTour(t){
  const from=tour.from,progress=clamp((t-tour.start)/tour.duration,0,1)
  let goal,enter
  if(tour.path){
    const {path,dist,total}=tour
    const d=total*clamp((progress-.08)/.85,0,1)
    let i=1
    while(i<path.length-1&&dist[i]<d)i++
    const pt=path[i-1].clone().lerp(path[i],(d-dist[i-1])/(dist[i]-dist[i-1]||1))
    goal={x:pt.x,y:pt.y,z:3,e:53*D,a:from.a,span:mobile()?215:164}
    enter=clamp(progress/.08,0,1)
  }else{
    goal={...tour.to}
    goal.a+=progress*.43
    goal.span*=1.08-.17*progress
    enter=clamp(progress/.27,0,1)
  }
  const ease=enter*enter*(3-2*enter)
  for(const k of ['x','y','z','a','span','e'])view[k]=from[k]+(goal[k]-from[k])*ease
  view.span+=(tour.lift||0)*Math.sin(Math.PI*enter)**2
  $('elapsed').style.width=(100*progress).toFixed(2)+'%'
  if(progress>=1){
    if(tour.path)endTour()
    else if(tour.index===tour.items.length-1)endTour()
    else gotoShot(tour.index+1)
  }
}
function setup(){
  $('school').value=AN?'anning':'longquan'
  $('school').onchange=e=>{
    location.replace(e.target.value==='anning'?'#anning':'#longquan')
    location.reload()
  }
  document.title='云南财经大学 · '+M.school+' | 3D 互动校园'
  V.canvas.setAttribute('aria-label',M.school+'三维场景')
  $('guideCampus').textContent=M.school
  if(AN){
    $('schoolAddr').textContent='安宁市金方街道办事处普融路 999 号。'
    $('manual').querySelector('.sources').innerHTML='<a target="_blank" rel="noopener noreferrer" href="https://www.ynufe.edu.cn/info/1672/276112.htm">学校校园地图 ↗</a><a target="_blank" rel="noopener noreferrer" href="https://www.ynufe.edu.cn/jijianchu/info/1005/1033.htm">规划资料 ↗</a><a target="_blank" rel="noopener noreferrer" href="https://www.ynufe.edu.cn/info/1281/80242.htm">学生摄影作品 ↗</a>'
    $('zones').innerHTML=['全景',...zones].map(n=>'<button data-zone="'+n+'">'+n+'</button>').join('')
  }
  $('cats').innerHTML=[...Object.keys(kinds).slice(0,5),'more'].map(k=>{
    const [icon,word,c]=kinds[k]||['more','更多','var(--muted)']
    return '<button data-cat="'+k+'" class="category" style="--tint:'+c+'">'+ico(icon)+word+'</button>'
  }).join('')
  $$('[data-cat]').forEach(b=>b.onclick=()=>filter(b.dataset.cat))
  setupRooms()
  $('concertTrip').onclick=visitConcert
  $('clayTrip').onclick=visitPottery
  $('mealTrip').onclick=()=>visitKitchen()
  flight=campusFlight()
  setupScenery()
  $$('[data-zone]').forEach(b=>b.onclick=()=>{modeFlat(false);setZone(b.dataset.zone)})
  q.onfocus=search;q.oninput=search;q.onkeydown=searchKeys
  $('clear').onclick=()=>{closePanel();q.focus()}
  $('directions').onclick=()=>{if(route)closePanel();else startRoute()}
  $('tour').onclick=startTour
  $('entry').onclick=()=>game.enter(selected)
  $('openLife').onclick=()=>{game.enter(selected);$('life').click()}
  $('fold').onclick=()=>{folded=!folded;gallery();draw()}
  $('home').onclick=()=>{modeFlat(false);setZone(zone)}
  $('flat').onclick=()=>{modeFlat(!flat);fly({e:flat?89.995*D:44*D},465);tell(flat?'俯视平面图':'三维视图')}
  $('labels').onclick=()=>{
    showNames=!showNames;$('labels').innerHTML=ico(showNames?'label':'hide')
    $('labels').setAttribute('aria-pressed',String(showNames));draw()
  }
  $('compass').onclick=()=>{fly({a:-northAngle*D},550);tell('图示北方朝上')}
  $('plus').onclick=()=>zoom(.66)
  $('minus').onclick=()=>zoom(1.5)
  $('help').onclick=$('source').onclick=()=>{if(tour)pauseTour(true);$('manual').showModal()}
  $('closeHelp').onclick=()=>$('manual').close()
  $('manual').onclick=e=>{if(e.target===$('manual'))$('manual').close()}
  $('night').onclick=()=>{
    const dark=document.body.classList.toggle('dark')
    $('night').innerHTML=ico(dark?'sun':'moon')
    $('night').title=dark?'切换日景':'切换夜景'
    $('night').setAttribute('aria-label',$('night').title)
    if(tour){view.night=+dark;draw()}else fly({night:+dark},390)
  }
  if(!document.fullscreenEnabled)$('fs').hidden=true
  $('fs').onclick=async()=>{
    try{if(!document.fullscreenElement)await document.documentElement.requestFullscreen()
      else await document.exitFullscreen()}
    catch{tell('当前窗口不支持全屏，可使用浏览器全屏功能')}
  }
  document.onfullscreenchange=()=>{
    $('fs').innerHTML=ico(document.fullscreenElement?'shrink':'expand')
    $('fs').title=document.fullscreenElement?'退出全屏':'全屏'
    $('fs').setAttribute('aria-label',$('fs').title)
  }
  window.onresize=()=>{
    V.resize()
    if(game?.active||flight.active){draw();return}
    if(tour){draw();return}
    if(route?.path&&route.input===null)fitPath()
    else if(selected)fly(focusView(selected),0)
    else if(!mode&&view.span>320)fly(preset(),0)
    else draw()
  }
  document.onvisibilitychange=()=>{if(document.hidden&&tour&&!tour.paused)pauseTour(true)}
  gestures()
}
function paper(){
  let lines=''
  for(let i=0;i<15;i++)lines+='<path d="M-80 '+(235+i*18)+' Q'+(56+i*4)+' '+(154+i*13)+' '+(100+i*7)+' '+(215+i*12)+' T'+(236+i*9)+' '+(145+i*7)+' Q'+(320+i*12)+' '+(20+i*7)+' '+(472+i*8)+' -22"/>'
  $('paper').innerHTML='<svg viewBox="0 0 1440 920" preserveAspectRatio="none" fill="none" stroke="currentColor" stroke-width=".88"><g transform="translate(-66,0)">'+lines+'</g><g transform="translate(1530 1020) rotate(180)">'+lines+'</g></svg>'
}
async function init(){
  const size={"longquan": 1960213, "anning": 1266836}[AN?'anning':'longquan']
  const blob=await window.mapReady
  if(blob instanceof Error)throw blob
  window.mapReady=null
  const [data,cards]=await Promise.all([
    unpack(blob.slice(0,size)),
    new Response(blob.slice(size).stream().pipeThrough(new DecompressionStream('gzip'))).json()
  ])
  thumbs=cards.thumbs
  Object.assign(roomPictures,cards.rooms)
  Object.assign(catPortraits,cards.cats)
  Object.assign(fairPictures,cards.fair)
  upgradeCampusCards({thumbs,rooms:roomPictures,cats:catPortraits,fair:fairPictures})
  M=data.meta
  openRooms.push(...residenceRooms(M.points,openRooms.length,AN))
  openRooms.push(lampStudio(AN,openRooms.length))
  openRooms.push(potteryRoom(AN,openRooms.length))
  POI=new Map(M.points.map(p=>[p.name,p]))
  for(const site of openRooms)byName(site.name).keys+=' 进楼 室内 '+roomKeywords(site).words
  for(const p of M.points)if(p.style==='track')p.keys+=' 校园风筝节 放风筝 追花挑战 自由放飞 '+kiteNames.join(' ')
  for(const name of shuttlePlaces())byName(name).keys+=' 环校小巴 校车 观光车 车站 公交'
  byName(boatVenue()).keys+=' 湖畔遥控船赛 遥控船 赛艇 灵溪 浮标 '+boatNames.join(' ')
  for(const s of M.commons)byName(s.place).keys+=' 集章 '+s.name+' '+fairAliases[s.key]
  byName(M.festival.place).keys+=' 星灯夜游会 夜市 好运套圈 捞锦鲤 无人机灯光秀 烟花 夜游 星光秀'
  for(const teacher of teacherRoster())teacher.place.keys+=' '+teacher.subject+' '+teacher.title+' 老师 教师'
  ordered=M.points.slice().sort((a,b)=>b.rank-a.rank)
  V=engine(data,$('world'))
  $('progress').textContent='正在放置校园标记…'
  paper();graphData();mini();createLabels();setup();game=campusGame();setZone('全景',0)
  const cat=catRoster.find(c=>c.an===AN&&location.hash.endsWith('/cat-'+c.id))
  if(location.hash.endsWith('/pottery')){
    visitPottery()
    history.replaceState(null,'',AN?'#anning':'#longquan')
  }else if(location.hash.endsWith('/badminton')){
    visitBadminton()
    history.replaceState(null,'',AN?'#anning':'#longquan')
  }else if(location.hash.endsWith('/nearby')){
    game.enter();$('nearTap').click()
    history.replaceState(null,'',AN?'#anning':'#longquan')
  }else if(location.hash.endsWith('/shuttle')){
    game.enter();game.shuttle.board()
    history.replaceState(null,'',AN?'#anning':'#longquan')
  }else if(location.hash.endsWith('/boats')){
    game.enter();game.boats.enter()
    history.replaceState(null,'',AN?'#anning':'#longquan')
  }else if(location.hash.endsWith('/kites')){
    game.enter();game.kites.enter()
    history.replaceState(null,'',AN?'#anning':'#longquan')
  }else if(location.hash.endsWith('/kitchen')){
    visitKitchen()
    history.replaceState(null,'',AN?'#anning':'#longquan')
  }else if(location.hash.endsWith('/concert')){
    visitConcert()
    history.replaceState(null,'',AN?'#anning':'#longquan')
  }else if(location.hash.endsWith('/lights')){
    game.enter(byName(M.festival.place));game.lights.begin('tour')
    history.replaceState(null,'',AN?'#anning':'#longquan')
  }
  if(cat){
    game.enter();game.cats.seek(cat)
    history.replaceState(null,'',AN?'#anning':'#longquan')
  }
  requestAnimationFrame(()=>requestAnimationFrame(()=>{$('loading').hidden=true}))
}
// A link to a special event may change only the fragment.
window.addEventListener('hashchange',()=>{if(/\/(lights|concert|kitchen|kites|boats|pottery|puzzle|shuttle|nearby|badminton)$/.test(location.hash))location.reload()})
init().catch(error=>{
 console.error(error)
 $('loading').querySelector('.loading-symbol').remove()
 $('progress').textContent='载入中断，请联网后重试。已保存的地图可以接着下载。需支持 WebGL 2。'
 const retry=document.createElement('button')
 retry.textContent='重新加载';retry.className='primary';retry.onclick=()=>location.reload()
 $('loading').append(retry)
})
