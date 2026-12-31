// Only handle this game's public, same-origin files. Each campus model is
// cached independently by load-map.js after its individual parts are verified.
const root=self.registration.scope
const files=['./','campus-fa01211c9575.js','campus-48a52f7976b3.css','campus-292a1e84c0d3.js']
const shell='ynufe-campus-shell-f9618ebcc26d'
const assets='ynufe-campus-media-1'
self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const cache=await caches.open(shell)
    const html=await fetch(root+'?shell=f9618ebcc26d',{cache:'reload'})
    if(!html.ok||!(await html.clone().text()).includes(files[1]))throw Error('Campus update in progress')
    await cache.addAll(files.slice(1).map(name=>root+name))
    await cache.put(root,html)
    await self.skipWaiting()
  })())
})
self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    const keys=await caches.keys()
    for(const name of keys)if(name.startsWith('ynufe-campus-shell-')&&name!==shell)await caches.delete(name)
    await self.clients.claim()
  })())
})
self.addEventListener('fetch',event=>{
  const req=event.request
  if(req.method!=='GET'||!req.url.startsWith(root)||req.headers.has('range'))return
  const path=new URL(req.url).pathname.slice(new URL(root).pathname.length)
  const home=req.mode==='navigate'&&(path===''||path==='index.html'||path==='play.html')
  const media=/^(views\/[a-f0-9]{16}\.webp|campus\.wav|carefree\.mp3|stage-(?:spring|lake|city|cheers)\.mp3)$/.test(path)
  if(!home&&!media&&!files.includes(path))return
  event.respondWith((async()=>{
    let cache
    // Ask for the current entry point when online. Old deep links and tabs
    // keep their hashed assets and a failed network still opens the last game.
    if(home){
      const cancel=new AbortController()
      const timer=setTimeout(()=>cancel.abort(),4800)
      try{
        const fresh=await fetch(req,{cache:'no-cache',signal:cancel.signal})
        if(fresh.ok)return fresh
      }catch{}finally{clearTimeout(timer)}
    }
    try{
      cache=await caches.open(media?assets:shell)
      const previous=await cache.match(home?root:req)
      if(previous)return previous
    }catch{}
    const r=await fetch(req)
    if(cache&&media&&r.status===200&&/^(audio|image)\//.test(r.headers.get('content-type')||'')){
      event.waitUntil(cache.put(req,r.clone()).catch(()=>{}))
    }
    return r
  })())
})

