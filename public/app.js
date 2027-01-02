const $ = s => document.querySelector(s)
const main = $('main'), modal = $('dialog')
const paths = {
  home:'M3 10l9-7 9 7M5 9v12h5v-6h4v6h5V9',
  camera:'M2 9q0-2 2-2h3l2-3h6l2 3h3q2 0 2 2v9q0 2-2 2H4q-2 0-2-2ZM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  arrow:'M4 12h16m-7-7 7 7-7 7',
  back:'M20 12H4m7-7-7 7 7 7',
  flag:'M5 22V4q4-3 8-1t8 0v11q-4 2-8 0t-8 1',
  plus:'M12 4v16M4 12h16',
  x:'M5 5l14 14M5 19 19 5'
}
const icon = (name,size=19)=>`<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`
const esc = s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
let accountHunts, firstName, local=false
const saved = ()=>local ? JSON.parse(localStorage.getItem('scout.hunts')||'[]') : accountHunts

const back = '<a class="back" href="#home">'+icon('back')+' Home</a>'
const errorBox = '<p class="error" role="alert" hidden></p>'
$('#saved').innerHTML = icon('home')+' Home'
let timer, messageTimer, view, tab, selectedPlayer, current, revision=0
function notify(text){
  const el=$('#toast')
  el.textContent=text
  el.hidden=false
  clearTimeout(messageTimer)
  messageTimer=setTimeout(()=>el.hidden=true,3500)
}
async function api(path,data,session,comment){
  const headers={}
  const photo=data instanceof Blob
  if(session && local) headers.Authorization='Bearer '+session.secret
  if(session && !local) headers['X-Scout-Role']=session.role
  if(data) headers['Content-Type']=photo?data.type:'application/json'
  if(comment) headers['X-Scout-Comment']=encodeURIComponent(comment)
  const res=await fetch('/api/hunts'+path,{method:data?'POST':'GET',headers,body:photo?data:JSON.stringify(data ?? undefined)})
  if(res.status===401) { location.replace('/#login'); location.reload(); throw Error('Please sign in again.') }
  if(!res.ok) throw Error((await res.json()).message)
  return /^(image|video)\//.test(res.headers.get('Content-Type'))?res.blob():res.json()
}
function formAction(form,action){
  form.onsubmit=async e=>{
    e.preventDefault()
    const button=form.querySelector('button[type=submit]')
    const error=form.querySelector('.error')
    button.disabled=true
    error.hidden=true
    try{await action(new FormData(form))}
    catch(err){error.hidden=false;error.textContent=err.message}
    finally{button.disabled=false}
  }
}
let isAdmin=false
const canHost=()=>local || isAdmin
function huntList(hunts){
  return `<section class="home-hunts" aria-labelledby="my-hunts">
    <div class="row"><h2 id="my-hunts">My Hunts</h2><small>${count(hunts,'hunt')}</small></div>
    <div class="card">
      ${hunts.map(hunt=>`<a class="item row hunt-link" href="#${hunt.code}/${hunt.role}"><div class="grow">
        <h3>${esc(hunt.title)}</h3><small>${esc(hunt.code)} · ${hunt.role==='host'?'Hosting':'Playing'}${hunt.ended_at?' · Ended':''}</small>
      </div>${icon('arrow')}</a>`).join('')||'<p>Your hunts will appear here after you join one.</p>'}
    </div>
  </section>`
}
function home(){
  const hunts=canHost()?saved():saved().filter(hunt=>hunt.role==='player')
  main.innerHTML=`<section class="hero home-hero"><div>
    <div class="tag">${icon('camera')} Photo scavenger hunts</div>
    ${firstName?'<p class="home-greeting">Hi, '+esc(firstName)+'!</p>':''}
    <h1>Find it. <br>Snap it.</h1><p>Complete missions and earn points.</p>
    <div class="home-actions">
      <a href="#join" class="btn primary">Join a Hunt ${icon('arrow')}</a>
      ${canHost()?`<a href="#create" class="btn">${icon('plus')} Create a hunt</a>`:''}
    </div>
  </div></section>${huntList(hunts)}`
}
function field(remove=true){
  return `<div class="field"><label>Mission<input name="mission" placeholder="Find something red" maxlength="160" required></label>
    <label>Points<input name="points" type="number" min="1" max="1000" value="100" required></label>
    ${remove?`<button type="button" class="remove" aria-label="Remove mission">${icon('x')}</button>`:''}</div>`
}
function setup(create,code=''){
  main.innerHTML=`<div class="narrow">${back}<h1>${create?'Create':'Join'} a hunt</h1>
  <form class="stack card">${create?`
    <label>Hunt name<input required maxlength="70" name="title" placeholder="Campus explorers"></label>
    <div class="stack" id="missions">${field(false)}</div>
    <button class="ghost" type="button" id="more">${icon('plus')} Add mission</button>
    <p>Share the code after creating your hunt. You can add more missions later.</p>`:`
    <label>Hunt code<input required maxlength="6" minlength="6" name="code" value="${esc(code)}" placeholder="ABC123" autocapitalize="characters"></label>
    <label>Nickname<input required maxlength="32" name="name" placeholder="Blue Fox"></label>
    <label>School<input id="school" name="school" maxlength="120" required placeholder="School name"></label>
    <label class="check-option"><input type="checkbox" id="no-school"> I’m not affiliated with a school</label>
    <small>Your hunt host can see your school.</small>
    <p>Use a nickname and keep people and personal details out of your photos.</p>`}
    <small>${local?'Your access is saved in this browser on this device.':'This hunt will appear in My hunts when you sign in.'}</small>${errorBox}
    <button type="submit" class="primary">${create?'Create':'Join'} hunt ${icon('arrow')}</button>
  </form></div>`
  if(create){
    $('#more').onclick=()=>{
      if($('#missions').childElementCount>=50) return notify('Add more after creating the hunt.')
      $('#missions').insertAdjacentHTML('beforeend',field())
      $('#missions').lastElementChild.querySelector('input').focus()
    }
    $('#missions').onclick=e=>e.target.closest('.remove')?.parentElement.remove()
  }
  if (!create) $('#no-school').onchange = event => {
    $('#school').disabled = event.target.checked
  }
  formAction(main.querySelector('form'),async data=>{
    const key=String(data.get('code')).trim().toUpperCase()
    if(!create && !/^[A-Z0-9]{6}$/.test(key)) throw Error('Enter a six-character code.')
    if(!create && saved().some(x=>x.code===key && x.role==='player')) throw Error('Already joined. Open My hunts to continue.')
    const session=create?await api('',{title:data.get('title'),missions:data.getAll('mission').map((title,i)=>({title,points:+data.getAll('points')[i]}))})
      :await api('/'+key+'/join',{name:data.get('name'),school:data.get('school')??'Unaffiliated'})
    if(local) localStorage.setItem('scout.hunts',JSON.stringify([session,...saved()]))
    else accountHunts.unshift(session)
    location.hash=session.code+'/'+session.role
  })
}
const count = (items,label)=>items.length+' '+label+(items.length===1?'':'s')
function board(hunt){
  const {players,missions,submissions,code,host,title,ended_at:ended}=hunt
  if(current && ended) current.ended_at=ended
  const me=players[0]
  const joined=saved().some(x=>x.code===code && x.role==='player')
  main.innerHTML=`${back}<div class="banner row"><div class="grow">
    <div class="tag">${host?'Host dashboard':esc(me.name)}</div><h1>${esc(title)}</h1>
    <p>${host?count(players,'player')+' · '+count(missions,'mission'):me.completed.length+' of '+missions.length+' completed · '+me.score+' points'}</p></div>
    <div class="hunt-actions">
      ${host&&!ended?`<button class="badge" id="copy" title="Copy code">Hunt code <strong>${code}</strong> Copy</button>`:''}
      ${host&&(joined||!ended)?`<a class="btn" href="#${joined?code+'/player':'join/'+code}">${joined?'Player view':'Join as player'}</a>`:''}
      ${!host?'<button class="ghost" id="leave-hunt">Leave Hunt</button>':!ended?'<button class="ghost" id="end-hunt">End Hunt</button>':''}
    </div></div>
    ${ended?'<p class="hunt-ended" role="status">This hunt has ended. Final results are available on the leaderboard.</p>':''}
    ${`<div class="tabs">${(host?['Leaderboard','Missions','Submissions']:['Missions','Leaderboard']).map(t=>`<button data-tab="${t}" class="${tab===t?'':'tab'}" aria-pressed="${tab===t}">${t}</button>`).join('')}</div>`}
    <section class="card" id="panel"></section>`
  if(host&&!ended) $('#copy').onclick=async()=>{
    try{await navigator.clipboard.writeText(code);notify('Code copied')}catch{notify('Hunt code '+code)}
  }
  if(host&&!ended) $('#end-hunt').onclick=()=>openForm('End Hunt',
    '<p>End this hunt for everyone? New players and submissions will be closed, and the results will be final.</p>',
    'End Hunt',()=>api('/'+code+'/end',{},current))
  if(!host) $('#leave-hunt').onclick=()=>openForm('Leave Hunt',
    '<p>Remove this hunt from My Hunts? Your submissions and points will still count in the results.</p>',
    'Leave Hunt',async()=>{
      await api('/'+code+'/leave',{},current)
      const remaining=saved().filter(item=>item.code!==code || item.role!=='player')
      if(local) localStorage.setItem('scout.hunts',JSON.stringify(remaining))
      else accountHunts=remaining
      history.replaceState(null,'','#home')
      route()
    })
  document.querySelectorAll('[data-tab]').forEach(btn=>btn.onclick=()=>{tab=btn.dataset.tab;selectedPlayer=null;board(hunt)})
  const panel=$('#panel')
  const ownSubmissions=new Map(host?[]:submissions.map(entry=>[entry.mission,entry]))
  if(tab==='Leaderboard' && !host){
    const standings=hunt.standings||[]
    let rank=0
    panel.innerHTML=`<h3>Leaderboard</h3>`+standings.map((entry,index)=>{
      const previous=standings[index-1]
      if(!previous || previous.score!==entry.score || previous.completed_count!==entry.completed_count) rank=index+1
      const yours=entry.id===me.id
      return `<div class="item row${yours?' your-rank':''}"><strong>#${rank}</strong>
        <div class="grow">${esc(entry.name)}${yours?' <span class="you-label">You</span>':''}</div>
        <small>${entry.completed_count}/${missions.length} done</small><span class="score">${entry.score} pts</span>
      </div>`
    }).join('')
  }else if(tab==='Leaderboard'){
    panel.innerHTML=`<div class="row"><h3>Standings</h3><small>Updates every 5 seconds</small></div>`+
    (players.map((p,i)=>`<div class="item row"><strong>#${1+players.findIndex(a=>a.score===p.score && a.completed.length===p.completed.length)}</strong>
      <div class="grow"><button class="ghost" data-player="${p.id}">${esc(p.name)}</button>${p.school&&p.school!=='Unaffiliated'?`<br><small>${esc(p.school)}</small>`:''}</div><small>${p.completed.length}/${missions.length} done</small><span class="score">${p.score} pts</span></div>`).join('')||
      '<p class="item">Share the hunt code to see players here.</p>')
  }else if(tab==='Submissions'){
    const entries=selectedPlayer?submissions.filter(entry=>entry.player===selectedPlayer):submissions
    const playerNames=new Map(players.map(player=>[player.id,player.name]))
    const missionTitles=new Map(missions.map(mission=>[mission.id,mission.title]))
    panel.innerHTML=`<h3>${selectedPlayer?esc(playerNames.get(selectedPlayer))+'’s submissions':'Submissions'}</h3>
      ${selectedPlayer?'<button class="ghost" data-all>Show all submissions</button>':''}
      <div class="photo-grid">${entries.map(entry=>{
        const path=entry.player+'/'+entry.mission
        const video=entry.media_type.startsWith('video/')
        const time=entry.submitted_at?new Date(entry.submitted_at).toLocaleString():'Time unavailable'
        return `<article class="photo-tile">
          <button class="photo-preview" data-view="${path}" aria-label="Open ${video?'video':'photo'} from ${esc(playerNames.get(entry.player))}">
            ${video?'<span>▶ Play video</span>':'<img hidden alt=""><span>Loading preview…</span>'}
          </button>
          <h3>${esc(playerNames.get(entry.player))}</h3>
          <p>${esc(missionTitles.get(entry.mission))}</p><small>${esc(time)}</small>
          ${entry.comment?`<p class="submission-comment">${esc(entry.comment)}</p>`:''}
          ${entry.invalidated?`<p class="error">Invalidated</p>${invalidationNote(entry)}`:
            ended?'':`<button class="ghost" data-invalidate="${path}" data-attempt="${entry.attempt_id}">Invalidate submission</button>`}
        </article>`
      }).join('')||'<p>No submissions yet.</p>'}</div>`
    const session=current
    for (const img of panel.querySelectorAll('.photo-preview img')) loadPhotoPreview(img.parentElement,session)
  }else{
    panel.innerHTML=`<div class="row"><h3>Missions</h3>${host&&!ended?'<button id="add">+ Add mission</button>':''}</div>`+
      missions.map((m,i)=>`<div class="item row"><strong>${i+1}</strong><div class="grow">${esc(m.title)}<br><span class="score">${m.points} pts</span>${!host&&me.invalidated.includes(m.id)?`<p class="error">Invalidated by admin</p>${invalidationNote(ownSubmissions.get(m.id))}`:''}</div>
      ${host?`<small>${players.filter(p=>p.completed.includes(m.id)).length} completed</small>`:me.completed.includes(m.id)?
        `<button class="ghost" data-view="${me.id}/${m.id}">✓ View submission</button>`:
        ended?'':`<button class="primary" data-upload="${m.id}">${icon('camera')} ${me.invalidated.includes(m.id)?'Redo task':'Add photo or video'}</button>`}</div>`).join('')
    if(host&&!ended) $('#add').onclick=()=>openForm('Add mission',field(false),'Add mission',data=>api('/'+code+'/missions',{title:data.get('mission'),points:+data.get('points')},current))
  }
  panel.onclick=e=>{
    const b=e.target.closest('button')
    if(b?.dataset.player){selectedPlayer=+b.dataset.player;tab='Submissions';board(hunt)}
    if(b?.hasAttribute('data-all')){selectedPlayer=null;board(hunt)}
    if(b?.dataset.invalidate) openForm('Invalidate submission',
      `<p>This removes points for the task and lets the player submit again.</p>
      <label>Reason for the player (optional)<textarea name="reason" maxlength="500" rows="3"></textarea></label>`,'Invalidate',data=>
        api('/'+code+'/photos/'+b.dataset.invalidate+'/invalidate',{attempt:b.dataset.attempt,invalidationComment:data.get('reason')},current))
    if(b?.dataset.view){
      const entry=submissions.find(item=>item.player+'/'+item.mission===b.dataset.view)
      showPhoto(b.dataset.view,entry?.media_type)
    }
    if(b?.dataset.upload) upload(missions.find(m=>m.id===+b.dataset.upload))
  }
}
function invalidationNote(entry){
  return entry?.invalidation_comment?`<p class="submission-comment">Admin note: ${esc(entry.invalidation_comment)}</p>`:''
}
function openForm(title,body,submit,save){
  modal.innerHTML=`<form class="stack"><h3>${esc(title)}</h3>${body}${errorBox}
    <div class="row"><button class="ghost" type="button">Cancel</button><button type="submit" class="primary">${submit}</button></div></form>`
  modal.querySelector('.ghost').onclick=()=>modal.close()
  formAction(modal.querySelector('form'),async data=>{
    await save(data)
    modal.close()
    if(current) await refresh(true)
  })
  modal.showModal()
}
function upload(mission){
  let media
  openForm(mission.title,`<p>Choose an image or a short MP4 or WebM video up to 12 MB.</p>
    <input type="file" aria-label="Photo or video" accept="image/*,video/mp4,video/webm" required><img hidden alt="Photo preview">
    <label>Comment (optional)<textarea name="comment" maxlength="500" rows="3"></textarea></label>`,'Submit',async data=>{
      if(!media) throw Error('Choose a supported photo or video first.')
      await api('/'+current.code+'/photos/'+mission.id,media,current,data.get('comment'))
      notify('Mission complete! +'+mission.points+' points')
    })
  const input=modal.querySelector('input'), preview=modal.querySelector('img'), error=modal.querySelector('.error')
  input.onchange=async()=>{
    media=null
    if(preview.src.startsWith('blob:')) URL.revokeObjectURL(preview.src)
    error.hidden=preview.hidden=true
    const file=input.files[0]
    if(!file) return
    input.disabled=true
    try{
      if(['video/mp4','video/webm'].includes(file.type)){
        if(file.size>12*1024*1024) throw Error('Choose a video under 12 MB.')
        media=file
        return
      }
      const bitmap=await createImageBitmap(file)
      const canvas=document.createElement('canvas')
      const scale=Math.min(1,1600/Math.max(bitmap.width,bitmap.height))
      canvas.width=Math.max(1,Math.round(bitmap.width*scale))
      canvas.height=Math.max(1,Math.round(bitmap.height*scale))
      canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height)
      bitmap.close()
      media=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.82))
      if(!media) throw Error()
      preview.src=URL.createObjectURL(media)
      preview.hidden=false
    }catch(err){
      error.textContent=err.message || 'Choose a JPEG, PNG, MP4, or WebM file.'
      error.hidden=false
      input.value=''
    }finally{input.disabled=false}
  }
}
modal.onclose=()=>{
  modal.classList.remove('photo-viewer')
  const media=modal.querySelector('img,video')
  const url=media?.src
  if(media instanceof HTMLVideoElement){
    media.pause()
    media.removeAttribute('src')
    media.load()
  }
  if(url?.startsWith('blob:')) URL.revokeObjectURL(url)
}
async function loadPhotoPreview(button,session){
  const img=button.querySelector('img'), caption=button.querySelector('span')
  try{
    const blob=await api('/'+session.code+'/photos/'+button.dataset.view,null,session)
    if(!button.isConnected || session!==current) return
    const url=URL.createObjectURL(blob)
    img.src=url
    try{
      await img.decode()
      img.hidden=false
      caption.hidden=true
    }finally{URL.revokeObjectURL(url)}
  }catch{
    caption.textContent='Preview unavailable. Open photo'
  }
}
async function showPhoto(path,type){
  const session=current
  try{
    const video=type?.startsWith('video/')
    const route='/'+session.code+'/photos/'+path
    const stream=video && !local
    const blob=stream?null:await api(route,null,session)
    if(session!==current || modal.open) return
    const source=stream?'/api/hunts'+route+'?role='+encodeURIComponent(session.role):URL.createObjectURL(blob)
    modal.classList.add('photo-viewer')
    const media=video?'<video controls playsinline preload="metadata"></video>':'<img alt="Submitted photo">'
    const fallback=video?'<p class="error" role="alert" hidden>This browser couldn’t play the video. Download it to watch on your device.</p><a class="btn" download>Download video</a>':''
    modal.innerHTML=`<div class="stack">${media}${fallback}<button>Close</button></div>`
    const viewer=modal.querySelector('img,video')
    if(video){
      viewer.addEventListener('error',()=>{modal.querySelector('[role="alert"]').hidden=false})
      const download=modal.querySelector('a')
      download.href=source
      download.download=type==='video/webm'?'submission.webm':'submission.mp4'
    }
    viewer.src=source
    modal.querySelector('button').onclick=()=>modal.close()
    modal.showModal()
  }catch(err){notify(err.message)}
}
async function refresh(force=false){
  const request=++revision
  try{
    const next=await api('/'+current.code,null,current)
    if(request!==revision) return
    if(force || JSON.stringify(next)!==JSON.stringify(view)) board(next)
    view=next
  }catch(err){
    if(request===revision) notify(err.message)
  }
}
function route(){
  clearInterval(timer)
  revision++
  modal.close()
  current=view=null
  window.scrollTo(0,0)
  const [page,role]=location.hash.slice(1).split('/')
  if(page==='saved') return home()
  if(page==='create' && !canHost()) return home()
  if(page==='join'||page==='create') return setup(page==='create',role)
  current=saved().find(x=>x.code===page && x.role===role)
  if(!current) return home()
  main.innerHTML=back+'<p>Loading hunt…</p>'
  selectedPlayer=null
  tab=role==='host'?'Leaderboard':'Missions'
  refresh()
  timer=setInterval(()=>{if(!document.hidden && !modal.open) refresh()},5000)
}

