const {randomBytes, createHash} = require('node:crypto')
const {CognitoJwtVerifier} = require('aws-jwt-verify')
const cookie = require('cookie')

const random = () => randomBytes(32).toString('base64url')
const options = {httpOnly:true, secure:true, sameSite:'lax', path:'/'}
const flow = '__Host-scout-flow'
const session = '__Host-scout'

function configureAuth(app, config) {
  const {clientId, poolId, domain, site, originKey} = config
  if (!clientId || !poolId || !domain?.startsWith('https://') ||
      !site?.startsWith('https://') || !originKey) throw Error('Missing Scout authentication settings')
  const verifier = config.verifier || CognitoJwtVerifier.create({userPoolId:poolId, tokenUse:'id', clientId})
  const redirect_uri = site + '/auth/callback'
  const oauth = {client_id:clientId, redirect_uri}
  app.use((req,res,next)=>{
    res.set({'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer',
      'X-Content-Type-Options':'nosniff','Strict-Transport-Security':'max-age=31536000',
      'Content-Security-Policy':"default-src 'self'; img-src 'self' blob:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'"})
    if(req.get('X-Scout-Origin') !== originKey) return res.sendStatus(403)
    const origin=req.get('Origin')
    const sameOriginLogout=req.path==='/auth/logout' && (!origin || origin==='null') &&
      req.get('Sec-Fetch-Site')==='same-origin'
    if(req.method==='POST' && origin!==site && !sameOriginLogout) return res.sendStatus(403)
    req.cookies=cookie.parse(req.get('Cookie')||'')
    next()
  })
  for (const action of ['login','signup']) {
    app.get('/auth/'+action,(req,res)=>{
      const state=random(), verifier=random(), nonce=random()
      const profileStarted=action==='signup' && req.query.profile==='1'
      res.cookie(flow,[state,verifier,nonce,profileStarted?'profile':''].join('.'),{...options,maxAge:900000})
      const params=new URLSearchParams({...oauth,state,nonce,response_type:'code',scope:'openid email',
        code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')})
      res.redirect(domain+'/'+action+'?'+params)
    })
  }
  app.get('/auth/callback',async(req,res)=>{
    const [state,code_verifier,nonce,returnTo]=(req.cookies[flow]||'').split('.')
    res.clearCookie(flow,options)
    const fail=()=>res.redirect('/#login-error')
    if(!state || !nonce || !code_verifier || req.query.state!==state || typeof req.query.code!=='string') return fail()
    try {
      const response=await (config.fetch || fetch)(domain+'/oauth2/token',{
        method:'POST',signal:AbortSignal.timeout(10000),
        headers:{'Content-Type':'application/x-www-form-urlencoded'},
        body:new URLSearchParams({...oauth,grant_type:'authorization_code',code_verifier,code:req.query.code})
      })
      if(!response.ok) return fail()
      const {id_token}=await response.json()
      const user=await verifier.verify(id_token)
      if(user.nonce!==nonce || !user.email_verified || !user.sub) return fail()
      res.cookie(session,id_token,{...options,maxAge:Math.min(24*60*60*1000,user.exp*1000-Date.now())})
      res.redirect(returnTo==='profile' ? '/#signup-complete' : '/')
    } catch { return fail() }
  })
  app.post('/auth/logout',(req,res)=>{
    res.clearCookie(session,options)
    res.redirect(303,domain+'/logout?'+new URLSearchParams({client_id:clientId,logout_uri:site+'/'}))
  })
  app.use('/api',async(req,res,next)=>{
    try {
      const user=await verifier.verify(req.cookies[session]||'')
      if(!user.sub || !user.email_verified) throw Error()
      req.account=user.sub
    } catch { return res.status(401).json({message:'Please sign in to continue.'}) }
    next()
  })
}
module.exports=configureAuth
