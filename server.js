const express = require('express')
const { DatabaseSync } = require('node:sqlite')
const { randomBytes, randomInt } = require('node:crypto')
const path = require('node:path')
const fs = require('node:fs')

const token = () => randomBytes(32).toString('hex')
function createApp(filename, auth) {
  const app = express()
  const db = new DatabaseSync(filename)
  app.locals.db = db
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
  const query = sql => db.prepare(sql)
  if (!query('PRAGMA table_info(players)').all().some(column => column.name === 'school')) {
    db.exec('ALTER TABLE players ADD COLUMN school TEXT')
  }
  db.exec(`CREATE TABLE IF NOT EXISTS account_profiles (
    account TEXT PRIMARY KEY NOT NULL, first_name TEXT NOT NULL, last_name TEXT NOT NULL
  )`)
  app.get('/health', (req,res)=>res.send('OK'))
  if(auth) require('./auth')(app,auth)
  app.use(express.static(path.join(__dirname,'public')))
  app.use('/api', (req,res,next) => {
    res.set('Cache-Control','no-store')
    next()
  })
  app.use(express.json({limit:'32kb'}))
  const fail = (res,message,status=400) => res.status(status).json({message})
  const label = (v,max) => typeof v === 'string' && v.trim().length <= max && v.trim()
  const validMission = m => label(m?.title,160) && Number.isInteger(m.points) && m.points>0 && m.points<=1000
  const add = (code,m) => query('INSERT INTO missions(hunt,title,points) VALUES(?,?,?)').run(code,m.title.trim(),m.points)

  db.exec(`CREATE TABLE IF NOT EXISTS memberships (
    account TEXT, hunt TEXT REFERENCES hunts, role TEXT, secret TEXT UNIQUE,
    PRIMARY KEY (account,hunt,role)
  )`)
  const remember = (account,code,role,secret) => {
    if(account) query('INSERT INTO memberships VALUES(?,?,?,?)').run(account,code,role,secret)
  }
  app.get('/api/session',(req,res)=>{
    if(!req.account) return res.json({local:true})
    const hunts=query(`SELECT h.code,h.title,m.role,p.name FROM memberships m
      JOIN hunts h ON m.hunt=h.code LEFT JOIN players p ON p.secret=m.secret
      WHERE m.account=? ORDER BY m.rowid DESC`).all(req.account)
    const profile = query('SELECT first_name, last_name FROM account_profiles WHERE account=?').get(req.account)
    res.json({hunts, profileComplete:!!profile})
  })
  app.post('/api/profile',(req,res)=>{
    if (!req.account) return fail(res,'Sign in to save a profile.',401)
    const first = label(req.body?.firstName,80)
    const last = label(req.body?.lastName,80)
    if (!first || !last) return fail(res,'Enter your first and last name.')
    query('INSERT OR IGNORE INTO account_profiles VALUES(?,?,?)').run(req.account,first,last)
    res.json({ok:true})
  })
  app.use('/api/hunts',(req,res,next)=>{
    if (req.account && !query('SELECT 1 FROM account_profiles WHERE account=?').get(req.account))
      return fail(res,'Complete your account profile first.',403)
    next()
  })
  app.post('/api/hunts',(req,res) => {
    const {title,missions} = req.body || {}
    if (!label(title,70) || !Array.isArray(missions) || !missions.length ||
        missions.length>50 || !missions.every(validMission)) return fail(res,'Check the hunt name, missions and points.')
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
    let code
    do {
      code = Array.from({length:6},()=>alphabet[randomInt(alphabet.length)]).join('')
    } while (query('SELECT code FROM hunts WHERE code=?').get(code))
    const secret = token()
    db.exec('BEGIN')
    try {
      query('INSERT INTO hunts VALUES(?,?,?)').run(code,title.trim(),secret)
      remember(req.account,code,'host',secret)
      missions.forEach(m=>add(code,m))
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
    res.json({code,secret:req.account?undefined:secret,title:title.trim(),role:'host'})
  })
  app.use('/api/hunts/:code',(req,res,next)=>{
    const hunt = query('SELECT * FROM hunts WHERE code=?').get(req.params.code.toUpperCase())
    if (!hunt) return fail(res,'Hunt not found. Check your code.',404)
    req.hunt = hunt
    const role=req.get('X-Scout-Role')
    const membership=req.account && query('SELECT secret FROM memberships WHERE account=? AND hunt=? AND role=?')
      .get(req.account,hunt.code,role||'')
    const auth = req.account ? 'Bearer '+(membership?.secret||'') : req.get('Authorization') || ''
    req.isHost = auth === 'Bearer '+hunt.owner
    req.player = query('SELECT id,name FROM players WHERE hunt=? AND secret=?').get(hunt.code,auth.slice(7))
    next()
  })
  app.post('/api/hunts/:code/join',(req,res)=>{
    const {code,title} = req.hunt
    const name = label(req.body?.name,32)
    if (!name) return fail(res,'Enter a nickname.')
    const school = label(req.body?.school,120)
    if (!school) return fail(res,'Enter your school or select “I’m not affiliated with a school.”')
    const secret = token()
    if(req.account && query("SELECT 1 FROM memberships WHERE account=? AND hunt=? AND role='player'").get(req.account,code))
      return fail(res,'Already joined. Open My hunts to continue.',409)
    const result = query('INSERT OR IGNORE INTO players(hunt,name,secret,school) VALUES(?,?,?,?)').run(code,name,secret,school)
    if (!result.changes) return fail(res,'Nickname taken. Try another or reopen your hunt from My hunts.',409)
    remember(req.account,code,'player',secret)
    res.json({code,title,name,secret:req.account?undefined:secret,role:'player'})
  })
  app.use('/api/hunts/:code',(req,res,next)=>{
    if (!req.isHost && !req.player) return fail(res,'Access unavailable. Open My hunts to continue.',403)
    next()
  })
  app.get('/api/hunts/:code',(req,res)=>{
    const {code,title} = req.hunt
    const missions = query('SELECT id,title,points FROM missions WHERE hunt=? ORDER BY id').all(code)
    const players = query('SELECT id,name,school FROM players WHERE hunt=? AND (? OR id=?)').all(code,+req.isHost,req.player?.id||0)
    for (const player of players) {
      player.completed = query('SELECT mission FROM photos WHERE player=?').all(player.id).map(x=>x.mission)
      player.score = missions.reduce((sum,m)=>sum+(player.completed.includes(m.id)?m.points:0),0)
    }
    players.sort((a,b)=>b.score-a.score || b.completed.length-a.completed.length)
    res.json({code,title,missions,players,host:req.isHost})
  })
  app.post('/api/hunts/:code/missions',(req,res)=>{
    if (!req.isHost) return fail(res,'Host access required.',403)
    if (!validMission(req.body)) return fail(res,'Enter a mission and 1–1000 points.')
    add(req.hunt.code,req.body)
    res.json({ok:true})
  })
  app.post('/api/hunts/:code/photos/:mission',express.raw({type:'image/jpeg',limit:'3mb'}),(req,res)=>{
    if (!req.player) return fail(res,'Join as a player first.',403)
    const mission = query('SELECT id FROM missions WHERE hunt=? AND id=?').get(req.hunt.code,req.params.mission)
    if (!mission) return fail(res,'Unknown mission.',404)
    const img = req.body
    if (!Buffer.isBuffer(img) || img.length<100 || img.readUIntBE(0,3)!==0xffd8ff || img.readUInt16BE(img.length-2)!==0xffd9)
      return fail(res,'Choose a JPEG photo.')
    const result = query('INSERT OR IGNORE INTO photos VALUES(?,?,?)').run(req.player.id,mission.id,img)
    if (!result.changes) return fail(res,'Already submitted.',409)
    res.json({ok:true})
  })
  app.get('/api/hunts/:code/photos/:player/:mission',(req,res)=>{
    const photo = query(`SELECT image FROM photos JOIN players ON players.id=player
      WHERE hunt=? AND player=? AND mission=? AND (? OR player=?)`)
      .get(req.hunt.code,req.params.player,req.params.mission,+req.isHost,req.player?.id||0)
    if (!photo) return fail(res,'Photo unavailable.',404)
    res.set('X-Content-Type-Options','nosniff').type('jpeg').send(Buffer.from(photo.image))
  })
  app.use((err,req,res,next)=>{
    if (err.status===413) return fail(res,'File too large. Try a smaller photo.',413)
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
  createApp(path.join(dir,'hunts.sqlite'),auth).listen(port,'127.0.0.1',err=>{if(err) throw err; console.log('http://127.0.0.1:'+port)})
}