function welcome(){
  main.innerHTML=`<section class="welcome">
    <div class="intro"><div class="tag">${icon('camera')} Photo scavenger hunts</div>
      <h1>Find it. <br>Snap it.</h1>
      <p>Collect clues, share photos and earn points.</p></div>
    <div class="card stack">
      <div class="icon green">${icon('flag',28)}</div>
      <h2>Welcome to Scout</h2>
      <p>Sign in to your Player or Admin account.</p>
      ${location.hash==='#login-error'?'<p role="alert" class="error">Sign-in didn’t finish. Please try again and verify your email.</p>':''}
      <a class="btn primary" href="/auth/login">Log in ${icon('arrow')}</a>
      <a class="btn ghost" href="#signup">Create account</a>
    </div></section>`
}
const signupDraftKey='scout.signupProfile'
let signupDraft
function signupPage(){
  main.innerHTML=`<section class="welcome signup">
    <div class="intro"><div class="tag">${icon('flag')} New to Scout</div>
      <h1>Create your Scout account</h1>
      <p>Start with your profile. Next, you’ll set a password and verify your email.</p>
      <a class="btn" href="/auth/login">Already have an account? Log in</a>
    </div>
    <form class="card stack" aria-label="Create your Scout profile">
      <h2>Tell us about yourself</h2>
      ${profileFields(signupDraft)}
      ${errorBox}
      <button type="submit" class="primary">Continue to email and password ${icon('arrow')}</button>
    </form></section>`
  formAction(main.querySelector('form'), data=>{
    signupDraft=Object.fromEntries(data)
    try { sessionStorage.setItem(signupDraftKey,JSON.stringify(signupDraft)) } catch {}
    location.assign('/auth/signup?profile=1')
  })
}
function profileFields(profile){
  return `<label>First name<input name="firstName" autocomplete="given-name" maxlength="80" value="${esc(profile?.firstName||'')}" required></label>
    <label>Last name<input name="lastName" autocomplete="family-name" maxlength="80" value="${esc(profile?.lastName||'')}" required></label>
    <label>Account type<select name="accountType" required><option value="">Choose an account type</option><option value="player"${profile?.accountType==='player'?' selected':''}>Player / Student</option><option value="admin"${profile?.accountType==='admin'?' selected':''}>Admin / Teacher</option></select></label>
    <small>Players join hunts. Admins can also create and host hunts.</small>`
}
async function saveProfile(profile){
  const response=await fetch('/api/profile',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(profile)
  })
  if(!response.ok) throw Error((await response.json()).message)
}
function profileSetup(profile,message){
  main.innerHTML=`<div class="narrow"><h1>Finish setting up your account</h1>
    <form class="card stack">
      ${profileFields(profile)}
      ${errorBox}
      <button type="submit" class="primary">Continue</button>
    </form></div>`
  const form=main.querySelector('form')
  if(message){
    const error=form.querySelector('.error')
    error.hidden=false
    error.textContent=message
  }
  formAction(form,async data=>{
    await saveProfile(Object.fromEntries(data))
    try { sessionStorage.removeItem(signupDraftKey) } catch {}
    location.reload()
  })
}
async function start(){
  const nav=$('#saved')
  nav.hidden=true
  try { signupDraft=JSON.parse(sessionStorage.getItem(signupDraftKey)) } catch {}
  try {
    const response=await fetch('/api/session',{cache:'no-store'})
    if(response.status===401){
      const showEntry=()=>location.hash==='#signup'?signupPage():welcome()
      window.onhashchange=showEntry
      showEntry()
      return
    }
    if(!response.ok) throw Error()
    const data=await response.json()
    local=!!data.local
    accountHunts=data.hunts||[]
    if(!local) nav.insertAdjacentHTML('afterend','<form method="post" action="/auth/logout"><button class="ghost">Log out</button></form>')
    const completedSignup=location.hash==='#signup-complete'
    if(completedSignup) history.replaceState(null,'','/')
    if(!local && !data.profileComplete){
      const profile={firstName:data.profile?.first_name,lastName:data.profile?.last_name}
      if(!completedSignup || !signupDraft) return profileSetup(profile)
      try {
        await saveProfile(signupDraft)
      } catch(err) {
        return profileSetup(signupDraft,err.message)
      }
      try { sessionStorage.removeItem(signupDraftKey) } catch {}
      data.profile={account_type:signupDraft.accountType,first_name:signupDraft.firstName.trim()}
    } else if(completedSignup) {
      try { sessionStorage.removeItem(signupDraftKey) } catch {}
    }
    firstName=data.profile?.first_name
    isAdmin=data.profile?.account_type==='admin'
    nav.hidden=false
    window.onhashchange=route
    route()
  }catch{
    main.innerHTML='<div class="card stack"><h2>Unable to reach Scout</h2><a class="btn" href="/">Try again</a></div>'
  }
}
window.addEventListener('pageshow',e=>{if(e.persisted) location.reload()})
start()
