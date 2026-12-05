// HTML pages. Plain template strings keep this easy to read and change.
const { AREAS, CATEGORIES, URGENT_CATEGORIES, MAX_SEARCH_DAYS } = require('./constants');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const options = (items, selected) => items
  .map(([value, label]) => `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(label)}</option>`)
  .join('');
const areaOptions = (sel) => options(AREAS.map((a) => [a, a]), sel);
const categoryOptions = (sel) => options(Object.entries(CATEGORIES), sel);

const fmtTime = (iso) => {
  if (!iso) return '';
  const d = new Date(iso.length === 16 ? iso + ':00+08:00' : iso);
  if (isNaN(d)) return esc(iso);
  return d.toLocaleString('en-MY', { timeZone: 'Asia/Kuala_Lumpur', dateStyle: 'medium', timeStyle: 'short' });
};

function layout({ title, user, body, flash }) {
  const nav = user
    ? `<a href="/new">Report a sighting</a><a href="/inbox">Messages</a><a href="/mine">My sightings</a>
       ${user.role === 'admin' ? '<a href="/admin">Review</a>' : ''}
       <form method="post" action="/logout" class="inline"><button class="link">Log out</button></form>`
    : '<a href="/login">Log in</a>';
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · KL Sightings</title>
<link rel="stylesheet" href="/style.css">
<link rel="icon" href="data:,">
</head><body>
<div class="emergency" role="alert">
  <strong>Emergency? Someone in danger right now?</strong>
  <a class="call" href="tel:999">Call 999</a>
  <span class="small">Don't post first. Call first.</span>
</div>
${process.env.SMS_PROVIDER ? '' : `<div class="testmode">Test version: logins are not checked by SMS yet, so anyone can sign in as any number.
  Please don't upload anything private or real evidence yet.</div>`}
<header><a class="brand" href="/">KL Sightings</a><nav>${nav}</nav></header>
<main>
${flash ? `<p class="flash">${esc(flash)}</p>` : ''}
${body}
</main>
<footer>
  Posts are <strong>sightings</strong>, not accusations. Faces are blurred. Never post to shame or identify a person.
  Report anything wrong with the Report button.
</footer>
</body></html>`;
}

function home({ user, today, weekAgo }) {
  return layout({ title: 'Find evidence', user, body: `
<section class="hero">
  <h1>Lost something? Find out if someone saw it.</h1>
  <p>Witnesses in KL upload photos and videos of things like stolen cars and laptops.
     There is no public feed: you only see sightings that match a specific search.</p>
</section>
<div class="grid2">
  <form class="card" method="get" action="/search">
    <h2>Search by car plate</h2>
    <input type="hidden" name="mode" value="plate">
    <label>Plate number<input name="plate" required placeholder="e.g. WXY 1234" autocomplete="off"></label>
    <p class="small">Exact match only. Spaces and dashes don't matter.</p>
    <button>Search</button>
  </form>
  <form class="card" method="get" action="/search">
    <h2>Search by area, date and item</h2>
    <input type="hidden" name="mode" value="area">
    <label>Area<select name="area" required>${areaOptions()}</select></label>
    <label>Item<select name="category" required>${categoryOptions()}</select></label>
    <div class="row">
      <label>From<input type="date" name="from" required value="${today ? weekAgo : ''}"></label>
      <label>To<input type="date" name="to" required value="${today || ''}"></label>
    </div>
    <p class="small">Up to ${MAX_SEARCH_DAYS} days at a time.</p>
    <button>Search</button>
  </form>
</div>
${user ? '' : '<p class="center"><a href="/login">Log in with your phone</a> to search, post or message.</p>'}
` });
}

function login({ user, phone, step, devCode, error, askStaffPassword }) {
  const body = step === 'code'
    ? `<form class="card narrow" method="post" action="/login/verify">
        <h1>Enter your code</h1>
        <p>We sent a 6-digit code to <strong>${esc(phone)}</strong>.</p>
        ${devCode ? `<p class="dev">Test mode, no SMS is sent. Your code is <strong>${esc(devCode)}</strong></p>` : ''}
        <input type="hidden" name="phone" value="${esc(phone)}">
        <label>Code<input name="code" inputmode="numeric" pattern="[0-9]{6}" required autofocus></label>
        ${askStaffPassword ? `<details class="small"><summary>Moderator or police?</summary>
          <label>Staff password (everyone else: leave empty)<input name="staff_password" type="password" autocomplete="current-password"></label>
        </details>` : ''}
        ${error ? `<p class="error">${esc(error)}</p>` : ''}
        <button>Verify</button>
      </form>`
    : `<form class="card narrow" method="post" action="/login">
        <h1>Log in or sign up</h1>
        <p>We use your phone number to stop spam. It is <strong>never shown</strong> to anyone.</p>
        <label>Malaysian mobile number<input name="phone" type="tel" required placeholder="012-345 6789" value="${esc(phone || '')}"></label>
        ${error ? `<p class="error">${esc(error)}</p>` : ''}
        <button>Send code</button>
      </form>`;
  return layout({ title: 'Log in', user, body });
}

function newPost({ user, remaining, error }) {
  return layout({ title: 'Report a sighting', user, body: `
<h1>Report a sighting</h1>
<p class="warn"><strong>If someone is in danger, call 999 first.</strong> This site is not monitored by police.</p>
<p>Describe what you <em>saw</em>. Don't name or accuse anyone. You can post ${remaining} more time(s) today.</p>
${error ? `<p class="error">${esc(error)}</p>` : ''}
<form id="postForm" class="card" method="post" action="/new" enctype="multipart/form-data">
  <label>Photo or video<input id="file" type="file" name="original" accept="image/*,video/*" required></label>
  <div id="preview" hidden>
    <p id="blurStatus" class="small"></p>
    <canvas id="canvas"></canvas>
    <p class="small">Faces are blurred automatically. Missed one? <strong>Drag a box over it</strong> to blur it too.
      <button type="button" id="undoBox" class="link">Undo last box</button></p>
  </div>
  <input type="hidden" name="faces_blurred" id="facesBlurred" value="0">
  <div class="row">
    <label>What was it?<select name="category" id="category" required>${categoryOptions()}</select></label>
    <label>Car / motorcycle plate (if any)<input name="plate" placeholder="e.g. WXY 1234" autocomplete="off"></label>
  </div>
  <p id="urgent" class="warn" hidden><strong>Violence or kidnapping? Call 999 now</strong> before you post. <a href="tel:999">Call 999</a></p>
  <div class="row">
    <label>Area<select name="area" required>${areaOptions()}</select></label>
    <label>Exact spot (optional)<input name="spot" maxlength="120" placeholder="e.g. basement car park, near lift B"></label>
  </div>
  <label>When did you see it?<input type="datetime-local" name="occurred_at" id="occurredAt" required></label>
  <p class="small" id="exifNote"></p>
  <label>What did you see? (optional)<textarea name="description" maxlength="1000" rows="3"
    placeholder="e.g. Silver car being towed away at 2am by an unmarked truck"></textarea></label>
  <label class="check"><input type="checkbox" required> This is my own photo/video, and it is a sighting, not an accusation.</label>
  <button id="submitBtn">Post sighting</button>
</form>
<script type="module" src="/blur.js"></script>
` });
}

function postCard(p) {
  return `<a class="result" href="/p/${p.public_id}">
    <img src="/media/${p.public_id}/blurred" alt="Blurred ${esc(CATEGORIES[p.category] || p.category)} sighting" loading="lazy">
    <div><strong>${esc(CATEGORIES[p.category] || p.category)}</strong>${p.plate ? ` · <span class="plate">${esc(p.plate)}</span>` : ''}
    <br>${esc(p.area)}${p.spot ? `, ${esc(p.spot)}` : ''}<br><span class="small">${fmtTime(p.occurred_at)}${p.media_type === 'video' ? ' · video' : ''}</span></div>
  </a>`;
}

function searchResults({ user, posts, summary, error }) {
  return layout({ title: 'Search results', user, body: `
<p><a href="/">&larr; New search</a></p>
<h1>Sightings for ${esc(summary)}</h1>
${error ? `<p class="error">${esc(error)}</p>` : ''}
${!error && posts.length === 0 ? '<p>No sightings match yet. Try again later, or widen the dates.</p>' : ''}
<div class="results">${posts.map(postCard).join('')}</div>
` });
}

function postPage({ user, post, isOwner, canSeeOriginal, conversations }) {
  const cat = CATEGORIES[post.category] || post.category;
  const urgent = URGENT_CATEGORIES.has(post.category);
  const exif = [
    post.exif_time ? `Camera time: ${esc(post.exif_time)}` : 'No camera time in file',
    post.exif_lat != null ? `GPS: ${post.exif_lat.toFixed(5)}, ${post.exif_lng.toFixed(5)}` : 'No GPS in file',
  ];
  return layout({ title: `${cat} sighting`, user, body: `
${post.status !== 'visible' ? `<p class="warn">This sighting is <strong>${esc(post.status)}</strong> and does not appear in searches.</p>` : ''}
${urgent ? '<p class="warn"><strong>If this is happening now, call 999.</strong> <a href="tel:999">Call 999</a></p>' : ''}
<h1>${esc(cat)} sighting${post.plate ? ` · <span class="plate">${esc(post.plate)}</span>` : ''}</h1>
<p>${esc(post.area)}${post.spot ? `, ${esc(post.spot)}` : ''} · ${fmtTime(post.occurred_at)}</p>
<figure>
  <img class="media" src="/media/${post.public_id}/blurred" alt="Blurred sighting photo">
  <figcaption class="small">${post.media_type === 'video'
    ? 'Video: only a blurred still is shown here. The full video is kept for the witness and police.'
    : 'Faces blurred automatically.'}</figcaption>
</figure>
${post.description ? `<p class="desc">${esc(post.description)}</p>` : ''}
<p class="small">Posted by an anonymous witness.</p>

${canSeeOriginal ? `<section class="card">
  <h2>Original file (evidence)</h2>
  <p class="small">${isOwner ? 'Only you' : 'Only the witness'} and verified police can see this. The file is kept exactly as uploaded.</p>
  <ul class="small">
    <li>${exif.join('</li><li>')}</li>
    <li>SHA-256 fingerprint: <code>${esc(post.original_sha256)}</code></li>
    <li>Uploaded: ${fmtTime(post.created_at.replace(' ', 'T') + 'Z')}</li>
  </ul>
  <a class="button" href="/media/${post.public_id}/original">Download original</a>
</section>` : ''}

${isOwner ? `<section class="card"><h2>Messages about this sighting</h2>
  ${conversations.length ? `<ul>${conversations.map((c) => `<li><a href="/c/${c.id}">Conversation #${c.id}</a> (${c.n} messages)</li>`).join('')}</ul>` : '<p class="small">No one has messaged you yet.</p>'}
  <form method="post" action="/p/${post.public_id}/delete"><button class="secondary">Delete this sighting</button></form>
</section>` : `<div class="grid2">
  <form class="card" method="post" action="/p/${post.public_id}/message">
    <h2>Message the witness</h2>
    <p class="small">They stay anonymous, and so do you. Be polite, and don't share your address or bank details.</p>
    <textarea name="body" required maxlength="2000" rows="3" placeholder="Hi, I think this is my car. Did you see which way it went?"></textarea>
    <button>Send</button>
  </form>
  <form class="card" method="post" action="/p/${post.public_id}/report">
    <h2>Report this post</h2>
    <p class="small">It will be hidden until a moderator reviews it.</p>
    <select name="reason" required>
      <option value="">Choose a reason</option>
      <option>Shows a face or personal details</option>
      <option>Accuses or shames someone</option>
      <option>Fake or misleading</option>
      <option>Spam</option>
      <option>Other</option>
    </select>
    <button class="secondary">Report</button>
  </form>
</div>`}
` });
}

function inbox({ user, convos }) {
  return layout({ title: 'Messages', user, body: `
<h1>Messages</h1>
${convos.length === 0 ? '<p>No messages yet.</p>' : `<ul class="list">${convos.map((c) => `<li>
  <a href="/c/${c.id}"><strong>${esc(CATEGORIES[c.category] || c.category)}</strong> in ${esc(c.area)}
  ${c.plate ? `<span class="plate">${esc(c.plate)}</span>` : ''}</a>
  <span class="small">· you are the ${c.seeker_id === user.id ? 'searcher' : 'witness'} · last message ${fmtTime(c.last_at.replace(' ', 'T') + 'Z')}</span>
</li>`).join('')}</ul>`}
` });
}

function conversation({ user, convo, messages }) {
  const label = (m) => (m.sender_id === user.id ? 'You' : (m.sender_id === convo.seeker_id ? 'Searcher' : 'Witness'));
  return layout({ title: 'Conversation', user, body: `
<p><a href="/inbox">&larr; All messages</a> · <a href="/p/${convo.post_public_id}">View sighting</a></p>
<h1>Conversation</h1>
<p class="small">Names and phone numbers are hidden on both sides. Never send money to anyone you meet here.</p>
<div class="thread">${messages.map((m) => `<div class="msg ${m.sender_id === user.id ? 'me' : ''}">
  <span class="small">${label(m)} · ${fmtTime(m.created_at.replace(' ', 'T') + 'Z')}</span><p>${esc(m.body)}</p></div>`).join('')}</div>
<form method="post" action="/c/${convo.id}" class="card">
  <textarea name="body" required maxlength="2000" rows="3"></textarea>
  <button>Send</button>
</form>
` });
}

function mine({ user, posts }) {
  return layout({ title: 'My sightings', user, body: `
<h1>My sightings</h1>
${posts.length === 0 ? '<p>You haven\'t posted anything yet. <a href="/new">Report a sighting</a></p>' : `<div class="results">${posts.map(postCard).join('')}</div>`}
` });
}

function admin({ user, reports }) {
  return layout({ title: 'Review reports', user, body: `
<h1>Reported sightings</h1>
${reports.length === 0 ? '<p>Nothing to review.</p>' : reports.map((r) => `<div class="card">
  <p><a href="/p/${r.public_id}">Sighting #${esc(r.public_id)}</a> (${esc(r.status)}) · ${r.n} report(s): ${esc(r.reasons)}</p>
  <form method="post" action="/admin/${r.public_id}" class="inline">
    <button name="decision" value="restore">Restore (it's fine)</button>
    <button name="decision" value="remove" class="secondary">Remove</button>
  </form>
</div>`).join('')}
<h2>Give a police officer access</h2>
<form method="post" action="/admin/police" class="card narrow">
  <p class="small">Only after you have checked their identity. They will be able to download original files.</p>
  <label>Their phone number<input name="phone" type="tel" required></label>
  <button>Make police</button>
</form>
` });
}

function message({ user, title, text }) {
  return layout({ title, user, body: `<h1>${esc(title)}</h1><p>${esc(text)}</p><p><a href="/">Back to home</a></p>` });
}

module.exports = { home, login, newPost, searchResults, postPage, inbox, conversation, mine, admin, message };
