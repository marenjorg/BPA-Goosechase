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
      return {sub:token,nonce,email_verified:true,exp:Date.now()/1000+3600}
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
  assert.equal((await call('/auth/logout',alice,{})).status,303)
  const logout=(fetchSite)=>fetch(base+'/auth/logout',{method:'POST',redirect:'manual',
    headers:{'X-Scout-Origin':'test',Origin:'null','Sec-Fetch-Site':fetchSite,Cookie:alice}})
  assert.equal((await logout('cross-site')).status,403)
  const signedOut=await logout('same-origin')
  assert.equal(signedOut.status,303)
  assert.match(signedOut.headers.get('set-cookie'),/__Host-scout=/)
})
