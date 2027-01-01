const fs = require('node:fs')
const path = require('node:path')
const {DatabaseSync} = require('node:sqlite')
const {Client,escapeLiteral} = require('pg')
const {createHash} = require('node:crypto')

const tables = {
  hunts:['code','title','owner'],
  missions:['id','hunt','title','points'],
  players:['id','hunt','name','secret','school'],
  photos:['player','mission','image'],
  memberships:['account','hunt','role','secret'],
  account_profiles:['account','first_name','last_name']
}

function digest(rows, columns) {
  const hash = createHash('sha256')
  for (const row of rows) {
    const values = columns.map(key=>row[key] instanceof Uint8Array
      ? Buffer.from(row[key]).toString('base64') : row[key])
    hash.update(JSON.stringify(values)+'\n')
  }
  return hash.digest('hex')
}

async function main() {
  const [sqliteFile, host, adminFile, appFile, caFile] = process.argv.slice(2)
  const admin = JSON.parse(fs.readFileSync(adminFile,'utf8'))
  const app = JSON.parse(fs.readFileSync(appFile,'utf8'))
  const tls = {ca:fs.readFileSync(caFile,'utf8'),rejectUnauthorized:true}
  const config = {host,database:'scout',ssl:tls,connectionTimeoutMillis:10000}
  const client = new Client({...config,user:admin.username,password:admin.password})
  const sqlite = new DatabaseSync(sqliteFile,{readOnly:true})
  try {
    await client.connect()
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(204946123)')
    await client.query(fs.readFileSync(path.join(__dirname,'postgres.sql'),'utf8'))
    const role=await client.query("SELECT 1 FROM pg_roles WHERE rolname='scout_web'")
    if (!role.rowCount) await client.query('CREATE ROLE scout_web LOGIN')
    await client.query('ALTER ROLE scout_web PASSWORD '+escapeLiteral(app.password))
    await client.query('GRANT USAGE ON SCHEMA public TO scout_web')
    await client.query('GRANT SELECT, INSERT ON hunts,missions,players,photos,memberships,account_profiles TO scout_web')
    await client.query('GRANT DELETE ON memberships TO scout_web')
    await client.query('GRANT UPDATE (account_type) ON account_profiles TO scout_web')
    await client.query('GRANT USAGE ON SEQUENCE missions_id_seq,players_id_seq TO scout_web')
    const counts = {}
    const hasSchool = sqlite.prepare('PRAGMA table_info(players)').all().some(c=>c.name==='school')
    for (const [table,columns] of Object.entries(tables)) {
      const sourceColumns = table==='players'&&!hasSchool
        ? columns.map(c=>c==='school'?'NULL AS school':c) : columns
      const order = columns.map((_,i)=>i+1).slice(0,table==='photos'?2:table==='memberships'?3:1).join(',')
      const sourceCount = sqlite.prepare('SELECT COUNT(*) AS n FROM '+table).get().n
      const current = await client.query('SELECT COUNT(*)::int AS n FROM '+table)
      if (current.rows[0].n!==0 && current.rows[0].n!==sourceCount) throw Error('Destination already has different rows in '+table)
      const readSource=()=>sqlite.prepare('SELECT '+sourceColumns.join(',')+' FROM '+table+' ORDER BY '+order).iterate()
      if (!current.rows[0].n) {
        const placeholders = columns.map((_,i)=>'$'+(i+1)).join(',')
        for (const row of readSource()) await client.query(
          'INSERT INTO '+table+' ('+columns.join(',')+') VALUES ('+placeholders+')',
          columns.map(col=>row[col] instanceof Uint8Array ? Buffer.from(row[col]) : row[col])
        )
      }
      const destination = await client.query('SELECT '+columns.join(',')+' FROM '+table+' ORDER BY '+order)
      if (digest(readSource(),columns)!==digest(destination.rows,columns)) throw Error('Data verification failed for '+table)
      counts[table]=sourceCount
    }
    for (const table of ['missions','players']) await client.query(
      "SELECT setval(pg_get_serial_sequence($1,'id'), COALESCE(MAX(id),1), COUNT(*)>0) FROM "+table,[table]
    )
    await client.query('COMMIT')
    const web = new Client({...config,user:'scout_web',password:app.password})
    try {
      await web.connect()
      await web.query('SELECT count(*) FROM account_profiles')
    } finally {await web.end()}
    console.log(JSON.stringify(counts))
  } catch(e) {
    await client.query('ROLLBACK').catch(()=>{})
    throw e
  } finally {
    sqlite.close()
    await client.end()
  }
}
main().catch(err=>{console.error(err.code||err.message);process.exitCode=1})
