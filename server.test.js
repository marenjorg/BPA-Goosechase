const test = require('node:test')
const assert = require('node:assert/strict')
const {once} = require('node:events')
const createApp = require('./server')

test('Two players, host permissions, photo privacy and scoring',async t=>{
  const app=createApp(':memory:')
  const server=app.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.close(); app.locals.db.close()})
  const url='http://127.0.0.1:'+server.address().port+'/api/hunts'
  async function call(path,user,data,status=200,extra={}){
    const raw=Buffer.isBuffer(data)
    const res=await fetch(url+path,{
      method:data?'POST':'GET',
      headers:{Authorization:'Bearer '+user?.secret,'Content-Type':raw?'image/jpeg':'application/json',...extra},
      body:raw?data:JSON.stringify(data ?? undefined)
    })
    assert.equal(res.status,status,path)
    return /^(image|video)\//.test(res.headers.get('Content-Type'))?Buffer.from(await res.arrayBuffer()):res.json()
  }
  const mission={title:'Find a leaf',points:40}
  await call('',null,{title:'Trees',missions:[]},400)
  const host=await call('',null,{title:'Trees',missions:[mission]})
  const path='/'+host.code
  await call(path,null,null,403)
  await call(path+'/join',null,{name:'Fox'},400)
  const a=await call(path+'/join',null,{name:'Fox',school:'Central High'})
  const b=await call(path+'/join',null,{name:'Bear',school:'Unaffiliated'})
  await call(path+'/join',null,{name:'fox',school:'Central High'},409)
  await call(path+'/missions',a,mission,403)
  await call(path+'/missions',host,{title:'Find bark',points:10})
  const {missions}=await call(path,host)
  assert.equal(missions.length,2)
  const upload=path+'/photos/'+missions[0].id
  await call(upload,b,Buffer.from('invalid'),400)
  const jpeg=Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AP//Z','base64')
  await call(upload,b,jpeg)
  await call(upload,b,jpeg,409)
  const {players}=await call(path,host)
  assert.deepEqual(players.map(p=>[p.name,p.score,p.completed.length]),[['Bear',40,1],['Fox',0,0]])
  const playerView=await call(path,a)
  assert.equal(playerView.players.length,1)
  assert.deepEqual(playerView.standings.map(row=>[row.name,row.score,row.completed_count]),[['Bear',40,1],['Fox',0,0]])
  assert.ok(playerView.standings.every(row=>Object.keys(row).length===4))
  assert.deepEqual(playerView.submissions,[])
  const photo=path+'/photos/'+players[0].id+'/'+missions[0].id
  await call(photo,a,null,404)
  assert.deepEqual(await call(photo,b),jpeg)
  assert.deepEqual(await call(photo,host),jpeg)
  const before = (await call(path,host)).submissions[0]
  await call(photo+'/invalidate',b,{attempt:before.attempt_id},403)
  await call(photo+'/invalidate',host,{attempt:before.attempt_id,invalidationComment:'x'.repeat(501)},400)
  await call(photo+'/invalidate',host,{attempt:before.attempt_id,invalidationComment:' Show the whole leaf. '})
  const rejected = await call(path,b)
  assert.equal(rejected.players[0].score,0)
  assert.deepEqual(rejected.players[0].invalidated,[missions[0].id])
  assert.equal(rejected.submissions[0].invalidation_comment,'Show the whole leaf.')
  assert.deepEqual((await call(path,a)).submissions,[])
  const mp4 = Buffer.from('00000010667479706d70343200000000','hex')
  await call(upload,b,mp4,200,{'Content-Type':'video/mp4','X-Scout-Comment':encodeURIComponent('My retry!')})
  const after = await call(path,host)
  assert.equal(after.players[0].score,40)
  assert.equal(after.submissions[0].comment,'My retry!')
  assert.equal(after.submissions[0].invalidation_comment,'')
  assert.equal(after.submissions[0].media_type,'video/mp4')
  assert.ok(Date.parse(after.submissions[0].submitted_at))
  assert.deepEqual(await call(photo,host),mp4)
  await call(photo+'/invalidate',host,{attempt:before.attempt_id},409)
  await call(upload,b,jpeg,409)

})
