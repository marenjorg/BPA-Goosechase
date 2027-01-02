const express = require('express')
const {sqlite,fromEnvironment} = require('./database')
const { randomBytes, randomInt } = require('node:crypto')
const path = require('node:path')
const fs = require('node:fs')

const token = () => randomBytes(32).toString('hex')
function createApp(filename, auth, externalDatabase, photoStorage) {
  const app = express()
  const store = externalDatabase || sqlite(filename)
  const db = store.db
  app.locals.db = db
  if (db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS hunts (
      code TEXT PRIMARY KEY, title TEXT, owner TEXT UNIQUE
    );
    CREATE TABLE IF NOT EXISTS missions (
      id INTEGER PRIMARY KEY, hunt TEXT REFERENCES hunts, title TEXT, points INTEGER
    );
    CREATE TABLE IF NOT EXISTS players (
      id INTEGER PRIMARY KEY, hunt TEXT REFERENCES hunts, name TEXT COLLATE NOCASE,
      secret TEXT UNIQUE, UNIQUE(hunt,name)
    );
    CREATE TABLE IF NOT EXISTS photos (
      player INTEGER REFERENCES players, mission INTEGER REFERENCES missions,
      image BLOB, PRIMARY KEY(player,mission)
    );
  `)
  if (!db.prepare('PRAGMA table_info(hunts)').all().some(column=>column.name==='ended_at')) {
    db.exec('ALTER TABLE hunts ADD COLUMN ended_at TEXT')
  }
  const photoColumns = db.prepare('PRAGMA table_info(photos)').all()
  for (const [name,definition] of [
    ['media_type',"TEXT NOT NULL DEFAULT 'image/jpeg'"], ['comment',"TEXT NOT NULL DEFAULT ''"],
    ['invalidation_comment',"TEXT NOT NULL DEFAULT ''"], ['submitted_at','TEXT'], ['attempt_id',"TEXT NOT NULL DEFAULT ''"], ['invalidated','INTEGER NOT NULL DEFAULT 0']
  ]) {
    if (!photoColumns.some(column=>column.name===name)) db.exec('ALTER TABLE photos ADD COLUMN '+name+' '+definition)
  }
  if (!db.prepare('PRAGMA table_info(players)').all().some(column => column.name === 'school')) {
    db.exec('ALTER TABLE players ADD COLUMN school TEXT')
  }
  db.exec(`CREATE TABLE IF NOT EXISTS account_profiles (
    account TEXT PRIMARY KEY NOT NULL, first_name TEXT NOT NULL, last_name TEXT NOT NULL
  )`)
  if (!db.prepare("PRAGMA table_info(account_profiles)").all().some(column => column.name === "account_type")) {
    db.exec("ALTER TABLE account_profiles ADD COLUMN account_type TEXT CHECK (account_type IN ('player','admin'))")
  }
  db.exec(`CREATE TABLE IF NOT EXISTS memberships (
    account TEXT, hunt TEXT REFERENCES hunts, role TEXT, secret TEXT UNIQUE,
    PRIMARY KEY (account,hunt,role)
  )`)
  if (!db.prepare('PRAGMA table_info(memberships)').all().some(column=>column.name==='left_at')) {
    db.exec('ALTER TABLE memberships ADD COLUMN left_at TEXT')
  }
  }
  app.get('/health', async(req,res)=>{
    await store.get('SELECT 1')
    res.send('OK')
  })
  if(auth) require('./auth')(app,auth)
  app.use(express.static(path.join(__dirname,'public')))
  app.use('/api', (req,res,next) => {
    res.set('Cache-Control','no-store')
    next()
  })
  app.use(express.json({limit:'32kb'}))
  const numericId = value => /^\d{1,10}$/.test(value) && Number(value)<=2147483647 ? Number(value) : 0
  const fail = (res,message,status=400) => res.status(status).json({message})
  const label = (v,max) => typeof v === 'string' && v.trim().length <= max && v.trim()
  const validMission = m => label(m?.title,160) && Number.isInteger(m.points) && m.points>0 && m.points<=1000
  const add = (db,code,m) => db.run('INSERT INTO missions(hunt,title,points) VALUES(?,?,?)',code,m.title.trim(),m.points)
  const remember = async(db,account,code,role,secret) => {
    if(account) return db.run('INSERT INTO memberships(account,hunt,role,secret) VALUES(?,?,?,?) ON CONFLICT DO NOTHING',account,code,role,secret)
  }
  const duringHunt = (code,work) => store.transaction(async db=>{
    const hunt=await db.get('SELECT ended_at FROM hunts WHERE code=?'+(store.db?'':' FOR SHARE'),code)
    return hunt.ended_at ? null : work(db)
  })
  const huntEnded = res => fail(res,'This hunt has ended.',409)
  const lockPlayer = (db,id) => db.get('SELECT secret FROM players WHERE id=?'+(store.db?'':' FOR UPDATE'),id)
  const activeMembership = (db,account,code,secret) => db.get(
    "SELECT secret FROM memberships WHERE account=? AND hunt=? AND role='player' AND secret=? AND left_at IS NULL",
    account,code,secret
  )
  app.get('/api/session',async(req,res)=>{
    if(!req.account) return res.json({local:true})
    const hunts=await store.all(`SELECT h.code,h.title,h.ended_at,m.role,p.name FROM memberships m
      JOIN hunts h ON m.hunt=h.code LEFT JOIN players p ON p.secret=m.secret
      WHERE m.account=? AND m.left_at IS NULL ORDER BY h.title, h.code, m.role`, req.account)
    const profile = await store.get('SELECT first_name, last_name, account_type FROM account_profiles WHERE account=?', req.account)
    res.json({hunts, profile, profileComplete:!!profile?.account_type})
  })
  app.post('/api/profile',async(req,res)=>{
    if (!req.account) return fail(res,'Sign in to save a profile.',401)
    const first = label(req.body?.firstName,80)
    const last = label(req.body?.lastName,80)
    if (!first || !last) return fail(res,'Enter your first and last name.')
    const accountType = req.body?.accountType
    if (!['player','admin'].includes(accountType)) return fail(res,'Choose Player or Admin.')
    await store.run(`INSERT INTO account_profiles(account,first_name,last_name,account_type) VALUES(?,?,?,?)
      ON CONFLICT(account) DO UPDATE SET account_type=excluded.account_type
      WHERE account_profiles.account_type IS NULL`, req.account,first,last,accountType)
    res.json({ok:true})
  })
  app.use('/api/hunts',async(req,res,next)=>{
    if (req.account && !await store.get('SELECT 1 FROM account_profiles WHERE account=?', req.account))
      return fail(res,'Complete your account profile first.',403)
    next()
  })
  app.post('/api/hunts',async(req,res) => {
    if (req.account) {
      const profile = await store.get('SELECT account_type FROM account_profiles WHERE account=?',req.account)
      if (profile?.account_type !== 'admin') return fail(res,'An Admin account is required to create a hunt.',403)
    }
    const {title,missions} = req.body || {}
    if (!label(title,70) || !Array.isArray(missions) || !missions.length ||
        missions.length>50 || !missions.every(validMission)) return fail(res,'Check the hunt name, missions and points.')
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
    const secret = token()
    const code = await store.transaction(async db=>{
      for (let attempt=0; attempt<10; attempt++) {
        const candidate = Array.from({length:6},()=>alphabet[randomInt(alphabet.length)]).join('')
        const result=await db.run('INSERT INTO hunts(code,title,owner) VALUES(?,?,?) ON CONFLICT DO NOTHING',candidate,title.trim(),secret)
        if (!result.changes) continue
        await remember(db,req.account,candidate,'host',secret)
        for (const mission of missions) await add(db,candidate,mission)
        return candidate
      }
      throw Error('Unable to allocate a hunt code')
    })
    res.json({code,secret:req.account?undefined:secret,title:title.trim(),role:'host'})
  })
  app.use('/api/hunts/:code',async(req,res,next)=>{
    const hunt = await store.get('SELECT * FROM hunts WHERE code=?', req.params.code.toUpperCase())
    if (!hunt) return fail(res,'Hunt not found. Check your code.',404)
    req.hunt = hunt
    const mediaRead=req.method==='GET' && /^\/photos\/\d+\/\d+$/.test(req.path)
    const role=req.get('X-Scout-Role') || (mediaRead && ['host','player'].includes(req.query.role) ? req.query.role : '')
    const membership=req.account && await store.get('SELECT secret FROM memberships WHERE account=? AND hunt=? AND role=? AND left_at IS NULL', req.account,hunt.code,role||'')
    const auth = req.account ? 'Bearer '+(membership?.secret||'') : req.get('Authorization') || ''
    req.isHost = auth === 'Bearer '+hunt.owner
    req.player = await store.get('SELECT id,name,secret FROM players WHERE hunt=? AND secret=?', hunt.code,auth.slice(7))
    next()
  })
  app.post('/api/hunts/:code/join',async(req,res)=>{
    const {code,title} = req.hunt
    const name = label(req.body?.name,32)
    if (!name) return fail(res,'Enter a nickname.')
    const school = label(req.body?.school,120)
    if (!school) return fail(res,'Enter your school or select “I’m not affiliated with a school.”')
    const secret = token()
    const result = await duringHunt(code,async db=>{
      if (req.account) {
        const existing=await db.get(`SELECT p.id,p.name FROM memberships m JOIN players p ON p.secret=m.secret
          WHERE m.account=? AND m.hunt=? AND m.role='player' AND m.left_at IS NOT NULL`,req.account,code)
        if (existing) {
          const restored=await db.run(`UPDATE memberships SET left_at=NULL
            WHERE account=? AND hunt=? AND role='player' AND left_at IS NOT NULL`,req.account,code)
          if (restored.changes) return {name:existing.name}
        }
      }
      const membership = await remember(db,req.account,code,'player',secret)
      if (membership && !membership.changes) return {error:'Already joined. Open My hunts to continue.'}
      const player = await db.run('INSERT INTO players(hunt,name,secret,school) VALUES(?,?,?,?) ON CONFLICT DO NOTHING',code,name,secret,school)
      if (player.changes) return {name}
      if (membership) await db.run('DELETE FROM memberships WHERE secret=?',secret)
      return {error:'Nickname taken. Try another or reopen your hunt from My hunts.'}
    })
    if (!result) return huntEnded(res)
    if (result.error) return fail(res,result.error,409)
    res.json({code,title,name:result.name,secret:req.account?undefined:secret,role:'player'})
  })
  app.use('/api/hunts/:code',async(req,res,next)=>{
    if (!req.isHost && !req.player) return fail(res,'Access unavailable. Open My hunts to continue.',403)
    next()
  })
  app.post('/api/hunts/:code/end',async(req,res)=>{
    if (!req.isHost) return fail(res,'Host access required.',403)
    await store.run('UPDATE hunts SET ended_at=? WHERE code=? AND ended_at IS NULL',new Date().toISOString(),req.hunt.code)
    res.json({ok:true})
  })
  app.post('/api/hunts/:code/leave',async(req,res)=>{
    if (!req.player) return fail(res,'Player access required.',403)
    await store.transaction(async db=>{
      const player=await lockPlayer(db,req.player.id)
      if (player.secret!==req.player.secret) return
      if (req.account) {
        await db.run(`UPDATE memberships SET left_at=? WHERE account=? AND hunt=? AND role='player'
          AND secret=? AND left_at IS NULL`,new Date().toISOString(),req.account,req.hunt.code,player.secret)
      } else {
        await db.run('UPDATE players SET secret=? WHERE id=?',token(),req.player.id)
      }
    })
    res.json({ok:true})
  })
  app.get('/api/hunts/:code',async(req,res)=>{
    const {code,title} = req.hunt
    const missions = await store.all('SELECT id,title,points FROM missions WHERE hunt=? ORDER BY id', code)
    const players = await store.all('SELECT id,name,school FROM players WHERE hunt=? AND (?=1 OR id=?)', code,+req.isHost,req.player?.id||0)
    const submissions = await store.all(`SELECT player,mission,media_type,comment,submitted_at,attempt_id,invalidated,invalidation_comment
      FROM photos JOIN players ON players.id=photos.player
      WHERE players.hunt=? AND (?=1 OR player=?) ORDER BY submitted_at DESC NULLS LAST, player, mission`,
      code,+req.isHost,req.player?.id||0)
    const byPlayer = new Map()
    for (const submission of submissions) {
      if (!byPlayer.has(submission.player)) byPlayer.set(submission.player,[])
      byPlayer.get(submission.player).push(submission)
    }
    for (const player of players) {
      const entries=byPlayer.get(player.id)||[]
      player.completed = entries.filter(entry=>!entry.invalidated).map(entry=>entry.mission)
      player.invalidated = entries.filter(entry=>entry.invalidated).map(entry=>entry.mission)
      player.score = missions.reduce((sum,m)=>sum+(player.completed.includes(m.id)?m.points:0),0)
    }
    players.sort((a,b)=>b.score-a.score || b.completed.length-a.completed.length)
    const standings = req.isHost ? undefined : await store.all(`
      SELECT p.id,p.name,CAST(COUNT(m.id) AS INTEGER) AS completed_count,
             CAST(COALESCE(SUM(m.points),0) AS INTEGER) AS score
      FROM players p
      LEFT JOIN photos s ON s.player=p.id AND s.invalidated=0
      LEFT JOIN missions m ON m.id=s.mission AND m.hunt=p.hunt
      WHERE p.hunt=?
      GROUP BY p.id,p.name
      ORDER BY score DESC,completed_count DESC,p.id`, code)
    res.json({code,title,ended_at:req.hunt.ended_at,missions,players,submissions,standings,host:req.isHost})
  })
  app.post('/api/hunts/:code/missions',async(req,res)=>{
    if (!req.isHost) return fail(res,'Host access required.',403)
    if (!validMission(req.body)) return fail(res,'Enter a mission and 1–1000 points.')
    if (!await duringHunt(req.hunt.code,db=>add(db,req.hunt.code,req.body))) return huntEnded(res)
    res.json({ok:true})
  })
  const mediaKinds={'image/jpeg':'jpg','video/mp4':'mp4','video/webm':'webm'}
  app.post('/api/hunts/:code/photos/:mission',express.raw({type:Object.keys(mediaKinds),limit:'12mb'}),async(req,res)=>{
    if (!req.player) return fail(res,'Join as a player first.',403)
    if (req.hunt.ended_at) return huntEnded(res)
    const mission = await store.get('SELECT id FROM missions WHERE hunt=? AND id=?',req.hunt.code,numericId(req.params.mission))
    if (!mission) return fail(res,'Unknown mission.',404)
    const media = req.body
    const kind = req.get('Content-Type')
    const extension = mediaKinds[kind]
    const valid = Buffer.isBuffer(media) && (
      kind==='image/jpeg' && media.length>=100 && media.readUIntBE(0,3)===0xffd8ff && media.readUInt16BE(media.length-2)===0xffd9 ||
      kind==='video/mp4' && media.length>=12 && media.toString('ascii',4,8)==='ftyp' ||
      kind==='video/webm' && media.length>=8 && media.readUInt32BE(0)===0x1a45dfa3
    )
    if (!extension || !valid) return fail(res,'Choose a JPEG, MP4, or WebM file.')
    let comment
    try { comment=decodeURIComponent(req.get('X-Scout-Comment')||'').trim() } catch {
      return fail(res,'Invalid submission comment.')
    }
    if (comment.length>500 || comment.includes(String.fromCharCode(0))) return fail(res,'Keep your comment under 501 characters.')
    const previous = await store.get('SELECT invalidated FROM photos WHERE player=? AND mission=?',req.player.id,mission.id)
    if (previous && !previous.invalidated) return fail(res,'Already submitted.',409)

    const attempt=token()
    const key=photoStorage?'submissions/'+attempt+'.'+extension:null
    if (key) await photoStorage.put(key,media,kind)
    const fields='player,mission,image,media_type,comment,submitted_at,attempt_id'
    const args=[req.player.id,mission.id,key?null:media,kind,comment,new Date().toISOString(),attempt]
    const sql=`INSERT INTO photos(${fields}${key?',object_key':''}) VALUES(?,?,?,?,?,?,?${key?',?':''})
      ON CONFLICT(player,mission) DO UPDATE SET image=excluded.image,media_type=excluded.media_type,
      comment=excluded.comment,submitted_at=excluded.submitted_at,attempt_id=excluded.attempt_id,invalidated=0,invalidation_comment=''
      ${key?',object_key=excluded.object_key':''} WHERE photos.invalidated=1`
    const result=await duringHunt(req.hunt.code,async db=>{
      const player=await lockPlayer(db,req.player.id)
      if (player.secret!==req.player.secret || (req.account &&
        !await activeMembership(db,req.account,req.hunt.code,player.secret))) return {left:true}
      return db.run(sql,...args,...(key?[key]:[]))
    })
    if (!result?.changes) {
      if (key) await photoStorage.remove(key).catch(err=>console.error('Photo cleanup failed',err.name))
      if (!result) return huntEnded(res)
      if (result.left) return fail(res,'Join as a player first.',403)
      return fail(res,'Already submitted.',409)
    }
    res.json({ok:true})
  })
  app.post('/api/hunts/:code/photos/:player/:mission/invalidate',async(req,res)=>{
    if (!req.isHost) return fail(res,'Host access required.',403)
    const attempt = req.body?.attempt
    if (typeof attempt!=='string' || !/^(?:[0-9a-f]{64})?$/.test(attempt)) return fail(res,'Refresh and try again.')
    const note=req.body.invalidationComment ?? ''
    if (typeof note!=='string' || note.trim().length>500 || note.includes(String.fromCharCode(0))) {
      return fail(res,'Keep the reason to 500 characters or fewer.')
    }
    const result=await duringHunt(req.hunt.code,db=>db.run(`UPDATE photos SET invalidated=1,invalidation_comment=?
      WHERE player=? AND mission=? AND attempt_id=? AND invalidated=0
      AND player IN (SELECT id FROM players WHERE hunt=?)`,
      note.trim(),numericId(req.params.player),numericId(req.params.mission),attempt,req.hunt.code))
    if (!result) return huntEnded(res)
    if (!result.changes) return fail(res,'Submission has changed. Refresh and try again.',409)
    res.json({ok:true})
  })
  app.get('/api/hunts/:code/photos/:player/:mission',async(req,res)=>{
    const photo = await store.get(`SELECT ${photoStorage?'image,object_key':'image'},media_type FROM photos JOIN players ON players.id=player
      WHERE hunt=? AND player=? AND mission=? AND (?=1 OR player=?)`, req.hunt.code,numericId(req.params.player),numericId(req.params.mission),+req.isHost,req.player?.id||0)
    if (!photo) return fail(res,'Photo unavailable.',404)
    const bytes = Buffer.from(photo.object_key ? await photoStorage.get(photo.object_key) : photo.image)
    res.set('X-Content-Type-Options','nosniff').type(photo.media_type)
    if (photo.media_type.startsWith('video/')) {
      res.set('Accept-Ranges','bytes')
      const range=req.range(bytes.length)
      if (range===-1) return res.status(416).set('Content-Range',`bytes */${bytes.length}`).end()
      if (range?.type==='bytes' && range.length===1) {
        const [{start,end}]=range
        return res.status(206).set('Content-Range',`bytes ${start}-${end}/${bytes.length}`).send(bytes.subarray(start,end+1))
      }
    }
    res.send(bytes)
  })
  app.use((err,req,res,next)=>{
    if (err.status===413) return fail(res,'File too large. Use a file under 12 MB.',413)
    if (err.status===400) return fail(res,'Invalid request.')
    console.error(err)
    fail(res,'Server error. Please try again.',500)
  })
  return app
}
module.exports = createApp
if (require.main === module) {
  const dir = process.env.SCOUT_DATA_DIR || path.join(__dirname,'data')
  fs.mkdirSync(dir,{recursive:true})
  const port = Number(process.env.PORT || 3000)
  const env=process.env
  const auth=env.NODE_ENV==='production'||env.COGNITO_POOL_ID||env.SCOUT_ORIGIN_KEY ? {
    poolId:env.COGNITO_POOL_ID, clientId:env.COGNITO_CLIENT_ID, domain:env.COGNITO_DOMAIN,
    site:env.SCOUT_SITE, originKey:env.SCOUT_ORIGIN_KEY
  } : null
  const photoStorage = env.SCOUT_PHOTO_BUCKET ? require('./photo-storage')(env.SCOUT_PHOTO_BUCKET) : null
  createApp(path.join(dir,'hunts.sqlite'),auth,fromEnvironment(),photoStorage).listen(port,'127.0.0.1',err=>{if(err) throw err; console.log('http://127.0.0.1:'+port)})
}
