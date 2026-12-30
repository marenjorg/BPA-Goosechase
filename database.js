const {DatabaseSync} = require('node:sqlite')
const {Pool} = require('pg')
const fs = require('node:fs')

function sqlite(filename) {
  const db = new DatabaseSync(filename)
  let ready = Promise.resolve()
  const schedule = work => {
    const result = ready.then(work)
    ready = result.catch(()=>{})
    return result
  }
  const stmt = (sql,args,method) => db.prepare(sql)[method](...args)
  const direct = {
    get:(sql,...args)=>stmt(sql,args,'get'),
    all:(sql,...args)=>stmt(sql,args,'all'),
    run:(sql,...args)=>stmt(sql,args,'run')
  }
  return {
    db,
    ...Object.fromEntries(Object.entries(direct).map(([method,fn])=>[method,(...args)=>schedule(()=>fn(...args))])),
    transaction:work=>schedule(async()=>{
      db.exec('BEGIN IMMEDIATE')
      try {
        const result=await work(direct)
        db.exec('COMMIT')
        return result
      } catch(e) {
        db.exec('ROLLBACK')
        throw e
      }
    })
  }
}

function postgres(config) {
  const pool = new Pool(config)
  pool.on('error',err=>console.error('Database connection lost:',err.code))
  function queries(client) {
    const execute=(sql,args)=>{
      let param=0
      return client.query(sql.replace(/\?/g,()=>'$'+ ++param),args)
    }
    return {
      get:async(sql,...args)=>(await execute(sql,args)).rows[0],
      all:async(sql,...args)=>(await execute(sql,args)).rows,
      run:async(sql,...args)=>({changes:(await execute(sql,args)).rowCount})
    }
  }
  return {
    ...queries(pool),
    close:()=>pool.end(),
    transaction:async work=>{
      const client=await pool.connect()
      try {
        await client.query('BEGIN')
        const result=await work(queries(client))
        await client.query('COMMIT')
        return result
      } catch(e) {
        await client.query('ROLLBACK').catch(()=>{})
        throw e
      } finally {client.release()}
    }
  }
}

function fromEnvironment(env=process.env) {
  if (!env.SCOUT_DB_HOST) return null
  if (!env.SCOUT_DB_USER || !env.SCOUT_DB_SECRET) throw Error('Missing Scout database settings')
  return postgres({
    host:env.SCOUT_DB_HOST, database:'scout', user:env.SCOUT_DB_USER,
    password:JSON.parse(env.SCOUT_DB_SECRET).password,
    ssl:{ca:fs.readFileSync(env.SCOUT_DB_CA||'/etc/scout/rds-ca.pem','utf8'),rejectUnauthorized:true},
    connectionTimeoutMillis:5000, max:5
  })
}

module.exports={sqlite,postgres,fromEnvironment}
