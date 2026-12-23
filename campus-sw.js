// Only handle this game's public, same-origin files. Each campus model is
// cached independently by load-map.js after its individual parts are verified.
const root=self.registration.scope
const files=['./','campus-80131f26c116.js','campus-edf03ee8e854.css']
const shell='ynufe-campus-shell-bf1fec1e4390'
const assets='ynufe-campus-media-1'
self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const cache=await caches.open(shell)
    const html=await fetch(root)
    if(!html.ok||!(await html.clone().text()).includes(files[1]))throw Error('Campus update in progress')
    await cache.addAll(files.slice(1).map(name=>root+name))
    await cache.put(root,html)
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
  const home=req.mode==='navigate'&&(path===''||path==='index.html')
  const media=/^(views\/[a-f0-9]{16}\.webp|campus\.wav|carefree\.mp3)$/.test(path)
  if(!home&&!media&&!files.includes(path))return
  event.respondWith((async()=>{
    let cache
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

