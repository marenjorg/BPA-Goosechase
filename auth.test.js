const test=require('node:test')
const assert=require('node:assert/strict')
const {once}=require('node:events')
const createApp=require('./server')
test('Cognito callback, private origin, account access and logout',async t=>{
  const site='https://example.test'
  let nonce
  const app=createApp(':memory:',{
    clientId:'demo',poolId:'pool',domain:'https://login.example.test',site,originKey:'test',
    fetch:async(_,opts)=>{
      assert.ok(opts.body.get('code_verifier'))
      return {ok:true,json:async()=>({id_token:'alice'})}
    },
    verifier:{verify:async token=>{
      if(!['alice','bob'].includes(token)) throw Error()
      return {sub:token,nonce,email_verified:true,exp:Date.now()/1000+24*60*60}
    }}
  })
  const server=app.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.close();app.locals.db.close()})
  const base='http://127.0.0.1:'+server.address().port
  const call=(path,cookie='',data,role='host',origin=site)=>fetch(base+path,{
    redirect:'manual',method:data?'POST':'GET',body:JSON.stringify(data),
    headers:{'X-Scout-Origin':'test',Origin:origin,Cookie:cookie,'Content-Type':'application/json','X-Scout-Role':role}
  })
  assert.equal((await fetch(base+'/')).status,403)
  assert.equal((await call('/api/hunts','',{})).status,401)
  const login=await call('/auth/signup?profile=1')
  const url=new URL(login.headers.get('location'))
  assert.equal(url.pathname,'/signup')
  nonce=url.searchParams.get('nonce')
  const flow=login.headers.get('set-cookie').split(';')[0]
  const callback='/auth/callback?code=x&state='
  assert.equal((await call(callback+'x',flow)).headers.get('location'),'/#login-error')
  const result=await call(callback+url.searchParams.get('state'),flow)
  assert.equal(result.headers.get('location'),'/#signup-complete')
  const cookie=result.headers.getSetCookie().find(s=>s.includes('scout=alice'))
  assert.match(cookie,/HttpOnly; Secure; SameSite=Lax/)
  const maxAge=Number(cookie.match(/Max-Age=(\d+)/)[1])
  assert.ok(maxAge>=86390 && maxAge<=86400)
  const alice=cookie.split(';')[0], bob='__Host-scout=bob'
  assert.equal((await call('/api/hunts',alice,{})).status,403)
  assert.equal((await call('/api/profile',alice,{firstName:'Alice'})).status,400)
  for (const [account,firstName] of [[alice,'Alice'],[bob,'Bob']]) {
    assert.equal((await call('/api/profile',account,{firstName,lastName:'Tester',accountType:firstName==='Alice'?'admin':'player'})).status,200)
    assert.equal((await (await call('/api/session',account)).json()).profileComplete,true)
  }
  assert.equal((await call('/api/hunts',bob,{title:'Denied',missions:[{title:'leaf',points:10}]})).status,403)
  await call('/api/profile',bob,{firstName:'Bob',lastName:'Tester',accountType:'admin'})
  assert.equal((await call('/api/hunts',bob,{})).status,403)
  const hunt=await (await call('/api/hunts',alice,{title:'Test',missions:[{title:'leaf',points:10}]})).json()
  assert.ok(hunt.code)
  assert.equal(hunt.secret,undefined)
  const path='/api/hunts/'+hunt.code
  assert.equal((await call(path,bob)).status,403)
  assert.equal((await call(path,alice)).status,200)
  assert.equal((await call(path+'/join',bob,{name:'Fox',school:'Central High'},'player','https://other.test')).status,403)
  assert.equal((await call(path+'/join',bob,{name:'Fox',school:'Central High'})).status,200)
  assert.equal((await call(path,bob)).status,403)
  assert.equal((await call(path,bob,undefined,'player')).status,200)
  assert.equal((await (await call(path,alice)).json()).players[0].school,'Central High')
  assert.equal((await (await call('/api/session',bob)).json()).hunts[0].role,'player')
  const board=await (await call(path,alice)).json()
  const player=board.players[0].id, mission=board.missions[0].id
  const mp4=Buffer.from('00000010667479706d70343200000000','hex')
  const media=async (suffix,account,range,body)=>fetch(base+path+'/photos/'+suffix,{
    method:body?'POST':'GET',
    headers:{'X-Scout-Origin':'test',Origin:site,Cookie:account,...(range?{Range:range}:{}),
      ...(body?{'Content-Type':'video/mp4','X-Scout-Role':'player'}:{})},
    body
  })
  assert.equal((await media(mission,bob,null,mp4)).status,200)
  const mediaPath=player+'/'+mission+'?role=host'
  assert.equal((await media(mediaPath,bob,'bytes=0-7')).status,403)
  assert.equal((await media(mediaPath,'','bytes=0-7')).status,401)
  const segment=await media(mediaPath,alice,'bytes=0-7')
  assert.equal(segment.status,206)
  assert.equal(segment.headers.get('content-type'),'video/mp4')
  assert.equal(segment.headers.get('content-range'),'bytes 0-7/'+mp4.length)
  assert.deepEqual(Buffer.from(await segment.arrayBuffer()),mp4.subarray(0,8))
  assert.equal((await media(mediaPath,alice,'bytes=100-')).status,416)
  assert.equal((await call(path+'/end',bob,{},'player')).status,403)
  assert.equal((await call(path+'/leave',alice,{})).status,403)
  assert.equal((await call(path+'/leave',bob,{},'player')).status,200)
  assert.deepEqual((await (await call('/api/session',bob)).json()).hunts,[])
  assert.equal((await call(path,bob,undefined,'player')).status,403)
  const retained=await (await call(path,alice)).json()
  assert.equal(retained.players[0].score,10)
  assert.equal(retained.submissions.length,1)
  const rejoined=await (await call(path+'/join',bob,{name:'New Nickname',school:'Central High'})).json()
  assert.equal(rejoined.name,'Fox')
  assert.equal((await (await call(path,bob,undefined,'player')).json()).players[0].score,10)
  assert.equal((await call(path+'/end',alice,{})).status,200)
  const final=await (await call(path,alice)).json()
  assert.ok(Date.parse(final.ended_at))
  assert.equal(final.players[0].score,10)
  assert.equal((await call(path+'/end',alice,{})).status,200)
  assert.equal((await (await call(path,alice)).json()).ended_at,final.ended_at)
  assert.equal((await call(path+'/missions',alice,{title:'Late mission',points:5})).status,409)
  assert.equal((await call(path+'/join',bob,{name:'Fox',school:'Central High'})).status,409)
  assert.equal((await media(mission,bob,null,mp4)).status,409)
  assert.equal((await call(path+'/photos/'+player+'/'+mission+'/invalidate',alice,{attempt:final.submissions[0].attempt_id})).status,409)
  assert.equal((await media(mediaPath,alice,'bytes=0-7')).status,206)
  assert.equal((await call(path+'/leave',bob,{},'player')).status,200)
  assert.equal((await call('/auth/logout',alice,{})).status,303)
  const logout=(fetchSite)=>fetch(base+'/auth/logout',{method:'POST',redirect:'manual',
    headers:{'X-Scout-Origin':'test',Origin:'null','Sec-Fetch-Site':fetchSite,Cookie:alice}})
  assert.equal((await logout('cross-site')).status,403)
  const signedOut=await logout('same-origin')
  assert.equal(signedOut.status,303)
  assert.match(signedOut.headers.get('set-cookie'),/__Host-scout=/)
})
