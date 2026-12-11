/**
 * PARC VE Portal (pages/ve-portal.html)
 *
 * One page, four levels (Overlord is above Admin; roles follow the PARC
 * Telegram chats, see ve_portal.gs):
 *   VE         session workspace: stopwatch, score, notes, reader scripts.
 *              Starting the stopwatch and saving a result are reported to
 *              the Team Lead.
 *   Team Lead  + Session Board (every applicant's time, score and result for a
 *              session, with flags and a Verify step) and the PARC Phonebook.
 *   Admin      + VE Manifest (add, edit, deactivate VEs, roles, PINs,
 *              accreditation dates, exceptions) and VE Page-Out.
 *
 * An applicant's FRN and PIN: Team Leads and up see them on the schedule. A
 * VE gets them only for the applicant they Load (exam.ids, today's bookings
 * only, every lookup logged).
 *
 * Data goes through one function, call(action, data). With data-api set on
 * <main> it posts to the Google Apps Script web app (apps-script/Code.gs),
 * which checks the signed-in VE's role on every request. With data-api empty
 * the page runs in demo mode on sample data in this browser.
 *
 * Hiding tabs here is convenience, not security: the server decides what
 * each role may read and change.
 */
(function () {
  'use strict';

  /* Panels can be popped out into their own window, so look there too. */
  var popWins = [];
  function docs() { return [document].concat(popWins.map(function (w) { try { return w.document; } catch (e) { return null; } }).filter(Boolean)); }
  var $ = function (id) {
    var e = document.getElementById(id);
    for (var i = 0; !e && i < popWins.length; i++) { try { e = popWins[i].document.getElementById(id); } catch (x) {} }
    return e;
  };
  function qsa(sel) { return docs().reduce(function (a, d) { return a.concat(Array.prototype.slice.call(d.querySelectorAll(sel))); }, []); }
  function qs(sel) { return qsa(sel)[0] || null; }
  var main = $('main');
  if (!main) return;

  var API = (main.getAttribute('data-api') || '').trim();
  var DEMO = !API;
  var ROLES = ['VE', 'Team Lead', 'Admin', 'Overlord'];
  var EXAMS = {
    KT: { name: 'Technician', out: 35, pass: 26 },
    AG: { name: 'General', out: 35, pass: 26 },
    AE: { name: 'Extra', out: 50, pass: 37 }
  };
  /* PARC session codes. sessionFor() picks one from a booking's start time in
     Central time; the rules are listed there. */
  var SESSIONS = [
    ['GM', 'Morning'], ['MB', 'Midday'], ['TW', 'Evening (Tue/Wed)'], ['SS', 'Weekend (Sat AM, Sun PM)'],
    ['LN', 'Late Night'], ['WN', 'Very Late Night'], ['VC', 'Vampire Session'], ['XS', 'Special']
  ];
  /* Codes retired on 2026-12-11: MJ and MK are now MB, and SP (Special) is now XS.
     Older records and saved settings are read as the new code. */
  var SESSION_ALIAS = { MJ: 'MB', MK: 'MB', SP: 'XS' };
  function slotCode(code) { return SESSION_ALIAS[code] || code || ''; }
  /* SQ: how the applicant found PARC. Alphabetical, Other last; Other's code is
     whatever the VE types, stored as "OTHER:<text>". */
  var SQ = [['ARRL', 'ARRL'], ['HRP', 'Ham Radio Prep'], ['HS', 'Hamstudy.org'], ['ONL', 'Online Search'],
            ['REF', 'Referral'], ['RPT', 'Repeat Applicant']];
  function sqText(v) { v = String(v || ''); return v.indexOf('OTHER:') === 0 ? v.slice(6) : v; }
  function sqValid(v) { v = String(v || ''); return SQ.some(function (x) { return x[0] === v; }) || /^OTHER:\S/.test(v); }
  var SESSION_NAME = {};
  SESSIONS.forEach(function (s) { SESSION_NAME[s[0]] = s[1]; });

  /* Main Room Setup (Pre-Load). A booking's setup is every SET on it, oldest first. */
  var SETUP_CODE = { F: 'Foxtrot', I: 'India', R: 'Romeo', S: 'Sierra', D: 'Delta' };
  var TROUBLE = { T: 'Technical setup issues', TT: 'Technically challenged', TTA: 'Tech challenged with attitude',
    TTTA: 'Severely technically challenged', TATA: 'Know it all' };
  /** Domestic and International, short: USA and INTL. */
  function originShort(d) { return d.origin === 'F' ? 'INTL' : 'USA'; }
  function troubleChip(d) {
    if (!d.trouble) return '';
    return '<span class="vp-su-chip vp-su-chip--trouble" title="' + esc(TROUBLE[d.trouble] + (d.troubleNote ? ': ' + d.troubleNote : '')) + '">⚑ ' + esc(d.trouble) + '</span>';
  }
  function suLatest(b) { var l = b && b.setup; return l && l.length ? l[l.length - 1] : null; }
  function suName(d) { return d ? [d.first, d.middle, d.last, d.suffix].filter(Boolean).join(' ') : ''; }
  function splitName(full) {
    var t = String(full || '').trim().split(/\s+/).filter(Boolean), suffix = '';
    if (t.length > 2 && /^(jr|sr|ii|iii|iv|v|vi)\.?$/i.test(t[t.length - 1])) suffix = t.pop();
    else if (t.length > 1 && /,$/.test(t[t.length - 2]) && /^(jr|sr|ii|iii|iv|v|vi)\.?$/i.test(t[t.length - 1])) { suffix = t.pop(); t[t.length - 1] = t[t.length - 1].replace(/,$/, ''); }
    return { first: t[0] || '', middle: t.length > 2 ? t.slice(1, -1).join(' ') : '', last: t.length > 1 ? t[t.length - 1] : '', suffix: suffix };
  }
  /** Small chips for what was set: room and Mode, status code, USA or INTL, trouble, VEC, HandiHam, applicant status, a note. */
  /*
   * done: the exam is finished, so where they are, the Setup Status and the applicant
   * status ("Testing") no longer apply and are left off (owner, 2026-12-11).
   */
  function suChips(su, done, sess) {
    if (!su) return '';
    var d = Object.assign({}, su.data || {}), c = [];
    if (sess) c.push(sessChip(sess));
    if (done) { delete d.aroom; delete d.aphase; delete d.code; delete d.astatus; }
    if (d.aroom || d.aphase) c.push('<span class="vp-su-chip vp-su-chip--room" title="Where the applicant is">' + esc([d.aroom, d.aphase].filter(Boolean).join(' · ')) + '</span>');
    if (d.code) c.push('<span class="vp-su-chip vp-su-chip--code" title="Setup Status: ' + esc(SETUP_CODE[d.code] || '') + '">' + esc(d.code) + '</span>');
    c.push('<span class="vp-su-chip" title="' + (d.origin === 'F' ? 'International' : 'Domestic') + '">' + originShort(d) + '</span>');
    if (d.trouble) c.push(troubleChip(d));
    if (d.vec && d.vec !== 'ARRL') c.push('<span class="vp-su-chip">' + esc(d.vec === 'Other' ? (d.vecOther || 'Other VEC') : d.vec) + '</span>');
    if (d.handiham) c.push('<span class="vp-su-chip vp-su-chip--handi">HandiHam' + (d.handi ? ' · ' + esc(d.handi) : '') + '</span>');
    if (d.audio2) c.push('<span class="vp-su-chip vp-su-chip--handi" title="2nd device for audio">2nd Dev Audio</span>');
    if (d.astatus && d.astatus !== 'Scheduled') c.push('<span class="vp-su-chip vp-su-chip--st">' + esc(d.astatus) + '</span>');
    if (d.notes) c.push('<span class="vp-su-chip vp-su-chip--note" title="' + esc(d.notes) + '">⚠ Note</span>');
    return c.join(' ');
  }
  function sessionLabel(code) { return SESSION_NAME[code] ? code + ' · ' + SESSION_NAME[code] : (code || ''); }
  /** The applicant's session, from their booked time: shown wherever the applicant is (owner, 2026-12-11). */
  function sessChip(code) {
    code = slotCode(code); if (!code) return '';
    return '<span class="vp-sess" title="Session: ' + esc(sessionLabel(code)) + '">' + esc(code) + '</span>';
  }
  /* RM0 is the main room (or the only room); RM1 and up are breakout rooms. */
  var ROOMS = ['RM0', 'RM1', 'RM2', 'RM3', 'RM4', 'RM5', 'RM6', 'RM7', 'RM8', 'RM9', 'RM10'];
  /* Where the bot posts a result: by the Session in My Session (bot/portal_queue.py RESULT_CHATS). */
  var RESULT_CIRCLE = { GM: 'PARC VE Gailey Morning', VC: 'PARC VE Early Morning', LN: 'PARC VE Late Night Team', WN: 'PARC VE Late Night Team' };
  function resultCircle(slot) { return RESULT_CIRCLE[slot] || 'PARC EXAM Communications'; }
  var ROOM_OPTS = ROOMS.map(function (r, i) { return [r, i ? r + ' · Breakout ' + i : 'RM0 · Main']; });
  /* VE functions, for a session and for an individual exam. */
  var FUNCS = [
    ['RECD', 'Record'], ['READ', 'Guide / Reader'], ['TIME', 'Time keeper'], ['AUTH', 'Authorizer'],
    ['VELP', 'VE Examiner, will sign if needed'], ['LINK', 'Posts post-exam info link'], ['DRAW', 'Draws boxes / pointer'],
    ['ASET', 'Sets up applicant'], ['ZOOM', 'Zoom controller'], ['ADMN', 'Admin / support']
  ];
  // MULTI is not a function itself: it opens tick boxes, and the ticked ones are kept joined, e.g. "READ+VELP".
  var FUNC_OPTS = FUNCS.map(function (f) { return [f[0], f[0] + ' · ' + f[1]]; }).concat([['MULTI', 'MULTI · More than one']]);
  var FUNC_NAME = {};
  FUNCS.forEach(function (f) { FUNC_NAME[f[0]] = f[1]; });
  function funcList(v) {
    var seen = {};
    return String(v || '').split(/[+,\s]+/).filter(function (x) { if (!FUNC_NAME[x] || seen[x]) return false; seen[x] = 1; return true; });
  }
  function funcTitle(v) { return funcList(v).map(function (x) { return x + ' ' + FUNC_NAME[x]; }).join(', '); }
  /* Older rows may carry a separate "sign" flag from before VELP; show it as VELP. */
  function funcWithSign(v, sign) { var l = funcList(v); if (sign && l.indexOf('VELP') < 0) l.push('VELP'); return l.join('+'); }
  function funcTag(v, sign) {
    var l = funcList(funcWithSign(v, sign));
    return l.length ? '<span class="vp-code-tag" title="' + esc(funcTitle(l.join('+'))) + '">' + esc(l.join('+')) + '</span>' : '<span class="vp-code-tag">—</span>';
  }
  function isYouth(a) { a = parseInt(a, 10); return a > 0 && a <= 17; }
  var OVERTIME_MIN = 60;          // in-progress rows are flagged after this
  var CENTRAL = 'America/Chicago';

  function rank(role) { return ROLES.indexOf(role); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function uid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }
  function centralDate(d) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: CENTRAL, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d || new Date());
  }
  function centralHour(d) {
    return +new Intl.DateTimeFormat('en-US', { timeZone: CENTRAL, hour: 'numeric', hourCycle: 'h23' }).format(d || new Date());
  }
  /** Weekday (0 Sun to 6 Sat) and minutes past midnight, in Central time. */
  function centralParts(d) {
    var p = {};
    new Intl.DateTimeFormat('en-US', { timeZone: CENTRAL, weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
      .formatToParts(d).forEach(function (x) { p[x.type] = x.value; });
    return { dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), mins: (+p.hour % 24) * 60 + +p.minute };
  }
  /**
   * The PARC session code for an exam starting at d (Central time), from the
   * owner's session schedule of 2026-12-11. Each window includes its start and
   * stops just before its end. Keep in step with sessionFor_() in the Apps Script
   * and session_rules.py in the bot.
   *   12:00-2:59 AM  VC  Vampire Session, every day
   *    6:00-8:59 AM  SS  Saturday
   *    7:00-8:59 AM  GM  Morning, every day but Saturday
   *   12:00-1:59 PM  MB  Midday, every day (formerly MK and MJ)
   *    5:00-6:59 PM  TW  Tuesday and Wednesday  |  SS Sunday
   *    7:00-8:59 PM  LN  Late Night, every day
   *   11:00-11:59 PM WN  Very Late Night, every day
   *   any other time XS  Special (formerly SP)
   */
  function sessionFor(d) {
    var c = centralParts(d), m = c.mins;
    if (m < 180) return 'VC';
    if (c.dow === 6 && m >= 360 && m < 540) return 'SS';
    if (m >= 420 && m < 540) return 'GM';
    if (m >= 720 && m < 840) return 'MB';
    if (m >= 1020 && m < 1140) {
      if (c.dow === 2 || c.dow === 3) return 'TW';
      if (c.dow === 0) return 'SS';
      return 'XS';
    }
    if (m >= 1140 && m < 1260) return 'LN';
    if (m >= 1380) return 'WN';
    return 'XS';
  }
  function defaultSlot() { return sessionFor(new Date()); }
  /** A Date for a wall-clock time in Central on a YYYY-MM-DD day. */
  function centralWall(ymd, hh, mm) {
    var p = ymd.split('-').map(Number), guess = Date.UTC(p[0], p[1] - 1, p[2], hh, mm);
    for (var i = 0; i < 2; i++) {
      var c = centralParts(new Date(guess));
      var want = hh * 60 + mm, have = c.mins, diff = want - have;
      if (diff > 720) diff -= 1440; if (diff < -720) diff += 1440;
      guess += diff * 60000;
    }
    return new Date(guess);
  }
  /** "2026-12-02T20:30:00-06:00": the Central wall time with its offset, as Calendly links use. */
  function isoCentral(d) {
    var p = {};
    new Intl.DateTimeFormat('en-US', { timeZone: CENTRAL, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset' })
      .formatToParts(d).forEach(function (x) { p[x.type] = x.value; });
    var off = (p.timeZoneName || 'GMT-06:00').replace('GMT', '') || '+00:00';
    return p.year + '-' + p.month + '-' + p.day + 'T' + p.hour + ':' + p.minute + ':' + p.second + off;
  }
  function centralClock(iso) {
    return new Date(iso).toLocaleTimeString('en-US', { timeZone: CENTRAL, hour: 'numeric', minute: '2-digit' });
  }
  function normName(s) { return String(s || '').toLowerCase().replace(/[^a-z]/g, ''); }
  function examBadges(exams) {
    return (exams || []).map(function (x) {
      return '<span class="vp-exam" title="' + esc((EXAMS[x] || {}).name || x) + '">' + esc(x) + '</span>';
    }).join(' ');
  }
  function fmtDur(sec) {
    sec = Math.max(0, Math.round(sec || 0));
    var h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
    var mm = String(m).padStart(2, '0'), ss = String(s).padStart(2, '0');
    return h ? h + ':' + mm + ':' + ss : mm + ':' + ss;
  }
  function utcStamp(d) { return (d || new Date()).toISOString().slice(0, 16).replace('T', ' ') + 'Z'; }
  function utcTime(iso) { return iso ? new Date(iso).toISOString().slice(11, 16) : '—'; }
  function localWhen(iso) {
    return iso ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—';
  }
  function daysUntil(dateStr) {
    if (!dateStr) return null;
    var t = new Date(dateStr + 'T12:00:00Z').getTime();
    return Math.round((t - Date.now()) / 86400000);
  }
  function fillSelect(sel, values, first) {
    sel.innerHTML = (first ? '<option value="">' + esc(first) + '</option>' : '') +
      values.map(function (v) {
        return Array.isArray(v) ? '<option value="' + esc(v[0]) + '">' + esc(v[1]) + '</option>' : '<option>' + esc(v) + '</option>';
      }).join('');
  }
  function download(name, text, type) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type || 'text/plain' }));
    a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function csv(rows) {
    return rows.map(function (r) {
      return r.map(function (v) {
        v = v == null ? '' : String(v);
        return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
      }).join(',');
    }).join('\r\n');
  }
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    return new Promise(function (ok, fail) {
      var t = document.createElement('textarea'); t.value = text; t.className = 've-allow-copy';
      t.style.position = 'fixed'; t.style.opacity = '0'; document.body.appendChild(t); t.select();
      try { document.execCommand('copy') ? ok() : fail(); } catch (e) { fail(e); }
      t.remove();
    });
  }
  function say(el, msg, kind) {
    if (!el) return;
    el.textContent = msg || '';
    el.classList.remove('is-error', 'is-ok');
    if (kind) el.classList.add('is-' + kind);
  }

  /* ------------------------------------------------------------------ store */
  var store = {
    get: function (area, k, d) { try { var v = area.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (area, k, v) { try { area.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
    del: function (area, k) { try { area.removeItem(k); } catch (e) {} }
  };
  var LS = window.localStorage, SS = window.sessionStorage;
  var settings = store.get(LS, 'vp-settings', { telegram: '', zoom: '', size: 'normal', remember: true });
  /**
   * Save only these settings over what is stored now. Each tab holds its own copy, and
   * writing the whole copy let an older tab put back a zone chosen in another (W3VF, 2026-12-09).
   */
  function saveSettings(keys) {
    var cur = store.get(LS, 'vp-settings', null);
    if (!cur) { store.set(LS, 'vp-settings', settings); return; }   // nothing stored yet: all of them, defaults included
    keys.forEach(function (k) { cur[k] = settings[k]; });
    store.set(LS, 'vp-settings', cur);
  }
  function wsArea() { return settings.remember ? LS : SS; }

  /* ===================================================== Activity Log (shared) */
  // Every change is recorded with the VE who made it. The server does this for
  // the live portal; the demo keeps the same log in this browser.
  var READ_ONLY = { 'me': 1, 'profile.get': 1, 'history.list': 1, 'schedule.list': 1, 'results.list': 1, 'phonebook.list': 1, 'manifest.list': 1, 'pageout.list': 1,
    'session.roster': 1, 'exam.crew': 1, 'obs.list': 1, 'calendar.status': 1, 'replacement.list': 1, 'retest.list': 1, 'activity.list': 1, 'exam.timer': 1 };
  function auditText(a, r) {
    var rec = r.rec || {}, v = r.ve || {}, p = r.pageout || {}, sq = function (x) { return String(x || '').replace(/^OTHER:/, ''); };
    switch (a) {
      case 'results.upsert':  return [rec.status === 'Reported' ? 'Saved exam result' : 'Exam in progress',
        [rec.applicant, rec.exam, rec.score != null ? rec.score + '/' + rec.out : '', rec.elapsed ? Math.round(rec.elapsed / 60) + ' min' : '',
         rec.sq ? 'SQ ' + sq(rec.sq) : '', rec.slot, rec.room].filter(Boolean).join(' · ')];
      case 'results.verify':  return [r.undo ? 'Undid verification' : 'Verified result', 'result ' + r.id];
      case 'rooms.ready':     return [r.ready ? 'Room READY' : 'Room READY off', [r.slot, r.room].filter(Boolean).join(' · ')];
      case 'setup.set':       return ['Applicant setup (SET)', (r.applicant || '') + (r._changed ? ' · ' + r._changed : '')];
      case 'sq.set':          return ['Set SQ', sq(r.sq)];
      case 'session.checkin': return ['Checked in', [r.date, r.slot, r.room, r.func].filter(Boolean).join(' · ')];
      case 'session.addve':   return ['Added VE (/addve)', r.call + ' · ' + r.date + ' ' + r.slot];
      case 'session.removeve': return ['Removed VE from session', r.call + ' · ' + r.date + ' ' + r.slot];
      case 'exam.assign':     return [r.loaded ? 'Joined exam crew' : 'Exam function', [r.call || 'self', r.applicant, r.func, r.room].filter(Boolean).join(' · ')];
      case 'results.reset':   return ['Reset exam (as if never run)', r._prior || r.applicant || ''];
      case 'exam.left':       return [r.dir === 'out' ? 'Marked VE left' : 'Marked VE returned', r.call];
      case 'obs.add':         return ['Added exam note', (r.applicant || '') + ': ' + String(r.text || '').slice(0, 200)];
      case 'alert.needves':   return ['Sent /needves', [r.date, r.slot].filter(Boolean).join(' ')];
      case 'calendar.suspend': return ['Pushed next available', r.choice === 'day' ? 'DAY' : r.choice + ' h'];
      case 'calendar.resume': return ['Cleared next available push', ''];
      case 'manifest.save':   return [r.originalCall ? 'Edited VE' : 'Added VE to manifest', [v.call, v.name, v.role, v.status, v.exception ? 'Exception' : '', r.pin ? 'PIN changed' : ''].filter(Boolean).join(' · ')];
      case 'manifest.sendpin': return ['Emailed new PIN', String(r.call || '').toUpperCase()];
      case 'profile.save':    return ['Edited own profile', ['tz', 'tzLocal', 'telegram'].filter(function (k) { return r[k] != null; }).concat(r.notify ? ['notifications'] : []).join(', ')];
      case 'exam.ids':        return ['Opened FRN and PIN', (r.applicant || '') + ' · booking ' + r.bookingId];
      case 'pageout.send':    return ['Sent page-out', [p.date, p.time, 'need ' + p.need, (p.recipients || []).length + ' VEs', (p.channels || []).join('/')].join(' · ')];
      case 'replacement.create': return ['Created REPLACEMENT exam', r.forName];
      case 'replacement.cancel': return ['Canceled REPLACEMENT exam', r.id];
      case 'retest.send':     return [r.noEmail ? 'Copied Retest Fee message' : 'Sent Retest Fee', r.applicant + ' · ' + r.email];
      case 'retest.resend':   return ['Sent Retest Fee again', r.id];
      case 'retest.check':    return ['Checked Stripe payments', ''];
      case 'applicant.full':  return ['Viewed everything on file', r.name || r.bookingId];
      case 'log':             return [r.what || r.event, r.details || ''];
      case 'signin':          return ['Signed in', ''];
    }
    return [a, ''];
  }
  /** Something that happens only on this screen (stopwatch, copying, loading). */
  function logEvent(event, what, details) {
    if (!me) return;
    call('log', { event: event, what: what, details: details || '' }).catch(function () {});
  }

  /* ------------------------------------------------------------- data layer */
  var token = store.get(SS, 'vp-token', null) || store.get(LS, 'vp-token', null);
  // Overlord "View as": the lower role every request runs with ('' for their own). This tab only.
  var viewAs = store.get(SS, 'vp-viewas', '') || '';
  var me = null;

  function call(action, data) {
    if (DEMO) return Promise.resolve().then(function () {
      var out = demo(action, data || {});
      if (me && !READ_ONLY[action] && action !== 'me' && action !== 'signin') {
        var t = auditText(action, data || {}), db = demoDb();
        (db.audit = db.audit || []).push({ at: new Date().toISOString(), call: me.call, name: me.name, role: me.role,
          action: action === 'log' ? 'screen.' + (data.event || '') : action, what: t[0], details: t[1] });
        demoSave(db);
      }
      return out;
    });
    var body = Object.assign({ action: action, token: token }, viewAs ? { viewAs: viewAs } : {}, data || {});
    var sent = Date.now();
    return fetch(API, {
      method: 'POST',
      // text/plain keeps this a "simple" request, so Apps Script needs no CORS preflight.
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      redirect: 'follow'
    }).then(function (r) { return r.json(); }).then(function (res) {
      if (res && res.serverNow) noteServerTime(res.serverNow, sent, Date.now());
      if (!res || res.ok === false) {
        var err = new Error((res && res.error) || 'The server did not answer.');
        err.code = res && res.code;
        if (err.code === 'auth') signOut('Your sign-in has expired. Please sign in again.');
        throw err;
      }
      return res;
    });
  }

  /* ---------------------------------------------- demo backend (no server) */
  var DEMO_USERS = { 'VE': 'KD0XAD', 'Team Lead': 'KD0XAB', 'Admin': 'KD0XAK', 'Overlord': 'KD0XAA' };

  function demoSeed() {
    var today = centralDate(), y = centralDate(new Date(Date.now() - 86400000));
    var soon = new Date(Date.now() + 40 * 86400000).toISOString().slice(0, 10);
    var later = new Date(Date.now() + 500 * 86400000).toISOString().slice(0, 10);
    var past = new Date(Date.now() - 20 * 86400000).toISOString().slice(0, 10);
    function ve(call, name, role, status, vecs, exp, tz, n) {
      return { call: call, name: name, role: role, status: status, vecs: vecs, expires: exp, tz: tz,
        phone: '(334) 555-01' + String(n).padStart(2, '0'), email: call.toLowerCase() + '@example.org',
        telegram: '@' + call.toLowerCase(), notes: '', hasPin: n !== 18, added: past, exception: '', onRoster: true, rosterVe: status !== 'Inactive' };
    }
    var manifest = [
      ve('KD0XAA', 'Sample Overlord', 'Overlord', 'Active', ['ARRL', 'W5YI'], later, 'Central', 10),
      ve('KD0XAK', 'Sample Admin', 'Admin', 'Active', ['ARRL'], later, 'Central', 20),
      ve('KD0XAB', 'Sample Lead One', 'Team Lead', 'Active', ['ARRL'], later, 'Central', 11),
      ve('KD0XAC', 'Sample Lead Two', 'Team Lead', 'Active', ['ARRL', 'GLAARG'], soon, 'Eastern', 12),
      ve('KD0XAD', 'Sample VE Dana', 'VE', 'Active', ['ARRL'], later, 'Central', 13),
      ve('KD0XAE', 'Sample VE Eli', 'VE', 'Active', ['ARRL'], later, 'Mountain', 14),
      ve('KD0XAF', 'Sample VE Fran', 'VE', 'Active', ['W5YI'], past, 'Pacific', 15),
      ve('KD0XAG', 'Sample VE Gus', 'VE', 'Active', ['ARRL'], later, 'Central', 16),
      ve('KD0XAH', 'Sample VE Hana', 'VE', 'Active', ['ARRL', 'Laurel'], soon, 'Eastern', 17),
      ve('KD0XAI', 'Sample VE Ian', 'VE', 'Active', [], '', 'Central', 18),
      ve('KD0XAJ', 'Sample VE Jo', 'VE', 'Inactive', ['ARRL'], past, 'Central', 19)
    ];
    manifest[5].notes = 'Renewal paperwork sent.';
    var now = Date.now();
    /* A day of bookings like the PARC sheet's, then results for the ones whose
       time has passed, so the board looks like the middle of a real day. */
    var bk = [
      [0, 30, 'Avery Sample', ['KT']], [7, 0, 'Blake Sample', ['KT']], [7, 20, 'Casey Sample', ['AG']],
      [7, 40, 'Drew Sample', ['KT', 'AG']], [10, 15, 'Emery Sample', ['AE']], [12, 0, 'Finley Sample', ['KT']],
      [12, 30, 'Gray Sample', ['AG']], [17, 0, 'Harper Sample', ['KT']], [17, 20, 'Indy Sample', ['AE']],
      [17, 45, 'Jules Sample', ['KT']], [18, 15, 'Kai Sample', ['AG']], [19, 0, 'Logan Sample', ['KT']],
      [19, 30, 'Morgan Sample', ['KT', 'AG', 'AE']], [20, 15, 'Noel Sample', ['AG']], [23, 0, 'Oakley Sample', ['KT']],
      [23, 30, 'Parker Sample', ['AE']], [1, 10, 'Ada Sample', ['AG']]
    ];
    var veRot = ['KD0XAD', 'KD0XAE', 'KD0XAG', 'KD0XAH', 'KD0XAB'], roomRot = ['RM1', 'RM2', 'RM3', 'RM4', 'RM0'];
    var bookings = [], results = [];
    bk.forEach(function (b, i) {
      var at = centralWall(today, b[0], b[1]);
      var bid = 'demo-' + today + '-' + i;
      // Some bookings already carry an SQ entered by the Admin or Team Lead.
      var preset = i % 3 === 0 ? ['ONL', 'HRP', 'REF', 'RPT', 'HS', 'ARRL'][i % 6] : '';
      var places = [['Opelika', 'AL'], ['Auburn', 'AL'], ['Columbus', 'GA'], ['Tulsa', 'OK'], ['Dayton', 'OH'], ['Mesa', 'AZ'], ['Ames', 'IA']];
      var pl = places[i % places.length];
      bookings.push({ id: bid, date: today, start: at.toISOString(), name: b[2], exams: b[3], session: sessionFor(at),
        callsign: b[3][0] !== 'KT' ? 'KQ4' + String.fromCharCode(65 + i) + 'S' + String.fromCharCode(65 + (i * 3) % 26) : '',
        frn: '00' + String(31000000 + i * 104729).slice(0, 8), pin: String(100000 + (i * 7919) % 900000),
        city: pl[0], state: pl[1], phone: '(334) 555-02' + String(i).padStart(2, '0'), email: b[2].split(' ')[0].toLowerCase() + '.applicant@example.org',
        sq: preset, sqBy: preset ? (i % 2 ? 'KD0XAB (Team Lead)' : 'KD0XAA (Admin)') : '',
        age: { 10: 14, 13: 17 }[i] || null, resched: i === 4 || undefined });
      var t = at.getTime(), x = EXAMS[b[3][0]];
      if (t > now) return;
      var r = { id: uid(), bookingId: bid, scheduled: at.toISOString(), date: today, slot: sessionFor(at),
        room: roomRot[i % roomRot.length], applicant: b[2], exam: b[3][0], ve: veRot[i % veRot.length],
        started: new Date(t + 3 * 60000).toISOString(), out: x.out, elapsed: null, score: null,
        sq: bookings[i].sq || (i === 5 ? '' : i === 7 ? 'OTHER:Club meeting' : ['HS', 'ONL', 'REF'][i % 3]),
        status: 'In progress', reported: null, verifiedBy: '', verifiedAt: null };
      if (t + 75 * 60000 < now) {
        if (i % 5 === 3 && i !== 16) return;           // a no-show: booked, never started
        r.elapsed = (20 + (i * 7) % 30) * 60 + (i * 13) % 60;
        r.score = i === 5 ? null : (i % 4 === 1 || i === 16 ? x.pass - 4 : Math.min(x.out, x.pass + 2 + i % 6));
        if (r.score != null) r.passed = r.score >= x.pass;
        r.status = i % 2 === 0 && r.score != null ? 'Verified' : 'Reported';
        r.reported = new Date(new Date(r.started).getTime() + r.elapsed * 1000).toISOString();
        if (r.status === 'Verified') { r.verifiedBy = 'KD0XAB'; r.verifiedAt = r.reported; }
      } else if (t + 3 * 60000 > now) return;         // booked, VE not started yet
      results.push(r);
    });
    // The rest of the week: a lighter schedule of bookings on each other day.
    var wk = new Date(today + 'T12:00:00Z').getUTCDay();
    var later = [[7, 10, ['KT']], [12, 15, ['AG']], [17, 30, ['KT']], [19, 15, ['AE']], [19, 45, ['KT', 'AG']], [0, 45, ['KT']]];
    var first = ['Sam', 'Tara', 'Uri', 'Vera', 'Wade', 'Xena', 'Yuri', 'Zoe', 'Abe', 'Bea', 'Cal', 'Dee'];
    for (var dd = -wk; dd <= 6 - wk; dd++) {
      if (dd === 0) continue;
      var day = new Date(new Date(today + 'T12:00:00Z').getTime() + dd * 86400000).toISOString().slice(0, 10);
      later.forEach(function (x, j) {
        if ((j + dd + 7) % 3 === 2) return;
        var at2 = centralWall(day, x[0], x[1]), n = (j * 5 + dd + 21) % first.length;
        bookings.push({ id: 'demo-' + day + '-' + j, date: day, start: at2.toISOString(), name: first[n] + ' Sample', exams: x[2],
          session: sessionFor(at2), callsign: '', frn: '00' + String(32000000 + n * 7717 + j), pin: String(300000 + n * 911 + j),
          city: 'Opelika', state: 'AL', phone: '(334) 555-03' + String(n).padStart(2, '0'), email: first[n].toLowerCase() + '.applicant@example.org',
          sq: j % 2 ? 'ONL' : '', sqBy: j % 2 ? 'KD0XAA (Admin)' : '', age: j === 4 ? 15 : null });
      });
    }
    [['Quinn Sample', 'AG', 'KD0XAB', 30], ['Riley Sample', 'KT', 'KD0XAD', 33]].forEach(function (a, i) {
      var at = centralWall(y, 19, i * 30);
      results.push({ id: uid(), date: y, slot: sessionFor(at), room: 'RM0', applicant: a[0], exam: a[1], ve: a[2],
        started: at.toISOString(), elapsed: 1900 + i * 300, score: a[3], out: EXAMS[a[1]].out, passed: true,
        status: 'Verified', reported: at.toISOString(), verifiedBy: 'KD0XAB', verifiedAt: at.toISOString() });
    });
    var pageouts = [{
      id: uid(), sent: new Date(now - 3 * 3600000).toISOString(), by: 'KD0XAA', date: today, time: '19:00',
      need: 2, urgency: 'Soon', note: '', channels: ['telegram', 'email'], recipients: ['KD0XAB', 'KD0XAC', 'KD0XAD', 'KD0XAE', 'KD0XAG', 'KD0XAH'],
      responses: { KD0XAE: 'yes', KD0XAG: 'yes', KD0XAH: 'no' }
    }];
    // VEs checked in to today's sessions, and who was on each exam.
    var sessionVes = [], crew = [], obs = [];
    var funcsRot = ['TIME', 'READ+VELP', 'RECD', 'AUTH', 'VELP'];
    var seen = {};
    results.forEach(function (r) { if (r.date === today) seen[r.slot] = 1; });
    seen[sessionFor(new Date())] = 1;
    Object.keys(seen).forEach(function (code, k) {
      veRot.forEach(function (c, j) {
        if ((j + k) % 5 === 4) return;
        sessionVes.push({ date: today, slot: code, call: c, func: funcsRot[j], room: j < 2 ? 'RM0' : 'RM' + (j - 1),
          checkin: new Date(now - (90 - j * 5) * 60000).toISOString(), addedBy: c });
      });
    });
    sessionVes.push({ date: today, slot: sessionFor(new Date()), call: 'KD0XAC', func: 'ADMN+ZOOM', room: 'RM0',
      checkin: new Date(now - 30 * 60000).toISOString(), addedBy: 'KD0XAB' });
    results.forEach(function (r, k) {
      if (!r.bookingId) return;
      crew.push({ key: r.bookingId, call: r.ve, func: 'TIME', room: r.room, events: [], loads: [r.started] });
      var other = veRot[(veRot.indexOf(r.ve) + 1) % veRot.length];
      crew.push({ key: r.bookingId, call: other, func: 'READ', room: r.room,
        events: k === 2 ? [{ out: new Date(new Date(r.started).getTime() + 9 * 60000).toISOString(), back: new Date(new Date(r.started).getTime() + 14 * 60000).toISOString() }] : [] });
    });
    if (results[1]) obs.push({ key: results[1].bookingId, call: results[1].ve, name: 'Sample VE', at: results[1].started,
      text: 'Applicant asked to adjust the camera; resolved before question 1.' });
    return { manifest: manifest, results: results, pageouts: pageouts, bookings: bookings, sessionVes: sessionVes, crew: crew, obs: obs,
      seededFor: today, v: 10 };
  }
  function demoDb() {
    var db = store.get(LS, 'vp-demo-db', null);
    if (!db || db.seededFor !== centralDate() || db.v !== 10) { db = demoSeed(); store.set(LS, 'vp-demo-db', db); }
    return db;
  }
  function demoSave(db) { store.set(LS, 'vp-demo-db', db); }
  function demoNeed(role) {
    if (rank(me.role) < rank(role)) { var e = new Error('Your role cannot do that.'); e.code = 'forbidden'; throw e; }
  }
  function sessions90(db, call) {
    var cut = centralDate(new Date(Date.now() - 90 * 86400000)), seen = {};
    db.results.forEach(function (r) { if (r.ve === call && r.date >= cut) seen[r.date + r.slot] = 1; });
    return Object.keys(seen).length;
  }
  /** Bookings with what VEs need to see: who has the applicant and how far along. No scores. */
  function withStatus(bookings, results, crew, obs) {
    // As the server: TIME and READ from the functions recorded on each exam.
    var jobs = {};
    (crew || []).forEach(function (x) {
      var ev = x.events || [];
      if (!x.bookingId || (ev.length && !ev[ev.length - 1].back)) return;
      funcList(x.func).forEach(function (f) {
        if (f === 'TIME' || f === 'READ') { var j = jobs[x.bookingId] = jobs[x.bookingId] || {}; (j[f] = j[f] || []).push(x.call); }
      });
    });
    var used = function (x) { return x.status !== 'In progress' || (x.run && (x.run.acc > 0 || x.run.since)) ? 1 : 0; };
    return bookings.map(function (b) {
      var r = results.filter(function (x) {
        if (x.status === 'Reset') return false;   // an Admin reset it: as if never run
        return x.bookingId ? x.bookingId === b.id : x.date === b.date && normName(x.applicant) === normName(b.name);
      }).sort(function (a, c) { return (used(c) - used(a)) || (a.started < c.started ? 1 : -1); })[0];
      if (b.resched) return Object.assign({}, b, { status: 'Rescheduled', frn: undefined, pin: undefined, phone: undefined, email: undefined, sq: '', age: null });
      var o = Object.assign({}, b, r ? { status: r.status === 'In progress' ? 'In progress' : 'Done', ve: r.ve,
        run: r.status === 'In progress' ? (r.run || { acc: 0, since: new Date(r.started).getTime() }) : null } : { status: 'Waiting' });
      if (!o.sq && r && r.sq) { o.sq = r.sq; o.sqBy = r.ve; }
      o.jobs = jobs[b.id] || null;
      o.notes = (obs || []).filter(function (x) { return x.key === b.id; }).length;
      return o;
    }).sort(function (a, c) { return a.start < c.start ? -1 : 1; });
  }
  function publicContact(v) {
    return { call: v.call, name: v.name, role: v.role, status: v.status, vecs: v.vecs, tz: v.tz,
      phone: v.phone, email: v.email, telegram: v.telegram, mobile: v.phone, home: '', hoip: '' };
  }
  /* Demo Room Status Bar: same rules as roomsFor_ and roomWhere_ in Code.gs. */
  function demoRooms(db, date, slot) {
    var saved = db.rooms || {};
    return ['WR', 'R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9', 'R10'].map(function (id) {
      var x = saved[date + '|' + slot + '|' + id], task = x ? x.task || '' : '';
      var on = x ? !!x.on && (id === 'WR' || !!task) : id === 'WR';
      var ready = !!(x && x.ready && on && (task === 'Testing' || task === 'Tech Support'));
      if (ready) ready = !db.bookings.some(function (b) { var w = demoWhere(db, b); return w && w.room === id && new Date(w.at) >= new Date(x.readyAt); });
      return { room: id, on: on, task: task, ready: ready, readyBy: ready ? x.readyBy : '' };
    });
  }
  function demoClearReady(db, date, slot, room) {
    var x = (db.rooms || {})[date + '|' + slot + '|' + room];
    if (x && x.ready) { x.ready = false; x.readyBy = ''; x.readyAt = ''; }
  }
  function demoWhere(db, b) {
    var best = null;
    var put = function (room, at, by) { if (!best || new Date(at) >= new Date(best.at)) best = { room: room, at: at, by: by }; };
    (db.roomlog || []).forEach(function (x) { if (x.bookingId === b.id) put(x.room, x.at, x.by); });
    var l = b.setup || [];
    if (l.length) {
      var rm = function (dd) { return dd.aphase === 'Departed' ? '' : (dd.aroom || ''); }, room = rm(l[l.length - 1].data), since = l[l.length - 1];
      for (var i = l.length - 2; i >= 0; i--) { if (rm(l[i].data) === room) since = l[i]; else break; }
      put(room, since.at, since.by);
    }
    return best;
  }
  function demo(action, d) {
    var db = demoDb();
    if (action === 'me' || action === 'signin') {
      var role = store.get(LS, 'vp-demo-role', 'VE');
      var u = db.manifest.filter(function (v) { return v.call === DEMO_USERS[role]; })[0];
      // In the demo the Overlord stands in for Gary and Collin, who alone may deactivate.
      return { ok: true, token: 'demo', user: { call: u.call, name: u.name, role: u.role, canDeactivate: u.role === 'Overlord', tz: u.tz || '', tzLocal: !!u.tzLocal } };
    }
    if (action === 'results.drop') {
      var di = db.results.findIndex(function (r) { return r.id === d.id; });
      if (di >= 0) {
        var dr = db.results[di];
        if (dr.ve !== me.call || dr.status !== 'In progress' || dr.score != null) throw new Error('Only your own unstarted record can be removed.');
        db.results.splice(di, 1); demoSave(db);
      }
      return { ok: true };
    }
    if (action === 'results.upsert') {
      var rec = Object.assign({}, d.rec, { ve: me.call, timeBy: d.rec.timeTyped ? me.call : '' }), post = rec.post;
      delete rec.timeTyped; delete rec.post;
      var i = db.results.findIndex(function (r) { return r.id === rec.id; });
      if (i >= 0) {
        if (db.results[i].ve !== me.call && rank(me.role) < 1) throw new Error('That result belongs to another VE.');
        if (db.results[i].status === 'Reset') { var re = new Error('An Admin reset this exam. Load the applicant again to start over.'); re.code = 'reset'; throw re; }
        if (db.results[i].status === 'Verified') rec.status = 'Verified';
        db.results[i] = Object.assign(db.results[i], rec);
      } else db.results.push(rec);
      var dr = db.results[i >= 0 ? i : db.results.length - 1], sent = '';
      if (post && dr.status === 'Reported') { sent = (dr.postedDemo ? 'Demo: a correction would go to the ' : 'Demo: would send to the ') + dr.slot + ' Telegram chat'; dr.postedDemo = true; }
      demoSave(db); return sent ? { ok: true, posted: sent } : { ok: true };
    }
    if (action === 'schedule.list') {
      var lead = rank(me.role) >= 1, from = d.from || d.date, to = d.to || d.date;
      var list = withStatus(db.bookings.filter(function (b) { return b.date >= from && b.date <= to; }), db.results, db.crew, db.obs);
      (db.repl || []).forEach(function (x) {
        if (x.status === 'Canceled' || x.date < from || x.date > to) return;
        if (db.bookings.some(function (b) { return b.replId === x.id; })) return;
        list.push(replPlaceholder(x));
      });
      list.sort(function (a, c) { return a.start < c.start ? -1 : 1; });
      return { ok: true, rooms: d.slot ? demoRooms(db, d.roomsDate || from, d.slot) : undefined, bookings: list.map(function (b) {
        b.where = demoWhere(db, b);
        if (!lead) { delete b.phone; delete b.email; delete b.frn; delete b.pin; }   // Team Lead and up (a VE: exam.ids on Load)
        if (b.setup) {
          // A VE sees the newest SET only, without address, phone or email.
          b.setup = lead ? b.setup.slice() : b.setup.slice(-1).map(function (x) {
            var c = Object.assign({}, x, { data: Object.assign({}, x.data) });
            ['street', 'zip', 'phone', 'email'].forEach(function (k) { delete c.data[k]; });
            return c;
          });
        }
        return b;
      }) };
    }
    var veName = function (c) { var v = db.manifest.filter(function (x) { return x.call === c; })[0]; return v ? v.name : ''; };
    if (action === 'session.checkin') {
      var sv = db.sessionVes.filter(function (x) { return x.date === d.date && x.slot === d.slot && x.call === me.call; })[0];
      if (!sv) { sv = { date: d.date, slot: d.slot, call: me.call, addedBy: me.call, checkin: new Date().toISOString() }; db.sessionVes.push(sv); }
      sv.func = funcList(d.func).join('+'); sv.room = d.room; demoSave(db); return { ok: true };
    }
    var DEMO_ET_PROTECTED = ['KD0XAJ'];
    if (action === 'session.roster') {
      demoNeed('Team Lead');
      return { ok: true, ves: db.sessionVes.filter(function (x) { return x.date === d.date && x.slot === d.slot; }).map(function (x) {
        var keys = {};
        db.bookings.forEach(function (b) { if (b.date === d.date && b.session === d.slot) keys[b.id] = 1; });
        return Object.assign({ name: veName(x.call), exams: db.crew.filter(function (c) { return c.call === x.call && keys[c.key]; }).length }, x);
      }), examtools: d.slot === 'XS' ? null : {
        // Demo: two VEs on the ExamTools session who never checked in, plus everyone who did.
        calls: db.sessionVes.filter(function (x) { return x.date === d.date && x.slot === d.slot; }).map(function (x) { return x.call; }).slice(1).concat(['KD0XAE', 'KD0XAJ']),
        updated: new Date().toISOString(), session: 'demo' }, etProtected: DEMO_ET_PROTECTED,
        etPending: (db.etRemoved || []).filter(function (x) { return x.date === d.date && x.slot === d.slot; }).map(function (x) { return x.call; }) };
    }
    if (action === 'session.etremove') {
      // Demo of the server's rules: only VEs marked absent, never a protected team lead.
      demoNeed('Team Lead');
      db.etRemoved = db.etRemoved || [];
      var q = [], sk = [];
      [].concat(d.calls || []).forEach(function (c) {
        var v = db.sessionVes.filter(function (x) { return x.date === d.date && x.slot === d.slot && x.call === c; })[0];
        if (DEMO_ET_PROTECTED.indexOf(c) >= 0) sk.push(c + ' is a team lead and stays on ExamTools');
        else if (!v || !v.absent) sk.push(c + ' is not marked absent');
        else { db.etRemoved.push({ date: d.date, slot: d.slot, call: c }); q.push(c); }
      });
      demoSave(db); return { ok: true, queued: q, skipped: sk };
    }
    if (action === 'session.addve') {
      demoNeed('Team Lead');
      var had = db.sessionVes.filter(function (x) { return x.date === d.date && x.slot === d.slot && x.call === d.call; })[0];
      if (had && !had.absent) throw new Error(d.call + ' is already in this session.');
      if (had) had.absent = '';
      else db.sessionVes.push({ date: d.date, slot: d.slot, call: d.call, func: '', room: '', checkin: new Date().toISOString(), addedBy: me.call });
      demoSave(db); return { ok: true, unknown: !veName(d.call) };
    }
    if (action === 'session.attend') {
      demoNeed('Team Lead');
      var call0 = String(d.call || '').toUpperCase();
      var sv = db.sessionVes.filter(function (x) { return x.date === d.date && x.slot === d.slot && x.call === call0; })[0];
      if (!sv && d.state === 'present' && !db.manifest.some(function (m) { return m.call === call0 && m.status !== 'Inactive'; }))
        throw new Error(call0 + ' is not an active VE on the Manifest. Use /addve for someone new.');
      if (!sv) { sv = { date: d.date, slot: d.slot, call: call0, func: '', room: '', checkin: '', addedBy: me.call }; db.sessionVes.push(sv); }
      sv.absent = d.state === 'absent' ? me.call + ' ' + new Date().toISOString() : '';
      if (d.state === 'present' && !sv.checkin) sv.checkin = new Date().toISOString();
      demoSave(db); return { ok: true };
    }
    if (action === 'session.removeve') {
      demoNeed('Admin');
      db.sessionVes = db.sessionVes.filter(function (x) { return !(x.date === d.date && x.slot === d.slot && x.call === d.call); });
      demoSave(db); return { ok: true };
    }
    if (action === 'rooms.set') {
      demoNeed('Overlord');
      var rlist = demoRooms(db, d.date, d.slot), rr = rlist.filter(function (x) { return x.room === d.room; })[0];
      if (!rr) throw new Error('Unknown room.');
      var task = d.task === undefined ? rr.task : (d.task || '');

      db.rooms = db.rooms || {};
      var on0 = d.on === undefined ? (task ? true : rr.on) : !!d.on;
      if (d.room !== 'WR' && !task) on0 = false;   // no task = off
      var old0 = db.rooms[d.date + '|' + d.slot + '|' + d.room] || {}, keep0 = !!old0.ready && on0 && (task === 'Testing' || task === 'Tech Support');
      db.rooms[d.date + '|' + d.slot + '|' + d.room] = { on: on0, task: task, by: me.call, at: new Date().toISOString(),
        ready: keep0, readyBy: keep0 ? old0.readyBy : '', readyAt: keep0 ? old0.readyAt : '' };
      demoSave(db); return { ok: true, rooms: demoRooms(db, d.date, d.slot) };
    }
    if (action === 'rooms.ready') {
      if (!d.ready && rank(me.role) < 2) throw new Error('Only an Admin or Overlord turns READY off. It goes off by itself when an applicant goes into the room.');
      if (d.ready && me.role !== 'Overlord') {
        var sv0 = db.sessionVes.filter(function (x) { return x.date === d.date && x.slot === d.slot && x.call === me.call; })[0];
        var mine0 = sv0 && /^RM\d{1,2}$/.test(sv0.room || '') ? 'R' + sv0.room.slice(2) : '';
        if (mine0 !== d.room) throw new Error('Check in to ' + d.room.replace('R', 'RM') + ' first: READY is for the room you are assigned to.');
      }
      var cur1 = demoRooms(db, d.date, d.slot).filter(function (x) { return x.room === d.room; })[0];
      if (d.ready && (!cur1.on || (cur1.task !== 'Testing' && cur1.task !== 'Tech Support'))) throw new Error(d.room + ' must be set to Testing or Tech Support before it can be READY.');
      db.rooms = db.rooms || {};
      var k1 = d.date + '|' + d.slot + '|' + d.room, x1 = db.rooms[k1] || { on: cur1.on, task: cur1.task };
      x1.ready = !!d.ready; x1.readyBy = d.ready ? me.call : ''; x1.readyAt = d.ready ? new Date().toISOString() : '';
      db.rooms[k1] = x1; demoSave(db); return { ok: true, rooms: demoRooms(db, d.date, d.slot) };
    }
    if (action === 'rooms.move') {
      demoNeed('Overlord');
      if (!d.bookingId) throw new Error('Load an applicant first.');
      (db.roomlog = db.roomlog || []).push({ at: new Date().toISOString(), bookingId: d.bookingId, room: d.room || '', by: me.call });
      demoClearReady(db, d.date, d.slot, d.room);
      if (d.room) { db.rooms = db.rooms || {}; var k0 = d.date + '|' + d.slot + '|' + d.room, cur0 = demoRooms(db, d.date, d.slot).filter(function (x) { return x.room === d.room; })[0]; if (!cur0.on) db.rooms[k0] = { on: true, task: cur0.task }; }
      demoSave(db); return { ok: true };
    }
    if (action === 'exam.assign') {
      if (d.bookingId && (!d.call || d.call === me.call) && /^RM\d{1,2}$/.test(d.room || '')) {
        (db.roomlog = db.roomlog || []).push({ at: new Date().toISOString(), bookingId: d.bookingId, room: 'R' + d.room.slice(2), by: me.call });
        demoClearReady(db, d.date, d.slot, 'R' + d.room.slice(2));
      }
      var who = d.call && d.call !== me.call ? (demoNeed('Team Lead'), d.call) : me.call;
      var cr = db.crew.filter(function (x) { return x.key === d.key && x.call === who; })[0];
      if (!cr) { cr = { key: d.key, bookingId: d.bookingId || '', applicant: d.applicant || '', date: d.date, call: who, events: [], loads: [] }; db.crew.push(cr); }
      cr.loads = cr.loads || [];
      if (d.loaded && who === me.call) cr.loads.push(new Date().toISOString());
      cr.func = funcList(d.func).join('+'); cr.room = d.room; cr.updated = new Date().toISOString(); demoSave(db); return { ok: true };
    }
    if (action === 'exam.crew') {
      demoNeed('Team Lead');
      return { ok: true, crew: db.crew.filter(function (x) { return x.key === d.key; }).map(function (x) { return Object.assign({ name: veName(x.call) }, x); }) };
    }
    if (action === 'exam.left') {
      demoNeed('Team Lead');
      db.crew.forEach(function (x) {
        if (x.key !== d.key || x.call !== d.call) return;
        if (d.dir === 'out') x.events.push({ out: new Date().toISOString(), back: null });
        else if (x.events.length) x.events[x.events.length - 1].back = new Date().toISOString();
      });
      demoSave(db); return { ok: true };
    }
    if (action === 'obs.add') {
      db.obs.push({ key: d.key, applicant: d.applicant, call: me.call, name: me.name, at: new Date().toISOString(), text: String(d.text).slice(0, 1000) });
      demoSave(db); return { ok: true };
    }
    if (action === 'obs.list') {
      return { ok: true, notes: db.obs.filter(function (x) { return x.key === d.key; }) };
    }
    if (action === 'alert.needves') {
      demoNeed('Admin');
      return { ok: true };
    }
    if (action === 'log') return { ok: true };
    if (action === 'overlord.history') {
      demoNeed('Overlord');
      var inR = function (at) { var dd = centralDate(new Date(at)); return (!d.from || dd >= d.from) && (!d.to || dd <= d.to); };
      return { ok: true, entries: db.obs.filter(function (o) { return inR(o.at); }).map(function (o) {
        return { at: o.at, source: 'note', call: o.call, name: o.name, what: o.applicant, details: o.text };
      }).concat((db.audit || []).filter(function (x) { return inR(x.at) && x.action !== 'obs.add'; }).map(function (x) {
        return { at: x.at, source: 'activity', call: x.call, name: x.name, role: x.role, what: x.what || x.action, details: x.details };
      })).concat([{ at: new Date(Date.now() - 3600e3).toISOString(), source: 'profile', call: 'KD0XAB', name: 'Demo Admin', what: 'KD0XAC: tz', details: 'Eastern → Central' },
        { at: new Date(Date.now() - 7200e3).toISOString(), source: 'sheet', call: 'PARC bot', name: '', what: 'Demo Applicant · ' + centralDate(), details: 'NOTES: (blank) → VE note KD0XAB: Demo note · portal exam note' }])
        .sort(function (a, c) { return a.at < c.at ? 1 : -1; }) };
    }
    if (action === 'activity.list') {
      demoNeed('Admin');
      return { ok: true, log: (db.audit || []).filter(function (x) {
        var dd = centralDate(new Date(x.at)); return (!d.from || dd >= d.from) && (!d.to || dd <= d.to);
      }).slice().reverse() };
    }
    if (action === 'calendar.status') {
      demoNeed('Admin');
      return { ok: true, state: db.calendar || {}, log: (db.calLog || []).slice().reverse() };
    }
    if (action === 'calendar.suspend') {
      demoNeed('Admin');
      var c = String(d.choice);
      if (c !== 'day' && !(+c >= 1 && +c <= 12)) throw new Error('Choose 1 to 12 hours, or DAY.');
      var until = pushUntil(c).toISOString();
      db.calendar = { until: until, choice: c, by: me.call, at: new Date().toISOString() };
      (db.calLog = db.calLog || []).push({ at: new Date().toISOString(), by: me.call, action: 'Pushed ' + pushLabel(c), until: until });
      demoSave(db); return { ok: true, until: until };
    }
    if (action === 'calendar.resume') {
      demoNeed('Admin');
      db.calendar = {};
      (db.calLog = db.calLog || []).push({ at: new Date().toISOString(), by: me.call, action: 'Cleared', until: '' });
      demoSave(db); return { ok: true };
    }
    if (action === 'replacement.create') {
      demoNeed('Admin');
      var nm = String(d.forName || '').trim();
      if (!nm) throw new Error("Enter the applicant's name.");
      var taken = (db.repl || []).filter(function (x) { return x.status !== 'Canceled'; }).map(function (x) { return new Date(x.start).getTime(); });
      var at = replSlot(new Date(), taken), iso = isoCentral(at);
      var rr = { id: uid(), created: new Date().toISOString(), by: me.call, start: at.toISOString(), session: sessionFor(at), date: centralDate(at),
        link: replLink('https://calendly.com/parctesting/replacement-exam', iso, nm), forName: nm, status: 'Waiting' };
      (db.repl = db.repl || []).push(rr); demoSave(db);
      // Demo only: the applicant signs up through the link a few seconds later.
      setTimeout(function () {
        var db2 = demoDb(), x = (db2.repl || []).filter(function (y) { return y.id === rr.id; })[0];
        if (!x || x.status === 'Canceled') return;
        db2.bookings.push({ id: 'demo-repl-' + rr.id, replId: rr.id, replacement: true, date: rr.date, start: rr.start, session: rr.session,
          name: rr.forName, exams: ['KT'], callsign: '', frn: '', pin: '', city: 'Opelika', state: 'AL',
          phone: '(334) 555-0399', email: 'corrected.email@example.org', sq: '', sqBy: '', age: null });
        demoSave(db2);
        if (!$('panel-board').hidden) loadBoard();
        if (!$('panel-session').hidden) loadSchedule();
      }, 6000);
      return { ok: true, replacement: rr };
    }
    if (action === 'replacement.list') {
      demoNeed('Team Lead');
      return { ok: true, replacements: (db.repl || []).filter(function (x) { return x.date === d.date; }).map(function (x) {
        var bk = db.bookings.filter(function (b) { return b.replId === x.id; })[0];
        return Object.assign({}, x, x.status !== 'Canceled' && bk ? { status: 'Booked', bookedName: bk.name } : {});
      }).reverse() };
    }
    if (action === 'replacement.cancel') {
      demoNeed('Admin');
      (db.repl || []).forEach(function (x) { if (x.id === d.id) x.status = 'Canceled'; });
      demoSave(db); return { ok: true };
    }
    if (action === 'retest.send' || action === 'retest.resend' || action === 'retest.list' || action === 'retest.check') {
      demoNeed('Team Lead');
      db.fees = db.fees || [];
      if (action === 'retest.send') {
        var fid = 'retest-' + uid().replace(/[^a-z0-9]/gi, '').slice(0, 12);
        var fee = { id: fid, created: new Date().toISOString(), by: me.call, applicant: d.applicant, email: d.email, bookingId: d.bookingId || '',
          resultId: d.resultId || '', exam: d.exam || '', date: d.date || centralDate(), status: 'Sent' };
        fee.link = feeLink(fee);
        db.fees.push(fee); demoSave(db);
        // Demo only: the applicant pays a few seconds later.
        setTimeout(function () {
          var db2 = demoDb(), f2 = (db2.fees || []).filter(function (x) { return x.id === fid; })[0]; if (!f2) return;
          Object.assign(f2, { status: 'Paid', amount: 15, currency: 'usd', method: 'Apple Pay', last4: '5038',
            paidAt: new Date().toISOString(), paymentIntent: 'pi_demo' + fid.slice(-8) });
          demoSave(db2);
          if (!$('panel-board').hidden) loadFees();
        }, 8000);
        return { ok: true, fee: fee };
      }
      if (action === 'retest.resend') return { ok: true };
      var date = d.date;
      return { ok: true, checked: action === 'retest.check' ? new Date().toISOString() : null,
        fees: db.fees.filter(function (f) { return f.date === date || f.status !== 'Paid'; }).slice().reverse() };
    }
    if (action === 'applicant.full') {
      demoNeed('Admin');
      var bk = db.bookings.filter(function (b) { return b.id === d.bookingId; })[0] ||
        db.bookings.filter(function (b) { return normName(b.name) === normName(d.name); })[0];
      var nm = bk ? bk.name : d.name;
      var record = bk ? [
        ['Name', bk.name], ['Start Time', new Date(bk.start).toLocaleString('en-US', { timeZone: CENTRAL })], ['License', bk.exams.join(' + ')],
        ['Call Sign', bk.callsign], ['FRN', bk.frn], ['PIN', bk.pin], ['Email', bk.email], ['Phone', bk.phone],
        ['Street Address', '100 Sample St'], ['City', bk.city], ['State', bk.state], ['ZIP', '36801'],
        ['Date of Birth', bk.age ? (new Date().getFullYear() - bk.age) + '-04-15' : '1980-04-15'],
        ['How did you hear about us?', bk.sq ? sqText(bk.sq) : ''], ['Accommodations requested', ''],
        ['Event Type', 'Exam Sessions ' + 'ABCDEF'[bk.id.length % 6]], ['Booked At', new Date(new Date(bk.start).getTime() - 5 * 86400000).toLocaleString('en-US', { timeZone: CENTRAL })],
        ['Booking ID', bk.id]
      ] : [];
      var keys = {};
      var exams = db.results.filter(function (r) { return (bk && r.bookingId === bk.id) || normName(r.applicant) === normName(nm); });
      exams.forEach(function (r) { keys[r.bookingId || r.id] = 1; });
      if (bk) keys[bk.id] = 1;
      return { ok: true, record: record, exams: exams,
        crew: db.crew.filter(function (c) { return keys[c.key]; }).map(function (c) { return Object.assign({ name: veName(c.call) }, c); }),
        notes: db.obs.filter(function (o) { return keys[o.key] || normName(o.applicant) === normName(nm); }) };
    }
    if (action === 'setup.set') {
      demoNeed('Team Lead');
      if (!d.bookingId) throw new Error('Choose an applicant with Setup first.');
      var sb = db.bookings.filter(function (b) { return b.id === d.bookingId; })[0];
      if (!sb) throw new Error('That applicant is not on the schedule.');
      var sdata = {};
      Object.keys(d.data || {}).forEach(function (k) { var v = d.data[k]; if (v !== '' && v != null && v !== false) sdata[k] = String(v === true ? '1' : v); });
      if (sdata.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(sdata.email)) throw new Error('That email address does not look right.');
      var before = (sb.setup && sb.setup.length ? sb.setup[sb.setup.length - 1].data : {});
      d._changed = Object.keys(Object.assign({}, before, sdata)).filter(function (k) { return String(before[k] || '') !== String(sdata[k] || ''); }).join(', ') || 'no changes';
      sb.setup = (sb.setup || []).concat([{ data: sdata, by: me.call, byName: me.name, at: new Date().toISOString() }]);
      if (sdata.sq) { sb.sq = sdata.sq; sb.sqBy = me.call + ' (' + me.role + ')'; }
      if (sdata.aroom && sdata.aphase !== 'Departed') demoClearReady(db, sb.date, sb.session, sdata.aroom);
      demoSave(db); return { ok: true };
    }
    if (action === 'sq.set') {
      demoNeed('Team Lead');
      if (!sqValid(d.sq)) throw new Error('Choose an SQ.');
      var by = me.call + ' (' + me.role + ')';
      db.bookings.forEach(function (b) { if (d.bookingId && b.id === d.bookingId) { b.sq = d.sq; b.sqBy = by; } });
      db.results.forEach(function (r) { if ((d.resultId && r.id === d.resultId) || (d.bookingId && r.bookingId === d.bookingId)) r.sq = d.sq; });
      demoSave(db); return { ok: true };
    }
    if (action === 'exam.timer') {
      db.results.forEach(function (r) {
        if (r.id === d.id && r.status === 'In progress' && (r.ve === me.call || rank(me.role) >= 1)) r.run = { acc: +d.acc || 0, since: d.since || null };
      });
      demoSave(db); return { ok: true };
    }
    if (action === 'results.reset') {
      demoNeed('Admin');
      var prior = [];
      db.results.forEach(function (r) {
        if (r.status === 'Reset' || !((d.id && r.id === d.id) || (d.bookingId && r.bookingId === d.bookingId))) return;
        prior.push([r.applicant, r.exam, r.status, 'VE ' + r.ve, r.score != null ? r.score + '/' + r.out : '',
          r.elapsed != null ? Math.round(r.elapsed / 60) + ' min' : '', r.verifiedBy ? 'verified by ' + r.verifiedBy : ''].filter(Boolean).join(' · '));
        r.resetFrom = r.status; r.status = 'Reset'; r.resetBy = me.call; r.resetAt = new Date().toISOString(); r.run = null;
      });
      if (!prior.length) throw new Error('Nothing to reset: this applicant has no exam on file.');
      d._prior = prior.join(' | ') + (d.reason ? ' · reason: ' + d.reason : '');
      demoSave(db); return { ok: true, reset: prior.length };
    }
    if (action === 'results.list') {
      demoNeed('Team Lead');
      return { ok: true, results: db.results.filter(function (r) { return r.date === d.date; }) };
    }
    if (action === 'results.verify') {
      demoNeed('Team Lead');
      db.results.forEach(function (r) {
        if (r.id === d.id) {
          if (d.undo) { r.status = 'Reported'; r.verifiedBy = ''; r.verifiedAt = null; }
          else { r.status = 'Verified'; r.verifiedBy = me.call; r.verifiedAt = new Date().toISOString(); }
        }
      });
      var vr = db.results.filter(function (r) { return r.id === d.id; })[0], pub = [];
      if (vr && !d.undo && !vr.published) { vr.published = true; pub = ['Demo: would post to the ' + vr.slot + ' chat and fill the APL and PARC day sheets']; }
      demoSave(db); return { ok: true, published: pub };
    }
    if (action === 'phonebook.list') {
      demoNeed('Team Lead');
      return { ok: true, contacts: db.manifest.map(publicContact) };
    }
    if (action === 'manifest.list') {
      demoNeed('Admin');
      return { ok: true, manifest: db.manifest.map(function (v) { return Object.assign({}, v, { sessions90: sessions90(db, v.call) }); }) };
    }
    if (action === 'exam.ids') {
      var eb = db.bookings.filter(function (b) { return b.id === d.bookingId; })[0];
      if (!eb) throw new Error('That booking was not found.');
      if (rank(me.role) < 1 && eb.date !== centralDate()) throw new Error('FRN and PIN open only for an applicant booked today.');
      return { ok: true, frn: eb.frn, pin: eb.pin };
    }
    if (action === 'profile.get' || action === 'profile.save') {
      var mine = db.manifest.filter(function (x) { return x.call === me.call; })[0];
      if (action === 'profile.save') {
        if (d.tz != null) mine.tz = d.tz;
        if (d.tzLocal != null) mine.tzLocal = d.tzLocal === true;
        if (d.telegram != null) mine.telegram = d.telegram && d.telegram[0] !== '@' ? '@' + d.telegram : d.telegram;
        if (d.notify) mine.notify = d.notify;
        demoSave(db);
      }
      return { ok: true, profile: { call: mine.call, name: mine.name, role: mine.role, status: mine.status, tz: mine.tz, tzLocal: !!mine.tzLocal, telegram: mine.telegram,
        email: mine.email, mobile: mine.phone, home: '', hoip: '', onRoster: true, telegramLinked: true,
        notify: mine.notify || NOTIFY_DEFAULT, priorities: ['Routine', 'Soon', 'Urgent'] } };
    }
    if (action === 'history.list') {
      demoNeed('Admin');
      return { ok: true, history: (db.history || []).filter(function (x) { return x.call === d.call; }).reverse() };
    }
    if (action === 'manifest.sendpin') {
      demoNeed('Admin');
      var sp = db.manifest.filter(function (x) { return x.call === d.call; })[0];
      if (!sp) throw new Error(d.call + ' is not on the manifest.');
      if (sp.status === 'Inactive') throw new Error(d.call + ' is Inactive. Reactivate them first.');
      sp.hasPin = true; demoSave(db);
      return { ok: true, sentTo: sp.email.charAt(0) + '***@e***.org' };
    }
    if (action === 'manifest.save') {
      demoNeed('Admin');
      var v = d.ve, j = db.manifest.findIndex(function (x) { return x.call === (d.originalCall || v.call); });
      if (!d.originalCall && j >= 0) throw new Error(v.call + ' is already on the manifest.');
      var keep = j >= 0 ? db.manifest[j] : { added: centralDate(), hasPin: false };
      var self = j >= 0 && keep.call === me.call, isOL = me.role === 'Overlord';
      var deact = j >= 0 && v.status === 'Inactive' && keep.status !== 'Inactive';
      if (self && deact) throw new Error('You cannot deactivate your own account.');
      if (!isOL) {
        if (self && (v.role !== keep.role || v.status !== keep.status)) throw new Error('You cannot change your own role or status.');
        if (j >= 0 && !self && rank(keep.role) >= rank(me.role)) throw new Error('Only a higher role can edit a ' + keep.role + '.');
        if (!self && v.role !== keep.role && rank(v.role) >= rank(me.role)) throw new Error('Only an Overlord can make someone ' + v.role + '.');
        if (deact) throw new Error('Only an Overlord can deactivate a VE.');
        if (keep.roleSetBy && v.role !== keep.role) throw new Error('An Overlord set this role; only an Overlord can change it.');
      }
      if (j >= 0 && keep.role === 'Overlord' && keep.status !== 'Inactive' && (v.role !== 'Overlord' || v.status === 'Inactive') &&
          !db.manifest.some(function (x) { return x.call !== keep.call && x.role === 'Overlord' && x.status !== 'Inactive'; }))
        throw new Error('That would leave no active Overlord.');
      ['name', 'role', 'status', 'phone', 'email', 'notes'].forEach(function (f) {
        if (j >= 0 && String(keep[f] || '') !== String(v[f] || ''))
          (db.history = db.history || []).push({ at: new Date().toISOString(), call: v.call, field: f, old: keep[f] || '', 'new': v[f] || '', by: me.call });
      });
      var next = Object.assign({}, keep, v);
      if (v.status === 'Candidate') next.status = 'Active';
      next.exception = v.exception ? keep.exception || me.call + ' ' + centralDate() : '';
      delete next.roleFollowsChats;
      if (isOL && v.roleFollowsChats === true) next.roleSetBy = '';
      else if (isOL && (v.role !== (keep.role || 'VE') || (v.roleFollowsChats === false && !keep.roleSetBy))) next.roleSetBy = me.call + ' ' + centralDate();
      if (d.pin) next.hasPin = true;
      if (j >= 0) db.manifest[j] = next; else db.manifest.push(next);
      demoSave(db); return { ok: true };
    }
    if (action === 'pageout.list') {
      demoNeed('Admin');
      return { ok: true, pageouts: db.pageouts.slice().sort(function (a, b) { return b.sent < a.sent ? -1 : 1; }) };
    }
    if (action === 'pageout.send') {
      demoNeed('Admin');
      var po = Object.assign({ id: uid(), sent: new Date().toISOString(), by: me.call, responses: {} }, d.pageout);
      db.pageouts.push(po); demoSave(db);
      // Simulate a couple of VEs answering, so the log shows how replies arrive.
      setTimeout(function () {
        var db2 = demoDb(), p = db2.pageouts.filter(function (x) { return x.id === po.id; })[0];
        if (!p) return;
        p.recipients.slice(0, 3).forEach(function (c, k) { p.responses[c] = k === 1 ? 'no' : 'yes'; });
        demoSave(db2);
        if (!$('panel-pageout').hidden) loadPageouts();
      }, 5000);
      return { ok: true, id: po.id, delivered: d.pageout.recipients.length, skipped: [] };
    }
    throw new Error('Unknown action: ' + action);
  }

  /* --------------------------------------------------------- sign in / out */
  function showSignedIn() {
    $('vp-signin').hidden = true;
    $('vp-app').hidden = false;
    $('vp-signout').hidden = DEMO;
    var who = $('vp-who');
    who.hidden = false;
    var cls = me.role === 'Overlord' ? 'vp-role--overlord' : me.role === 'Admin' ? 'vp-role--admin' : me.role === 'Team Lead' ? 'vp-role--lead' : '';
    who.innerHTML = '<strong>' + esc(me.call) + '</strong> <span class="vp-role ' + cls + '">' + esc(me.role) + '</span>' +
      (me.realRole && me.realRole !== me.role ? ' <span class="dash-tag">Overlord, viewing as ' + esc(me.role) + '</span>' : '');
    // Only an Overlord gets View as (the server checks it too, and can only lower a role).
    var va = $('vp-viewas');
    if (va) { va.hidden = DEMO || me.realRole !== 'Overlord'; $('vp-viewas-role').value = me.realRole === me.role ? '' : me.role; }
    document.querySelectorAll('[data-demo-role]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-demo-role') === me.role));
    });
    document.querySelectorAll('.vp-tab').forEach(function (t) {
      t.hidden = rank(me.role) < rank(t.getAttribute('data-min-role'));
    });
    var current = document.querySelector('.vp-tab[aria-selected="true"]');
    if (!current || current.hidden) selectTab($('tab-session'));
    else selectTab(current);
    if (rank(me.role) >= 1) refreshBoardCount();
    if (rank(me.role) >= 2) { refreshManifestCount(); loadCalendar(); } else { calState = null; renderCalChip(); }
    // Everyone starts as VELP (owner, 2026-12-09) until they choose another function.
    if (!myPick.get()) { myPick.set('VELP'); onMyFunc(); }
    pickLocalTz(); tick();
    renderInfo();
  }
  function showSignIn(msg) {
    $('vp-app').hidden = true;
    $('vp-who').hidden = true;
    $('vp-signout').hidden = true;
    $('vp-signin').hidden = false;
    say($('vp-signin-status'), msg || '', msg ? 'error' : '');
    $('vp-call').focus();
  }
  function signOut(msg) {
    token = null; me = null; viewAs = ''; store.del(SS, 'vp-viewas');
    store.del(SS, 'vp-token'); store.del(LS, 'vp-token');
    showSignIn(msg);
  }
  $('vp-signin-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var c = $('vp-call').value.trim().toUpperCase(), p = $('vp-pin').value.trim();
    if (!c || !p) { say($('vp-signin-status'), 'Enter your call sign and PIN.', 'error'); return; }
    say($('vp-signin-status'), 'Signing in…');
    call('signin', { call: c, pin: p }).then(function (res) {
      token = res.token; me = res.user; viewAs = ''; store.del(SS, 'vp-viewas');
      store.set(SS, 'vp-token', token);
      if (settings.remember) store.set(LS, 'vp-token', token);
      $('vp-pin').value = '';
      showSignedIn();
      if (!settings.keepSession) sessionDefaults();
    }).catch(function (err) { say($('vp-signin-status'), err.message, 'error'); });
  });
  $('vp-signout').addEventListener('click', function () { logEvent('signout', 'Signed out', ''); signOut(); });

  $('vp-viewas-role').addEventListener('change', function () {
    var want = $('vp-viewas-role').value, was = me ? me.role : '';
    viewAs = want; store.set(SS, 'vp-viewas', want);
    call('me').then(function (res) {
      me = res.user;
      logEvent('viewas', want ? 'Viewing as ' + want : 'Back to own view', 'from ' + was);
      showSignedIn();
      if (!$('panel-session').hidden) loadSchedule();
    }).catch(function (err) { say($('vp-checkin-status'), err.message, 'error'); });
  });

  if (DEMO) {
    $('vp-demo').hidden = false;
    document.querySelectorAll('[data-demo-role]').forEach(function (b) {
      b.addEventListener('click', function () {
        store.set(LS, 'vp-demo-role', b.getAttribute('data-demo-role'));
        call('me').then(function (res) {
          me = res.user;
          var db = demoDb();
          (db.audit = db.audit || []).push({ at: new Date().toISOString(), call: me.call, name: me.name, role: me.role, action: 'signin', what: 'Signed in', details: 'demo: View as ' + me.role });
          demoSave(db);
          showSignedIn();
        });
      });
    });
    $('vp-demo-reset').addEventListener('click', function () {
      store.del(LS, 'vp-demo-db');
      demoDb();
      refreshActive();
      if (rank(me.role) >= 1) refreshBoardCount();
      if (rank(me.role) >= 2) refreshManifestCount();
    });
  }

  /* --------------------------- Overlord History tab and the Exam Notes window */
  // Added from here so the page needs no change of its own (owner, 2026-12-09).
  (function addHistoryTab() {
    if ($('tab-history')) return;
    var after = $('tab-activity');
    after.insertAdjacentHTML('afterend', '<button type="button" class="vp-tab" role="tab" id="tab-history" aria-controls="panel-history" aria-selected="false" data-min-role="Overlord" hidden>History</button>');
    $('panel-activity').insertAdjacentHTML('afterend',
      '<section class="vp-panel" id="panel-history" role="tabpanel" aria-labelledby="tab-history" tabindex="-1" hidden>' +
      '<div class="vp-toolbar">' +
        '<div class="vp-field"><label class="dash-label" for="vp-his-from">From</label><input class="dash-input" id="vp-his-from" type="date"></div>' +
        '<div class="vp-field"><label class="dash-label" for="vp-his-to">To</label><input class="dash-input" id="vp-his-to" type="date"></div>' +
        '<div class="vp-field"><label class="dash-label" for="vp-his-src">Record</label><select class="dash-input dash-select" id="vp-his-src">' +
          '<option value="">All Records</option><option value="note">Exam Notes</option><option value="activity">Portal Activity</option>' +
          '<option value="profile">VE Profile Changes</option><option value="sheet">Applicant Sheet Changes (Bot)</option></select></div>' +
        '<div class="vp-field"><label class="dash-label" for="vp-his-ve">By</label><select class="dash-input dash-select" id="vp-his-ve"><option value="">Everyone</option></select></div>' +
        '<div class="vp-field" style="flex:1 1 14rem"><label class="dash-label" for="vp-his-q">Search</label>' +
          '<input class="dash-input" id="vp-his-q" type="search" placeholder="Applicant, call sign, note, change…" autocomplete="off"></div>' +
        '<div class="vp-toolbar__end"><span class="vp-sync" id="vp-his-sync" role="status" aria-live="polite"></span>' +
          '<button type="button" class="btn" id="vp-his-refresh">Refresh</button><button type="button" class="btn" id="vp-his-export">Export CSV</button></div>' +
      '</div>' +
      '<div class="dash-card"><div class="dash-card__head"><h2 id="vp-his-h">History</h2><span><span class="vp-role vp-role--overlord">Overlord view</span> <span class="dash-tag" id="vp-his-tag"></span></span></div>' +
        '<div class="vp-table-wrap vp-act-wrap"><table class="vp-table vp-table--stack" aria-labelledby="vp-his-h">' +
          '<thead><tr><th scope="col">When (CT)</th><th scope="col">Record</th><th scope="col">By</th><th scope="col">What</th><th scope="col">Details</th></tr></thead>' +
          '<tbody id="vp-his-body"></tbody></table></div>' +
        '<p class="dash-hint">Every Exam Note, every portal action, every change to a VE profile, and every change the PARC bot made to the Applicants tab, with who made it and when. ' +
          'Nothing here can be edited or deleted from the portal.</p></div></section>');
    document.body.insertAdjacentHTML('beforeend',
      '<dialog class="dash-dialog vp-dialog--wide" id="vp-notes" aria-labelledby="vp-notes-h">' +
        '<div class="dash-card__head"><h2 id="vp-notes-h">Exam Notes</h2></div>' +
        '<p class="dash-hint" id="vp-notes-sub"></p>' +
        '<ol class="vp-obs__list" id="vp-notes-list"></ol>' +
        '<label class="dash-label" for="vp-notes-text">Add a Note</label>' +
        '<textarea class="dash-input vp-obs__text" id="vp-notes-text" rows="3" maxlength="1000" placeholder="Saved to the exam record and the Applicants sheet with your call sign, name and the time."></textarea>' +
        '<p class="dash-status" id="vp-notes-status" role="status" aria-live="polite"></p>' +
        '<div class="dash-row"><button type="button" class="btn" id="vp-notes-add">Add Note</button>' +
          '<button type="button" class="btn btn--primary" id="vp-notes-close">Close</button></div>' +
      '</dialog>');
    // The Applicant window (Session Board) can add notes too, before or after the exam.
    var crewObs = $('vp-crew-obs');
    if (crewObs) crewObs.insertAdjacentHTML('afterend',
      '<div class="vp-crew__note"><label class="sr-only" for="vp-crew-note">New exam note</label>' +
      '<textarea class="dash-input vp-obs__text" id="vp-crew-note" rows="2" maxlength="1000" placeholder="Add a note to this exam. Saved with your call sign, name and the time."></textarea>' +
      '<button type="button" class="btn" id="vp-crew-note-add">Add Note</button></div>');
  })();

  /* ------------------------------------------------------------------ tabs */
  var tabs = Array.prototype.slice.call(document.querySelectorAll('.vp-tab'));
  function selectTab(tab) {
    tabs.forEach(function (t) {
      var on = t === tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      $(t.getAttribute('aria-controls')).hidden = !on;
    });
    refreshActive();
  }
  function refreshActive() {
    if (!me) return;
    var id = (document.querySelector('.vp-tab[aria-selected="true"]') || {}).id;
    if (id === 'tab-session') { loadSchedule(); loadObs(); }
    if (id === 'tab-board') loadBoard();
    if (id === 'tab-phonebook') loadPhonebook();
    if (id === 'tab-manifest') loadManifest();
    if (id === 'tab-pageout') { loadPageoutForm(); loadPageouts(); }
    if (id === 'tab-calendar') loadCalendar();
    if (id === 'tab-activity') loadActivity();
    if (id === 'tab-history') loadHistory();
    if (id === 'tab-profile') loadProfile();
  }
  tabs.forEach(function (t) {
    t.addEventListener('click', function () { selectTab(t); });
    t.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      var vis = tabs.filter(function (x) { return !x.hidden; });
      var i = vis.indexOf(t) + (e.key === 'ArrowRight' ? 1 : -1);
      var n = vis[(i + vis.length) % vis.length];
      selectTab(n); n.focus();
    });
  });

  /* ---------------------------------------------------------- theme, clocks */
  function isDark() {
    var t = document.documentElement.getAttribute('data-theme');
    return t ? t === 'dark' : window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches;
  }
  function syncThemeBtn() { $('dash-theme').setAttribute('aria-pressed', String(isDark())); }
  $('dash-theme').addEventListener('click', function () {
    var t = isDark() ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', t);
    try { localStorage.setItem('parc-theme', t); } catch (e) {}
    try { window.dispatchEvent(new CustomEvent('parc-themechange', { detail: t })); } catch (e) {}
    syncThemeBtn();
  });
  syncThemeBtn();

  /*
   * If this computer's clock is wrong, the portal goes by the server's clock:
   * every server answer carries its time, and the clocks and shared stopwatches
   * use the difference. A difference under 20 seconds is ignored.
   */
  var clockSkew = 0;
  function nowMs() { return Date.now() + clockSkew; }
  function noteServerTime(server, sent, got) {
    if (got - sent > 10000) return;                    // too slow an answer to judge by
    var off = server - (sent + got) / 2;
    clockSkew = Math.abs(off) < 20000 ? 0 : Math.round(off);
    var n = $('vp-clock-skew');
    if (n) {
      n.hidden = !clockSkew;
      var m = Math.round(Math.abs(clockSkew) / 60000);
      n.textContent = 'This computer\'s clock is ' + (m ? m + ' min' : Math.round(Math.abs(clockSkew) / 1000) + ' s') + (clockSkew > 0 ? ' slow' : ' fast') + '. Corrected.';
    }
  }
  var fmtCache = {};
  function fmt(tz, opts) {
    var k = tz + JSON.stringify(opts);
    return fmtCache[k] || (fmtCache[k] = new Intl.DateTimeFormat('en-US', Object.assign({ timeZone: tz }, opts)));
  }
  var deviceTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  /** VE Local Time: the zone the VE chose in Workspace Settings, otherwise this device's. */
  function validTz(tz) { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch (e) { return false; } }
  var localTz = settings.tz && validTz(settings.tz) ? settings.tz : deviceTz;
  /* My Settings' time zone names as zones; "Other" has none. My Settings is kept on the
     server, so a VE who ticks "Use this time zone for VE Local Time" keeps it on every
     browser and reload (W3VF, 2026-12-09). Otherwise Workspace Settings, then the device. */
  var PROFILE_TZ = { Eastern: 'America/New_York', Central: 'America/Chicago', Mountain: 'America/Denver', Arizona: 'America/Phoenix',
    Pacific: 'America/Los_Angeles', Alaska: 'America/Anchorage', Hawaii: 'Pacific/Honolulu' };
  function profileTz() { return (me && me.tzLocal && PROFILE_TZ[me.tz]) || ''; }
  function pickLocalTz() { localTz = profileTz() || (settings.tz && validTz(settings.tz) ? settings.tz : deviceTz); }
  function tzAbbr(tz, d) {
    var p = fmt(tz, { timeZoneName: 'short' }).formatToParts(d).filter(function (x) { return x.type === 'timeZoneName'; })[0];
    return p ? p.value : '';
  }
  function tick() {
    var d = new Date(nowMs());
    var hms = function (tz) { return fmt(tz, { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(d); };
    var ymd = function (tz) { return fmt(tz, { year: 'numeric', month: '2-digit', day: '2-digit' }).format(d); };
    var parcDay = ymd(CENTRAL);
    if (me) followClock();
    $('vp-clock-date').textContent = fmt(CENTRAL, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(d);
    [['central', CENTRAL], ['local', localTz], ['utc', 'UTC']].forEach(function (c) {
      var t = $('dash-' + c[0] + '-time');
      // PARC Time and Zulu are 24-hour. VE Local Time leads with 12-hour, 24-hour under it.
      if (c[0] === 'local') {
        t.textContent = fmt(c[1], { hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true }).format(d);
        $('dash-local-alt').textContent = hms(c[1]) + ' (24 h)';
      } else t.textContent = hms(c[1]) + (c[0] === 'utc' ? 'Z' : '');
      t.setAttribute('datetime', d.toISOString());
      var zone = $('dash-' + c[0] + '-zone');
      if (zone) {
        zone.textContent = tzAbbr(c[1], d) + (c[0] === 'local' && localTz !== deviceTz ? ' · set' : '');
        zone.title = c[1] + (c[0] === 'local' ? (profileTz() ? ' (from My Settings)' : settings.tz ? ' (chosen in Settings)' : ' (this device)') : '');
      }
      // Show a day only where it is not PARC's day, e.g. UTC after 6 PM Central.
      $('dash-' + c[0] + '-day').textContent = ymd(c[1]) === parcDay ? '' : fmt(c[1], { weekday: 'short', month: 'short', day: 'numeric' }).format(d);
    });
    swRender();
    tickLive();
    tickTMinus();
    tkTick();
    saTick();
    if (boardHasRunning && !$('panel-board').hidden) renderBoard();
  }

  /* ------------------------------------------------------ session workspace */
  var ws = store.get(wsArea(), 'vp-ws', null) || {};
  ws.sw = ws.sw || { acc: 0, since: null };
  function saveWs() { store.set(wsArea(), 'vp-ws', ws); }

  var el = {
    date: $('vp-session-date'), slot: $('vp-session-slot'), myRoom: $('vp-my-room'), myFunc: $('vp-my-func'),
    examFunc: $('vp-exam-func'), examRoom: $('vp-exam-room'), meta: $('vp-now-meta'),
    applicant: $('dash-applicant'), score: $('dash-score'), scoreLabel: $('dash-score-label'),
    swTime: $('dash-sw-time'), swState: $('dash-sw-state'), swToggle: $('dash-sw-toggle'), swReset: $('dash-sw-reset'),
    status: $('dash-status'), last: $('dash-last'), copyLast: $('dash-copy-last'), notes: $('dash-notes'), sync: $('vp-sync'),
    sq: $('vp-sq'), sqOther: $('vp-sq-other'), sqFrom: $('vp-sq-from'), age: $('vp-age')
  };
  /** Age for the copied result: the number if under 19, otherwise "--". */
  function ageOut(a) { a = parseInt(a, 10); return a > 0 && a < 19 ? String(a) : '--'; }
  function sqValue() {
    if (el.sq.value !== 'OTHER') return el.sq.value;
    var t = el.sqOther.value.trim();
    return t ? 'OTHER:' + t : '';
  }
  function syncSq() {
    var other = el.sq.value === 'OTHER';
    el.sq.classList.toggle('is-needed', !el.sq.value);
    el.sqOther.hidden = !other;
    el.sqOther.classList.toggle('is-needed', other && !el.sqOther.value.trim());
    el.sqFrom.hidden = !ws.sqFrom;
    el.sqFrom.textContent = ws.sqFrom ? 'Entered by ' + ws.sqFrom + '. Change it if the applicant says otherwise.' : '';
    if (typeof renderInfo === 'function' && $('vp-info-body')) renderInfo();
  }
  function setSq(v, from) {
    v = String(v || '');
    ws.sq = v; ws.sqFrom = v ? (from || '') : '';
    if (v.indexOf('OTHER:') === 0) { el.sq.value = 'OTHER'; el.sqOther.value = v.slice(6); }
    else { el.sq.value = SQ.some(function (x) { return x[0] === v; }) ? v : ''; el.sqOther.value = ''; }
    syncSq();
  }
  fillSelect(el.slot, SESSIONS.map(function (s) { return [s[0], sessionLabel(s[0])]; }));
  fillSelect(el.myRoom, ROOM_OPTS);
  fillSelect(el.examRoom, ROOM_OPTS);
  fillSelect(el.myFunc, FUNC_OPTS, 'Choose…');
  fillSelect(el.examFunc, FUNC_OPTS, 'Same as session');
  // The date and session come from the clock (owner, 2026-12-09); only an applicant still
  // loaded keeps the day and session they were loaded under, since their result is filed there.
  ws.slot = slotCode(ws.slot);
  var held = (ws.bookingId || ws.recId) && ws.date >= centralDate(new Date(Date.now() - 86400000)) && SESSION_NAME[ws.slot];
  el.date.value = held ? ws.date : centralDate();
  el.slot.value = held ? ws.slot : defaultSlot();
  var clockAt = centralDate() + '|' + defaultSlot();
  /**
   * When the clock passes into another session (or day), the Exam screen moves to it,
   * unless an applicant is loaded. A VE may look at another session in between.
   */
  function followClock(force) {
    var now = centralDate() + '|' + defaultSlot();
    if (now === clockAt && !force) return;
    clockAt = now;
    if (ws.bookingId || ws.recId) return;
    var p = now.split('|');
    if (el.date.value === p[0] && el.slot.value === p[1]) return;
    var newDay = el.date.value !== p[0];
    el.date.value = p[0]; el.slot.value = p[1];
    jumpPending = true;
    if (newDay) loadSchedule(); else { renderSchedule(); renderInfo(); }
  }
  el.myRoom.value = ROOMS.indexOf(ws.myRoom) >= 0 ? ws.myRoom : 'RM0';
  /**
   * A function select with MULTI: choosing MULTI shows a tick box for every
   * function, and the value becomes the ticked codes joined with "+".
   */
  function funcPicker(sel, box, onChange) {
    box.insertAdjacentHTML('beforeend', '<div class="vp-multi__boxes">' + FUNCS.map(function (f) {
      return '<label class="vp-chip" title="' + esc(f[1]) + '"><input type="checkbox" value="' + f[0] + '"><span>' + f[0] + '</span>' +
        '<span class="vp-chip__name">' + esc(f[1]) + '</span></label>';
    }).join('') + '</div>');
    var boxes = box.querySelectorAll('input[type="checkbox"]');
    function sync() { box.hidden = sel.value !== 'MULTI'; }
    var api = {
      get: function () {
        if (sel.value !== 'MULTI') return sel.value;
        return Array.prototype.filter.call(boxes, function (b) { return b.checked; }).map(function (b) { return b.value; }).join('+');
      },
      set: function (v) {
        var l = funcList(v);
        if (l.length > 1 || v === 'MULTI') sel.value = 'MULTI'; else sel.value = l[0] || '';
        Array.prototype.forEach.call(boxes, function (b) { b.checked = l.length > 1 && l.indexOf(b.value) >= 0; });
        sel.dataset.was = sel.value === 'MULTI' ? '' : sel.value;
        sync();
      },
      multi: function () { return sel.value === 'MULTI'; }
    };
    sel.addEventListener('change', function () {
      // Going to MULTI keeps the function already chosen ticked.
      if (sel.value === 'MULTI' && !api.get() && sel.dataset.was) {
        Array.prototype.forEach.call(boxes, function (b) { b.checked = b.value === sel.dataset.was; });
      }
      sel.dataset.was = sel.value === 'MULTI' ? '' : sel.value;
      sync(); if (onChange) onChange();
    });
    box.addEventListener('change', function () { if (onChange) onChange(); });
    return api;
  }
  // The Sign button is gone (owner, 2026-12-07): VELP says a VE will sign. An old saved "sign" becomes VELP.
  var myPick = funcPicker(el.myFunc, $('vp-my-multi'), function () { onMyFunc(); });
  myPick.set(funcWithSign(ws.myFunc, ws.mySign));
  el.examRoom.value = ROOMS.indexOf(ws.examRoom) >= 0 ? ws.examRoom : el.myRoom.value;
  var examPick = funcPicker(el.examFunc, $('vp-exam-multi'), function () { onExamFunc(); });
  examPick.set(funcWithSign(ws.examFunc, ws.examFunc && ws.examSign));
  el.applicant.value = ws.applicant || '';
  el.age.value = ws.age == null ? '' : ws.age;
  el.age.addEventListener('input', function () {
    ws.age = el.age.value === '' ? null : +el.age.value; el.age.removeAttribute('aria-invalid'); saveWs();
  });
  el.age.addEventListener('change', function () { if (ws.recId) reportProgress(); });
  el.score.value = ws.score == null ? '' : ws.score;
  el.notes.value = ws.notes || '';
  el.last.value = ws.last || '';
  el.copyLast.disabled = !ws.last;
  qsa('input[name="dash-exam"]').forEach(function (r) { r.checked = r.value === (ws.exam || 'KT'); });

  setSq(ws.sq, ws.sqFrom);
  function onSq() {
    ws.sq = sqValue(); ws.sqFrom = '';
    el.sq.removeAttribute('aria-invalid'); el.sqOther.removeAttribute('aria-invalid');
    syncSq(); saveWs();
  }
  el.sq.addEventListener('change', function () {
    onSq();
    if (el.sq.value === 'OTHER') el.sqOther.focus();
    if (ws.recId) reportProgress();
  });
  el.sqOther.addEventListener('input', onSq);
  el.sqOther.addEventListener('change', function () { if (ws.recId) reportProgress(); });
  function exam() { return (qs('input[name="dash-exam"]:checked') || {}).value || 'KT'; }
  function syncExam() {
    var x = EXAMS[exam()];
    el.scoreLabel.textContent = 'Correct / ' + x.out;
    el.score.max = x.out;
    ws.exam = exam(); saveWs();
  }
  syncExam();

  ['date', 'slot', 'applicant', 'score', 'notes'].forEach(function (k) {
    el[k].addEventListener('input', function () {
      ws[k] = k === 'score' ? (el.score.value === '' ? null : +el.score.value) : el[k].value;
      if (k === 'score') el.score.removeAttribute('aria-invalid');
      saveWs();
    });
    el[k].addEventListener('change', function () {
      if ((k === 'applicant' || k === 'date' || k === 'slot') && ws.recId) reportProgress();
    });
  });
  qsa('input[name="dash-exam"]').forEach(function (r) {
    r.addEventListener('change', function () { syncExam(); if (ws.recId) reportProgress(); });
  });

  function swElapsed() { return (ws.sw.acc || 0) + (ws.sw.since ? (Date.now() - ws.sw.since) / 1000 : 0); }
  function swRender() {
    var running = !!ws.sw.since, e = swElapsed();
    el.swTime.textContent = fmtDur(e);
    el.swState.textContent = running ? 'Running' : e > 0 ? 'Paused' : 'Ready';
    el.swToggle.textContent = running ? 'Pause' : e > 0 ? 'Resume' : 'Start Stopwatch';
    el.swReset.disabled = running || e === 0;
    if ($('dash-sw-set')) { $('dash-sw-set').disabled = running; $('dash-sw-apply').disabled = running; }
  }
  /** "12:30", "1:02:05" or whole minutes ("12") -> seconds; null if it cannot be read. */
  function parseDur(t) {
    t = String(t || '').trim();
    var m = /^(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)$/.exec(t);
    if (m) return (+(m[1] || 0)) * 3600 + +m[2] * 60 + +m[3];
    return /^\d{1,3}$/.test(t) ? +t * 60 : null;
  }
  // BUG-03 / FR-04: a time typed by hand when the stopwatch was not used. Logged, and shown on the Board.
  if ($('dash-sw-set-form')) $('dash-sw-set-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var input = $('dash-sw-set'), sec = parseDur(input.value);
    if (sec == null || sec <= 0 || sec > 4 * 3600) {
      input.setAttribute('aria-invalid', 'true'); input.focus();
      say(el.status, 'Enter the exam time as minutes and seconds, for example 12:30.', 'error');
      return;
    }
    input.removeAttribute('aria-invalid');
    var was = swElapsed();
    ws.sw = { acc: sec, since: null }; ws.timeTyped = true;
    logEvent('stopwatch', 'Set exam time by hand', (el.applicant.value.trim() || 'no name') + ' · ' + exam() + ' · ' + fmtDur(was) + ' to ' + fmtDur(sec));
    input.value = '';
    saveWs(); swRender();
    if (ws.recId) reportProgress();
    say(el.status, 'Exam time set to ' + fmtDur(sec) + '.', 'ok');
  });
  el.swToggle.addEventListener('click', function () {
    var was = ws.sw.since ? 'Paused stopwatch' : swElapsed() > 0 ? 'Resumed stopwatch' : 'Started stopwatch';
    logEvent('stopwatch', was, (el.applicant.value.trim() || 'no name') + ' · ' + exam() + ' · ' + fmtDur(swElapsed()));
    if (ws.sw.since) { ws.sw.acc = swElapsed(); ws.sw.since = null; shareTimer(); }
    else {
      if (swElapsed() === 0) ws.started = new Date().toISOString();   // the exam clock starts here, not at Load
      ws.sw.since = Date.now();
      var first = !ws.recId;
      if (first) { ws.recId = uid(); }
      if (first || ws.reported) reportProgress(); else shareTimer();
      // Timing an applicant puts them in this VE's room on the Room Status Bar.
      if (ws.bookingId) assignMe();
      // A walk-in has no booking: starting the stopwatch puts this VE on the exam's manifest.
      if (first && !ws.bookingId) assignMe(true);
      if (!el.applicant.value.trim()) say(el.status, 'Enter the applicant name so the Team Lead can see who is testing.', 'error');
    }
    saveWs(); swRender();
  });
  el.swReset.addEventListener('click', function () {
    logEvent('stopwatch', 'Reset stopwatch', (el.applicant.value.trim() || 'no name') + ' · ' + exam() + ' · was ' + fmtDur(swElapsed()));
    ws.sw = { acc: 0, since: null }; ws.timeTyped = false; saveWs(); swRender(); shareTimer();
  });
  /** Tell the server the stopwatch moved, so other VEs see it on Session Applicants. */
  function shareTimer() {
    if (!ws.recId || ws.reported) return;
    // Not on the server yet: the queued report carries the stopwatch with it.
    if (outbox.some(function (r) { return r.id === ws.recId; })) { reportProgress(); return; }
    call('exam.timer', { id: ws.recId, acc: Math.round(ws.sw.acc || 0), since: ws.sw.since ? ws.sw.since + clockSkew : null })
      .catch(function () { reportProgress(); });
  }

  /* Results waiting to reach the server: kept until it confirms them. */
  var outbox = store.get(LS, 'vp-outbox', []);
  function currentRec(status) {
    var x = EXAMS[exam()], score = el.score.value === '' ? null : +el.score.value;
    var rec = {
      id: ws.recId, date: el.date.value, slot: resultSlot(), room: el.examRoom.value, func: myExamFunc(),
      applicant: el.applicant.value.trim(), exam: exam(), started: ws.started || new Date().toISOString(),
      elapsed: status === 'In progress' ? null : Math.round(swElapsed()), score: status === 'In progress' ? null : score,
      out: x.out, status: status, bookingId: ws.bookingId || '', scheduled: ws.scheduled || '', sq: sqValue(),
      age: el.age.value === '' ? null : +el.age.value, timeTyped: !!ws.timeTyped,
      run: status === 'In progress' ? { acc: Math.round(ws.sw.acc || 0), since: ws.sw.since ? ws.sw.since + clockSkew : null } : null
    };
    if (rec.score != null) rec.passed = rec.score >= x.pass;
    if (status === 'Reported') rec.reported = new Date().toISOString();
    return rec;
  }
  function queue(rec) {
    // A Save + Copy that has not gone yet keeps its "send to Telegram" mark when a later
    // edit replaces it in the outbox, so the post is never lost.
    if (outbox.some(function (r) { return r.id === rec.id && r.post; }) && rec.status === 'Reported') rec.post = true;
    outbox = outbox.filter(function (r) { return r.id !== rec.id; });
    outbox.push(rec);
    store.set(LS, 'vp-outbox', outbox);
    flush();
  }
  var flushing = false;
  function flush() {
    if (flushing || !outbox.length || !me) return;
    flushing = true;
    say(el.sync, 'Sending to the Team Lead…');
    var rec = outbox[0];
    (rec.drop ? call('results.drop', { id: rec.id }) : call('results.upsert', { rec: rec })).then(function (res) {
      // Remove the record just sent, not outbox[0]: a newer version of it (or the report itself)
      // may have replaced it while it was on its way, and that one still has to go.
      outbox = outbox.filter(function (r) { return r !== rec; }); store.set(LS, 'vp-outbox', outbox);
      flushing = false;
      if (outbox.length) flush();
      else say(el.sync, rec.drop ? '' : rec.status === 'In progress' ? '✓ Team Lead sees: in progress'
        : '✓ Reported to the Team Lead' + (res && res.posted ? ' · ' + res.posted : ''), rec.drop ? '' : 'ok');
      if (!$('panel-session').hidden) loadSchedule();
    }).catch(function (err) {
      flushing = false;
      if (err && err.code === 'reset') {
        // An Admin reset this exam. Drop the stale report; the VE starts over.
        outbox = outbox.filter(function (r) { return r.id !== rec.id; }); store.set(LS, 'vp-outbox', outbox);
        if (ws.recId === rec.id) { ws.recId = null; ws.started = null; ws.reported = false; ws.sw = { acc: 0, since: null }; saveWs(); swRender(); }
        say(el.sync, err.message, 'error');
        if (outbox.length) flush();
        if (!$('panel-session').hidden) loadSchedule();
        return;
      }
      say(el.sync, 'Not reported yet. Retrying…', 'error');
    });
  }
  setInterval(flush, 30000);
  window.addEventListener('online', flush);
  /** Anything done on this applicant beyond loading them: stopwatch, a typed time or a score. */
  function examStarted() { return !!(ws.sw.since || swElapsed() > 0 || el.score.value.trim() !== ''); }
  function reportProgress() {
    if (!ws.recId) return;
    queue(currentRec(ws.reported ? 'Reported' : 'In progress'));
  }

  $('dash-save').addEventListener('click', function () {
    var x = EXAMS[exam()], raw = el.score.value.trim(), score = +raw;
    if (raw === '' || !Number.isInteger(score) || score < 0 || score > x.out) {
      el.score.setAttribute('aria-invalid', 'true'); el.score.focus();
      say(el.status, 'Enter the number correct, 0 to ' + x.out + '.', 'error');
      return;
    }
    if (!el.applicant.value.trim()) {
      el.applicant.setAttribute('aria-invalid', 'true'); el.applicant.focus();
      say(el.status, 'Enter the applicant name before reporting.', 'error');
      return;
    }
    el.applicant.removeAttribute('aria-invalid');
    var ageRaw = el.age.value.trim();
    if (ageRaw !== '' && !(/^\d{1,3}$/.test(ageRaw) && +ageRaw >= 1 && +ageRaw <= 120)) {
      el.age.setAttribute('aria-invalid', 'true'); el.age.focus();
      say(el.status, 'Check the age, or leave it blank for an adult.', 'error');
      return;
    }
    if (!sqValid(sqValue())) {
      var needText = el.sq.value === 'OTHER';
      (needText ? el.sqOther : el.sq).setAttribute('aria-invalid', 'true');
      (needText ? el.sqOther : el.sq).focus();
      say(el.status, needText ? 'Enter where the applicant heard about PARC (SQ Other).' : 'Choose the SQ before saving.', 'error');
      return;
    }
    if (ws.sw.since) { ws.sw.acc = swElapsed(); ws.sw.since = null; }
    if (Math.round(swElapsed()) <= 0) {
      if ($('dash-sw-set')) { $('dash-sw-set').setAttribute('aria-invalid', 'true'); $('dash-sw-set').focus(); }
      say(el.status, 'Enter the exam time (Set Time), or use the stopwatch, before saving.', 'error');
      return;
    }
    if (!ws.recId) { ws.recId = uid(); ws.started = new Date(Date.now() - swElapsed() * 1000).toISOString(); }
    var pass = score >= x.pass;
    // What gets copied and sent: Name | SQ | AGE | Time | Exam | Score
    var copy = [el.applicant.value.trim(), sqText(sqValue()), ageOut(ageRaw), fmtDur(swElapsed()), exam(), score + '/' + x.out].join(' | ');
    // The notes keep the full record.
    var line = utcStamp() + ' | ' + el.applicant.value.trim() + ' | ' + exam() + ' ' + x.name + ' | ' +
      fmtDur(swElapsed()) + ' | ' + score + '/' + x.out + ' ' + (pass ? 'PASS' : 'NOT PASSED') +
      ' | SQ ' + sqText(sqValue()) + ' | Age ' + ageOut(ageRaw) + ' | ' + el.slot.value + ' ' + el.examRoom.value + ' | VE ' + me.call + (myExamFunc() ? ' ' + myExamFunc() : '');
    ws.last = copy; el.last.value = copy; el.copyLast.disabled = false;
    ws.notes = line + (ws.notes ? '\n' + ws.notes : ''); el.notes.value = ws.notes;
    ws.reported = true;
    saveWs(); swRender();
    // Save + Copy sends the line to the session's Telegram chat; the sheets wait for Verify.
    var sendRec = currentRec('Reported'); sendRec.post = true;
    queue(sendRec);
    logEvent('copy-result', 'Copied result', copy);
    copyText(copy).then(function () { say(el.status, 'Saved, reported and copied.', 'ok'); })
      .catch(function () { say(el.status, 'Saved and reported. Copy the result below by hand.', ''); });
  });
  $('dash-new').addEventListener('click', function () {
    if (ws.recId && !ws.reported && examStarted()) {
      ask('Start a new applicant?', '<p>This applicant has not been reported yet. Their row stays on the Team Lead\'s board as in progress.</p>', 'New Applicant')
        .then(function (ok) { if (ok) newApplicant(); });
      return;
    }
    newApplicant();
  });
  function newApplicant() {
    // Loaded but never started: take the in-progress row off the Board instead of leaving it behind.
    if (ws.recId && !ws.reported && !examStarted()) queue({ id: ws.recId, drop: true });
    if (el.applicant.value.trim()) logEvent('new-applicant', 'Cleared for next applicant', el.applicant.value.trim());
    ws.applicant = ''; ws.score = null; ws.recId = null; ws.started = null; ws.reported = false;
    ws.bookingId = ''; ws.scheduled = '';
    setSq('');
    ws.age = null; el.age.value = '';
    ws.meta = null; ws.examSign = null;
    renderMeta(); loadObs();
    ws.sw = { acc: 0, since: null }; ws.timeTyped = false;
    el.applicant.value = ''; el.score.value = '';
    saveWs(); swRender(); say(el.status, ''); say(el.sync, 'Reports to the Team Lead');
    followClock(true);
    el.applicant.focus();
  }
  el.copyLast.addEventListener('click', function () {
    logEvent('copy-result', 'Copied result', el.last.value);
    copyText(el.last.value).then(function () { say(el.status, 'Copied.', 'ok'); })
      .catch(function () { el.last.select(); say(el.status, 'Select the text and copy it by hand.', 'error'); });
  });
  $('dash-export').addEventListener('click', function () {
    download('PARC-exam-log-' + el.date.value + '.txt', el.notes.value || '(no exams saved)');
  });
  $('dash-clear-notes').addEventListener('click', function () {
    var clear = function () { ws.notes = ''; el.notes.value = ''; saveWs(); };
    if (!el.notes.value) return;
    ask('Clear My Exam Log?', '<p>Clear every saved exam from the log in this browser? Export it first if it is needed.</p>', 'Clear Log')
      .then(function (ok) { if (ok) clear(); });
  });


  /* ===================================================== my session strip */
  var work = $('dash-workspace');
  function myExamFunc() { return examPick.get() || myPick.get() || ''; }
  function examKey() { return ws.bookingId || ws.recId || ''; }
  function setToggle(btn, on) { btn.setAttribute('aria-pressed', String(!!on)); }
  $('vp-layout').value = ws.layout || '';

  function checkIn(quiet) {
    var st = $('vp-checkin-status');
    var f = myPick.get();
    if (!f) {
      if (!quiet) {
        say(st, myPick.multi() ? 'Tick the functions you are doing.' : 'Choose your function first.', 'error');
        (myPick.multi() ? $('vp-my-multi').querySelector('input') : el.myFunc).focus();
      }
      return;
    }
    say(st, 'Checking in…');
    call('session.checkin', { date: el.date.value, slot: el.slot.value, room: el.myRoom.value, func: f }).then(function () {
      ws.checkedIn = el.date.value + '|' + el.slot.value; saveWs(); renderReady();
      say(st, '✓ ' + el.slot.value + ' · ' + el.myRoom.value + ' · ' + f, 'ok');
      $('vp-checkin').textContent = 'Update';
    }).catch(function (err) { say(st, err.message, 'error'); });
  }
  function checkedIn() { return ws.checkedIn === el.date.value + '|' + el.slot.value; }
  $('vp-checkin').addEventListener('click', function () { checkIn(false); });
  function onMyFunc() {
    ws.myRoom = el.myRoom.value; ws.myFunc = myPick.multi() ? (myPick.get() || 'MULTI') : myPick.get(); ws.mySign = false;
    if (!ws.recId && !ws.bookingId) { el.examRoom.value = el.myRoom.value; ws.examRoom = el.myRoom.value; }
    saveWs(); applyLayout(); renderInfo(); renderReady();
    if (checkedIn()) checkIn(true);
  }
  el.myRoom.addEventListener('change', onMyFunc);
  /*
   * Keep My Session Settings (owner, 2026-12-09): ticked, a sign-in keeps the room, function
   * and screen last used; clear (the default), every sign-in starts at RM0, VELP and the
   * screen that matches it, Standard. Kept per browser, beside Check In.
   */
  $('vp-checkin').parentNode.insertAdjacentHTML('beforeend', '<label class="dash-check vp-keep-session">' +
    '<input type="checkbox" id="vp-keep-session"> Keep my session settings</label>');
  $('vp-keep-session').checked = !!settings.keepSession;
  $('vp-keep-session').addEventListener('change', function (e) {
    settings.keepSession = e.currentTarget.checked; saveSettings(['keepSession']);
    logEvent('keep-session', settings.keepSession ? 'Keeps session settings' : 'Session settings reset at sign-in', '');
  });
  function sessionDefaults() {
    el.myRoom.value = 'RM0';
    myPick.set('VELP');
    $('vp-layout').value = ''; ws.layout = '';
    onMyFunc();
  }
  if (checkedIn()) { $('vp-checkin').textContent = 'Update'; say($('vp-checkin-status'), '✓ Checked in', 'ok'); }

  /* The screen follows the VE's function: TIME, READ, or everyone else. */
  function layoutFor() {
    var o = $('vp-layout').value;
    if (o) return o === 'main' ? 'main' : o;
    // With several functions, reading wins over timing: the script needs the room.
    var f = funcList(myExamFunc());
    return f.indexOf('READ') >= 0 ? 'read' : f.indexOf('TIME') >= 0 ? 'time' : 'standard';
  }
  function applyLayout() {
    var l = layoutFor();
    if (work.getAttribute('data-layout') === l) return;
    work.setAttribute('data-layout', l);
    arrange(); jumpPending = true; renderSchedule(); renderInfo(); suShow();
  }
  $('vp-layout').addEventListener('change', function () { ws.layout = $('vp-layout').value; saveWs(); applyLayout(); });

  /*
   * Function and room for this one exam. loaded = true when this VE loads the
   * applicant: the server adds the time, so the exam's manifest keeps every VE
   * who ever had the applicant loaded.
   */
  function assignMe(loaded) {
    if (!examKey()) return;
    call('exam.assign', { key: examKey(), bookingId: ws.bookingId || '', applicant: el.applicant.value.trim(),
      date: el.date.value, slot: el.slot.value, func: myExamFunc(), room: el.examRoom.value, loaded: loaded === true }).catch(function () {});
  }
  function onExamFunc() {
    ws.examFunc = examPick.multi() ? (examPick.get() || 'MULTI') : examPick.get(); ws.examSign = null; ws.examRoom = el.examRoom.value; saveWs();
    applyLayout(); assignMe(); renderInfo();
    if (ws.recId) reportProgress();
  }
  el.examRoom.addEventListener('change', onExamFunc);

  /* ============================================ the applicant being examined */
  function renderMeta() {
    var m = ws.meta || {}, bits = [];
    if (isYouth(el.age.value || m.age)) bits.push('<span class="vp-youth">YOUTH · ' + esc(el.age.value || m.age) + '</span>');
    if (m.callsign) bits.push('<strong class="mono">' + esc(m.callsign) + '</strong>');
    if (m.city || m.state) bits.push(esc([m.city, m.state].filter(Boolean).join(', ')));
    if (m.start) bits.push('Booked ' + esc(centralClock(m.start)) + ' CT');
    el.meta.innerHTML = bits.join(' <span aria-hidden="true">·</span> ');
    renderInfo();
  }
  function renderInfo() {
    renderCur(); renderPostTo();
    // Reader layout: the facts move up to the Current Applicant strip; this panel keeps the Exam Notes.
    var readL = work && work.getAttribute('data-layout') === 'read';
    $('vp-info-h').textContent = readL ? 'Exam Notes' : 'Applicant';
    if (readL) $('vp-obs').open = true;
    var body = $('vp-info-body'), m = ws.meta || {}, name = el.applicant.value.trim();
    $('vp-info-full').hidden = !(me && rank(me.role) >= 2 && name);
    $('vp-info-session').textContent = sessionLabel(resultSlot()) + ' · ' + el.examRoom.value;
    if (!name) {
      body.innerHTML = '<p class="vp-empty">No applicant loaded. Select <strong>Load</strong> in Session Applicants, or type a walk-in\'s name in Exam Details.</p>';
      return;
    }
    var age = el.age.value || m.age, sq = sqValue();
    var rows = [
      ['Call sign', m.callsign ? '<span class="mono">' + esc(m.callsign) + '</span>' : 'None'],
      ['Location', esc([m.city, m.state].filter(Boolean).join(', ') || '—')],
      ['Exam', examBadges([exam()]) + ' ' + esc(EXAMS[exam()].name) + (m.exams && m.exams.length > 1 ? ' <span class="dash-tag">booked ' + esc(m.exams.join(', ')) + '</span>' : '')],
      ['Booked', m.start ? esc(centralClock(m.start)) + ' CT' : 'Walk-in'],
      ['FRN · PIN', '<span class="mono">' + esc(m.frn || '—') + ' · ' + esc(m.pin || '—') + '</span>'],
      ['SQ', sq ? esc(sqText(sq)) : '<span class="vp-sqtag is-needed">SQ Needed</span>'],
      ['Age', '<span class="mono">' + esc(ageOut(age)) + '</span>']
    ];
    body.innerHTML = '<p class="vp-info__name">' + esc(name) + (isYouth(age) ? ' <span class="vp-youth">YOUTH · ' + esc(age) + '</span>' : '') + '</p>' +
      (m.bookedAs ? '<p class="vp-su-old">booked as ' + esc(m.bookedAs) + '</p>' : '') + suAlert(m.setup) +
      '<dl class="vp-facts">' + rows.map(function (r) { return '<dt>' + r[0] + '</dt><dd>' + r[1] + '</dd>'; }).join('') + '</dl>';
  }
  /**
   * Current Applicant: the same facts as the Applicant panel on one full-width
   * strip, for the Reader layout. Name, PIN, Exam and SQ lead; the rest is small.
   */
  /** The Team Lead's setup, for the room that takes the applicant: chips, then the note in full. */
  function suAlert(su) {
    if (!su) return '';
    var d = su.data || {};
    return '<div class="vp-su-alert"><p>' + suChips(su) + ' <span class="vp-su-by">SET by ' + esc(su.byName || su.by) + ' ' + esc(su.by) +
      ' · ' + esc(centralClock(su.at)) + ' CT</span></p>' +
      (d.trouble ? '<p class="vp-su-alert__trouble">⚑ ' + esc(d.trouble) + ' · ' + esc(TROUBLE[d.trouble]) + (d.troubleNote ? ': ' + esc(d.troubleNote) : '') + '</p>' : '') +
      (d.notes ? '<p class="vp-su-alert__note">' + esc(d.notes) + '</p>' : '') + '</div>';
  }
  function renderCur() {
    var main = $('vp-cur-main'), sub = $('vp-cur-sub'); if (!main) return;
    var m = ws.meta || {}, name = el.applicant.value.trim();
    if (!name) {
      main.innerHTML = '<span class="vp-cur__empty">No applicant loaded.</span> <span class="vp-cur__hint">Load one from Session Applicants below.</span>';
      sub.innerHTML = '';
      return;
    }
    var age = el.age.value || m.age, sq = sqValue(), x = exam();
    var cell = function (label, value, cls) {
      return '<span class="vp-cur__cell' + (cls ? ' ' + cls : '') + '"><span class="vp-cur__label">' + label + '</span><span class="vp-cur__value">' + value + '</span></span>';
    };
    main.innerHTML =
      '<span class="vp-cur__name">' + esc(name) + '</span>' +
      cell('PIN', '<span class="mono">' + esc(m.pin || '—') + '</span>', 'vp-cur__pin') +
      cell('Exam', examBadges([x]) + ' <span class="vp-cur__examname">' + esc(EXAMS[x].name) + '</span>', 'vp-cur__exam') +
      cell('SQ', sq ? esc(sqText(sq)) : '<span class="vp-sqtag is-needed">SQ Needed</span>', 'vp-cur__sq');
    var bits = [];
    if (isYouth(age)) bits.push('<span class="vp-youth">YOUTH · ' + esc(age) + '</span>');
    bits.push(m.callsign ? 'Call <span class="mono">' + esc(m.callsign) + '</span>' : 'No call sign');
    if (m.city || m.state) bits.push(esc([m.city, m.state].filter(Boolean).join(', ')));
    bits.push('FRN <span class="mono">' + esc(m.frn || '—') + '</span>');
    bits.push(m.start ? 'Booked ' + esc(centralClock(m.start)) + ' CT' : 'Walk-in');
    if (m.exams && m.exams.length > 1) bits.push('Booked ' + esc(m.exams.join(', ')));
    bits.push('Age <span class="mono">' + esc(ageOut(age)) + '</span>');
    bits.push(esc(sessionLabel(m.start ? sessionFor(new Date(m.start)) : el.slot.value)) + ' · ' + esc(el.examRoom.value));
    if (m.setup) bits.push(suChips(m.setup) + (m.setup.data.notes ? ' <span class="vp-su-alert__note">' + esc(m.setup.data.notes) + '</span>' : ''));
    sub.innerHTML = bits.join('<span class="vp-cur__sep" aria-hidden="true">·</span>');
  }
  el.age.addEventListener('input', renderMeta);
  el.applicant.addEventListener('input', renderInfo);
  el.sq.addEventListener('change', renderInfo);
  el.sqOther.addEventListener('input', renderInfo);
  qsa('input[name="dash-exam"]').forEach(function (r) { r.addEventListener('change', renderInfo); });

  /* ------------------------------------------------------------ exam notes */
  function obsHtml(list) {
    return list.length ? list.map(function (o) {
      return '<li><span class="vp-obs__by">' + esc(o.call) + ' · ' + esc(o.name || '') + ' · ' + esc(utcStamp(new Date(o.at))) + '</span>' + esc(o.text) + '</li>';
    }).join('') : '<li class="vp-empty">No exam notes yet.</li>';
  }
  function loadObs() {
    var key = examKey(), list = $('vp-obs-list');
    if (!key) { list.innerHTML = ''; $('vp-obs-count').textContent = ''; return; }
    call('obs.list', { key: key }).then(function (res) {
      if (key !== examKey()) return;
      list.innerHTML = obsHtml(res.notes || []);
      $('vp-obs-count').textContent = (res.notes || []).length || '';
    }).catch(function () {});
  }
  $('vp-obs-add').addEventListener('click', function () {
    var t = $('vp-obs-text').value.trim(), sync = $('vp-obs-sync');
    if (!t) { $('vp-obs-text').focus(); return; }
    if (!el.applicant.value.trim()) { say(sync, 'Load or enter the applicant first.', 'error'); return; }
    if (!examKey()) { ws.recId = uid(); saveWs(); }
    say(sync, 'Saving…');
    call('obs.add', { key: examKey(), bookingId: ws.bookingId || '', applicant: el.applicant.value.trim(), date: el.date.value, slot: el.slot.value, text: t })
      .then(function () { $('vp-obs-text').value = ''; say(sync, '✓ Saved to the exam record', 'ok'); loadObs(); })
      .catch(function (err) { say(sync, err.message, 'error'); });
  });

  /* Exam Notes stay open after the exam closes (owner, 2026-12-09): any VE can read and add
     them from the Notes button on Session Applicants, before, during or after the exam. */
  function notesBtn(b) {
    if (!b || !b.id || b.replacement && !b.exams.length) return '';
    var n = +b.notes || 0;
    return '<button type="button" class="btn vp-notes-btn" data-notes="' + esc(b.id) + '" aria-label="Exam Notes for ' + esc(b.name) + (n ? ', ' + n + ' saved' : '') + '">' +
      'Notes' + (n ? ' <span class="vp-count vp-count--quiet">' + n + '</span>' : '') + '</button>';
  }
  var notesFor = null;
  function openNotes(b) {
    if (!b) return;
    notesFor = b;
    $('vp-notes-h').textContent = 'Exam Notes: ' + b.name;
    $('vp-notes-sub').textContent = [dayLabel(b.date, true), b.session ? sessionLabel(b.session) : '', (b.exams || []).join(', ')].filter(Boolean).join(' · ');
    $('vp-notes-text').value = '';
    say($('vp-notes-status'), '');
    $('vp-notes-list').innerHTML = '<li class="vp-empty">Loading…</li>';
    $('vp-notes').showModal();
    loadNotesFor(b);
  }
  function loadNotesFor(b) {
    return call('obs.list', { key: b.id }).then(function (res) {
      if (notesFor !== b) return;
      var list = res.notes || [];
      $('vp-notes-list').innerHTML = obsHtml(list);
      if (b.notes !== list.length) { b.notes = list.length; renderSchedule(); }
    }).catch(function (err) { say($('vp-notes-status'), err.message, 'error'); });
  }
  /** Saves one note on an exam; the same record the workspace's Exam Notes use. */
  function addNote(key, bookingId, applicant, date, slot, box, status) {
    var t = box.value.trim();
    if (!t) { box.focus(); return Promise.resolve(false); }
    say(status, 'Saving…');
    return call('obs.add', { key: key, bookingId: bookingId || '', applicant: applicant, date: date, slot: slot, text: t })
      .then(function () { box.value = ''; say(status, '✓ Saved to the exam record', 'ok'); return true; })
      .catch(function (err) { say(status, err.message, 'error'); return false; });
  }
  $('vp-notes-add').addEventListener('click', function () {
    var b = notesFor; if (!b) return;
    addNote(b.id, b.id, b.name, b.date, b.session, $('vp-notes-text'), $('vp-notes-status')).then(function (ok) {
      if (!ok) return;
      loadNotesFor(b);
      if (examKey() === b.id) loadObs();
    });
  });
  $('vp-notes-close').addEventListener('click', function () { $('vp-notes').close(); notesFor = null; });
  $('vp-crew-note-add').addEventListener('click', function () {
    var r = crewRow; if (!r) return;
    addNote(crewKey(r), r.bookingId, r.applicant, r.date || $('vp-board-date').value, r.slot, $('vp-crew-note'), $('vp-crew-status')).then(function (ok) {
      if (ok) call('obs.list', { key: crewKey(r) }).then(function (res) { $('vp-crew-obs').innerHTML = obsHtml(res.notes || []); }).catch(function () {});
    });
  });

  /* ======================================== session applicants: day or week */
  var bookings = [], weekOpen = false, jumpPending = true;
  var schedWrap = document.querySelector('.vp-roster-wrap');
  function addDays(ymd, n) {
    var d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  /** Sunday to Saturday around a day. */
  function weekOf(ymd) {
    var dow = new Date(ymd + 'T12:00:00Z').getUTCDay();
    return [addDays(ymd, -dow), addDays(ymd, 6 - dow)];
  }
  function dayLabel(ymd, long) {
    return new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: long ? 'long' : 'short', month: 'short', day: 'numeric' });
  }
  function loadSchedule() {
    var sync = $('vp-sched-sync');
    var range = weekOpen ? weekOf(el.date.value) : [el.date.value, el.date.value];
    $('vp-sched-range').textContent = weekOpen
      ? 'Week of ' + dayLabel(range[0]) + ' – ' + dayLabel(range[1]) + '. Scroll through every session.'
      : dayLabel(el.date.value, true) + '. Scroll through every session today.';
    return call('schedule.list', { from: range[0], to: range[1], slot: el.slot.value, roomsDate: el.date.value }).then(function (res) {
      bookings = res.bookings || [];
      bookings.forEach(function (b) { b.session = slotCode(b.session); });
      if (res.rooms) { rooms = res.rooms; roomsFor = el.date.value + '|' + el.slot.value; }
      // A Team Lead or Admin may enter the SQ after the VE loaded the applicant.
      if (ws.bookingId && !sqValue()) {
        var mineB = bookings.filter(function (b) { return b.id === ws.bookingId; })[0];
        if (mineB && mineB.sq) { setSq(mineB.sq, mineB.sqBy || 'the booking sheet'); saveWs(); renderInfo(); }
      }
      // A Team Lead's SET reaches the VE who has the applicant loaded.
      if (ws.bookingId && ws.meta) {
        var lb = bookings.filter(function (b) { return b.id === ws.bookingId; })[0], ls = suLatest(lb);
        if (ls && (!ws.meta.setup || ws.meta.setup.at !== ls.at)) { ws.meta.setup = ls; saveWs(); renderInfo(); }
      }
      if (suOpen) {
        var nb = bookings.filter(function (b) { return b.id === suOpen.id; })[0];
        if (nb) {
          var newer = (nb.setup || []).length !== (suOpen.setup || []).length;
          suOpen = nb;
          if (newer && !suDirty) suFill(nb);   // someone else SET it; keep what this Team Lead is typing
          suHistory(nb); suWas();
        }
      }
      suShow();
      renderSchedule();
      tkRender();
      renderRooms();
      say(sync, 'Updated ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), 'ok');
    }).catch(function (err) { say(sync, err.message, 'error'); });
  }
  /** soon: within 45 minutes; due: at or past the time and no VE has loaded them in the portal. */
  function timeState(b) {
    if (b.status !== 'Waiting' || b.date !== centralDate()) return '';   // only today's waiting applicants count down
    var diff = new Date(b.start).getTime() - Date.now();
    return diff <= 0 ? 'due' : diff <= 45 * 60000 ? 'soon' : '';
  }
  function renderSchedule() {
    var hide = $('vp-sched-hide').checked, body = $('vp-sched-list');
    var cur = el.date.value + '|' + el.slot.value;
    var rows = bookings.filter(function (b) { return !(hide && b.status === 'Done'); })
      .sort(function (a, c) { return a.start < c.start ? -1 : 1; });
    var keepScroll = schedWrap.scrollTop;
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="7"><p class="vp-empty">' + (bookings.length ? 'Every applicant here is finished.' : 'No applicants booked ' + (weekOpen ? 'this week' : 'for ' + esc(dayLabel(el.date.value, true))) + '.') + '</p></td></tr>';
      return;
    }
    var counts = {};
    rows.forEach(function (b) { var k = b.date + '|' + b.session; if (b.status !== 'Rescheduled') counts[k] = (counts[k] || 0) + 1; });
    var html = '', group = null, day = null, hasCur = false;
    rows.forEach(function (b) {
      var k = b.date + '|' + b.session;
      if (weekOpen && b.date !== day) {
        day = b.date;
        html += '<tr class="vp-day"><th colspan="7" scope="rowgroup">' + esc(dayLabel(b.date, true)) + (b.date === centralDate() ? ' · Today' : '') + '</th></tr>';
      }
      if (k !== group) {
        group = k;
        var isCur = k === cur; if (isCur) hasCur = true;
        html += '<tr class="vp-group' + (isCur ? ' is-current-session' : '') + '" data-group="' + esc(k) + '"><th colspan="7" scope="rowgroup">' +
          '<span class="vp-code-tag">' + esc(b.session) + '</span> ' + esc(SESSION_NAME[b.session] || '') +
          (weekOpen ? '' : '') + ' <span class="vp-group__n">' + (counts[k] || 0) + ' booked</span>' +
          (isCur ? ' <span class="vp-curtag">Current session</span>' : '') + '</th></tr>';
      }
      // Rescheduled: one flat grey row, with nothing to load, set or count down.
      if (b.status === 'Rescheduled') {
        html += '<tr class="is-resched">' +
          '<td data-label="Time"><span class="vp-time">' + esc(centralClock(b.start)) + '</span> ' + sessChip(b.session) + '</td>' +
          '<td data-label="Applicant"><span class="vp-name">' + esc(b.name) + '</span>' +
            '<span class="vp-sub">' + [b.callsign ? '<span class="mono">' + esc(b.callsign) + '</span>' : 'No call sign', esc([b.city, b.state].filter(Boolean).join(', '))].filter(Boolean).join(' · ') + '</span></td>' +
          '<td data-label="Exam">' + (b.exams.length ? examBadges(b.exams) : '—') + '</td>' +
          '<td data-label="FRN · PIN" class="mono vp-col-x">—</td>' +
          '<td data-label="SQ · Age" class="vp-col-x">—</td>' +
          '<td data-label="Status" class="vp-col-s">Rescheduled</td>' +
          '<td class="actions"></td></tr>';
        return;
      }
      var mine = ws.bookingId === b.id, ts = timeState(b);
      var su = suLatest(b), suNm = su ? suName(su.data) : '';
      var shownName = suNm || b.name, suAge = su && su.data.age ? +su.data.age : b.age;
      var canSetup = setupOn(), inSetup = canSetup && suOpen && suOpen.id === b.id;
      var isMine = b.status === 'In progress' && mine && ws.recId && b.ve === (me && me.call);
      var live = b.status === 'In progress' && (b.run || isMine)
        ? ' <span class="vp-live" data-mine="' + (isMine ? 1 : 0) + '" data-acc="' + (b.run ? Math.round(b.run.acc || 0) : 0) + '" data-since="' + (b.run && b.run.since ? b.run.since : '') + '">' +
          '<span class="vp-live__dot" aria-hidden="true"></span><span class="vp-live__t mono">' + fmtDur(isMine ? swElapsed() : liveSec(b.run)) + '</span><span class="vp-live__s"></span></span>'
        : '';
      var st = b.status === 'In progress' ? pill(testingLabel(b), 'progress') + live
        : b.status === 'Done' ? pill('Done · ' + b.ve, 'verified')
        : b.status === 'Pending' ? pill('Waiting for sign-up', 'pending')
        : (ts === 'due' ? pill('Not started in portal', 'fail')
        : '<span class="dash-tag">' + (b.date < centralDate() ? 'No result' : 'Waiting') + '</span>');
      // Load stays on every booked row, finished or not (owner, 2026-12-09); only a REPLACEMENT placeholder has nothing to load.
      var btns = b.status === 'Pending' ? '' : (b.exams.length > 1
        ? b.exams.map(function (x) { return '<button type="button" class="btn" data-load="' + esc(b.id) + '" data-exam="' + esc(x) + '">' + esc(x) + '</button>'; }).join(' ')
        : '<button type="button" class="btn" data-load="' + esc(b.id) + '">' + (mine ? 'Loaded' : 'Load') + '</button>');
      if (canSetup && b.status !== 'Pending') btns += ' <button type="button" class="btn vp-su-btn' + (inSetup ? ' is-on' : '') + '" data-setup="' + esc(b.id) + '" title="Pre-Load: set ' + esc(shownName) + ' up in the Setup pane">Setup</button>';
      var where = [su && su.data.city || b.city, su && su.data.state || b.state].filter(Boolean).join(', ');
      html += '<tr class="' + (mine ? 'is-current' : '') + (b.status === 'Done' ? ' is-done' : '') + (k === cur ? ' in-current' : '') + (inSetup ? ' is-setup' : '') + '">' +
        '<td data-label="Time"><span class="vp-time' + (ts ? ' vp-time--' + ts : '') + '">' + esc(centralClock(b.start)) + '</span> ' + sessChip(b.session) +
          (b.status === 'Done' ? '' : '<span class="vp-tminus mono" data-start="' + new Date(b.start).getTime() + '">' + tMinus(new Date(b.start).getTime()) + '</span>') + '</td>' +
        '<td data-label="Applicant"><span class="vp-name">' + esc(shownName) + '</span> ' + (isYouth(suAge) ? '<span class="vp-youth">YOUTH</span>' : '') +
          (b.replacement ? ' <span class="vp-repltag">REPLACEMENT</span>' : '') +
          (b.status === 'In progress' ? ' <span class="vp-mini-status">' + esc(b.ve === (me && me.call) ? 'you' : b.ve) + '</span>' : '') +
          // Booked on Calendly under another name than ExamTools has (owner, 2026-12-09).
          (b.bookedAs ? '<span class="vp-sub vp-booked">Booked as ' + esc(b.bookedAs) + '</span>' : '') +
          (suNm && normName(suNm) !== normName(b.name) ? '<span class="vp-sub vp-su-old">booked as ' + esc(b.name) + '</span>' : '') +
          '<span class="vp-sub">' + [(su && su.data.callsign || b.callsign) ? '<span class="mono">' + esc((su && su.data.callsign || b.callsign).toUpperCase()) + '</span>' : 'No call sign', esc(where)].filter(Boolean).join(' · ') + '</span>' +
          (su ? '<span class="vp-sub vp-su-line">' + suChips(su, b.status === 'Done') + ' <span class="vp-su-by">SET ' + esc(su.by) + ' ' + esc(centralClock(su.at)) + '</span></span>' : '') + '</td>' +
        '<td data-label="Exam">' + (b.exams.length ? examBadges(b.exams) : '<span class="dash-tag">—</span>') + '</td>' +
        '<td data-label="FRN · PIN" class="mono vp-col-x">' + (b.frn === undefined && b.pin === undefined && !b.replacement
          ? '<span class="dash-tag">Shown on Load</span>'
          : esc(b.frn || '—') + '<span class="vp-sub">PIN ' + esc(b.pin || '—') + '</span>') + '</td>' +
        '<td data-label="SQ · Age" class="vp-col-x">' + (b.sq ? esc(sqText(b.sq)) : '<span class="vp-sqtag is-needed">SQ Needed</span>') +
          '<span class="vp-sub mono">Age ' + esc(ageOut(suAge)) + '</span></td>' +
        '<td data-label="Status" class="vp-col-s">' + st + '</td>' +
        '<td class="actions">' + btns + (btns ? ' ' : '') + notesBtn(b) + '</td></tr>';
    });
    body.innerHTML = html;
    tickLive();
    $('vp-sched-now').disabled = !hasCur;
    if (jumpPending) { jumpPending = false; jumpToCurrent(); }
    else schedWrap.scrollTop = keepScroll;
  }
  /** Scroll the list so the current session's heading sits at the top. */
  function jumpToCurrent() {
    var h = schedWrap.querySelector('.is-current-session');
    var head = schedWrap.querySelector('thead'), hh = head ? head.offsetHeight : 0;
    if (!h) { schedWrap.scrollTop = 0; return; }
    // Late in the day there may not be enough rows below to bring the heading
    // to the top, so pad the end of the list just enough.
    var end = $('vp-sched-end');
    if (!end) {
      end = document.createElement('tr'); end.id = 'vp-sched-end'; end.className = 'vp-end';
      end.innerHTML = '<td colspan="7">End of ' + (weekOpen ? 'week' : 'day') + '</td>';
      $('vp-sched-list').appendChild(end);
    }
    end.firstChild.style.height = '';
    var need = (h.offsetTop - hh) + schedWrap.clientHeight - schedWrap.scrollHeight;
    if (need > 0) end.firstChild.style.height = (end.offsetHeight + need) + 'px';
    schedWrap.scrollTop = h.offsetTop - hh;
  }
  $('vp-sched-now').addEventListener('click', function () {
    if (!$('vp-sched-list').querySelector('.is-current-session')) return;
    jumpToCurrent();
  });
  $('vp-sched-week').addEventListener('click', function (e) {
    weekOpen = !weekOpen;
    setToggle(e.currentTarget, weekOpen);
    e.currentTarget.textContent = weekOpen ? 'Lock to today' : 'Unlock week';
    jumpPending = true; loadSchedule();
  });
  function loadBooking(b, examCode) {
    // Loading the same applicant and exam again keeps the record already started, not a second one.
    var same = ws.recId && !ws.reported && ws.bookingId === b.id && exam() === (examCode || b.exams[0]) ? { id: ws.recId, started: ws.started, sw: ws.sw } : null;
    newApplicant();
    // What a Team Lead SET in Setup is what the next room works from.
    var su = suLatest(b), sd = su ? su.data : {}, nm = suName(sd) || b.name;
    ws.bookingId = b.id; ws.scheduled = b.start;
    ws.applicant = nm; el.applicant.value = nm;
    ws.date = b.date; el.date.value = b.date;
    ws.slot = b.session; el.slot.value = b.session;
    ws.meta = { callsign: (sd.callsign || b.callsign || '').toUpperCase(), city: sd.city || b.city, state: sd.state || b.state, exams: b.exams, start: b.start,
      age: sd.age ? +sd.age : b.age, frn: b.frn, pin: b.pin, bookedAs: nm !== b.name ? b.name : '',
      setup: su ? { data: sd, by: su.by, byName: su.byName, at: su.at } : null };
    setSq(b.sq || '', b.sq ? (b.sqBy || 'the booking sheet') : '');
    ws.age = ws.meta.age > 0 && ws.meta.age < 19 ? ws.meta.age : null; el.age.value = ws.age == null ? '' : ws.age;
    var x = examCode || b.exams[0];
    qsa('input[name="dash-exam"]').forEach(function (r) { r.checked = r.value === x; });
    el.examRoom.value = el.myRoom.value; ws.examRoom = el.myRoom.value;
    // BUG-01: Loading is the start of testing as far as the schedule is concerned, stopwatch or not.
    if (same) { ws.recId = same.id; ws.started = same.started; ws.sw = same.sw; }
    else { ws.recId = uid(); ws.started = new Date().toISOString(); }
    syncExam(); saveWs(); renderMeta(); renderSchedule(); loadObs(); assignMe(true); applyLayout();
    reportProgress();
    logEvent('load', 'Loaded applicant', b.name + ' · ' + x + ' · ' + sessionLabel(b.session) + ' ' + centralClock(b.start));
    if (b.frn === undefined && b.pin === undefined && b.id && !b.replacement) {
      // A VE: the FRN and PIN come only for the applicant being examined.
      call('exam.ids', { bookingId: b.id, applicant: b.name }).then(function (res) {
        if (ws.bookingId !== b.id || !ws.meta) return;
        ws.meta.frn = res.frn; ws.meta.pin = res.pin; saveWs(); renderMeta();
      }).catch(function (err) { say(el.status, 'FRN and PIN: ' + err.message, 'error'); });
    }
    say(el.status, 'Loaded ' + b.name + ', ' + x + ' ' + EXAMS[x].name + ', ' + sessionLabel(b.session) + '.' +
      (b.exams.length > 1 ? ' Booked for ' + b.exams.join(', ') + ': save each element as its own exam.' : ''), 'ok');
  }
  $('vp-sched-list').addEventListener('click', function (e) {
    var nb = e.target.closest('[data-notes]');
    if (nb) { openNotes(bookings.filter(function (x) { return x.id === nb.getAttribute('data-notes'); })[0]); return; }
    var btn = e.target.closest('[data-load]'); if (!btn) return;
    var b = bookings.filter(function (x) { return x.id === btn.getAttribute('data-load'); })[0]; if (!b) return;
    var examCode = btn.getAttribute('data-exam');
    var checks = [];
    if (ws.recId && !ws.reported && examStarted()) checks.push('<p>' + esc(el.applicant.value || 'The current applicant') + ' has not been reported yet.</p>');
    if (b.status === 'In progress' && b.ve !== me.call) checks.push('<p>' + esc(b.ve) + ' already has ' + esc(b.name) + ' in progress.</p>');
    if (b.status === 'Done') checks.push('<p>' + esc(b.name) + ' is already done' + (b.ve ? ' (' + esc(b.ve) + ')' : '') + '. Loading starts another exam record; the finished one stays as it is.</p>');
    if (b.date !== centralDate()) checks.push('<p>' + esc(b.name) + ' is booked for ' + esc(dayLabel(b.date, true)) + ', not today.</p>');
    if (!checks.length) { loadBooking(b, examCode); return; }
    ask('Load ' + b.name + '?', checks.join(''), 'Load Applicant').then(function (ok) { if (ok) loadBooking(b, examCode); });
  });

  /* ======================================== Main Room Setup (Pre-Load) */
  // Team Lead and up, in the Main Room layout: Setup on a row brings the applicant
  // into this pane. Edits never erase: what was there before shows small under
  // the new value. SET saves it all, stamped with who and when.
  var suOpen = null;   // the booking in the Setup pane
  var suDirty = false; // typed in since the last fill or SET
  var SU_TEXT = ['first', 'middle', 'last', 'suffix', 'callsign', 'phone', 'email', 'street', 'city', 'state', 'zip', 'age'];
  // The Setup pane exists only on the page from 2026-12-09 on. The site is synced before
  // VE_Scripts, so for a while this script runs on the older page: without the pane,
  // Setup stays off and nothing below touches it.
  var HAS_SETUP = !!$('vp-setup');
  function setupOn() { return !!(HAS_SETUP && me && rank(me.role) >= 1 && work && work.getAttribute('data-layout') === 'main'); }
  function suShow() {
    if (!HAS_SETUP) return;
    var on = setupOn();
    ($('vp-side') || $('vp-setup')).hidden = !on;   // vp-side holds the Tracker and Setup on the newer page
    work.classList.toggle('has-setup', on);
    if (on) tkRender();
    if (on && !suOpen && ws.suId) {
      var b = bookings.filter(function (x) { return x.id === ws.suId; })[0];
      if (b) suPick(b, true);
    }
  }
  if (HAS_SETUP) fillSelect($('vp-su-sq'), SQ.concat([['OTHER', 'Other']]), 'SQ Needed');
  /** What the booking sheet says, as the first value of each field. */
  function suBase(b) {
    return Object.assign(splitName(b.name), { callsign: (b.callsign || '').toUpperCase(), city: b.city || '', state: b.state || '',
      phone: b.phone || '', email: b.email || '', sq: b.sq || '', age: b.age > 0 ? String(b.age) : '' });
  }
  /** Each value a field has had, oldest first: the booking, then every SET that changed it. */
  function suTrail(b, key) {
    var base = suBase(b), out = [];
    var val = function (d) { return key === 'name' ? suName(d) : String(d[key] || ''); };
    var first = val(base);
    if (first) out.push({ v: first, by: 'booking' });
    (b.setup || []).forEach(function (x) {
      var v = val(x.data);
      if (v && (!out.length || out[out.length - 1].v !== v)) out.push({ v: v, by: x.by, at: x.at });
    });
    return out;
  }
  function suWasHtml(trail, now) {
    var earlier = trail.filter(function (t) { return t.v !== now; });
    // Newest first, each once.
    var seen = {};
    return earlier.reverse().filter(function (t) { if (seen[t.v]) return false; seen[t.v] = 1; return true; }).map(function (t) {
      return '<span class="vp-su-old">was ' + esc(key2(t.v)) + ' <span class="vp-su-by">' + (t.by === 'booking' ? 'booked' : esc(t.by) + ' ' + esc(centralClock(t.at))) + '</span></span>';
    }).join('');
    function key2(v) { return v; }
  }
  function suVal(k) { return ($('vp-su-' + k).value || '').trim(); }
  function suData() {
    var d = {};
    SU_TEXT.forEach(function (k) { var v = suVal(k); if (v) d[k] = k === 'callsign' ? v.toUpperCase() : v; });
    var sq = $('vp-su-sq').value;
    if (sq === 'OTHER') { var o = $('vp-su-sqother').value.trim(); if (o) d.sq = 'OTHER:' + o; }
    else if (sq) d.sq = sq;
    d.origin = (qs('input[name="vp-su-origin"]:checked') || {}).value || 'D';
    d.code = (qs('input[name="vp-su-code"]:checked') || {}).value || 'F';
    d.vec = $('vp-su-vec').value;
    if (d.vec === 'Other' && $('vp-su-vecother').value.trim()) d.vecOther = $('vp-su-vecother').value.trim();
    if ($('vp-su-handiham').checked) { d.handiham = '1'; if ($('vp-su-handi').value) d.handi = $('vp-su-handi').value; }
    if ($('vp-su-audio2') && $('vp-su-audio2').checked) d.audio2 = '1';
    if ($('vp-su-device')) d.device = $('vp-su-device').value || '2nd DEVICE';
    d.astatus = $('vp-su-astatus').value;
    if ($('vp-su-trouble') && $('vp-su-trouble').value) { d.trouble = $('vp-su-trouble').value; if ($('vp-su-troublenote').value.trim()) d.troubleNote = $('vp-su-troublenote').value.trim(); }
    if ($('vp-su-aroom').value) d.aroom = $('vp-su-aroom').value;
    if ($('vp-su-aphase').value) d.aphase = $('vp-su-aphase').value;
    if ($('vp-su-notes').value.trim()) d.notes = $('vp-su-notes').value.trim();
    return d;
  }
  /** Accommodation in words: "2nd Dev for Audio", "HandiHam Deaf", or both. */
  function accomText(d) {
    return [d.audio2 ? '2nd Dev for Audio' : '', d.handiham ? 'HandiHam' + (d.handi ? ' ' + d.handi : '') : ''].filter(Boolean).join(' ');
  }
  /*
   * Zoom Labeler (owner, 2026-12-11), from this pane as it is now:
   *   1: Full name COMP Setup Status Issues Accommodation
   *   2: Full name 2nd Device (*Setup Status* exams Issues Accommodation
   */
  function zoomLabels() {
    var b = suOpen; if (!b || !$('vp-zl-1')) return;
    var d = suData(), name = suName(d) || b.name, code = d.code || 'F', acc = accomText(d), iss = d.trouble || '';
    var join = function (a) { return a.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim(); };
    $('vp-zl-1').value = join([name, 'COMP', code, iss, acc]);
    $('vp-zl-2').value = join([name, d.device || '2nd DEVICE', '(*' + code + '*', (b.exams || []).join(' '), iss, acc]);
  }
  function suHeader() {
    var b = suOpen; if (!b) return;
    zoomLabels();
    var now = suName(suData()) || b.name;
    $('vp-su-name').textContent = now;
    $('vp-su-was-name').innerHTML = suWasHtml(suTrail(b, 'name'), now);
    $('vp-su-meta').innerHTML = [esc(centralClock(b.start)) + ' CT', esc(sessionLabel(b.session)), examBadges(b.exams),
      b.frn || b.pin ? '<span class="mono">FRN ' + esc(b.frn || '—') + ' · PIN ' + esc(b.pin || '—') + '</span>' : ''].filter(Boolean).join(' · ');
  }
  function suWas() {
    var b = suOpen; if (!b) return;
    qsa('#vp-setup [data-was]').forEach(function (n) {
      var k = n.getAttribute('data-was');
      var now = k === 'sq' ? (suData().sq || '') : suVal(k);
      var trail = suTrail(b, k).map(function (t) { return k === 'sq' ? Object.assign({}, t, { v: t.v }) : t; });
      n.innerHTML = suWasHtml(trail, now).replace(/was OTHER:/g, 'was ');
    });
    suHeader();
  }
  function suFill(b) {
    var su = suLatest(b), d = Object.assign({}, suBase(b), { origin: 'D', code: 'F', vec: 'ARRL', astatus: 'Scheduled' }, su ? su.data : {});
    // A finished exam starts clear: no room, no Mode, Setup Status back to F, not Testing.
    if (b.status === 'Done') { d.aroom = ''; d.aphase = ''; d.code = 'F'; if (d.astatus === 'Testing') d.astatus = 'Scheduled'; }
    SU_TEXT.forEach(function (k) { $('vp-su-' + k).value = d[k] || ''; });
    var sq = d.sq || '';
    $('vp-su-sq').value = sq.indexOf('OTHER:') === 0 ? 'OTHER' : sq;
    $('vp-su-sqother').value = sq.indexOf('OTHER:') === 0 ? sq.slice(6) : '';
    $('vp-su-sqother').hidden = $('vp-su-sq').value !== 'OTHER';
    qsa('input[name="vp-su-origin"]').forEach(function (r) { r.checked = r.value === d.origin; });
    qsa('input[name="vp-su-code"]').forEach(function (r) { r.checked = r.value === d.code; });
    $('vp-su-vec').value = d.vec; $('vp-su-vecother').value = d.vecOther || ''; $('vp-su-vecother').hidden = d.vec !== 'Other';
    $('vp-su-handiham').checked = !!d.handiham; $('vp-su-handi').value = d.handi || ''; $('vp-su-handi').disabled = !d.handiham;
    if ($('vp-su-audio2')) { $('vp-su-audio2').checked = !!d.audio2; $('vp-su-device').value = d.device || '2nd DEVICE'; }
    $('vp-su-astatus').value = d.astatus || 'Scheduled';
    if ($('vp-su-trouble')) { $('vp-su-trouble').value = d.trouble || ''; $('vp-su-troublenote').value = d.troubleNote || ''; $('vp-su-troublenote').disabled = !d.trouble; }
    $('vp-su-aroom').value = d.aroom || ''; $('vp-su-aphase').value = d.aphase || '';
    $('vp-su-notes').value = d.notes || '';
    suDirty = false;
    suHistory(b);
  }
  function suHistory(b) {
    var list = (b.setup || []).slice().reverse();
    $('vp-su-hist').hidden = !list.length;
    $('vp-su-hist-list').innerHTML = list.map(function (x) {
      return '<li><strong>' + esc(x.byName || x.by) + ' ' + esc(x.by) + '</strong> ' + esc(dayLabel(x.at.slice(0, 10))) + ' ' + esc(centralClock(x.at)) + ' CT' +
        '<span class="vp-sub">' + esc(suName(x.data)) + ' · ' + suChips(x) + '</span></li>';
    }).join('');
    var last = list[0];
    say($('vp-su-status'), last ? 'Last SET by ' + (last.byName || last.by) + ' ' + last.by + ', ' + centralClock(last.at) + ' CT' : 'Not SET yet', last ? 'ok' : '');
  }
  function suPick(b, quiet) {
    suOpen = b; ws.suId = b.id; saveWs();
    $('vp-su-empty').hidden = true; $('vp-su-form').hidden = false;
    suFill(b); suWas(); renderSchedule();
    if (!quiet) {
      $('vp-setup').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      logEvent('setup', 'Opened Setup', b.name + ' · ' + sessionLabel(b.session) + ' ' + centralClock(b.start));
    }
  }
  function suClose() {
    suOpen = null; ws.suId = null; saveWs();
    $('vp-su-empty').hidden = false; $('vp-su-form').hidden = true; renderSchedule();
  }

  /* ================================================ Applicant Tracker */
  // Every applicant SET with a Room or Mode on the day shown. Groups, in order:
  // Observation (longest timer first), Waiting Room (earliest exam first), Tech Support
  // and Setup (longest timer first), then anything else (Testing).
  //   WR (light blue): 5 min before the exam it flashes slowly; at the exam time a 2 s
  //     alarm and it alternates highlight and lettering; 10 min late a 3 s alarm and
  //     it alternates blue and yellow.
  //   Observation (green): room flashes; at 1 min the line flashes 4 s, at 2 min 5 s;
  //     from 3 min it keeps flashing (no sound before 5 min); at 5 min a 5 s alarm and rapid
  //     flashing; at 10 min a loud alarm that repeats until acknowledged (each
  //     Acknowledge pauses it 5 minutes) and it flashes red, yellow, orange, yellow.
  // Only in the Main Room layout: Team Leads and above hear the alarms; the 10-minute
  // Observation alarm and its banner reach everyone in that layout. An Overlord's alarms
  // last 1 second, and their Silence All leaves only the flashing.
  var TK_CLOSED = ['Cancelled', 'Rescheduled', 'Duplicate', 'Dismissed', 'Terminated'];
  var TK_GROUP = { obs: 0, wr: 1, ts: 2, setup: 3, other: 4 };
  var tkRows = [];
  ws.tkFired = ws.tkFired || {};
  ws.tkAck = ws.tkAck || {};
  ws.tkPend = ws.tkPend || {};   // booking id -> the alarm waiting for Acknowledge
  var tkPlaying = {};            // booking id -> the sound playing now, so Acknowledge can cut it short
  [ws.tkFired, ws.tkAck].forEach(function (o) { Object.keys(o).forEach(function (k) { if (Date.now() - o[k] > 172800000) delete o[k]; }); });
  // Alarms before the 10-minute Observation mark are for Team Leads and up; that one is for everyone.
  // All of it only in the Main Room layout (owner, 2026-12-10).
  // The Tracker exists only on the page from 2026-12-10 on (VE_Scripts is deployed after the site).
  var HAS_TRACK = !!$('vp-track');
  function tkMain() { return !!(HAS_TRACK && work && work.getAttribute('data-layout') === 'main'); }
  function tkLead() { return !!(me && rank(me.role) >= 1 && tkMain()); }
  function tkOn() { return !!(me && tkMain()); }
  function tkOverlord() { return !!(me && me.role === 'Overlord'); }
  /** When the applicant went into their current Room and Mode: the first SET of that run. */
  function tkSince(b) {
    var l = b.setup || [], cur = suLatest(b), at = cur.at;
    for (var i = l.length - 2; i >= 0; i--) {
      if ((l[i].data.aroom || '') === (cur.data.aroom || '') && (l[i].data.aphase || '') === (cur.data.aphase || '')) at = l[i].at; else break;
    }
    return new Date(at).getTime();
  }
  function tkGroup(d) {
    return d.aphase === 'Observation' ? 'obs' : d.aroom === 'WR' ? 'wr' : d.aphase === 'Tech Support' ? 'ts' : d.aphase === 'Setup' ? 'setup' : 'other';
  }
  function tkBuild() {
    var day = el.date.value;
    tkRows = bookings.filter(function (b) {
      var su = suLatest(b);
      if (!su || b.date !== day || b.status === 'Done' || b.status === 'Pending') return false;
      return (su.data.aroom || su.data.aphase) && su.data.aphase !== 'Departed' && TK_CLOSED.indexOf(su.data.astatus) < 0;
    }).map(function (b) {
      var su = suLatest(b);
      return { b: b, d: su.data, g: tkGroup(su.data), since: tkSince(b), key: b.id + '|' + su.at };
    }).sort(function (x, y) {
      if (x.g !== y.g) return TK_GROUP[x.g] - TK_GROUP[y.g];
      if (x.g === 'wr') return x.b.start < y.b.start ? -1 : x.b.start > y.b.start ? 1 : 0;
      return x.since - y.since;                    // longest timer first
    });
  }
  function tkRender() {
    if (!tkOn()) { tkRows = []; tkBanner([]); return; }
    tkSoundLabel();
    tkBuild();
    if (!$('vp-side').hidden) {
      $('vp-tk-empty').hidden = !!tkRows.length;
      $('vp-tk-count').textContent = tkRows.length ? tkRows.length + ' tracked' : '';
      var TK_LABEL = { obs: 'Observation', wr: 'Waiting Room', ts: 'Tech Support', setup: 'Setup', other: 'Other' };
      $('vp-tk-list').innerHTML = tkRows.map(function (r, i) {
        var b = r.b, d = r.d, sq = d.sq || b.sq, code = d.code || 'F';
        // A divider line, with the group's name, where each group starts.
        var head = !i || tkRows[i - 1].g !== r.g ? '<li class="vp-tk__grp vp-tk__grp--' + r.g + '" role="presentation"><span>' + TK_LABEL[r.g] + '</span></li>' : '';
        return head + '<li class="vp-tk__row" data-tk="' + esc(b.id) + '" tabindex="0" title="Open ' + esc(suName(d) || b.name) + ' in Setup">' +
          '<span class="vp-tk__time mono">' + esc(centralClock(b.start)) + '</span>' +
          '<span class="vp-tk__room">' + esc((b.where && b.where.room) || d.aroom || '—') + '</span>' +
          '<span class="vp-tk__name">' + esc(suName(d) || b.name) + '</span>' +
          '<span class="vp-tk__timer mono" data-tk-timer>00:00</span>' +
          '<span class="vp-tk__facts">' + sessChip(b.session) + (b.exams.length ? examBadges(b.exams) : '') +
            '<span class="vp-tk__mode">' + esc((d.aphase || '—').toUpperCase()) + '</span>' +
            '<span>SQ ' + (sq ? esc(sqText(sq)) : '<span class="vp-sqtag is-needed">Needed</span>') + '</span>' +
            '<span>Age ' + esc(ageOut(d.age ? +d.age : b.age)) + '</span>' +
            '<span title="' + (d.origin === 'F' ? 'International' : 'Domestic') + '">' + originShort(d) + '</span>' +
            // Setup Status letter in bold, then the trouble flag in brackets: "F · Foxtrot [TTA]".
            '<span title="Setup Status"><strong>' + esc(code) + '</strong> · ' + esc(SETUP_CODE[code]) +
              (d.trouble ? ' <strong class="vp-tk__trouble" title="' + esc(TROUBLE[d.trouble] + (d.troubleNote ? ': ' + d.troubleNote : '')) + '">[' + esc(d.trouble) + ']</strong>' : '') + '</span>' +
          '</span>' +
          '<button type="button" class="btn vp-tk__ack" data-tk-ack hidden>Acknowledge</button></li>';
      }).join('');
    }
    tkTick();
  }
  /*
   * Alarm steps (owner, 2026-12-10, 3:14 PM):
   *   WR, from the exam time: at the time 1 s (low buzz); 10 and 15 min late 2 s;
   *     then every 5 min 3 s, 4 s, 5 s … (one second longer each time).
   *   Observation, from when it was SET: 5 and 10 min 1 s; 15 min the siren that
   *     repeats until acknowledged, with the banner on every tab.
   * fire names the step (each sounds once), sound and secs say what it plays.
   */
  /*
   * Alarm steps (owner, 2026-12-11, 11:36 AM). level is the loudness, 0 to 1.
   *   WR, from the exam time: at the time a 1 s low buzz (0.25); 10 and 15 min late a 1 s
   *     two-tone (0.25); then every 5 min a two-tone at 0.5, 2 s at 20 min and 1 s longer
   *     each time (25 min 3 s, 30 min 4 s …).
   *   Observation, from when it was SET: 10 min a 1 s low buzz (0.25); the siren (0.9) that
   *     repeats until acknowledged, with the banner on every tab: at 15 min for the Zoom
   *     operator, at 20 min for everyone else (owner, 2026-12-11, 11:58 AM).
   */
  function tkState(r, now) {
    var t = (now - r.since) / 1000, g = 'vp-tk__row tk-' + r.g;
    if (r.g === 'obs') {
      // The siren: at 15 min for the Zoom operator (function ZOOM), at 20 min for everyone else.
      if (t >= tkSirenAt()) return { cls: g + ' tk-obs-crit', crit: true };
      if (t >= 600) return { cls: g + ' tk-obs-rapid', fire: 'obs10', sound: 'buzz', secs: 1, level: 0.25, due: r.since + 600000, label: 'Observation 10 min' };
      if (t >= 300) return { cls: g + ' tk-obs-rapid' };   // rapid flashing, no sound
      if (t >= 180) return { cls: g + ' tk-obs-flash' };
      if ((t >= 60 && t < 64) || (t >= 120 && t < 125)) return { cls: g + ' tk-obs-flash' };
      return { cls: g };
    }
    if (r.g === 'wr') {
      var start = new Date(r.b.start).getTime(), late = (now - start) / 60000;
      if (late >= 20) {
        var n = Math.floor(late / 5) * 5;           // 20, 25, 30 …
        return { cls: g + ' tk-wr-late', fire: 'wr' + n, sound: 'alarm', secs: 2 + (n - 20) / 5, level: 0.5, due: start + n * 60000, label: 'Waiting room ' + n + ' min late' };
      }
      if (late >= 15) return { cls: g + ' tk-wr-late', fire: 'wr15', sound: 'alarm', secs: 1, level: 0.25, due: start + 900000, label: 'Waiting room 15 min late' };
      if (late >= 10) return { cls: g + ' tk-wr-late', fire: 'wr10', sound: 'alarm', secs: 1, level: 0.25, due: start + 600000, label: 'Waiting room 10 min late' };
      if (late >= 0) return { cls: g + ' tk-wr-due', fire: 'wr0', sound: 'buzz', secs: 1, level: 0.25, due: start, label: 'Waiting room exam time' };
      if (late >= -5) return { cls: g + ' tk-wr-soon' };
    }
    return { cls: g };
  }
  function tkSirenAt() { return saZoom() ? 900 : 1200; }
  var TK_PAUSE = 300000;   // Acknowledge pauses the siren 5 minutes
  function tkAcked(r, now) { return ws.tkAck[r.key] && now - ws.tkAck[r.key] < TK_PAUSE; }
  var tkNextLoud = 0;
  function tkTick() {
    if (!tkOn() || !tkRows || !tkRows.length) { tkBanner([]); tkHush(); if (HAS_TRACK) $('vp-track').classList.remove('tk-pane-flash'); return; }
    var now = nowMs(), shown = !$('vp-side').hidden, crits = [], paneFlash = false;
    tkRows.forEach(function (r) {
      var st = tkState(r, now);
      if (st.crit && !tkAcked(r, now)) crits.push(r);
      if (shown) {
        var row = $('vp-tk-list').querySelector('[data-tk="' + CSS.escape(r.b.id) + '"]');
        if (row) {
          row.querySelector('[data-tk-timer]').textContent = fmtDur(Math.max(0, (now - r.since) / 1000));
          if (row.className !== st.cls) row.className = st.cls;
          // Acknowledge shows on a line from its alarm until someone at this computer acknowledges it.
          var ack = row.querySelector('[data-tk-ack]'), paused = st.crit && tkAcked(r, now);
          ack.hidden = !(st.crit || ws.tkPend[r.b.id]);
          ack.textContent = paused ? 'Paused ' + fmtDur((TK_PAUSE - (now - ws.tkAck[r.key])) / 1000) : 'Acknowledge';
          ack.disabled = !!paused;
          ack.classList.toggle('is-due', !ack.hidden && !paused);
        }
      }
      // Every 5 minutes held in Observation, the whole tracker flashes yellow for 2 seconds.
      if (r.g === 'obs') { var held = (now - r.since) / 1000; if (held >= 300 && held % 300 < 2) paneFlash = true; }
      if (st.fire && !st.crit && tkLead()) {
        var k = r.key + '|' + st.fire;
        if (!ws.tkFired[k]) {
          ws.tkFired[k] = Date.now(); saveWs();
          // Sound only an alarm that just came due, not one long past when the page was opened.
          if (now - st.due < 60000) { tkSound(st.sound, r.b.id, st.secs, st.level); ws.tkPend[r.b.id] = st.label; saveWs(); }
          logEvent('tracker', st.label + ' alarm (' + (tkOverlord() ? 1 : st.secs) + ' s)', tkWho(r));
        }
      }
      if (st.crit && !ws.tkFired[r.key + '|obs15']) {
        ws.tkFired[r.key + '|obs15'] = Date.now(); saveWs();
        logEvent('tracker', 'Observation ' + tkSirenAt() / 60 + ' min siren', tkWho(r));
      }
    });
    $('vp-track').classList.toggle('tk-pane-flash', paneFlash && shown);
    // The siren repeats until every one is acknowledged. Everyone in the layout hears this one.
    // The siren repeats every 2.6 s until acknowledged; for an Overlord it sounds once.
    if (crits.length && Date.now() >= tkNextLoud) {
      var once = tkOverlord(), k15 = crits[0].key + '|siren1';
      if (!once || !ws.tkFired[k15]) { tkSound('siren', crits[0].b.id); if (once) { ws.tkFired[k15] = Date.now(); saveWs(); } }
      tkNextLoud = Date.now() + 2600;
    }
    if (!crits.length && tkPlaying.loud) tkHush();
    tkBanner(crits);
  }
  function tkWho(r) { return (suName(r.d) || r.b.name) + ' · ' + (r.d.aroom || '—') + ' · ' + centralClock(r.b.start); }
  /** Over every tab: an Observation past 10 minutes, with Acknowledge, for every Team Lead and up. */
  function tkBanner(crits) {
    var box = $('vp-tk-alert'); if (!box) return;
    box.hidden = !crits.length;
    if (!crits.length) { box.innerHTML = ''; return; }
    var now = nowMs();
    var html = crits.map(function (r) {
      return '<p><strong>' + esc(suName(r.d) || r.b.name) + '</strong> has been in Observation in ' + esc(r.d.aroom || 'an unknown room') +
        ' for <span class="mono" data-tk-since="' + r.since + '"></span>. <button type="button" class="btn" data-tk-ack-key="' + esc(r.key) + '">Acknowledge</button></p>';
    }).join('');
    if (box.getAttribute('data-html') !== html) { box.innerHTML = html; box.setAttribute('data-html', html); }
    qsa('#vp-tk-alert [data-tk-since]').forEach(function (n) { n.textContent = fmtDur((now - +n.getAttribute('data-tk-since')) / 1000); });
  }
  function tkAck(key) {
    var r = tkRows.filter(function (x) { return x.key === key; })[0]; if (!r) return;
    var crit = tkState(r, nowMs()).crit, what = crit ? 'Observation ' + tkSirenAt() / 60 + ' min' : (ws.tkPend[r.b.id] || '');
    if (crit) { ws.tkAck[key] = nowMs(); tkNextLoud = 0; }
    delete ws.tkPend[r.b.id]; saveWs();
    // Stop the sound now instead of letting it run out.
    [r.b.id].concat(crit ? ['loud'] : []).forEach(function (k) { var o = tkPlaying[k]; if (o) { try { o.stop(); } catch (e) {} delete tkPlaying[k]; } });
    logEvent('tracker', 'Acknowledged ' + what + ' alarm' + (crit ? ' (paused 5 min)' : ''), tkWho(r));
    tkTick();
  }
  document.addEventListener('click', function (e) {
    var a = e.target.closest('[data-tk-ack-key]'); if (a) { tkAck(a.getAttribute('data-tk-ack-key')); return; }
    var b = e.target.closest('[data-tk-ack]');
    if (b) { e.stopPropagation(); var row = b.closest('[data-tk]'); var r = tkRows.filter(function (x) { return x.b.id === row.getAttribute('data-tk'); })[0]; if (r) tkAck(r.key); }
  }, true);
  /* Sounds: made in the browser, no files. Browsers allow sound only after a click on the page. */
  var tkAudio = null;
  function tkUnlock() {
    try {
      tkAudio = tkAudio || new (window.AudioContext || window.webkitAudioContext)();
      if (tkAudio.state === 'suspended') tkAudio.resume();
    } catch (e) {}
    if (!HAS_TRACK) return;
    $('vp-tk-unlock').hidden = true; $('vp-tk-unlock2').hidden = true;
  }
  ['pointerdown', 'keydown'].forEach(function (ev) { document.addEventListener(ev, tkUnlock, { capture: true }); });
  /** Stop every sound playing now. */
  function tkHush() {
    Object.keys(tkPlaying).forEach(function (id) { try { tkPlaying[id].stop(); } catch (e) {} delete tkPlaying[id]; });
  }
  /**
   * kind: buzz (low), alarm (two tones), siren (rising sweep). secs: how long. level: 0 to 1.
   * Team Lead and up hear every tracker alarm; everyone else in the Main Room layout hears
   * only the siren, at the lowest level. Sound Off mutes all but the siren, which drops to
   * the lowest level; an Overlord's Silence All mutes the siren too. An Overlord's alarms last 1 s.
   */
  var TK_LOWEST = 0.05;
  function tkSound(kind, id, secs, level) {
    if (!tkOn()) return;
    var low = false;
    if (kind === 'siren') {
      if (settings.tkMute && tkOverlord()) return;
      low = settings.tkMute || (!tkLead() && !saZoom());   // the Zoom operator hears it at full level
    } else if (settings.tkMute || !tkLead()) return;
    if (!tkAudio || tkAudio.state !== 'running') { $('vp-tk-unlock').hidden = false; $('vp-tk-unlock2').hidden = false; return; }
    var a = tkAudio, t0 = a.currentTime, g = a.createGain(), o = a.createOscillator();
    secs = kind === 'siren' ? 2.4 : (secs || 1);
    if (tkOverlord()) secs = 1;
    level = low ? TK_LOWEST : kind === 'siren' ? 0.9 : (level || 0.25);
    g.gain.value = 0.0001; g.connect(a.destination); o.connect(g);
    if (kind === 'buzz') {                       // low buzz
      o.type = 'square'; o.frequency.value = 160; g.gain.setValueAtTime(level, t0);
    } else if (kind === 'siren') {               // rising siren sweep
      o.type = 'sawtooth';
      for (var j = 0; j < 4; j++) { o.frequency.setValueAtTime(600, t0 + j * 0.6); o.frequency.linearRampToValueAtTime(1400, t0 + j * 0.6 + 0.55); }
      g.gain.setValueAtTime(level, t0);
    } else {                                     // two-tone alarm
      o.type = 'triangle';
      for (var i = 0; i < Math.ceil(secs * 4); i++) { o.frequency.setValueAtTime(i % 2 ? 660 : 990, t0 + i * 0.25); g.gain.setValueAtTime(i % 2 ? level * 0.7 : level, t0 + i * 0.25); }
    }
    g.gain.setValueAtTime(0.0001, t0 + secs);
    o.start(t0); o.stop(t0 + secs + 0.05);
    var slot = kind === 'siren' ? 'loud' : id;
    if (slot) { tkPlaying[slot] = o; o.onended = function () { if (tkPlaying[slot] === o) delete tkPlaying[slot]; }; }
  }
  function tkSoundLabel() {
    setToggle($('vp-tk-sound'), !settings.tkMute);
    $('vp-tk-sound').textContent = settings.tkMute ? (tkOverlord() ? 'All Silenced' : 'Sound Off') : (tkOverlord() ? 'Silence All' : 'Sound On');
    $('vp-tk-sound').title = tkOverlord() ? 'Silence every alarm; only the flashing is left' : 'Mute the alarms; the Observation siren drops to its lowest level';
  }
  if (HAS_TRACK) {
  tkSoundLabel();
  $('vp-tk-sound').addEventListener('click', function () {
    settings.tkMute = !settings.tkMute; saveSettings(['tkMute']);
    tkSoundLabel();
    if (settings.tkMute) tkHush();
    else { tkUnlock(); tkSound('buzz', null, 1, 0.25); }   // a sample, so they know it works
  });
  $('vp-tk-list').addEventListener('click', function (e) {
    if (e.target.closest('[data-tk-ack]')) return;
    var row = e.target.closest('[data-tk]'); if (!row) return;
    var b = bookings.filter(function (x) { return x.id === row.getAttribute('data-tk'); })[0];
    if (b) suPick(b);
  });
  $('vp-tk-list').addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.matches('[data-tk]')) e.target.click(); });
  }

  /* ================================================ Room Status Bar */
  // WR and R0-R10 for the session in My Session. Off: a plain square. On: lit.
  // With a task (Observation, Setup, Tech Support, Testing) it grows to "R2 - Observation"
  // and, while empty (available), is lit solid. With an applicant in it the name is
  // added and it flashes slowly. A room with no task is always off (WR excepted). A Team Lead and up taps a room to turn it on or off and
  // sets its task from ▾ (Overlord only, owner 2026-12-11). Where applicants are
  // comes from Setup's Room and from VEs loading or timing them in their room (RM2 = R2).
  var ROOM_IDS = ['WR', 'R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9', 'R10'];
  var ROOM_TASK_CLASS = { 'Observation': 'obs', 'Setup': 'setup', 'Tech Support': 'ts', 'Testing': 'test' };
  var rooms = ROOM_IDS.map(function (id) { return { room: id, on: id === 'WR', task: '' }; }), roomsFor = '';
  /** Applicants in each room now: on the day shown, not Done, not Departed. */
  function roomOccupants() {
    var occ = {};
    bookings.forEach(function (b) {
      if (b.date !== el.date.value || b.status === 'Done' || b.status === 'Pending' || !b.where || !b.where.room) return;
      (occ[b.where.room] = occ[b.where.room] || []).push(b);
    });
    return occ;
  }
  function renderRooms() {
    var bar = $('vp-rooms'); if (!bar || !me) return;
    // Only an Overlord sets the indicators (owner, 2026-12-11); everyone else just sees them.
    var occ = roomOccupants(), lead = me.role === 'Overlord';
    bar.classList.toggle('is-lead', lead);
    bar.innerHTML = rooms.map(function (r) {
      // A room with no task is always off (WR excepted: it follows the Zoom). An applicant in it lights it.
      var people = occ[r.room] || [], on = (r.room === 'WR' ? r.on : r.on && !!r.task) || people.length > 0;
      var names = people.map(function (b) { var s = suLatest(b); return (s && suName(s.data)) || b.name; });
      var kind = ROOM_TASK_CLASS[r.task] || '';
      var cls = 'vp-room' + (on ? ' is-on' : ' is-off') + (r.room === 'WR' ? ' vp-room--wr' : '') + (kind ? ' vp-room--' + kind : '') +
        (on && (r.task || people.length) ? ' is-big' : '') +
        // Solid while available; flashing only while an applicant is in it (owner, 2026-12-11).
        (people.length ? ' is-occupied' : (r.task && on ? ' is-available' : '')) +
        // READY: rapid yellow flash while marked READY, Testing or Tech Support, and empty.
        (roomReady(r, people) ? ' is-ready' : '');
      var label = r.room + (r.task && on ? ' - ' + r.task : '');   // off: just the room
      var title = label + (on ? '' : ' (off)') + (people.length ? ': ' + names.join(', ') : r.task ? ' (available)' : '') +
        (roomReady(r, people) ? ', READY (' + (r.readyBy || '') + ')' : '') +
        (lead ? '. Tap to turn ' + (on ? 'off' : 'on') + '; ▾ for its task.' : '');
      return '<div class="' + cls + '" title="' + esc(title) + '">' +
        '<button type="button" class="vp-room__main" data-room="' + r.room + '"' + (lead ? '' : ' tabindex="-1"') + ' aria-pressed="' + on + '">' +
          '<span class="vp-room__id">' + esc(label) + '</span>' +
          (people.length ? '<span class="vp-room__who">' + esc(names.join(', ')) + '</span>' : '') +
        '</button>' +
        (roomReady(r, people) && rank(me.role) >= 2 ? '<button type="button" class="vp-room__more vp-room__unready" data-room-unready="' + r.room + '" title="Turn READY off for ' + r.room + '" aria-label="Turn READY off for ' + r.room + '">✕</button>' : '') +
        (lead ? '<button type="button" class="vp-room__more" data-room-menu="' + r.room + '" aria-label="' + r.room + ' task" aria-haspopup="menu">▾</button>' : '') +
        '</div>';
    }).join('');
    // Names get two lines; a room whose names still do not fit gets a third.
    qsa('#vp-rooms .vp-room__who').forEach(function (n) { if (n.scrollHeight > n.clientHeight + 1) n.classList.add('is-3'); });
    renderReady(occ);
  }
  var READY_TASKS = ['Testing', 'Tech Support'];
  function roomReady(r, people) { return !!(r.ready && r.on && READY_TASKS.indexOf(r.task) >= 0 && !(people || []).length); }
  /** My Session's READY button, and READY beside the room in Setup's Room list. */
  function renderReady(occ) {
    occ = occ || roomOccupants();
    var btn = $('vp-ready'); if (!btn || !rooms) return;
    var mine = /^RM\d{1,2}$/.test(el.myRoom.value) ? 'R' + el.myRoom.value.slice(2) : '';
    var r = rooms.filter(function (x) { return x.room === mine; })[0];
    var ready = !!(r && roomReady(r, occ[mine]));
    var can = !!(r && checkedIn() && r.on && READY_TASKS.indexOf(r.task) >= 0 && !(occ[mine] || []).length);
    btn.textContent = ready ? 'READY ' + mine + ' ✓' : 'READY ' + (mine || '');
    setToggle(btn, ready);
    btn.disabled = !can;
    btn.classList.toggle('is-ready', ready);
    btn.title = ready ? mine + ' is READY (' + (r.readyBy || '') + '). Press again to mark it READY again; an Admin or Overlord turns it off.'
      : !checkedIn() ? 'Check in to your room first.'
      : !r || !r.on || READY_TASKS.indexOf(r.task) < 0 ? mine + ' must be set to Testing or Tech Support (by an Overlord) before it can be READY.'
      : (occ[mine] || []).length ? mine + ' has an applicant in it.' : 'Mark ' + mine + ' READY for an applicant.';
    // The option's value stays the room (R3); only its text gains " · READY".
    qsa('#vp-su-aroom option').forEach(function (o) {
      if (!o.hasAttribute('value')) o.setAttribute('value', o.textContent.replace(/ · READY$/, ''));
      var rr = rooms.filter(function (x) { return x.room === o.value; })[0];
      o.textContent = o.value ? o.value + (rr && roomReady(rr, occ[o.value]) ? ' · READY' : '') : 'Select';
    });
  }
  function setReady(room, ready) {
    var r = rooms.filter(function (x) { return x.room === room; })[0]; if (!r) return;
    var before = r.ready; r.ready = ready; r.readyBy = ready ? me.call : ''; renderRooms();
    call('rooms.ready', { date: el.date.value, slot: el.slot.value, room: room, ready: ready }).then(function (res) {
      if (res.rooms) { rooms = res.rooms; renderRooms(); }
      say($('vp-checkin-status'), ready ? '✓ ' + room + ' is READY' : room + ' READY off', ready ? 'ok' : '');
    }).catch(function (err) { r.ready = before; renderRooms(); say($('vp-checkin-status'), err.message, 'error'); });
  }
  // Every press marks READY (again); the latest press is the one kept.
  if ($('vp-ready')) $('vp-ready').addEventListener('click', function () { setReady('R' + el.myRoom.value.slice(2), true); });
  function roomSet(room, change) {
    var r = rooms.filter(function (x) { return x.room === room; })[0]; if (!r) return;
    var before = Object.assign({}, r);
    Object.assign(r, change); renderRooms();   // show it at once
    call('rooms.set', Object.assign({ date: el.date.value, slot: el.slot.value, room: room }, change)).then(function (res) {
      if (res.rooms) { rooms = res.rooms; renderRooms(); }
    }).catch(function (err) { Object.assign(r, before); renderRooms(); say($('vp-checkin-status'), err.message, 'error'); });
  }
  if ($('vp-rooms')) $('vp-rooms').addEventListener('click', function (e) {
    var un = e.target.closest('[data-room-unready]');
    if (un) { setReady(un.getAttribute('data-room-unready'), false); return; }
    var menuBtn = e.target.closest('[data-room-menu]');
    if (menuBtn) { roomMenu(menuBtn); return; }
    var b = e.target.closest('[data-room]'); if (!b || me.role !== 'Overlord') return;
    $('vp-rooms-menu').hidden = true;
    var room = b.getAttribute('data-room'), r = rooms.filter(function (x) { return x.room === room; })[0];
    var occupied = (roomOccupants()[room] || []).length;
    // No task, no light: tapping a room without a task opens its task list instead.
    if (room !== 'WR' && !r.task) { roomMenu(b.parentNode.querySelector('[data-room-menu]')); return; }
    if (occupied && r.on) { say($('vp-checkin-status'), room + ' has an applicant in it. Move them first, from ▾ or Setup.', 'error'); return; }
    roomSet(room, { on: !r.on });
  });
  function roomMenu(btn) {
    var room = btn.getAttribute('data-room-menu'), r = rooms.filter(function (x) { return x.room === room; })[0], m = $('vp-rooms-menu');
    var admin = me.role === 'Overlord', people = roomOccupants()[room] || [];
    var opt = function (task, label, ok) {
      return '<button type="button" role="menuitemradio" aria-checked="' + (r.task === task) + '" data-room-task="' + esc(task) + '"' + (ok ? '' : ' disabled title="Only an Overlord sets the indicators"') + '>' +
        (r.task === task ? '✓ ' : '') + label + '</button>';
    };
    m.innerHTML = '<p class="vp-rooms-menu__h">' + room + '</p>' +
      opt('', 'No task', r.task !== 'Observation' || admin) + opt('Observation', 'Observation', admin) + opt('Setup', 'Setup', true) +
      opt('Tech Support', 'Tech Support', true) + opt('Testing', 'Testing', true) +
      (r.ready ? '<button type="button" role="menuitem" data-room-menu-unready>Turn off READY</button>' : '') +
      people.map(function (b) {
        var s = suLatest(b), nm = (s && suName(s.data)) || b.name;
        return '<button type="button" role="menuitem" data-room-out="' + esc(b.id) + '">Take ' + esc(nm) + ' out of ' + room + '</button>';
      }).join('');
    m.setAttribute('data-for', room);
    var rect = btn.getBoundingClientRect();
    m.style.left = Math.min(rect.left + window.scrollX, window.scrollX + document.documentElement.clientWidth - 230) + 'px';
    m.style.top = (rect.bottom + window.scrollY + 4) + 'px';
    m.hidden = false;
    var first = m.querySelector('button:not([disabled])'); if (first) first.focus();
  }
  if ($('vp-rooms-menu')) $('vp-rooms-menu').addEventListener('click', function (e) {
    var m = $('vp-rooms-menu'), room = m.getAttribute('data-for');
    var t = e.target.closest('[data-room-task]');
    if (t && !t.disabled) {
      var task = t.getAttribute('data-room-task');
      roomSet(room, room === 'WR' ? { task: task } : { task: task, on: !!task });   // No task = off
      m.hidden = true; return;
    }
    if (e.target.closest('[data-room-menu-unready]')) { setReady(room, false); m.hidden = true; return; }
    var o = e.target.closest('[data-room-out]');
    if (o) {
      var b = bookings.filter(function (x) { return x.id === o.getAttribute('data-room-out'); })[0]; m.hidden = true; if (!b) return;
      b.where = { room: '', at: new Date().toISOString() }; renderRooms();
      call('rooms.move', { date: b.date, slot: b.session, bookingId: b.id, applicant: b.name, room: '' }).then(loadSchedule)
        .catch(function (err) { say($('vp-checkin-status'), err.message, 'error'); loadSchedule(); });
    }
  });
  document.addEventListener('click', function (e) {
    if ($('vp-rooms-menu') && !$('vp-rooms-menu').hidden && !e.target.closest('#vp-rooms-menu') && !e.target.closest('#vp-rooms')) $('vp-rooms-menu').hidden = true;
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && $('vp-rooms-menu')) $('vp-rooms-menu').hidden = true; });

  /**
   * The session a result is filed and posted under: the applicant's own, from their booked
   * time, so the bot's post matches Session Applicants (owner, 2026-12-11). A walk-in has
   * no booking and takes the Session in My Session. The Apps Script decides the same way.
   */
  function resultSlot() { return ws.scheduled ? sessionFor(new Date(ws.scheduled)) : el.slot.value; }

  /* ================================================ Session Alarm */
  // Session Alarm (owner, 2026-12-11; join bell at 30 min, 11:36 AM), per computer: 45 minutes before an exam session
  // starts, a loud alarm and the spoken announcement "PARC Exam Session starting soon",
  // repeating until silenced (at most 2 minutes); at the session join time, 30 minutes
  // before the start, a bell. The start is the first booked exam in the session, as on
  // the scheduler. A VE whose function includes ZOOM always has it on and cannot silence it.
  var SA_WARN = 45, SA_JOIN = 30, saActive = null, saNext = 0, SA_LOW = 0.05;
  var HAS_SA = !!$('vp-sa-toggle');   // the page in service before 2026-12-11 has no Session Alarm
  function saZoom() { return funcList(myExamFunc()).indexOf('ZOOM') >= 0 || funcList(myPick ? myPick.get() : '').indexOf('ZOOM') >= 0; }
  function saOn() { return !!(HAS_SA && me && (settings.saOn || saZoom())); }
  function saRender() {
    var on = saOn(), z = saZoom(), b = $('vp-sa-toggle');
    if (!b) return;
    b.textContent = on ? 'Session Alarm On' : 'Session Alarm Off';
    setToggle(b, on); b.classList.toggle('is-on', on);
    b.disabled = z;
    b.title = z ? 'ZOOM: the Session Alarm stays on' : 'Loud alarm ' + SA_WARN + ' minutes before an exam session starts, and a bell at the join time';
    var s = $('vp-sa-silence');
    s.disabled = !saActive || (z && saActive.low);
    s.title = !saActive ? 'No alarm is sounding' : z ? 'ZOOM: turns the alarm down to its lowest level (it keeps sounding)' : 'Stop the alarm that is sounding';
  }
  /** Today's sessions that have exams booked: session code -> first exam time. */
  function saSessions() {
    var today = centralDate(new Date(nowMs())), out = {};
    bookings.forEach(function (b) {
      if (b.date !== today || /Rescheduled|Cancel/i.test(b.status || '')) return;
      var t = new Date(b.start).getTime();
      if (!out[b.session] || t < out[b.session]) out[b.session] = t;
    });
    return out;
  }
  function saTick() {
    if (!me || !HAS_SA) return;
    saRender();
    if (!saOn()) { if (saActive) saStop(); return; }
    var now = nowMs(), ss = saSessions();
    Object.keys(ss).forEach(function (slot) {
      var start = ss[slot];
      [['warn', start - SA_WARN * 60000], ['join', start - SA_JOIN * 60000]].forEach(function (step) {
        var key = centralDate(new Date(start)) + '|' + slot + '|' + step[0];
        ws.saFired = ws.saFired || {};
        if (ws.saFired[key] || now < step[1]) return;
        ws.saFired[key] = Date.now(); saveWs();
        if (now - step[1] > 120000) return;            // long past when the page was opened: stay quiet
        saStart(step[0], slot, start);
      });
    });
    if (saActive) {
      if (Date.now() > saActive.until) saStop();
      else if (saActive.kind === 'warn' && Date.now() >= saNext) { saPlay('warn'); saNext = Date.now() + 9000; }
    }
  }
  function saStart(kind, slot, start) {
    saActive = { kind: kind, slot: slot, start: start, until: Date.now() + (kind === 'warn' ? 120000 : 15000) };
    saNext = 0;
    var box = $('vp-sa-alert');
    box.innerHTML = '<p><strong>' + (kind === 'warn' ? 'PARC Exam Session starting soon' : 'Time to join') + ':</strong> ' + esc(sessionLabel(slot)) +
      ' starts at ' + esc(centralClock(new Date(start).toISOString())) + ' CT' + (kind === 'join' ? ' (join now)' : ' (join at ' + esc(centralClock(new Date(start - SA_JOIN * 60000).toISOString())) + ' CT)') +
      ' <button type="button" class="btn" data-sa-silence>' + (saZoom() ? 'Lower Alarm' : 'Silence Alarms') + '</button></p>';
    box.hidden = false;
    logEvent('alarm', kind === 'warn' ? 'Session Alarm: starting soon' : 'Session Alarm: join bell', sessionLabel(slot) + ' · ' + centralClock(new Date(start).toISOString()));
    if (kind === 'join') saPlay('join');
    saRender();
  }
  function saStop() {
    saActive = null; if ($('vp-sa-alert')) $('vp-sa-alert').hidden = true; tkHush();
    try { window.speechSynthesis && window.speechSynthesis.cancel(); } catch (e) {}
    saRender();
  }
  /** warn: loud two-tone alarm, then the spoken announcement. join: a bell, three strikes. test: one strike. */
  function saPlay(kind) {
    if (!tkAudio || tkAudio.state !== 'running') { $('vp-tk-unlock2').hidden = false; return; }
    var a = tkAudio, t0 = a.currentTime, low = !!(saActive && saActive.low);
    if (kind === 'warn') {
      var g = a.createGain(), o = a.createOscillator(), lv = low ? SA_LOW : 0.6;
      o.type = 'square'; g.gain.value = 0.0001; o.connect(g); g.connect(a.destination);
      for (var i = 0; i < 12; i++) { o.frequency.setValueAtTime(i % 2 ? 700 : 1050, t0 + i * 0.25); g.gain.setValueAtTime(lv, t0 + i * 0.25); }
      g.gain.setValueAtTime(0.0001, t0 + 3);
      o.start(t0); o.stop(t0 + 3.05);
      tkPlaying['session'] = o;
      setTimeout(function () {
        if (!saActive) return;
        try {
          var u = new SpeechSynthesisUtterance('PARC Exam Session starting soon');
          u.rate = 0.95; u.volume = saActive.low ? 0.15 : 1; window.speechSynthesis.speak(u);
        } catch (e) {}
      }, 3200);
    } else {
      (kind === 'test' ? [0] : [0, 1.4, 2.8]).forEach(function (d) {
        [880, 1760, 2640].forEach(function (f, k) {
          var g = a.createGain(), o = a.createOscillator(), lv = low ? SA_LOW : 0.5;
          o.type = 'sine'; o.frequency.value = f; o.connect(g); g.connect(a.destination);
          g.gain.setValueAtTime(k ? lv * 0.3 / k : lv, t0 + d); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + (kind === 'test' ? 0.9 : 1.3));
          o.start(t0 + d); o.stop(t0 + d + (kind === 'test' ? 0.95 : 1.35));
          if (!k) tkPlaying['bell' + d] = o;
        });
      });
    }
  }
  if (HAS_SA) $('vp-sa-toggle').addEventListener('click', function () {
    if (saZoom()) return;
    settings.saOn = !settings.saOn; store.set(LS, 'vp-settings', settings);
    if (settings.saOn) { tkUnlock(); saPlay('test'); loadSchedule(); }   // one bell strike, so they know it works
    else saStop();
    logEvent('alarm', settings.saOn ? 'Session Alarm on' : 'Session Alarm off', '');
    saRender();
  });
  /** Silence stops it; for a ZOOM VE it only turns the same sound down to its lowest level. */
  function saSilence() {
    if (!saActive) return;
    if (saZoom()) {
      saActive.low = true; tkHush();
      try { window.speechSynthesis && window.speechSynthesis.cancel(); } catch (e) {}
      logEvent('alarm', 'Lowered the Session Alarm (ZOOM)', sessionLabel(saActive.slot));
      saRender(); return;
    }
    logEvent('alarm', 'Silenced the Session Alarm', sessionLabel(saActive.slot));
    saStop();
  }
  if ($('vp-sa-silence')) $('vp-sa-silence').addEventListener('click', saSilence);
  document.addEventListener('click', function (e) { if (e.target.closest('[data-sa-silence]')) saSilence(); });

  /** Under Save + Copy: which Telegram circle the result goes to. */
  function renderPostTo() {
    var n = $('vp-postto'); if (!n) return;
    var slot = resultSlot();
    n.innerHTML = 'Result posts to <strong>' + esc(slot) + ' · ' + esc(resultCircle(slot)) + '</strong>';
  }
  renderPostTo();

  if (HAS_SETUP) {
  $('vp-su-clear').addEventListener('click', suClose);
  // Copy a Zoom label.
  $('vp-su-form').addEventListener('click', function (e) {
    var c = e.target.closest('[data-zl-copy]'); if (!c) return;
    var box = $(c.getAttribute('data-zl-copy')), txt = box.value;
    var ok = function () { c.textContent = 'Copied'; setTimeout(function () { c.textContent = 'Copy'; }, 1500); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(ok, fallback); else fallback();
    function fallback() { box.select(); try { document.execCommand('copy'); ok(); } catch (err) {} }
  });
  if ($('vp-zl-1')) $('vp-su-form').addEventListener('change', zoomLabels);
  // The full name, ready to paste into ExamTools or a message.
  if ($('vp-su-copy')) $('vp-su-copy').addEventListener('click', function () {
    var name = $('vp-su-name').textContent.trim(), btn = $('vp-su-copy');
    var done = function () { btn.textContent = 'Copied'; setTimeout(function () { btn.textContent = 'Copy'; }, 1500); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(name).then(done, function () { selectName(); });
    else selectName();
    function selectName() {
      var r = document.createRange(); r.selectNodeContents($('vp-su-name'));
      var sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
      try { document.execCommand('copy'); done(); } catch (e) {}
    }
  });
  $('vp-su-form').addEventListener('input', function (e) {
    suDirty = true;
    if (e.target.id === 'vp-su-handiham') return;
    suWas();
  });
  $('vp-su-sq').addEventListener('change', function () { $('vp-su-sqother').hidden = $('vp-su-sq').value !== 'OTHER'; if (!$('vp-su-sqother').hidden) $('vp-su-sqother').focus(); });
  $('vp-su-vec').addEventListener('change', function () { $('vp-su-vecother').hidden = $('vp-su-vec').value !== 'Other'; });
  if ($('vp-su-trouble')) $('vp-su-trouble').addEventListener('change', function () {
    var on = !!$('vp-su-trouble').value;
    $('vp-su-troublenote').disabled = !on;
    if (on) $('vp-su-troublenote').focus(); else $('vp-su-troublenote').value = '';
  });
  // WR means Waiting: choosing WR sets Mode to Waiting; leaving WR clears it.
  $('vp-su-aroom').addEventListener('change', function () {
    if ($('vp-su-aroom').value === 'WR') $('vp-su-aphase').value = 'Waiting';
    else if ($('vp-su-aphase').value === 'Waiting') $('vp-su-aphase').value = '';
  });
  $('vp-su-handiham').addEventListener('change', function () {
    $('vp-su-handi').disabled = !$('vp-su-handiham').checked;
    if ($('vp-su-handiham').checked) $('vp-su-handi').focus(); else $('vp-su-handi').value = '';
  });
  $('vp-su-form').addEventListener('change', function () { suDirty = true; });
  $('vp-su-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var b = suOpen; if (!b) return;
    var d = suData(), st = $('vp-su-status');
    if ($('vp-su-sq').value === 'OTHER' && !d.sq) { $('vp-su-sqother').focus(); say(st, 'Enter where they heard of PARC, or choose another SQ.', 'error'); return; }
    if (d.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email)) { $('vp-su-email').focus(); say(st, 'That email address does not look right.', 'error'); return; }
    if (d.age && !/^\d{1,3}$/.test(d.age)) { $('vp-su-age').focus(); say(st, 'Age must be a number.', 'error'); return; }
    if (!d.first && !d.last) { $('vp-su-first').focus(); say(st, 'The name cannot be empty.', 'error'); return; }
    if (d.callsign && !/^[A-Z0-9]{3,8}$/.test(d.callsign)) { $('vp-su-callsign').focus(); say(st, 'A call sign is 3 to 8 letters and numbers.', 'error'); return; }
    var btn = $('vp-su-set'); btn.disabled = true; say(st, 'Setting…');
    call('setup.set', { bookingId: b.id, date: b.date, slot: b.session, applicant: suName(d), data: d }).then(function () {
      btn.disabled = false;
      return loadSchedule();
    }).then(function () {
      var nb = bookings.filter(function (x) { return x.id === b.id; })[0];
      if (nb) { suOpen = nb; suFill(nb); suWas(); }
      // The VE who has this applicant loaded picks the changes up on their next Load.
      if (ws.bookingId === b.id && nb) { var su = suLatest(nb); ws.meta.setup = su; saveWs(); renderInfo(); }
    }).catch(function (err) { btn.disabled = false; say(st, err.message, 'error'); });
  });
  $('vp-sched-list').addEventListener('click', function (e) {
    var btn = e.target.closest('[data-setup]'); if (!btn) return;
    var b = bookings.filter(function (x) { return x.id === btn.getAttribute('data-setup'); })[0]; if (!b) return;
    if (suOpen && suOpen.id === b.id) { $('vp-setup').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); return; }
    suPick(b);
  });
  }

  $('vp-sched-hide').addEventListener('change', renderSchedule);
  $('vp-sched-refresh').addEventListener('click', loadSchedule);
  el.date.addEventListener('change', function () { jumpPending = true; loadSchedule(); });
  el.slot.addEventListener('change', function () { jumpPending = true; renderSchedule(); renderInfo(); renderPostTo(); loadSchedule(); });
  // Every 15 seconds, so a stopwatch another VE starts or pauses shows up quickly.
  // In the Main Room layout the list stays fresh on every tab, so the tracker's alarms reach them anywhere.
  setInterval(function () {
    // On the Session tab, or anywhere in the Main Room layout, where the tracker's alarms live.
    if (me && ((!$('panel-session').hidden && document.visibilityState !== 'hidden') || tkMain() || saOn())) loadSchedule();
  }, 15000);
  document.addEventListener('visibilitychange', function () { if (me && document.visibilityState === 'visible' && !$('panel-session').hidden) loadSchedule(); });
  // Time colours move on their own between refreshes.

  /* ================================================================ links */
  var zoomA = $('dash-zoom');
  if (settings.zoom) zoomA.href = settings.zoom;
  $('dash-telegram').addEventListener('click', function () {
    var u = (settings.telegram || '').replace(/^@/, '');
    if (u) window.open('https://t.me/' + encodeURIComponent(u), '_blank', 'noopener');
    else openSettings();
  });
  $('dash-copy-next').addEventListener('click', function (e) {
    var b = e.currentTarget;
    logEvent('copy-next', 'Copied next-steps link', '');
    copyText(main.getAttribute('data-next-steps')).then(function () {
      b.textContent = 'Copied'; setTimeout(function () { b.textContent = 'Copy Next-Steps Link'; }, 1500);
    });
  });

  /* ======================================================== reader script */
  var frame = $('dash-reader-frame'), readerName = $('dash-reader-name'), readerTab = $('dash-reader-tab');
  function openReader(href, name, quiet) {
    if (!quiet) logEvent('script', 'Opened script', name);
    if (main.hasAttribute('data-preview')) {
      // Standalone preview outside parcradio.net: the scripts are not available here.
      frame.removeAttribute('src');
      frame.srcdoc = '<p style="font:16px system-ui;padding:2rem;color:#565E66">The <strong>' + esc(name) +
        '</strong> reader script (' + esc(href) + ') loads here on parcradio.net.</p>';
    } else frame.src = href;
    frame.title = 'Reader script: ' + name;
    readerName.textContent = name; readerTab.href = href;
    qsa('input[name="vp-script"]').forEach(function (r) { r.checked = r.value === href; });
    store.set(LS, 'vp-reader', { href: href, name: name });
  }
  qsa('input[name="vp-script"]').forEach(function (r) {
    r.addEventListener('change', function () { if (r.checked) openReader(r.value, r.getAttribute('data-name')); });
  });
  $('dash-reader-more').addEventListener('change', function (e) {
    var s = e.target; if (!s.value) return;
    openReader(s.value, s.options[s.selectedIndex].text); s.value = '';
  });
  document.querySelectorAll('a[data-reader-link]').forEach(function (a) {
    a.addEventListener('click', function (e) {
      e.preventDefault(); selectTab($('tab-session'));
      openReader(a.getAttribute('href'), a.textContent.trim());
      frame.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });
  $('dash-reader-focus').addEventListener('click', function (e) {
    var on = work.classList.toggle('is-reader-focus');
    e.currentTarget.setAttribute('aria-pressed', String(on));
    e.currentTarget.textContent = on ? 'Restore' : 'Expand';
  });
  var savedReader = store.get(LS, 'vp-reader', null);
  if (savedReader) openReader(savedReader.href, savedReader.name, true);

  /* ============================================ panels: rearrange, pop out */
  // Each layout has four places (s1-s4). A VE can drag panels between them,
  // or press ⇄; the arrangement is kept per layout in this browser.
  var PANELS = {
    info:   { el: qs('.vp-info'),    title: 'Applicant' },
    timer:  { el: $('dash-session'), title: 'Exam Details' },
    list:   { el: $('vp-schedule'),  title: 'Session Applicants' },
    reader: { el: qs('.vp-work > .dash-reader'), title: 'Reader Script' }
  };
  var LAYOUTS = {
    standard: { size: { s1: 'narrow', s2: 'wide', s3: 'narrow', s4: 'wide' },   order: { info: 's1', list: 's2', timer: 's3', reader: 's4' } },
    time:     { size: { s1: 'narrow', s2: 'tall', s3: 'narrow', s4: 'narrow' }, order: { timer: 's1', reader: 's2', list: 's3', info: 's4' } },
    // READ: Current Applicant strip, then the script left to right, then the rest in a row below.
    read:     { size: { s1: 'full', s2: 'narrow', s3: 'narrow', s4: 'narrow' }, order: { reader: 's1', info: 's2', list: 's3', timer: 's4' } },
    // MAIN ROOM: the standard panels, with Setup (Team Lead and up) down the side.
    main:     { size: { s1: 'narrow', s2: 'wide', s3: 'narrow', s4: 'wide' },   order: { info: 's1', list: 's2', timer: 's3', reader: 's4' } }
  };
  var SLOTS = ['s1', 's2', 's3', 's4'];
  // December 10, 2026: every saved panel arrangement goes back to its layout's places once,
  // after the Main Room layout and Setup moved things around (owner asked to reset panels).
  if (ws.orderV !== 2) { ws.order = {}; ws.orderV = 2; saveWs(); }
  var popped = {};
  function currentOrder() {
    var l = work.getAttribute('data-layout'), saved = (ws.order || {})[l];
    var o = Object.assign({}, LAYOUTS[l].order);
    if (saved && SLOTS.every(function (sl) { return Object.keys(saved).some(function (k) { return saved[k] === sl; }); })) o = Object.assign(o, saved);
    return o;
  }
  function arrange() {
    var l = work.getAttribute('data-layout'), o = currentOrder();
    Object.keys(PANELS).forEach(function (k) {
      var target = popped[k] ? popped[k].holder : PANELS[k].el;
      target.style.gridArea = o[k];
      target.setAttribute('data-size', LAYOUTS[l].size[o[k]]);
      PANELS[k].el.setAttribute('data-size', LAYOUTS[l].size[o[k]]);
    });
  }
  function swapPanels(a, b) {
    if (!a || !b || a === b) return;
    var l = work.getAttribute('data-layout'), o = currentOrder(), t = o[a];
    o[a] = o[b]; o[b] = t;
    ws.order = ws.order || {}; ws.order[l] = o; saveWs();
    arrange(); jumpPending = true; renderSchedule();
  }
  function nextPanel(k) {
    var o = currentOrder(), at = SLOTS.indexOf(o[k]), want = SLOTS[(at + 1) % SLOTS.length];
    return Object.keys(o).filter(function (x) { return o[x] === want; })[0];
  }
  $('vp-arrange-reset').addEventListener('click', function () {
    if (ws.order) delete ws.order[work.getAttribute('data-layout')];
    saveWs(); arrange(); jumpPending = true; renderSchedule();
  });

  // Controls on each panel's heading: ⠿ drag, ⇄ move along, ⧉ pop out.
  Object.keys(PANELS).forEach(function (k) {
    var p = PANELS[k], head = p.el.querySelector('.dash-card__head');
    p.el.setAttribute('data-panel', k);
    var box = document.createElement('span');
    box.className = 'vp-mod';
    box.innerHTML =
      // A span, not a button: some browsers will not start a drag from a button.
      '<span class="vp-mod__btn vp-mod__grip" draggable="true" title="Drag onto another panel to swap" aria-hidden="true">⠿</span>' +
      '<button type="button" class="vp-mod__btn" data-mod="move" title="Move to the next place" aria-label="Move ' + p.title + ' to the next place">⇄</button>' +
      '<button type="button" class="vp-mod__btn" data-mod="pop" title="Pop out into its own window" aria-label="Pop ' + p.title + ' out into its own window">⧉</button>';
    head.appendChild(box);
    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-mod]'); if (!b) return;
      if (b.getAttribute('data-mod') === 'move') swapPanels(k, nextPanel(k));
      else if (popped[k]) bringBack(k); else popOut(k);
    });
    box.querySelector('.vp-mod__grip').addEventListener('dragstart', function (e) {
      e.dataTransfer.setData('text/plain', 'vp-panel:' + k);
      e.dataTransfer.effectAllowed = 'move';
      work.classList.add('is-dragging');
    });
    box.querySelector('.vp-mod__grip').addEventListener('dragend', function () {
      work.classList.remove('is-dragging');
      qsa('.vp-blk.is-drop').forEach(function (x) { x.classList.remove('is-drop'); });
    });
  });
  work.addEventListener('dragover', function (e) {
    var t = e.target.closest('.vp-blk[data-panel]'); if (!t) return;
    e.preventDefault();
    qsa('.vp-blk.is-drop').forEach(function (x) { if (x !== t) x.classList.remove('is-drop'); });
    t.classList.add('is-drop');
  });
  work.addEventListener('drop', function (e) {
    var t = e.target.closest('.vp-blk[data-panel]'); if (!t) return;
    e.preventDefault();
    var m = /^vp-panel:(\w+)$/.exec(e.dataTransfer.getData('text/plain') || '');
    t.classList.remove('is-drop'); work.classList.remove('is-dragging');
    if (m) swapPanels(m[1], t.getAttribute('data-panel'));
  });

  // Pop out: Picture-in-Picture (stays on top) where the browser has it,
  // otherwise a small window. The panel itself moves, so it keeps working.
  function popOut(k) {
    var p = PANELS[k];
    var opening = window.documentPictureInPicture
      ? window.documentPictureInPicture.requestWindow({ width: k === 'reader' ? 760 : 460, height: 720 }).catch(function () { return null; })
      : Promise.resolve(window.open('', 'vp-' + k, 'popup,width=' + (k === 'reader' ? 800 : 500) + ',height=760'));
    opening.then(function (w) {
      if (!w) { say(el.status, 'The browser blocked the pop-out window. Allow pop-ups for this site and try again.', 'error'); return; }
      var d = w.document;
      d.title = p.title + ' · PARC VE Portal';
      Array.prototype.forEach.call(document.querySelectorAll('link[rel="stylesheet"], style'), function (n) {
        if (n.tagName === 'LINK') { var l = d.createElement('link'); l.rel = 'stylesheet'; l.href = n.href; d.head.appendChild(l); }
        else d.head.appendChild(n.cloneNode(true));
      });
      ['data-theme', 'data-dash-size'].forEach(function (a) {
        var v = document.documentElement.getAttribute(a); if (v) d.documentElement.setAttribute(a, v);
      });
      d.body.className = 'dash-body';
      var m = d.createElement('main'); m.className = 'dash vp-popped'; d.body.appendChild(m);
      var holder = document.createElement('div');
      holder.className = 'dash-card vp-blk vp-holder';
      holder.innerHTML = '<p><strong>' + esc(p.title) + '</strong> is in its own window.</p><button type="button" class="btn">Bring it back</button>';
      holder.querySelector('button').addEventListener('click', function () { bringBack(k); });
      p.el.parentNode.insertBefore(holder, p.el);
      m.appendChild(p.el);
      popped[k] = { win: w, holder: holder };
      popWins.push(w);
      p.el.querySelector('[data-mod="pop"]').textContent = '⤓';
      p.el.querySelector('[data-mod="pop"]').setAttribute('aria-label', 'Bring ' + p.title + ' back into the portal');
      w.addEventListener('pagehide', function () { bringBack(k); });
      arrange();
    });
  }
  function bringBack(k) {
    var p = PANELS[k], pp = popped[k]; if (!pp) return;
    delete popped[k];
    popWins = popWins.filter(function (w) { return w !== pp.win; });
    pp.holder.parentNode.insertBefore(p.el, pp.holder);
    pp.holder.remove();
    var b = p.el.querySelector('[data-mod="pop"]');
    b.textContent = '⧉'; b.setAttribute('aria-label', 'Pop ' + p.title + ' out into its own window');
    try { pp.win.close(); } catch (e) {}
    arrange();
    if (k === 'reader' && savedReaderNow()) openReader(savedReaderNow().href, savedReaderNow().name, true);
  }
  function savedReaderNow() { return store.get(LS, 'vp-reader', null); }
  window.addEventListener('pagehide', function () { Object.keys(popped).forEach(function (k) { try { popped[k].win.close(); } catch (e) {} }); });

  work.setAttribute('data-layout', layoutFor());
  arrange();
  renderMeta();

  /* ====================================================== ExamTools pane */
  // ExamTools can sit below the Reader Script. If examtools.org will not show
  // inside another site, Own Window opens it in one named window beside the portal.
  var ET_DEFAULT = 'https://examtools.org/';
  var etPane = $('vp-et'), etFrame = $('vp-et-frame'), etWin = null;
  function etUrl() { return /^https:\/\//i.test(settings.etUrl || '') ? settings.etUrl : ET_DEFAULT; }
  function etShow(on, quiet) {
    etPane.hidden = !on;
    setToggle($('vp-et-toggle'), on);
    if (on) {
      $('vp-et-where').textContent = etUrl().replace(/^https:\/\//i, '').replace(/\/$/, '');
      if (etFrame.getAttribute('src') !== etUrl()) etFrame.setAttribute('src', etUrl());
      if (!quiet) etPane.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    if (settings.etOn !== on) { settings.etOn = on; saveSettings(['etOn']); }
    if (!quiet) logEvent('examtools', on ? 'Added ExamTools pane' : 'Removed ExamTools pane', etUrl());
  }
  $('vp-et-toggle').addEventListener('click', function () { etShow(etPane.hidden); });
  $('vp-et-close').addEventListener('click', function () { etShow(false); });
  $('vp-et-reload').addEventListener('click', function () { etFrame.setAttribute('src', 'about:blank'); setTimeout(function () { etFrame.setAttribute('src', etUrl()); }, 50); });
  $('vp-et-taller').addEventListener('click', function (e) {
    var on = !etPane.classList.contains('is-tall');
    etPane.classList.toggle('is-tall', on); setToggle(e.currentTarget, on);
  });
  $('vp-et-window').addEventListener('click', function () {
    etWin = window.open(etUrl(), 'vp-examtools', 'popup,width=1180,height=900');
    if (!etWin) say($('vp-checkin-status'), 'The browser blocked the ExamTools window. Allow pop-ups for this site.', 'error');
    else { try { etWin.focus(); } catch (e) {} logEvent('examtools', 'Opened ExamTools window', etUrl()); }
  });
  if (settings.etOn) etShow(true, true);

  /* --------------------------------------------------------------- dialogs */
  var setDlg = $('dash-settings');
  function openSettings() {
    $('dash-telegram-user').value = settings.telegram || '';
    $('dash-zoom-url').value = settings.zoom || zoomA.href;
    $('dash-text-size').value = settings.size || 'normal';
    $('dash-remember').checked = !!settings.remember;
    fillTz();
    $('dash-tz').value = settings.tz && validTz(settings.tz) ? settings.tz : '';
    // While My Settings sets VE Local Time, this choice has no effect: say so.
    var note = $('dash-tz-note');
    if (!note) { $('dash-tz').insertAdjacentHTML('afterend', '<p class="dash-hint" id="dash-tz-note" hidden></p>'); note = $('dash-tz-note'); }
    var pt = profileTz();
    $('dash-tz').disabled = !!pt; note.hidden = !pt;
    note.textContent = pt ? 'VE Local Time uses the time zone in My Settings (' + me.tz + '). Clear "Use this time zone for VE Local Time" there to choose one here.' : '';
    $('dash-et-url').value = settings.etUrl || '';
    setDlg.showModal();
  }
  /** Every zone the browser knows, grouped by region, with Automatic first. */
  function fillTz() {
    var sel = $('dash-tz'); if (sel.options.length) return;
    var zones = [];
    try { zones = Intl.supportedValuesOf('timeZone'); } catch (e) {}
    if (!zones.length) zones = ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles',
      'America/Anchorage', 'Pacific/Honolulu', 'America/Puerto_Rico', 'Pacific/Guam', 'Europe/London', 'Asia/Tokyo'];
    // US zones first: most VEs are in one.
    var us = ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles', 'America/Anchorage',
      'Pacific/Honolulu', 'America/Puerto_Rico', 'Pacific/Guam', 'Pacific/Pago_Pago'].filter(validTz);
    var now = new Date();
    var label = function (z) { return z.replace(/_/g, ' ') + ' (' + tzAbbr(z, now) + ')'; };
    var html = '<option value="">Automatic: this device (' + esc(label(deviceTz)) + ')</option><optgroup label="United States">' +
      us.map(function (z) { return '<option value="' + esc(z) + '">' + esc(label(z)) + '</option>'; }).join('') + '</optgroup>';
    var groups = {};
    zones.forEach(function (z) { if (us.indexOf(z) < 0) (groups[z.split('/')[0]] = groups[z.split('/')[0]] || []).push(z); });
    Object.keys(groups).sort().forEach(function (g) {
      html += '<optgroup label="' + esc(g) + '">' + groups[g].map(function (z) { return '<option value="' + esc(z) + '">' + esc(label(z)) + '</option>'; }).join('') + '</optgroup>';
    });
    sel.innerHTML = html;
  }
  $('dash-open-settings').addEventListener('click', openSettings);
  // The VE Local Time clock has its own way in: Settings, straight to the zone.
  $('vp-local-set').addEventListener('click', function () {
    openSettings();
    var z = $('dash-tz'); z.focus(); z.scrollIntoView({ block: 'center' });
  });
  $('dash-settings-cancel').addEventListener('click', function () { setDlg.close(); });
  $('dash-settings-form').addEventListener('submit', function () {
    var wasRemember = settings.remember;
    settings.telegram = $('dash-telegram-user').value.trim();
    settings.zoom = $('dash-zoom-url').value.trim();
    settings.size = $('dash-text-size').value;
    settings.remember = $('dash-remember').checked;
    var tz = $('dash-tz').value;
    if (!$('dash-tz').disabled) settings.tz = tz && validTz(tz) ? tz : '';
    pickLocalTz();
    var et = $('dash-et-url').value.trim();
    var etChanged = (settings.etUrl || '') !== (/^https:\/\//i.test(et) ? et : '');
    settings.etUrl = /^https:\/\//i.test(et) ? et : '';
    if (etChanged && !etPane.hidden) etShow(true, true);
    saveSettings(['telegram', 'zoom', 'size', 'remember', 'tz', 'etUrl']);
    tick();
    if (settings.zoom) zoomA.href = settings.zoom;
    document.documentElement.setAttribute('data-dash-size', settings.size);
    if (wasRemember !== settings.remember) {
      store.del(wasRemember ? LS : SS, 'vp-ws'); saveWs();
      if (!settings.remember) store.del(LS, 'vp-token');
    }
  });
  $('dash-erase').addEventListener('click', function () {
    setDlg.close();
    ask('Erase saved data?', '<p>Erase this portal\'s exam log, the exam in progress and your settings from this browser?</p>', 'Erase').then(function (ok) {
      if (!ok) return;
      ['vp-ws', 'vp-settings', 'vp-reader', 'vp-outbox'].forEach(function (k) { store.del(LS, k); store.del(SS, k); });
      location.reload();
    });
  });
  document.documentElement.setAttribute('data-dash-size', settings.size || 'normal');
  $('dash-open-help').addEventListener('click', function () { $('dash-help').showModal(); });
  $('dash-help-close').addEventListener('click', function () { $('dash-help').close(); });

  var cDlg = $('vp-confirm'), cOk = $('vp-confirm-ok'), cCancel = $('vp-confirm-cancel'), cResolve = null;
  function ask(title, html, okLabel, infoOnly) {
    $('vp-confirm-h').textContent = title;
    $('vp-confirm-body').innerHTML = html;
    cOk.textContent = okLabel || 'Confirm';
    cCancel.hidden = !!infoOnly;
    cDlg.showModal();
    return new Promise(function (res) { cResolve = res; });
  }
  /*
   * VE Page-Out, Retest Fee, REPLACEMENT exams and Next Available (owner, 2026-12-07):
   * each asks first, and each use is posted in the PARC Overlords chat with who did it.
   */
  var OVERLORD_NOTE = '<p class="vp-overlord-note">This is posted in the PARC Overlords chat with your call sign and name.</p>';
  function confirmUse(title, html, okLabel) { return ask(title, html + OVERLORD_NOTE, okLabel); }
  cOk.addEventListener('click', function () { cDlg.close(); if (cResolve) cResolve(true); cResolve = null; });
  cCancel.addEventListener('click', function () { cDlg.close(); if (cResolve) cResolve(false); cResolve = null; });
  cDlg.addEventListener('cancel', function () { if (cResolve) cResolve(false); cResolve = null; });

  /* ======================================================= TEAM LEAD: board */
  var board = [], boardHasRunning = false, boardBookings = {}, boardResets = [];
  fillSelect($('vp-board-slot'), SESSIONS.map(function (s) { return [s[0], sessionLabel(s[0])]; }), 'All sessions');
  $('vp-board-date').value = centralDate();
  $('vp-board-slot').value = defaultSlot();

  function runningSec(r) { return (Date.now() - new Date(r.started).getTime()) / 1000; }
  /** A shared stopwatch: seconds banked plus the stretch running since "since". */
  /** T-minus to the exam time: T-05:12, T-1:05:12, T-2d 03:10; after it, T+04:00. */
  function tMinus(start) {
    var d = Math.round((start - nowMs()) / 1000), sign = d >= 0 ? 'T-' : 'T+';
    d = Math.abs(d);
    var days = Math.floor(d / 86400), h = Math.floor(d % 86400 / 3600), m = Math.floor(d % 3600 / 60), sec = d % 60;
    var p2 = function (n) { return (n < 10 ? '0' : '') + n; };
    if (days) return sign + days + 'd ' + p2(h) + ':' + p2(m);
    return sign + (h ? h + ':' + p2(m) : p2(m)) + ':' + p2(sec);
  }
  function tickTMinus() {
    qsa('.vp-tminus').forEach(function (n) {
      var t = tMinus(+n.getAttribute('data-start'));
      if (n.textContent !== t) { n.textContent = t; n.classList.toggle('is-past', t.charAt(1) === '+'); }
    });
  }
  function liveSec(run) { return (run.acc || 0) + (run.since ? Math.max(0, nowMs() - run.since) / 1000 : 0); }
  /** Every live stopwatch on screen ticks with the clocks, without redrawing the lists. */
  function tickLive() {
    qsa('.vp-live').forEach(function (n) {
      var mine = n.getAttribute('data-mine') === '1';
      // Another VE's "since" is on the server's clock.
      var run = mine ? { acc: ws.sw.acc, since: ws.sw.since } : { acc: +n.getAttribute('data-acc') || 0, since: +n.getAttribute('data-since') || null };
      n.querySelector('.vp-live__t').textContent = fmtDur(mine ? swElapsed() : liveSec(run));
      n.classList.toggle('is-paused', !run.since);
      n.querySelector('.vp-live__s').textContent = run.since ? '' : 'paused';
    });
  }
  function flags(r) {
    var f = [];
    if (r.status === 'In progress' && runningSec(r) > OVERTIME_MIN * 60) f.push('Over ' + OVERTIME_MIN + ' min');
    if ((r.status === 'Reported' || r.status === 'Verified') && r.score == null) f.push('No score');
    if ((r.status === 'Reported' || r.status === 'Verified') && !sqValid(r.sq)) f.push('No SQ');
    if (r.status === 'Scheduled' && Date.now() - new Date(r.scheduled).getTime() > 15 * 60000) f.push('Not started');
    if (!r.applicant) f.push('No name');
    return f;
  }
  /**
   * Who has an exam in progress: "TIME AI1U · READ WV2P" from the functions recorded on it
   * (owner, 2026-12-09), or "AI1U testing" when no one has recorded TIME or READ.
   */
  function testingLabel(b) {
    var who = function (c) { return c === (me && me.call) ? 'You' : c; };
    var j = b.jobs || {};
    var parts = ['TIME', 'READ'].filter(function (f) { return j[f] && j[f].length; })
      .map(function (f) { return f + ' ' + j[f].map(who).join('/'); });
    return parts.length ? parts.join(' · ') : who(b.ve) + ' testing';
  }
  function pill(text, kind) { return '<span class="vp-pill vp-pill--' + kind + '">' + esc(text) + '</span>'; }

  function loadBoard() {
    var sync = $('vp-board-sync');
    say(sync, 'Loading…');
    var date = $('vp-board-date').value;
    return Promise.all([call('results.list', { date: date }), call('schedule.list', { date: date })]).then(function (both) {
      // Reset results stay on file but leave the board: the applicant is Waiting again.
      boardResets = (both[0].results || []).filter(function (r) { return r.status === 'Reset'; });
      board = (both[0].results || []).filter(function (r) { return r.status !== 'Reset'; });
      var byId = boardBookings = {};
      (both[1].bookings || []).forEach(function (b) { byId[b.id] = b; });
      board.forEach(function (r) {
        var bk = r.bookingId && byId[r.bookingId]; if (!bk) return;
        if (!r.sq) r.sq = bk.sq || '';
        if (r.age == null && bk.age) r.age = bk.age;
      });
      // Booked applicants nobody has started yet join the board as Scheduled.
      (both[1].bookings || []).forEach(function (b) {
        if (b.status !== 'Waiting' && b.status !== 'Pending') return;
        board.push({ id: 'booking:' + b.id, bookingOnly: true, applicant: b.name, exam: b.exams[0], exams: b.exams,
          slot: b.session, scheduled: b.start, date: b.date, ve: '', room: '', status: 'Scheduled', score: null, elapsed: null,
          bookingId: b.status === 'Pending' ? '' : b.id, sq: b.sq || '', age: b.age || null, replacement: !!b.replacement, pending: b.status === 'Pending' });
      });
      var ves = {};
      board.forEach(function (r) { if (r.ve) ves[r.ve] = 1; });
      var sel = $('vp-board-ve'), keep = sel.value;
      fillSelect(sel, Object.keys(ves).sort(), 'All VEs'); sel.value = keep;
      renderBoard();
      loadRoster();
      loadRepl();
      loadFees();
      say(sync, 'Updated ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' }), 'ok');
    }).catch(function (err) { say(sync, err.message, 'error'); });
  }
  function boardRows() {
    var slot = $('vp-board-slot').value, ve = $('vp-board-ve').value, st = $('vp-board-status').value;
    return board.filter(function (r) {
      if (slot && r.slot !== slot) return false;
      if (ve && r.ve !== ve) return false;
      if (st === 'needs') return flags(r).length > 0;
      if (st && r.status !== st) return false;
      return true;
    }).sort(function (a, b) {
      var order = { 'In progress': 0, 'Scheduled': 1, 'Reported': 2, 'Verified': 3 };
      if (a.status === 'Scheduled' && b.status === 'Scheduled') return a.scheduled < b.scheduled ? -1 : 1;
      return (order[a.status] - order[b.status]) || (a.started < b.started ? 1 : -1);
    });
  }
  function renderBoard() {
    var rows = boardRows();
    var slot = $('vp-board-slot').value;
    var all = board.filter(function (r) { return !slot || r.slot === slot; });
    var n = function (fn) { return all.filter(fn).length; };
    var done = all.filter(function (r) { return r.elapsed != null && r.status !== 'In progress'; });
    var avg = done.length ? done.reduce(function (s, r) { return s + r.elapsed; }, 0) / done.length : 0;
    var needs = n(function (r) { return flags(r).length; });
    var tile = function (label, value, mod) {
      return '<div class="vp-tile' + (mod ? ' vp-tile--' + mod : '') + '"><p class="vp-tile__label">' + label + '</p><p class="vp-tile__value">' + value + '</p></div>';
    };
    $('vp-board-tiles').innerHTML =
      tile('Booked', all.filter(function (r) { return r.bookingOnly || r.bookingId; }).length) +
      tile('Not started', n(function (r) { return r.status === 'Scheduled' && flags(r).length; }), n(function (r) { return r.status === 'Scheduled' && flags(r).length; }) ? 'alert' : '') +
      tile('In progress', n(function (r) { return r.status === 'In progress'; })) +
      tile('Awaiting verify', n(function (r) { return r.status === 'Reported'; }), n(function (r) { return r.status === 'Reported'; }) ? 'alert' : '') +
      tile('Verified', n(function (r) { return r.status === 'Verified'; }), 'ok') +
      tile('Passed', n(function (r) { return r.passed === true; })) +
      tile('Not passed', n(function (r) { return r.passed === false; })) +
      tile('Average time', done.length ? fmtDur(avg) : '—') +
      tile('Needs attention', needs, needs ? 'alert' : '');
    $('vp-board-count').textContent = needs || '';

    boardHasRunning = false;
    var body = $('vp-board-body');
    if (!rows.length) {
      body.innerHTML = '<tr><td colspan="10"><p class="vp-empty">No applicants booked or reported for this session.</p></td></tr>';
      return;
    }
    body.innerHTML = rows.map(function (r) {
      var x = EXAMS[r.exam] || { name: r.exam };
      var f = flags(r);
      var time;
      if (r.status === 'In progress') {
        boardHasRunning = true;
        var paused = r.run && !r.run.since;
        time = fmtDur(r.run ? liveSec(r.run) : runningSec(r)) + ' <span class="dash-tag">' + (paused ? 'paused' : 'running') + '</span>';
      }
      else time = r.elapsed == null ? '—' : fmtDur(r.elapsed) + (r.timeBy ? ' <span class="dash-tag" title="Typed by hand by ' + esc(r.timeBy) + '">typed</span>' : '');
      var result = r.passed === true ? pill('Pass', 'pass') : r.passed === false ? pill('Not passed', 'fail') + ' ' + feeChip(feeOf(r)) : '—';
      var status = r.status === 'Verified' ? pill('Verified', 'verified')
        : r.status === 'Reported' ? pill('Reported', 'reported')
        : r.pending ? pill('Waiting for sign-up', 'pending')
        : r.status === 'Scheduled' ? pill('Scheduled', 'inactive') : pill('In progress', 'progress');
      if (r.status === 'Scheduled') time = '—';
      var verifiedTitle = r.verifiedBy ? ' title="Verified by ' + esc(r.verifiedBy) + ' ' + esc(localWhen(r.verifiedAt)) + '"' : '';
      var crewBtn = '<button type="button" class="btn" data-crew="' + esc(r.id) + '">Crew</button> ';
      var fee = feeOf(r);
      if (r.passed === false && !fee) crewBtn = '<button type="button" class="btn vp-feebtn" data-fee="' + esc(r.id) + '">Retest Fee</button> ' + crewBtn;
      var action = r.status === 'Reported' ? '<button type="button" class="btn" data-verify="' + esc(r.id) + '">Verify</button>'
        : r.status === 'Verified' ? '<button type="button" class="btn" data-unverify="' + esc(r.id) + '"' + verifiedTitle + '>Undo</button>' : '';
      return '<tr>' +
        '<td data-label="Applicant">' + (esc(r.applicant) || '<span class="vp-flag">(no name)</span>') +
          (r.replacement || (boardBookings[r.bookingId] || {}).replacement ? ' <span class="vp-repltag">REPLACEMENT</span>' : '') +
          (isYouth(r.age) ? ' <span class="vp-youth">YOUTH · ' + esc(r.age) + '</span>' : r.age > 0 && r.age < 19 ? '<span class="vp-minor">Age ' + esc(r.age) + '</span>' : '') +
          (f.length ? '<br><span class="vp-flag">⚠ ' + esc(f.join(' · ')) + '</span>' : '') + '</td>' +
        '<td data-label="Exam">' + examBadges(r.bookingOnly ? r.exams : [r.exam]) + '</td>' +
        '<td data-label="SQ">' + sqCell(r) + '</td>' +
        '<td data-label="Session" class="num"><span class="vp-code-tag" title="' + esc(SESSION_NAME[r.slot] || '') + '">' + esc(r.slot || '') + '</span> ' +
          (r.scheduled ? esc(centralClock(r.scheduled)) : '') + '</td>' +
        '<td data-label="VE"><span class="call">' + (esc(r.ve) || '—') + '</span>' + (r.room ? '<span class="vp-sub vp-code-tag">' + esc(r.room) + '</span>' : '') + '</td>' +
        '<td data-label="Time" class="num">' + time + (r.started ? '<span class="vp-sub">from ' + utcTime(r.started) + 'Z</span>' : '') + '</td>' +
        '<td data-label="Score" class="num">' + (r.score == null ? '—' : r.score + '/' + r.out) + '</td>' +
        '<td data-label="Result">' + result + '</td>' +
        '<td data-label="Status"' + verifiedTitle + '>' + status + '</td>' +
        '<td class="actions">' + crewBtn + action + '</td></tr>';
    }).join('');
  }
  function sqCell(r) {
    var v = r.sq || '', isOther = v.indexOf('OTHER:') === 0;
    return '<select class="dash-input vp-sqcell' + (v ? '' : ' is-needed') + '" data-sq-for="' + esc(r.id) + '" aria-label="SQ for ' + esc(r.applicant) + '">' +
      '<option value="">SQ Needed</option>' +
      SQ.map(function (x) { return '<option value="' + x[0] + '"' + (x[0] === v ? ' selected' : '') + '>' + esc(x[1]) + '</option>'; }).join('') +
      (isOther ? '<option value="' + esc(v) + '" selected>Other: ' + esc(v.slice(6)) + '</option>' : '') +
      '<option value="OTHER">Other…</option></select>';
  }
  function saveSq(id, v) {
    var r = board.filter(function (x) { return x.id === id; })[0]; if (!r) return;
    call('sq.set', { resultId: r.bookingOnly ? '' : r.id, bookingId: r.bookingId || '', sq: v })
      .then(loadBoard).catch(function (err) { say($('vp-board-sync'), err.message, 'error'); });
  }
  $('vp-board-body').addEventListener('change', function (e) {
    var sel = e.target.closest('[data-sq-for]'); if (!sel) return;
    var id = sel.getAttribute('data-sq-for');
    if (sel.value === 'OTHER') {
      var td = sel.parentNode;
      td.innerHTML = '<form class="vp-sqform" data-sq-form="' + esc(id) + '"><input class="dash-input is-needed vp-sqcell" maxlength="40" placeholder="Source" aria-label="Other SQ source" required>' +
        '<button type="submit" class="btn">Set</button></form>';
      td.querySelector('input').focus();
      return;
    }
    if (sel.value) saveSq(id, sel.value);
  });
  $('vp-board-body').addEventListener('submit', function (e) {
    var f = e.target.closest('[data-sq-form]'); if (!f) return;
    e.preventDefault();
    var t = f.querySelector('input').value.trim();
    if (!t) { f.querySelector('input').focus(); return; }
    saveSq(f.getAttribute('data-sq-form'), 'OTHER:' + t);
  });
  $('vp-board-body').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b || b.type === 'submit') return;
    if (b.hasAttribute('data-crew')) { openCrew(b.getAttribute('data-crew')); return; }
    if (b.hasAttribute('data-fee')) { openFee(board.filter(function (x) { return x.id === b.getAttribute('data-fee'); })[0]); return; }
    var id = b.getAttribute('data-verify') || b.getAttribute('data-unverify');
    if (!id) return;
    b.disabled = true;
    call('results.verify', { id: id, undo: b.hasAttribute('data-unverify') }).then(function (res) {
      // On the first Verify the server posts the line to Telegram and fills the sheets; say what it did.
      var vr = board.filter(function (x) { return x.id === id; })[0];
      return loadBoard().then(function () {
        var msg = res && res.published && res.published.length ? 'Verified. ' + res.published.join('. ') + '.' : '';
        if (!vr || !vr.slot || b.hasAttribute('data-unverify')) { if (msg) say($('vp-board-sync'), msg, 'ok'); return; }
        // FR-05: before the session is submitted, name anyone marked absent who is still on ExamTools.
        return call('session.roster', { date: vr.date || $('vp-board-date').value, slot: vr.slot }).then(function (rr) {
          var left = etLeftover(rr.examtools, rr.ves || [], rr.etProtected || [], rr.etPending || []);
          if (left.length) msg += (msg ? ' ' : '') + 'Still on the ' + vr.slot + ' ExamTools session though marked absent: ' + left.join(', ') +
            '. Remove them under VEs in This Session before the session is submitted.';
          if (msg) say($('vp-board-sync'), msg, left.length ? 'error' : 'ok');
        }, function () { if (msg) say($('vp-board-sync'), msg, 'ok'); });
      });
    })
      .catch(function (err) { b.disabled = false; say($('vp-board-sync'), err.message, 'error'); });
  });
  ['vp-board-date'].forEach(function (id) { $(id).addEventListener('change', loadBoard); });
  ['vp-board-slot', 'vp-board-ve', 'vp-board-status'].forEach(function (id) { $(id).addEventListener('change', renderBoard); });
  $('vp-board-slot').addEventListener('change', loadRoster);
  $('vp-board-refresh').addEventListener('click', loadBoard);
  $('vp-board-export').addEventListener('click', function () {
    var rows = [['Date', 'Session', 'Booked', 'Room', 'Applicant', 'Age', 'Exam', 'SQ', 'VE', 'Started UTC', 'Time', 'Score', 'Out of', 'Result', 'Status', 'Verified by', 'Flags']];
    boardRows().forEach(function (r) {
      rows.push([r.date, r.slot, r.scheduled ? centralClock(r.scheduled) : '', r.room, r.applicant, ageOut(r.age), r.bookingOnly ? r.exams.join('+') : r.exam, sqText(r.sq), r.ve, r.started || '', r.elapsed == null ? '' : fmtDur(r.elapsed),
        r.score == null ? '' : r.score, r.out, r.passed === true ? 'Pass' : r.passed === false ? 'Not passed' : '',
        r.status, r.verifiedBy || '', flags(r).join('; ')]);
    });
    download('PARC-session-' + $('vp-board-date').value + '.csv', csv(rows), 'text/csv');
  });
  /* ---------------------------------------- VEs in this session (Team Lead) */
  var roster = [];
  function boardSession() { return $('vp-board-slot').value; }
  function loadRoster() {
    var body = $('vp-svs-body'), slot = boardSession();
    if (!slot) {
      roster = [];
      body.innerHTML = '<tr><td colspan="8"><p class="vp-empty">Choose one session above to see and record its VEs.</p></td></tr>';
      $('vp-svs-count').textContent = '';
      return Promise.resolve();
    }
    return call('session.roster', { date: $('vp-board-date').value, slot: slot }).then(function (res) {
      var all = res.ves || [];
      // Absent VEs stay listed (who marked it and when) but are not counted or offered for exams.
      roster = all.filter(function (v) { return !v.absent; });
      $('vp-svs-count').textContent = roster.length || '';
      var admin = rank(me.role) >= 2;
      renderEtCheck(res.examtools, all, res.etProtected || [], res.etPending || []);
      body.innerHTML = all.length ? all.map(function (v) {
        return '<tr><td data-label="Call sign" class="call">' + esc(v.call) + '</td>' +
          '<td data-label="Name">' + esc(v.name || '') + '</td>' +
          '<td data-label="Function">' + funcTag(v.func, v.sign) + '</td>' +
          '<td data-label="Room" class="vp-code-tag">' + esc(v.room || '—') + '</td>' +
          '<td data-label="Checked in" class="num">' + (v.absent
            ? pill('Absent', 'fail') + ' <span class="dash-tag" title="Marked absent by ' + esc(v.absent) + '">' + esc(v.absent.split(' ')[0]) + '</span>'
            : v.checkin ? esc(utcTime(v.checkin)) + 'Z' : '—') + '</td>' +
          '<td data-label="On exams" class="num">' + (v.exams || 0) + '</td>' +
          '<td data-label="Added by">' + (v.addedBy && v.addedBy !== v.call ? esc(v.addedBy) + ' <span class="dash-tag">/addve</span>' : 'Self') + '</td>' +
          '<td class="actions"><button type="button" class="btn" data-attend="' + esc(v.call) + '" data-state="' + (v.absent ? 'present' : 'absent') + '">' +
            (v.absent ? 'Mark Present' : 'Mark Absent') + '</button>' +
            (admin ? ' <button type="button" class="btn" data-rmve="' + esc(v.call) + '">Remove</button>' : '') + '</td></tr>';
      }).join('') : '<tr><td colspan="8"><p class="vp-empty">No VEs checked in to ' + esc(slot) + ' yet.</p></td></tr>';
    }).catch(function (err) { say($('vp-svs-status'), err.message, 'error'); });
  }
  $('vp-addve-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var st = $('vp-svs-status'), raw = $('vp-addve').value.trim();
    var m = /^(?:\/addve\s+)?([A-Za-z0-9]{1,2}[0-9][A-Za-z0-9]{1,4})$/i.exec(raw);
    if (!boardSession()) { say(st, 'Choose one session above first.', 'error'); return; }
    if (!m) { say(st, 'Type /addve and the call sign, for example /addve KD0XAG.', 'error'); $('vp-addve').focus(); return; }
    var c = m[1].toUpperCase();
    say(st, 'Adding ' + c + '…');
    call('session.addve', { date: $('vp-board-date').value, slot: boardSession(), call: c }).then(function (res) {
      $('vp-addve').value = '';
      say(st, (DEMO ? 'Demo: ' : '') + c + ' added to ' + boardSession() + '. Posted /addve ' + c + ' to the admin circle.' +
        (res.unknown ? ' ' + c + ' is not on the manifest yet, so an Admin will need to add them.' : ''), 'ok');
      loadRoster();
    }).catch(function (err) { say(st, err.message, 'error'); });
  });
  /** FR-03: who ExamTools lists on this session against who is checked in here. The portal only reads ExamTools. */
  /**
   * FR-05: VEs marked absent here who are still on the ExamTools session, less
   * protected team leads and removals already waiting for the bot.
   */
  function etLeftover(et, all, prot, pend) {
    if (!et) return [];
    return all.filter(function (v) {
      return v.absent && et.calls.indexOf(v.call) >= 0 && prot.indexOf(v.call) < 0 && pend.indexOf(v.call) < 0;
    }).map(function (v) { return v.call; });
  }
  function renderEtCheck(et, all, prot, pend) {
    var box = $('vp-etcheck'); if (!box) return;
    prot = prot || []; pend = pend || [];
    if (!et) {
      box.hidden = false;
      box.innerHTML = '<p class="dash-hint">' + (boardSession() === 'XS' ? 'Specials have no MAIN ExamTools session to compare with.'
        : 'No ExamTools reading for this session yet. The bot reads today\'s MAIN sessions every 5 minutes.') + '</p>';
      return;
    }
    var here = {}, etSet = {};
    all.forEach(function (v) { here[v.call] = v; });
    et.calls.forEach(function (c) { etSet[c] = 1; });
    // Team leads the sessions are built around stay on ExamTools by design: not a mismatch.
    var leads = et.calls.filter(function (c) { return prot.indexOf(c) >= 0 && (!here[c] || here[c].absent); });
    var notHere = et.calls.filter(function (c) { return !here[c] && prot.indexOf(c) < 0; });
    var notEt = all.filter(function (v) { return !v.absent && !etSet[v.call]; }).map(function (v) { return v.call; });
    var absentInEt = all.filter(function (v) { return v.absent && etSet[v.call] && prot.indexOf(v.call) < 0; }).map(function (v) { return v.call; });
    var canRemove = absentInEt.filter(function (c) { return pend.indexOf(c) < 0; });
    var btns = function (c) {
      return ' <button type="button" class="btn" data-attend="' + esc(c) + '" data-state="present">Check In</button>' +
        ' <button type="button" class="btn" data-attend="' + esc(c) + '" data-state="absent">Mark Absent</button>';
    };
    var when = et.updated ? ' <span class="dash-tag">ExamTools read ' + esc(utcTime(et.updated)) + 'Z</span>' : '';
    var leadNote = leads.length ? '<p class="dash-hint">Team leads kept on the ExamTools session: ' + leads.map(esc).join(', ') + '.</p>' : '';
    box.hidden = false;
    if (!notHere.length && !notEt.length && !absentInEt.length) {
      box.innerHTML = '<p class="dash-hint">' + pill('Matches ExamTools', 'verified') + ' ' + et.calls.length + ' VEs on the ExamTools session.' + when + '</p>' + leadNote;
      return;
    }
    box.innerHTML = '<p class="vp-etcheck__h">' + pill('Roster mismatch', 'soon') + ' ExamTools lists ' + et.calls.length + ', ' + roster.length + ' checked in here.' + when + '</p>' +
      (notHere.length ? '<p><strong>In ExamTools, not checked in here:</strong></p><ul class="vp-etcheck__list">' +
        notHere.map(function (c) { return '<li><span class="call">' + esc(c) + '</span>' + btns(c) + '</li>'; }).join('') + '</ul>' : '') +
      (notEt.length ? '<p><strong>Checked in here, not on the ExamTools session:</strong> ' + notEt.map(esc).join(', ') +
        '. Use /addve to add them in ExamTools.</p>' : '') +
      (absentInEt.length ? '<p><strong>Marked absent here, still on the ExamTools session:</strong></p><ul class="vp-etcheck__list">' +
        absentInEt.map(function (c) {
          return '<li><span class="call">' + esc(c) + '</span> ' + (pend.indexOf(c) >= 0
            ? '<span class="dash-tag">Removal requested</span>'
            : '<button type="button" class="btn" data-etremove="' + esc(c) + '">Remove from ExamTools</button>') + '</li>';
        }).join('') + '</ul>' +
        (canRemove.length > 1 ? '<p><button type="button" class="btn" data-etremove-all="' + esc(canRemove.join(' ')) + '">Remove All Absent from ExamTools</button></p>' : '') : '') +
      leadNote;
  }
  /** FR-05: ask the bot to run /removeve for VEs marked absent; it reports in the admin channel. */
  function etRemove(calls) {
    var st = $('vp-svs-status'), slot = boardSession(), list = calls.join(', ');
    return ask('Remove ' + list + ' from ExamTools?',
      '<p>The bot takes ' + esc(list) + ' off the ' + esc(slot) + ' session in ExamTools and reports it in the admin channel. Use this only for VEs who are not at this session.</p>',
      'Remove from ExamTools').then(function (ok) {
      if (!ok) return loadRoster();
      return call('session.etremove', { date: $('vp-board-date').value, slot: slot, calls: calls }).then(function (res) {
        var q = res.queued || [], sk = res.skipped || [];
        say(st, (q.length ? 'Asked the bot to remove ' + q.join(', ') + ' from ExamTools. It reports in the admin channel within a minute.' : 'Nothing was sent.') +
          (sk.length ? ' Not sent: ' + sk.join('; ') + '.' : ''), q.length ? 'ok' : 'error');
        return loadRoster();
      }).catch(function (err) { say(st, err.message, 'error'); return loadRoster(); });
    });
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-etremove], [data-etremove-all]'); if (!b) return;
    b.disabled = true;
    etRemove((b.getAttribute('data-etremove') || b.getAttribute('data-etremove-all')).split(' ').filter(Boolean));
  });
  /** FR-02: present or absent, in the portal only. */
  function attend(c, state) {
    var st = $('vp-svs-status');
    if (!boardSession()) { say(st, 'Choose one session above first.', 'error'); return Promise.resolve(); }
    return call('session.attend', { date: $('vp-board-date').value, slot: boardSession(), call: c, state: state }).then(function () {
      say(st, c + ' marked ' + state + ' for ' + boardSession() + '. ExamTools is not changed.', 'ok');
      return loadRoster();
    }).catch(function (err) { say(st, err.message, 'error'); });
  }
  // Guarded: the encrypted page deploys from VE_Scripts on its own schedule, and a
  // missing form must not stop the rest of the portal from starting.
  if ($('vp-attend-form')) $('vp-attend-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var raw = $('vp-attend').value.trim().toUpperCase();
    if (!/^[A-Z0-9]{1,2}[0-9][A-Z0-9]{1,4}$/.test(raw)) { say($('vp-svs-status'), 'Type the call sign to check in, for example KD0XAG.', 'error'); $('vp-attend').focus(); return; }
    attend(raw, 'present').then(function () { $('vp-attend').value = ''; });
  });
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-attend]'); if (!b) return;
    b.disabled = true;
    attend(b.getAttribute('data-attend'), b.getAttribute('data-state'));
  });
  $('vp-svs-body').addEventListener('click', function (e) {
    var b = e.target.closest('[data-rmve]'); if (!b) return;
    var c = b.getAttribute('data-rmve');
    ask('Remove ' + c + ' from ' + boardSession() + '?', '<p>' + esc(c) + ' will be taken off this session\'s VE list. Exams they were on keep their record.</p>', 'Remove').then(function (ok) {
      if (!ok) return;
      call('session.removeve', { date: $('vp-board-date').value, slot: boardSession(), call: c }).then(loadRoster)
        .catch(function (err) { say($('vp-svs-status'), err.message, 'error'); });
    });
  });
  // The unlabelled /needves button is gone (owner, 2026-12-07): /needves is on the VE Page-Out tab.
  // An older copy of the page may still have it; hide it so nothing calls /needves from here.
  if ($('vp-signal')) $('vp-signal').hidden = true;

  /* ------------------------------------------ crew and details for one exam */
  var crewRow = null;
  function crewKey(r) { return r.bookingId || r.id; }
  function openCrew(id) {
    crewRow = board.filter(function (x) { return x.id === id; })[0]; if (!crewRow) return;
    var r = crewRow, bk = boardBookings[r.bookingId] || {};
    $('vp-crew-h').textContent = r.applicant || 'Applicant';
    var facts = [
      ['Call sign', bk.callsign || 'None'], ['FRN', bk.frn || '—'], ['PIN', bk.pin || '—'],
      ['Phone', bk.phone || '—'], ['Email', bk.email || '—'], ['Location', [bk.city, bk.state].filter(Boolean).join(', ') || '—'],
      ['Age', isYouth(r.age) ? r.age + ' (YOUTH)' : ageOut(r.age)], ['Exam', r.bookingOnly ? (r.exams || []).join(', ') : r.exam],
      ['Session', sessionLabel(r.slot) + (r.scheduled ? ', booked ' + centralClock(r.scheduled) + ' CT' : '')], ['SQ', r.sq ? sqText(r.sq) : 'Needed']
    ];
    $('vp-crew-facts').innerHTML = facts.map(function (f) {
      var v = esc(f[1]);
      if (f[0] === 'Phone' && bk.phone) v = '<a href="tel:' + esc(bk.phone.replace(/[^\d+]/g, '')) + '">' + v + '</a>';
      if (f[0] === 'Email' && bk.email) v = '<a href="mailto:' + esc(bk.email) + '">' + v + '</a>';
      return '<dt>' + esc(f[0]) + '</dt><dd>' + v + '</dd>';
    }).join('');
    fillSelect($('vp-crew-ve'), roster.map(function (v) { return [v.call, v.call + ' ' + (v.name || '')]; }), roster.length ? 'Add a VE from this session…' : 'No VEs checked in');
    crewPick.set('');
    say($('vp-crew-status'), '');
    $('vp-crew-full').hidden = rank(me.role) < 2;
    // Admin only: put the applicant back as if never run (the record is kept).
    $('vp-crew-reset').hidden = !(rank(me.role) >= 2 && !r.bookingOnly && r.status !== 'Reset');
    resetHistory(r);
    $('vp-crew').showModal();
    loadCrew();
  }
  /** When a VE loaded the applicant: each time, in Central time. */
  function loadsText(loads) {
    loads = loads || [];
    if (!loads.length) return '<span class="dash-tag">Added by Team Lead</span>';
    return loads.map(function (t) { return esc(centralClock(t)); }).join(', ') + ' CT' + (loads.length > 1 ? ' <span class="dash-tag">' + loads.length + '×</span>' : '');
  }
  /** Earlier runs an Admin reset, kept on file. */
  function resetHistory(r) {
    var list = boardResets.filter(function (x) { return (r.bookingId && x.bookingId === r.bookingId) || x.id === r.id; });
    $('vp-crew-resets').hidden = !list.length;
    $('vp-crew-resets-list').innerHTML = list.map(function (x) {
      return '<li><strong>Reset by ' + esc(x.resetBy || '—') + '</strong> ' + esc(localWhen(x.resetAt)) + ' · was ' + esc(x.resetFrom || '—') +
        ' · VE ' + esc(x.ve || '—') + ' · ' + esc(x.exam || '') + (x.score != null ? ' · ' + x.score + '/' + x.out : '') +
        (x.elapsed != null ? ' · ' + fmtDur(x.elapsed) : '') + '</li>';
    }).join('');
  }
  function loadCrew() {
    var key = crewKey(crewRow);
    call('exam.crew', { key: key }).then(function (res) {
      var list = res.crew || [];
      $('vp-crew-body').innerHTML = list.length ? list.map(function (c) {
        var ev = c.events || [], last = ev[ev.length - 1], out = last && !last.back;
        var hist = ev.filter(function (x) { return x.back; }).map(function (x) { return 'left ' + utcTime(x.out) + 'Z' + (x.back ? ', back ' + utcTime(x.back) + 'Z' : ''); }).join('; ');
        return '<tr><td class="call">' + esc(c.call) + ' <span class="dash-tag">' + esc(c.name || '') + '</span></td>' +
          '<td>' + funcTag(c.func, c.sign) + '</td>' +
          '<td class="vp-code-tag">' + esc(c.room || '') + '</td>' +
          '<td class="num">' + loadsText(c.loads) + '</td>' +
          '<td>' + (out ? '<span class="vp-left">Left ' + esc(utcTime(last.out)) + 'Z</span>' : 'Present') + (hist ? '<br><span class="dash-tag">' + esc(hist) + '</span>' : '') + '</td>' +
          '<td class="actions"><button type="button" class="btn" data-left="' + esc(c.call) + '" data-dir="' + (out ? 'back' : 'out') + '">' + (out ? 'Returned' : 'Left') + '</button></td></tr>';
      }).join('') : '<tr><td colspan="6"><p class="vp-empty">No VEs recorded on this exam yet.</p></td></tr>';
    }).catch(function (err) { say($('vp-crew-status'), err.message, 'error'); });
    call('obs.list', { key: key }).then(function (res) { $('vp-crew-obs').innerHTML = obsHtml(res.notes || []); }).catch(function () {});
  }
  $('vp-crew-body').addEventListener('click', function (e) {
    var b = e.target.closest('[data-left]'); if (!b) return;
    b.disabled = true;
    call('exam.left', { key: crewKey(crewRow), call: b.getAttribute('data-left'), dir: b.getAttribute('data-dir') }).then(loadCrew)
      .catch(function (err) { b.disabled = false; say($('vp-crew-status'), err.message, 'error'); });
  });
  $('vp-crew-add').addEventListener('submit', function (e) {
    e.preventDefault();
    var c = $('vp-crew-ve').value; if (!c) return;
    var f = crewPick.get();
    if (!f) { say($('vp-crew-status'), crewPick.multi() ? 'Tick the functions.' : 'Choose the function.', 'error'); return; }
    call('exam.assign', { key: crewKey(crewRow), bookingId: crewRow.bookingId || '', applicant: crewRow.applicant, date: crewRow.date,
      slot: crewRow.slot, call: c, func: f, room: $('vp-crew-room').value }).then(function () { loadCrew(); loadRoster(); })
      .catch(function (err) { say($('vp-crew-status'), err.message, 'error'); });
  });
  $('vp-crew-ve').addEventListener('change', function () {
    var v = roster.filter(function (x) { return x.call === $('vp-crew-ve').value; })[0]; if (!v) return;
    if (v.func || v.sign) crewPick.set(funcWithSign(v.func, v.sign));
    if (v.room) $('vp-crew-room').value = v.room;
  });
  fillSelect($('vp-crew-func'), FUNC_OPTS, 'Function…');
  fillSelect($('vp-crew-room'), ROOM_OPTS);
  var crewPick = funcPicker($('vp-crew-func'), $('vp-crew-multi'));
  $('vp-crew-reset').addEventListener('click', function () {
    var r = crewRow; if (!r) return;
    var who = r.applicant || 'this applicant';
    var out = r.status === 'Verified' || r.status === 'Reported';
    $('vp-crew').close();
    ask('Reset ' + who + '?',
      '<p>' + esc(who) + ' goes back to <strong>Waiting</strong> on Session Applicants, as if the exam had never been run.</p>' +
      '<p>Nothing is deleted. The result is kept, marked Reset by you, and the Activity Log records what it said, who reset it and when. ' +
      'The VEs who loaded the applicant and the Exam Notes stay on file.</p>' +
      (out ? '<p>A result line already posted to Telegram, and any score already written to the APL or PARC day sheet, is not taken back. Correct those by hand.</p>' : '') +
      '<label class="dash-label" for="vp-reset-reason">Reason (kept in the Activity Log)</label>' +
      '<input class="dash-input" id="vp-reset-reason" type="text" maxlength="200" autocomplete="off">', 'Reset Exam').then(function (ok) {
      if (!ok) { $('vp-crew').showModal(); return; }
      var reason = ($('vp-reset-reason') || {}).value || '';
      call('results.reset', { id: r.id, bookingId: r.bookingId || '', applicant: r.applicant, reason: reason.trim() }).then(function () {
        return loadBoard().then(function () { say($('vp-board-sync'), '✓ ' + who + ' reset to Waiting. The old result stays on file.', 'ok'); });
      }).catch(function (err) { say($('vp-board-sync'), err.message, 'error'); });
    });
  });
  $('vp-crew-close').addEventListener('click', function () { $('vp-crew').close(); });

  /* ===================================================== REPLACEMENT exams */
  // When a booking was made in error (a misspelled name, a wrong email or
  // phone...), an Admin opens a new slot at the next free 10-minute mark for
  // that applicant and gets a sign-up link with their name already filled in.
  // The original booking is left exactly as it is. The new slot shows on the
  // lists straight away, with the applicant's name in it.
  var repls = [];
  /** The next 10-minute mark from now that no other REPLACEMENT exam has. */
  function replSlot(now, taken) {
    var t = Math.ceil((now || new Date()).getTime() / 600000) * 600000;
    while ((taken || []).indexOf(t) >= 0) t += 600000;
    return new Date(t);
  }
  function replLink(base, iso, name) {
    return base.replace(/\/+$/, '') + '/' + iso + '?month=' + iso.slice(0, 7) + '&date=' + iso.slice(0, 10) +
      (name ? '&name=' + encodeURIComponent(name) : '');
  }
  /** A REPLACEMENT slot the applicant has not signed up for yet, as a list row. */
  function replPlaceholder(x) {
    return { id: 'repl:' + x.id, replId: x.id, replacement: true, date: x.date, start: x.start, session: x.session,
      name: x.forName, exams: [], status: 'Pending', callsign: '', city: '', state: '', frn: '', pin: '', sq: '', age: null };
  }
  function replMessage(r) {
    return 'Hello ' + r.forName + ',\n\n' +
      'Please use this link to sign up for your PARC amateur radio exam at ' + centralClock(r.start) + ' Central today. ' +
      'Check that your name, email, phone and address are entered exactly right.\n\n' + r.link + '\n\n— PARC VE Team';
  }
  function renderReplForm() {
    var admin = me && rank(me.role) >= 2;
    $('vp-repl-form').hidden = !admin;
    if (!admin) return;
    var taken = repls.filter(function (x) { return x.status !== 'Canceled'; }).map(function (x) { return new Date(x.start).getTime(); });
    var s2 = replSlot(new Date(), taken);
    $('vp-repl-when').innerHTML = 'The slot will be <strong>' + esc(centralClock(s2.toISOString())) + ' CT</strong> (' + esc(sessionLabel(sessionFor(s2))) + ').';
  }
  function loadRepl() {
    return call('replacement.list', { date: $('vp-board-date').value }).then(function (res) {
      repls = res.replacements || [];
      renderReplForm();
      var live = repls.filter(function (r) { return r.status !== 'Canceled'; }).length;
      $('vp-repl-count').textContent = live || '';
      var admin = rank(me.role) >= 2;
      $('vp-repl-list').innerHTML = repls.length ? repls.map(function (r) {
        var st = r.status === 'Booked' ? pill('Signed up' + (r.bookedName && r.bookedName !== r.forName ? ' as ' + r.bookedName : ''), 'verified')
          : r.status === 'Canceled' ? pill('Canceled', 'inactive')
          : new Date(r.start) < new Date() ? pill('Time passed, not signed up', 'fail') : pill('Waiting for sign-up', 'progress');
        return '<li class="vp-repl' + (r.status === 'Canceled' ? ' is-canceled' : '') + '">' +
          '<div class="vp-repl__top"><span class="vp-repltag">REPLACEMENT</span> <strong class="mono">' + esc(centralClock(r.start)) + ' CT</strong> ' +
          '<span class="vp-code-tag">' + esc(r.session) + '</span> <strong>' + esc(r.forName) + '</strong> ' + st + '</div>' +
          '<div class="vp-repl__who">Made by ' + esc(r.by) + ' at ' + esc(centralClock(r.created)) + '</div>' +
          (r.status === 'Canceled' ? '' :
          '<div class="vp-repl__link"><label class="sr-only" for="repl-' + esc(r.id) + '">Sign-up link for ' + esc(r.forName) + '</label>' +
          '<input class="dash-input mono ve-allow-copy" id="repl-' + esc(r.id) + '" readonly value="' + esc(r.link) + '">' +
          '<button type="button" class="btn" data-repl-copy="' + esc(r.id) + '">Copy Link</button>' +
          '<button type="button" class="btn" data-repl-msg="' + esc(r.id) + '">Copy Message</button>' +
          (admin ? '<button type="button" class="btn" data-repl-cancel="' + esc(r.id) + '">Cancel</button>' : '') + '</div>') + '</li>';
      }).join('') : '<li class="vp-empty">No REPLACEMENT exams for this date.</li>';
    }).catch(function (err) { say($('vp-repl-status'), err.message, 'error'); });
  }
  $('vp-repl-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var st = $('vp-repl-status'), nm = $('vp-repl-for').value.trim();
    if (!nm) { say(st, "Enter the applicant's name.", 'error'); $('vp-repl-for').focus(); return; }
    confirmUse('Are You Sure?', '<p>Create a REPLACEMENT exam for <strong>' + esc(nm) + '</strong>? A new slot opens at the next free 10-minute mark with a sign-up link for them.</p>',
      'Create REPLACEMENT Exam').then(function (ok) { if (ok) createRepl(nm); });
  });
  function createRepl(nm) {
    var st = $('vp-repl-status');
    say(st, 'Creating…');
    call('replacement.create', { forName: nm }).then(function (res) {
      $('vp-repl-for').value = '';
      var r = res.replacement;
      copyText(r.link).catch(function () {});
      say(st, (DEMO ? 'Demo: ' : '') + 'REPLACEMENT exam for ' + r.forName + ' at ' + centralClock(r.start) + ' CT created. The link is copied; send it to them now.', 'ok');
      loadBoard();
    }).catch(function (err) { say(st, err.message, 'error'); });
  }
  $('vp-repl-list').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    var id = b.getAttribute('data-repl-copy') || b.getAttribute('data-repl-msg') || b.getAttribute('data-repl-cancel');
    var r = repls.filter(function (x) { return x.id === id; })[0]; if (!r) return;
    if (b.hasAttribute('data-repl-cancel')) {
      confirmUse('Are You Sure?', '<p>Cancel the REPLACEMENT exam for <strong>' + esc(r.forName) + '</strong>? The ' + esc(centralClock(r.start)) + ' CT slot will be marked canceled here. If ' + esc(r.forName) + ' already signed up through the link, cancel that booking in Calendly as well.</p>', 'Cancel It')
        .then(function (ok) { if (ok) call('replacement.cancel', { id: id }).then(loadBoard).catch(function (err) { say($('vp-repl-status'), err.message, 'error'); }); });
      return;
    }
    var text = b.hasAttribute('data-repl-msg') ? replMessage(r) : r.link, label = b.textContent;
    logEvent('copy-replacement', b.hasAttribute('data-repl-msg') ? 'Copied REPLACEMENT message' : 'Copied REPLACEMENT link', r.forName + ' · ' + centralClock(r.start));
    copyText(text).then(function () { b.textContent = 'Copied'; setTimeout(function () { b.textContent = label; }, 1500); })
      .catch(function () { var i = $('repl-' + id); if (i) { i.select(); } say($('vp-repl-status'), 'Select the link and copy it by hand.', 'error'); });
  });
  setInterval(function () { if (me && !$('panel-board').hidden) renderReplForm(); }, 15000);

  /* ============================================================= Retest Fee */
  // Team Leads and Admins email the PARC Retest Fee link to an applicant who
  // did not pass. The link carries the applicant's email (prefilled_email) and
  // a reference (client_reference_id), so the backend can match the Stripe
  // payment to them and the list shows when they have paid.
  var RETEST_LINK = 'https://buy.stripe.com/5kAcPI8gq6Pr0x28wA';
  var fees = [], feeFor = null;
  function feeLink(f) {
    return RETEST_LINK + '?prefilled_email=' + encodeURIComponent(f.email || '') + '&client_reference_id=' + encodeURIComponent(f.id);
  }
  var PAY_TOKEN = '{PAYMENT LINK}';
  /** The message. The link is the applicant's own, put in place of {PAYMENT LINK} when it is sent or copied. */
  function feeBody(name) {
    return (name ? 'Hello ' + name + ',' : 'Hello,') + '\n\n' +
      'Thank you for testing with PARC. To retest during this session, please pay the Retest Fee with this secure Stripe link:\n\n' +
      PAY_TOKEN + '\n\n' +
      'Once you have paid, please let the VE team in your session know. We will watch for your payment to clear and then continue with your retest.\n\n' +
      '— PARC VE Team';
  }
  function fillLink(body, link) {
    return body.indexOf(PAY_TOKEN) >= 0 ? body.split(PAY_TOKEN).join(link) : body + '\n\n' + link;
  }
  /** Who a fee row belongs to on the board: by result, then booking, then name. */
  function feeOf(r) {
    return fees.filter(function (f) {
      return (r.id && f.resultId === r.id) || (r.bookingId && f.bookingId === r.bookingId) ||
        (!f.resultId && !f.bookingId && normName(f.applicant) === normName(r.applicant) && f.date === r.date);
    }).sort(function (a, b) { return a.created < b.created ? 1 : -1; })[0];
  }
  function money(f) { return '$' + Number(f.amount || 0).toFixed(2); }
  function paidLine(f) {
    var when = f.paidAt ? new Date(f.paidAt).toLocaleString('en-US', { timeZone: CENTRAL, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
    var dash = f.paymentIntent ? 'https://dashboard.stripe.com/payments/' + encodeURIComponent(f.paymentIntent) : '';
    var a = function (txt) { return dash ? '<a href="' + esc(dash) + '" target="_blank" rel="noopener">' + esc(txt) + '</a>' : esc(txt); };
    return a(money(f)) + ' ' + esc((f.currency || 'usd').toUpperCase()) + ' ' + pill('Succeeded', 'pass') +
      (f.last4 ? ' ' + a('•••• ' + f.last4) : '') + (f.method ? ' ' + a(f.method) : '') + (when ? ' · ' + esc(when) + ' CT' : '');
  }
  function feeChip(f) {
    if (!f) return '';
    return f.status === 'Paid' ? '<span class="vp-feechip is-paid" title="Paid ' + esc(money(f)) + '">Retest Fee paid</span>'
      : '<span class="vp-feechip">Retest Fee sent</span>';
  }
  function loadFees(force) {
    var sync = $('vp-fee-sync');
    if (force) say(sync, 'Checking Stripe…');
    return call(force ? 'retest.check' : 'retest.list', { date: $('vp-board-date').value }).then(function (res) {
      fees = res.fees || [];
      $('vp-fee-count').textContent = fees.filter(function (f) { return f.status !== 'Paid'; }).length || '';
      $('vp-fee-list').innerHTML = fees.length ? fees.map(function (f) {
        return '<li class="vp-fee' + (f.status === 'Paid' ? ' is-paid' : '') + '">' +
          '<div class="vp-fee__top"><strong>' + esc(f.applicant) + '</strong> <span class="dash-tag">' + esc(f.email) + '</span>' +
          (f.exam ? ' ' + examBadges([f.exam]) : '') + '</div>' +
          '<div class="vp-fee__pay">' + (f.status === 'Paid' ? paidLine(f) : pill('Waiting for payment', 'progress') +
            ' <span class="dash-tag">sent ' + esc(localWhen(f.created)) + ' by ' + esc(f.by) + '</span>') + '</div>' +
          (f.status === 'Paid' ? '' : '<div class="vp-fee__acts"><button type="button" class="btn" data-fee-resend="' + esc(f.id) + '">Send Again</button>' +
            '<button type="button" class="btn" data-fee-copy="' + esc(f.id) + '">Copy Link</button></div>') + '</li>';
      }).join('') : '<li class="vp-empty">No Retest Fee sent on this date, and none waiting.</li>';
      if (res.checked && force) say(sync, 'Checked Stripe ' + new Date(res.checked).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), 'ok');
      renderBoard();
    }).catch(function (err) { say(sync, err.message, 'error'); });
  }
  function openFee(row) {
    var bk = row && row.bookingId ? boardBookings[row.bookingId] || {} : {};
    feeFor = row || null;
    $('vp-fee-name').value = row ? row.applicant || '' : '';
    $('vp-fee-email').value = bk.email || (row && row.email) || '';
    $('vp-fee-body').value = feeBody($('vp-fee-name').value.trim());
    feeEdited = false;
    say($('vp-fee-status'), '');
    $('vp-fee').showModal();
    $(row ? 'vp-fee-email' : 'vp-fee-name').focus();
  }
  function feeInput(includeLinkCheck) {
    var nm = $('vp-fee-name').value.trim(), em = $('vp-fee-email').value.trim(), st = $('vp-fee-status');
    if (!nm) { say(st, "Enter the applicant's name.", 'error'); $('vp-fee-name').focus(); return null; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) { say(st, 'Enter a valid email address.', 'error'); $('vp-fee-email').focus(); return null; }
    return { applicant: nm, email: em, body: $('vp-fee-body').value, bookingId: feeFor ? feeFor.bookingId || '' : '',
      resultId: feeFor && !feeFor.bookingOnly ? feeFor.id : '', exam: feeFor ? feeFor.exam || '' : '', date: feeFor ? feeFor.date : $('vp-board-date').value };
  }
  // Keep the greeting in step with the name, unless the message has been edited by hand.
  var feeEdited = false;
  $('vp-fee-body').addEventListener('input', function () { feeEdited = true; });
  $('vp-fee-name').addEventListener('input', function () { if (!feeEdited) $('vp-fee-body').value = feeBody($('vp-fee-name').value.trim()); });
  $('vp-fee-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var d = feeInput(); if (!d) return;
    confirmUse('Are You Sure?', '<p>Email a Retest Fee payment link to <strong>' + esc(d.applicant) + '</strong> at ' + esc(d.email) + '?</p>', 'Send Retest Fee')
      .then(function (ok) { if (ok) sendFee(d); });
  });
  function sendFee(d) {
    say($('vp-fee-status'), 'Sending…');
    call('retest.send', d).then(function (res) {
      $('vp-fee').close();
      say($('vp-fee-sync'), (DEMO ? 'Demo: not actually emailed. ' : '') + 'Retest Fee sent to ' + res.fee.email + '.', 'ok');
      loadFees();
    }).catch(function (err) { say($('vp-fee-status'), err.message, 'error'); });
  }
  $('vp-fee-copy').addEventListener('click', function () {
    var d = feeInput(); if (!d) return;
    confirmUse('Are You Sure?', '<p>Create a Retest Fee payment link for <strong>' + esc(d.applicant) + '</strong> and copy the message to send by hand?</p>', 'Copy Message')
      .then(function (ok) { if (ok) copyFee(d); });
  });
  function copyFee(d) {
    // Record it first so the copied link carries a real reference.
    call('retest.send', Object.assign({ noEmail: true }, d)).then(function (res) {
      var text = fillLink(d.body, res.fee.link);
      return copyText('Subject: PARC Retest Fee\n\n' + text).then(function () {
        $('vp-fee').close(); say($('vp-fee-sync'), 'Message copied with a tracked link. Paste it into an email to ' + d.email + '.', 'ok'); loadFees();
      });
    }).catch(function (err) { say($('vp-fee-status'), err.message, 'error'); });
  }
  $('vp-fee-cancel').addEventListener('click', function () { $('vp-fee').close(); });
  $('vp-fee-new').addEventListener('click', function () { openFee(null); });
  $('vp-fee-check').addEventListener('click', function () { loadFees(true); });
  $('vp-crew-fee').addEventListener('click', function () { var r = crewRow; $('vp-crew').close(); openFee(r); });
  $('vp-fee-list').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    var f = fees.filter(function (x) { return x.id === (b.getAttribute('data-fee-resend') || b.getAttribute('data-fee-copy')); })[0]; if (!f) return;
    if (b.hasAttribute('data-fee-copy')) {
      logEvent('copy-fee', 'Copied Retest Fee link', f.applicant + ' · ' + f.email);
      copyText(f.link).then(function () { b.textContent = 'Copied'; setTimeout(function () { b.textContent = 'Copy Link'; }, 1500); });
      return;
    }
    confirmUse('Are You Sure?', '<p>Email the Retest Fee link again to <strong>' + esc(f.applicant) + '</strong> at ' + esc(f.email) + '?</p>', 'Send Again').then(function (ok) {
      if (!ok) return;
      b.disabled = true;
      call('retest.resend', { id: f.id }).then(function () { say($('vp-fee-sync'), (DEMO ? 'Demo: ' : '') + 'Sent again to ' + f.email + '.', 'ok'); b.disabled = false; })
        .catch(function (err) { b.disabled = false; say($('vp-fee-sync'), err.message, 'error'); });
    });
  });
  setInterval(function () { if (me && rank(me.role) >= 1 && !$('panel-board').hidden) loadFees(); }, 120000);

  function refreshBoardCount() {
    call('results.list', { date: centralDate() }).then(function (res) {
      var slot = defaultSlot();
      var c = (res.results || []).filter(function (r) { return r.status !== 'Reset' && r.slot === slot && flags(r).length; }).length;
      $('vp-board-count').textContent = c || '';
    }).catch(function () {});
  }
  setInterval(function () {
    if (!me) return;
    if (!$('panel-board').hidden) loadBoard();
    else if (rank(me.role) >= 1) refreshBoardCount();
  }, 30000);

  /* ========================================================= MY SETTINGS */
  // Everyone's own time zone, Telegram username and notification settings
  // (profile.get / profile.save). Contact details come from VE Roster.
  var NOTIFY_DEFAULT = { telegram: 'all', email: 'all', sms: 'urgent', hoip: 'off' };
  var NOTIFY_CHANNELS = [['telegram', 'Telegram'], ['email', 'Email'], ['sms', 'Text message'], ['hoip', 'HoIP call']];
  var NOTIFY_CHOICES = [['all', 'All page-outs'], ['soon', 'Soon and Urgent'], ['urgent', 'Urgent only'], ['off', 'Off']];
  function notifySummary(n) {
    n = n || NOTIFY_DEFAULT;
    var word = { all: 'All', soon: 'Soon and Urgent', urgent: 'Urgent only', off: 'Off' };
    return NOTIFY_CHANNELS.map(function (c) { return c[1] + ': ' + (word[n[c[0]]] || word[NOTIFY_DEFAULT[c[0]]]); }).join(' · ');
  }
  function loadProfile() {
    if (!$('vp-me-form')) return;
    var st = $('vp-me-status');
    call('profile.get').then(function (res) {
      var p = res.profile || {};
      $('vp-me-tag').textContent = p.call + ' · ' + p.role;
      $('vp-me-facts').innerHTML = [['Name', p.name], ['Mobile (M)', p.mobile || '—'], ['Home (H)', p.home || '—'],
        ['HoIP Ext', p.hoip || '—'], ['Email', p.email || '—']].map(function (f) {
        return '<dt>' + esc(f[0]) + '</dt><dd>' + esc(f[1]) + '</dd>';
      }).join('');
      $('vp-me-tz').value = p.tz || 'Central';
      tzLocalBox().checked = !!p.tzLocal; syncTzLocalBox();
      $('vp-me-telegram').value = p.telegram || '';
      var note = { telegram: p.telegramLinked ? '' : 'Open a private chat with the PARC bot to receive Telegram messages.',
        email: p.email ? '' : 'No email address on the VE Roster.', sms: p.mobile ? '' : 'No mobile number on the VE Roster.',
        hoip: p.hoip ? '' : 'No HoIP extension on the VE Roster.' };
      $('vp-me-notify').innerHTML = NOTIFY_CHANNELS.map(function (c) {
        var cur = (p.notify || NOTIFY_DEFAULT)[c[0]];
        return '<div><label class="dash-label" for="vp-me-n-' + c[0] + '">' + c[1] + '</label>' +
          '<select class="dash-input" id="vp-me-n-' + c[0] + '" data-channel="' + c[0] + '">' +
          NOTIFY_CHOICES.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === cur ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') +
          '</select>' + (note[c[0]] ? '<p class="dash-hint">' + esc(note[c[0]]) + '</p>' : '') + '</div>';
      }).join('');
    }).catch(function (err) { say(st, err.message, 'error'); });
  }
  if ($('vp-me-form')) $('vp-me-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var st = $('vp-me-status'), n = {};
    qsa('#vp-me-notify select').forEach(function (sel) { n[sel.getAttribute('data-channel')] = sel.value; });
    say(st, 'Saving…');
    var tz = $('vp-me-tz').value, tzLocal = tzLocalBox().checked;
    call('profile.save', { tz: tz, tzLocal: tzLocal, telegram: $('vp-me-telegram').value.trim(), notify: n })
      .then(function () {
        if (me) { me.tz = tz; me.tzLocal = tzLocal; }
        pickLocalTz(); tick();
        say(st, 'Saved.', 'ok');
      }).catch(function (err) { say(st, err.message, 'error'); });
  });
  /** "Use this time zone for VE Local Time", under My Settings' time zone (added here, not in the page). */
  function tzLocalBox() {
    var box = $('vp-me-tzlocal');
    if (!box) {
      $('vp-me-tz').insertAdjacentHTML('afterend', '<label class="dash-check" style="margin-top:var(--sp-2)">' +
        '<input type="checkbox" id="vp-me-tzlocal"> Use this time zone for VE Local Time</label>');
      box = $('vp-me-tzlocal');
      $('vp-me-tz').addEventListener('change', syncTzLocalBox);
    }
    return box;
  }
  /** "Other" is no zone the clock can show. */
  function syncTzLocalBox() {
    var b = tzLocalBox(), ok = !!PROFILE_TZ[$('vp-me-tz').value];
    b.disabled = !ok; if (!ok) b.checked = false;
  }

  /* =================================================== TEAM LEAD: phonebook */
  var contacts = [];
  function loadPhonebook() {
    return call('phonebook.list').then(function (res) { contacts = res.contacts || []; renderPhonebook(); })
      .catch(function (err) { $('vp-pb-body').innerHTML = '<tr><td colspan="11"><p class="vp-empty">' + esc(err.message) + '</p></td></tr>'; });
  }
  function pbRows() {
    var q = $('vp-pb-search').value.trim().toLowerCase(), role = $('vp-pb-role').value, inact = $('vp-pb-inactive').checked;
    return contacts.filter(function (c) {
      if (!inact && c.status === 'Inactive') return false;
      if (role && c.role !== role) return false;
      if (q && [c.call, c.name, (c.vecs || []).join(' '), c.tz, c.email].join(' ').toLowerCase().indexOf(q) < 0) return false;
      return true;
    }).sort(function (a, b) { return rank(b.role) - rank(a.role) || a.call.localeCompare(b.call); });
  }
  function roleBadge(r) {
    return '<span class="vp-role' + (r === 'Overlord' ? ' vp-role--overlord' : r === 'Admin' ? ' vp-role--admin' : r === 'Team Lead' ? ' vp-role--lead' : '') + '">' + esc(r) + '</span>';
  }
  function statusPill(s) { return pill(s, s === 'Active' ? 'active' : s === 'Candidate' ? 'candidate' : 'inactive'); }
  function renderPhonebook() {
    var rows = pbRows();
    $('vp-pb-tag').textContent = rows.length + ' of ' + contacts.length + ' VEs';
    $('vp-pb-body').innerHTML = rows.length ? rows.map(function (c) {
      var tg = (c.telegram || '').replace(/^@/, '');
      return '<tr class="vp-contact' + (c.status === 'Inactive' ? ' is-inactive' : '') + '">' +
        '<td data-label="Call sign" class="call"><a href="https://www.qrz.com/db/' + encodeURIComponent(c.call) + '" target="_blank" rel="noopener">' + esc(c.call) + '</a></td>' +
        '<td data-label="Name">' + esc(c.name) + '</td>' +
        '<td data-label="Role">' + roleBadge(c.role) + '</td>' +
        '<td data-label="VECs">' + esc((c.vecs || []).join(', ') || '—') + '</td>' +
        '<td data-label="Mobile (M)">' + telLink(c.mobile, 'M') + '</td>' +
        '<td data-label="Home (H)">' + telLink(c.home, 'H') + '</td>' +
        '<td data-label="HoIP Ext" class="mono">' + esc(c.hoip || '—') + '</td>' +
        '<td data-label="Email">' + (c.email ? '<a href="mailto:' + esc(c.email) + '">' + esc(c.email) + '</a>' : '—') + '</td>' +
        '<td data-label="Telegram">' + (tg ? '<a href="https://t.me/' + esc(encodeURIComponent(tg)) + '" target="_blank" rel="noopener">@' + esc(tg) + '</a>' : '—') + '</td>' +
        '<td data-label="Time zone">' + esc(c.tz || '') + '</td>' +
        '<td data-label="Status">' + statusPill(c.status) + '</td></tr>';
    }).join('') : '<tr><td colspan="11"><p class="vp-empty">No VEs match.</p></td></tr>';
  }
  /** "M (251) 555-0100", dialable; a cell with two numbers links the first. */
  function telLink(num, label) {
    if (!num) return '—';
    var m = /\+?[\d(][\d\s().-]{8,}\d/.exec(num), dial = m ? m[0].replace(/[^\d+]/g, '') : '';
    return '<span class="dash-tag">' + label + '</span> ' + (dial ? '<a href="tel:' + esc(dial) + '">' + esc(num) + '</a>' : esc(num));
  }
  ['vp-pb-search', 'vp-pb-role', 'vp-pb-inactive'].forEach(function (id) {
    $(id).addEventListener('input', renderPhonebook); $(id).addEventListener('change', renderPhonebook);
  });
  $('vp-pb-copy').addEventListener('click', function (e) {
    var b = e.currentTarget;
    var text = pbRows().map(function (c) {
      return [c.call, c.name, c.role, c.mobile ? 'M ' + c.mobile : '', c.home ? 'H ' + c.home : '', c.hoip ? 'HoIP ' + c.hoip : '', c.email, c.telegram].filter(Boolean).join(' | ');
    }).join('\n');
    copyText(text).then(function () { b.textContent = 'Copied'; setTimeout(function () { b.textContent = 'Copy Visible Contacts'; }, 1500); });
  });

  /* ======================================================= ADMIN: manifest */
  var manifest = [];
  function expiryCell(v) {
    if (!v.expires) return '—';
    var d = daysUntil(v.expires);
    var when = new Date(v.expires + 'T12:00:00Z').toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
    if (d < 0) return esc(when) + ' ' + pill('Expired', 'expired');
    if (d <= 60) return esc(when) + ' ' + pill(d + ' days', 'soon');
    return esc(when);
  }
  function loadManifest() {
    return call('manifest.list').then(function (res) { manifest = res.manifest || []; renderManifest(); })
      .catch(function (err) { $('vp-man-body').innerHTML = '<tr><td colspan="9"><p class="vp-empty">' + esc(err.message) + '</p></td></tr>'; });
  }
  function refreshManifestCount() {
    call('manifest.list').then(function (res) {
      manifest = res.manifest || [];
      var c = manifest.filter(function (v) { return v.status !== 'Inactive' && v.expires && daysUntil(v.expires) <= 60; }).length;
      $('vp-manifest-count').textContent = c || '';
    }).catch(function () {});
  }
  function renderManifest() {
    var q = $('vp-man-search').value.trim().toLowerCase(), st = $('vp-man-status').value;
    var isOL = me.role === 'Overlord';
    var cnt = function (fn) { return manifest.filter(fn).length; };
    var live = function (v) { return v.status !== 'Inactive'; };
    var expiring = cnt(function (v) { return live(v) && v.expires && daysUntil(v.expires) >= 0 && daysUntil(v.expires) <= 60; });
    var expired = cnt(function (v) { return live(v) && v.expires && daysUntil(v.expires) < 0; });
    var tile = function (label, value, mod) {
      return '<div class="vp-tile' + (mod ? ' vp-tile--' + mod : '') + '"><p class="vp-tile__label">' + label + '</p><p class="vp-tile__value">' + value + '</p></div>';
    };
    $('vp-man-tiles').innerHTML =
      tile('Active VEs', cnt(function (v) { return v.status === 'Active'; }), 'ok') +
      tile('Team Leads', cnt(function (v) { return live(v) && v.role === 'Team Lead'; })) +
      tile('Admins', cnt(function (v) { return live(v) && v.role === 'Admin'; })) +
      tile('Overlords', cnt(function (v) { return live(v) && v.role === 'Overlord'; })) +
      tile('Exceptions', cnt(function (v) { return live(v) && v.exception; })) +
      tile('Expiring ≤ 60 days', expiring, expiring ? 'alert' : '') +
      tile('Expired', expired, expired ? 'alert' : '') +
      tile('No PIN', cnt(function (v) { return live(v) && !v.hasPin; }));
    $('vp-manifest-count').textContent = (expiring + expired) || '';

    var rows = manifest.filter(function (v) {
      if (st && v.status !== st) return false;
      if (q && (v.call + ' ' + v.name).toLowerCase().indexOf(q) < 0) return false;
      return true;
    }).sort(function (a, b) {
      return (a.status === 'Inactive') - (b.status === 'Inactive') || rank(b.role) - rank(a.role) || a.call.localeCompare(b.call);
    });
    $('vp-man-body').innerHTML = rows.length ? rows.map(function (v) {
      var inactive = v.status === 'Inactive';
      return '<tr class="' + (inactive ? 'is-inactive' : '') + '">' +
        '<td data-label="Call sign" class="call">' + esc(v.call) + '</td>' +
        '<td data-label="Name">' + esc(v.name) + (v.notes ? ' <span class="dash-tag" title="' + esc(v.notes) + '">📝</span>' : '') + '</td>' +
        '<td data-label="Role">' + roleBadge(v.role) +
          (v.roleSetBy ? ' <span class="dash-tag" title="Set by hand by ' + esc(v.roleSetBy) + '; the Telegram chats do not change it">Set by hand</span>' : '') + '</td>' +
        '<td data-label="Status">' + statusPill(v.status) +
          (v.exception ? ' <span class="dash-tag" title="Kept active whatever VE Roster says. Granted by ' + esc(v.exception) + '">Exception</span>' : '') + '</td>' +
        '<td data-label="VECs">' + esc((v.vecs || []).join(', ') || '—') + '</td>' +
        '<td data-label="Expires">' + expiryCell(v) + '</td>' +
        '<td data-label="Sessions" class="num">' + (v.sessions90 || 0) + '</td>' +
        '<td data-label="PIN">' + (v.hasPin ? pill('Set', 'yes') : pill('Not set', 'pending')) + '</td>' +
        // What the server allows: an Overlord edits anyone; others edit themselves or a lower role.
        // Deactivating is for Overlords only, never their own account; reactivating is open to Admins.
        '<td class="actions">' + (v.call === me.call || isOL || rank(v.role) < rank(me.role)
          ? '<button type="button" class="btn" data-edit="' + esc(v.call) + '">Edit</button> ' : '') +
        (v.call !== me.call && (isOL || rank(v.role) < rank(me.role)) && (inactive || me.canDeactivate)
          ? '<button type="button" class="btn" data-toggle="' + esc(v.call) + '">' + (inactive ? 'Reactivate' : 'Deactivate') + '</button>' : '') + '</td></tr>';
    }).join('') : '<tr><td colspan="9"><p class="vp-empty">No VEs match.</p></td></tr>';
  }
  $('vp-man-search').addEventListener('input', renderManifest);
  $('vp-man-status').addEventListener('change', renderManifest);

  var veDlg = $('vp-ve-dialog'), editing = null;
  function openVe(v) {
    editing = v ? v.call : null;
    $('vp-ve-dialog-h').textContent = v ? 'Edit ' + v.call : 'Add VE';
    $('vp-ve-call').value = v ? v.call : '';
    $('vp-ve-name').value = v ? v.name : '';
    $('vp-ve-role').value = v ? v.role : 'VE';
    $('vp-ve-status').value = v ? v.status : 'Active';
    document.querySelectorAll('input[name="vp-ve-vec"]').forEach(function (c) { c.checked = !!(v && v.vecs && v.vecs.indexOf(c.value) >= 0); });
    $('vp-ve-expires').value = v ? v.expires || '' : '';
    $('vp-ve-tz').value = v ? v.tz || 'Central' : 'Central';
    $('vp-ve-phone').value = v ? v.phone || '' : '';
    $('vp-ve-email').value = v ? v.email || '' : '';
    $('vp-ve-telegram').value = v ? v.telegram || '' : '';
    $('vp-ve-notes').value = v ? v.notes || '' : '';
    $('vp-ve-pin').value = '';
    $('vp-ve-pin').placeholder = v && v.hasPin ? 'PIN is set' : 'Required to sign in';
    // Newer controls (ve-portal.html in VE_Scripts); the dialog works without them.
    var exc = $('vp-ve-exception'), sendPin = $('vp-ve-sendpin'), note = $('vp-ve-roster-note');
    if (exc) {
      exc.checked = !!(v && v.exception);
      $('vp-ve-exception-row').hidden = false;
      $('vp-ve-exception-by').textContent = v && v.exception ? ' Granted by ' + v.exception + '.' : '';
    }
    if (sendPin) sendPin.hidden = !(v && v.status !== 'Inactive');
    if ($('vp-ve-history')) $('vp-ve-history').hidden = !v;
    if ($('vp-ve-notify-note')) {
      $('vp-ve-notify-note').hidden = !v;
      $('vp-ve-notify-note').textContent = v ? 'Notifications (set by the VE in My Settings): ' + notifySummary(v.notify) : '';
    }
    // An Overlord can set any role, their own included (the server keeps one active Overlord).
    // Others: only below their own, never their own, and not a role an Overlord set by hand.
    var self = !!(v && v.call === me.call), isOL = me.role === 'Overlord';
    Array.prototype.forEach.call($('vp-ve-role').options, function (o) {
      o.disabled = !isOL && !(v && o.value === v.role) && rank(o.value) >= rank(me.role);
      o.hidden = !isOL && o.value === 'Overlord' && !(v && v.role === 'Overlord');
    });
    // The last active Overlord cannot step down (the server keeps one), so do not offer it.
    var lastOL = self && isOL && manifest.filter(function (x) { return x.role === 'Overlord' && x.status !== 'Inactive'; }).length <= 1;
    $('vp-ve-role').disabled = lastOL || (!isOL && (self || !!(v && (v.roleFromChats || v.roleSetBy))));
    if ($('vp-ve-role-note')) $('vp-ve-role-note').hidden = isOL || !(v && v.roleFromChats && !v.roleSetBy);
    var rc = $('vp-ve-rolechat');
    if (rc) {
      $('vp-ve-rolechat-row').hidden = !isOL;
      rc.checked = !(v && v.roleSetBy);
      $('vp-ve-rolechat-by').textContent = v && v.roleSetBy ? ' Set by hand by ' + v.roleSetBy + '.' : '';
    }
    $('vp-ve-status').disabled = self;
    Array.prototype.forEach.call($('vp-ve-status').options, function (o) {
      if (o.value === 'Inactive') o.disabled = !(me.canDeactivate || (v && v.status === 'Inactive'));
    });
    var fromRoster = !!(v && v.onRoster);
    if (note) note.hidden = !fromRoster;
    ['vp-ve-phone', 'vp-ve-email', 'vp-ve-expires'].forEach(function (id) { $(id).readOnly = fromRoster; });
    document.querySelectorAll('input[name="vp-ve-vec"]').forEach(function (c) { c.disabled = fromRoster && c.value !== 'GLAARG'; });
    say($('vp-ve-status-msg'), '');
    veDlg.showModal();
    $(v ? 'vp-ve-name' : 'vp-ve-call').focus();
  }
  $('vp-man-add').addEventListener('click', function () { openVe(null); });
  // Changing the role by hand takes it off the chats; the Overlord can tick the box again.
  $('vp-ve-role').addEventListener('change', function () { if ($('vp-ve-rolechat')) $('vp-ve-rolechat').checked = false; });
  $('vp-ve-cancel').addEventListener('click', function () { veDlg.close(); });
  $('vp-man-body').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    var c = b.getAttribute('data-edit') || b.getAttribute('data-toggle');
    var v = manifest.filter(function (x) { return x.call === c; })[0]; if (!v) return;
    if (b.hasAttribute('data-edit')) { openVe(v); return; }
    var to = v.status === 'Inactive' ? 'Active' : 'Inactive';
    // VE Roster does not count them as a VE: the hourly update would undo a plain Reactivate.
    var needsException = to === 'Active' && v.rosterVe === false && !v.exception && v.role === 'VE';
    ask(to === 'Inactive' ? 'Deactivate ' + v.call + '?' : 'Reactivate ' + v.call + '?',
      to === 'Inactive'
        ? '<p>' + esc(v.name) + ' will no longer be able to sign in, will drop off page-outs, and will show as inactive in the phonebook. Their past results are kept.</p>'
        : '<p>' + esc(v.name) + ' will be able to sign in again and will receive page-outs.</p>' +
          (needsException ? '<p>The VE Roster does not list ' + esc(v.call) + ' as an active, credentialed VE, so they are reactivated with an Exception. ' +
            'The hourly update from VE Roster then leaves them active until an Admin removes the Exception.</p>' : ''),
      to === 'Inactive' ? 'Deactivate' : needsException ? 'Reactivate with Exception' : 'Reactivate'
    ).then(function (ok) {
      if (!ok) return;
      call('manifest.save', { originalCall: v.call, ve: Object.assign({}, v, { status: to, exception: needsException || !!v.exception }) }).then(loadManifest)
        .catch(function (err) { ask('Could not save', '<p>' + esc(err.message) + '</p>', 'Close', true); });
    });
  });
  $('vp-ve-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var msg = $('vp-ve-status-msg');
    var callSign = $('vp-ve-call').value.trim().toUpperCase();
    var pin = $('vp-ve-pin').value.trim();
    if (!/^[A-Z0-9]{1,2}[0-9][A-Z0-9]{1,4}$/.test(callSign)) { say(msg, 'Enter a valid call sign.', 'error'); $('vp-ve-call').focus(); return; }
    if (!$('vp-ve-name').value.trim()) { say(msg, 'Enter a name.', 'error'); $('vp-ve-name').focus(); return; }
    if (pin && !/^\d{4,12}$/.test(pin)) { say(msg, 'A PIN is 4 to 12 digits.', 'error'); $('vp-ve-pin').focus(); return; }
    var email = $('vp-ve-email').value.trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { say(msg, 'Check the email address.', 'error'); return; }
    var tg = $('vp-ve-telegram').value.trim();
    var ve = {
      call: callSign, name: $('vp-ve-name').value.trim(), role: $('vp-ve-role').value, status: $('vp-ve-status').value,
      vecs: Array.prototype.map.call(document.querySelectorAll('input[name="vp-ve-vec"]:checked'), function (c) { return c.value; }),
      expires: $('vp-ve-expires').value, tz: $('vp-ve-tz').value, phone: $('vp-ve-phone').value.trim(),
      email: email, telegram: tg && tg[0] !== '@' ? '@' + tg : tg, notes: $('vp-ve-notes').value.trim(),
      exception: !!($('vp-ve-exception') && $('vp-ve-exception').checked)
    };
    if (me.role === 'Overlord' && $('vp-ve-rolechat') && !$('vp-ve-rolechat-row').hidden) ve.roleFollowsChats = $('vp-ve-rolechat').checked;
    say(msg, 'Saving…');
    call('manifest.save', { originalCall: editing, ve: ve, pin: pin || null }).then(function () {
      veDlg.close(); loadManifest();
    }).catch(function (err) { say(msg, err.message, 'error'); });
  });
  if ($('vp-ve-history')) $('vp-ve-history').addEventListener('click', function () {
    var c = editing; if (!c) return;
    call('history.list', { call: c }).then(function (res) {
      var h = res.history || [];
      var when = function (t) { var d = new Date(t); return isNaN(d) ? esc(t) : esc(d.toLocaleString()); };
      ask('Profile History: ' + c, h.length
        ? '<div class="vp-table-wrap"><table class="vp-table"><thead><tr><th scope="col">When</th><th scope="col">Field</th>' +
          '<th scope="col">Before</th><th scope="col">After</th><th scope="col">By</th></tr></thead><tbody>' +
          h.map(function (x) {
            return '<tr><td>' + when(x.at) + '</td><td>' + esc(x.field) + '</td><td>' + esc(x.old || '—') + '</td><td>' +
              esc(x['new'] || '—') + '</td><td>' + esc(x.by) + '</td></tr>';
          }).join('') + '</tbody></table></div>'
        : '<p>No changes recorded for ' + esc(c) + ' yet.</p>', 'Close', true);
    }).catch(function (err) { say($('vp-ve-status-msg'), err.message, 'error'); });
  });
  if ($('vp-ve-sendpin')) $('vp-ve-sendpin').addEventListener('click', function () {
    var c = editing, msg = $('vp-ve-status-msg'); if (!c) return;
    ask('Email a new PIN to ' + c + '?',
      '<p>A new PIN is made and emailed to the address on the VE Roster (or, for someone not on VE Roster, the email on this manifest). ' +
      'Their current PIN stops working. No one else sees the new PIN.</p>', 'Email New PIN'
    ).then(function (ok) {
      if (!ok) return;
      say(msg, 'Sending…');
      call('manifest.sendpin', { call: c }).then(function (res) {
        say(msg, 'A new PIN was emailed to ' + c + ' at ' + res.sentTo + '.', 'ok'); loadManifest();
      }).catch(function (err) { say(msg, err.message, 'error'); });
    });
  });
  $('vp-man-export').addEventListener('click', function () {
    var rows = [['Call sign', 'Name', 'Role', 'Status', 'Exception', 'VECs', 'Accreditation expires', 'Time zone', 'Phone', 'Email', 'Telegram', 'Sessions (90 days)', 'PIN set', 'Notes']];
    manifest.forEach(function (v) {
      rows.push([v.call, v.name, v.role, v.status, v.exception || '', (v.vecs || []).join('; '), v.expires, v.tz, v.phone, v.email, v.telegram, v.sessions90 || 0, v.hasPin ? 'Yes' : 'No', v.notes]);
    });
    download('PARC-VE-manifest-' + centralDate() + '.csv', csv(rows), 'text/csv');
  });

  /* ======================================================= ADMIN: page-out */
  var poForm = $('vp-po-form');
  $('vp-po-date').value = centralDate();
  function activeVes() { return manifest.filter(function (v) { return v.status === 'Active'; }); }
  function loadPageoutForm() {
    var p = manifest.length ? Promise.resolve() : call('manifest.list').then(function (r) { manifest = r.manifest || []; });
    p.then(function () {
      $('vp-po-recips').innerHTML = activeVes().map(function (v) {
        return '<label><input type="checkbox" name="vp-po-pick" value="' + esc(v.call) + '"> <span class="call">' +
          esc(v.call) + '</span> ' + esc(v.name) + ' ' + roleBadge(v.role) + '</label>';
      }).join('');
      poPreview();
    });
  }
  function poRecipients() {
    var aud = (poForm.querySelector('input[name="vp-po-aud"]:checked') || {}).value;
    if (aud === 'lead') return activeVes().filter(function (v) { return rank(v.role) >= 1; });
    if (aud === 'pick') {
      var picked = Array.prototype.map.call(poForm.querySelectorAll('input[name="vp-po-pick"]:checked'), function (c) { return c.value; });
      return activeVes().filter(function (v) { return picked.indexOf(v.call) >= 0; });
    }
    return activeVes();
  }
  function poChannels() {
    return Array.prototype.map.call(poForm.querySelectorAll('input[name="vp-po-ch"]:checked'), function (c) { return c.value; });
  }
  function poMessage() {
    var d = $('vp-po-date').value, t = $('vp-po-time').value;
    var when = d ? new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }) : '(date)';
    var tm = t ? new Date('2000-01-01T' + t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '(time)';
    var need = +$('vp-po-need').value || 1;
    var urg = $('vp-po-urgency').value;
    var lead = urg === 'Urgent' ? 'URGENT PARC VE PAGE-OUT' : urg === 'Soon' ? 'PARC VE page-out: short-handed' : 'PARC VE page-out';
    var note = $('vp-po-note').value.trim();
    return lead + '\n' + when + ', ' + tm + ' Central\n' +
      'We need ' + need + ' VE' + (need === 1 ? '' : 's') + '.' + (note ? '\n' + note : '') +
      '\nAnswer with your link: I can cover / Can\'t make it\n— ' + (me ? me.call : '') + ', PARC VE Team';
  }
  function poPreview() {
    $('vp-po-preview').textContent = poMessage();
    var r = poRecipients(), ch = poChannels();
    var reach = { telegram: 0, email: 0, sms: 0 }, none = [];
    r.forEach(function (v) {
      var any = false;
      // Live, the bot can only DM VEs who have linked Telegram (see linkTelegramUsers in Code.gs).
      if (ch.indexOf('telegram') >= 0 && v.telegram && (DEMO || v.telegramLinked)) { reach.telegram++; any = true; }
      if (ch.indexOf('email') >= 0 && v.email) { reach.email++; any = true; }
      if (ch.indexOf('sms') >= 0 && v.phone) { reach.sms++; any = true; }
      if (!any) none.push(v.call);
    });
    var parts = [];
    if (ch.indexOf('telegram') >= 0) parts.push(reach.telegram + ' by Telegram');
    if (ch.indexOf('email') >= 0) parts.push(reach.email + ' by email');
    if (ch.indexOf('sms') >= 0) parts.push(reach.sms + ' by text');
    $('vp-po-count').textContent = 'Goes to ' + r.length + ' VE' + (r.length === 1 ? '' : 's') +
      (parts.length ? ': ' + parts.join(', ') + '.' : '. Choose at least one channel.') +
      (none.length ? ' No contact on these channels for ' + none.join(', ') + '.' : '');
  }
  poForm.addEventListener('input', poPreview);
  poForm.addEventListener('change', function (e) {
    if (e.target.name === 'vp-po-aud') $('vp-po-recips').hidden = e.target.value !== 'pick';
    poPreview();
  });
  /* /needves: only here, Admins and up, after a confirmation (owner, 2026-12-07). */
  if ($('vp-nv-form')) {
    fillSelect($('vp-nv-slot'), SESSIONS.map(function (x) { return [x[0], sessionLabel(x[0])]; }));
    $('vp-nv-slot').value = defaultSlot();
    $('vp-nv-date').value = centralDate();
    $('vp-nv-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var st = $('vp-nv-status'), d = $('vp-nv-date').value, sl = $('vp-nv-slot').value;
      if (!d || !sl) { say(st, 'Choose the date and session.', 'error'); return; }
      // The bot posts who sent it in the Overlords chat itself, so no second notice line here.
      ask('Are You Sure You Want to Send /needves?',
        '<p class="vp-abuse-note"><strong>Misuse of VE Page-Out can result in removal of your access to this function.</strong></p>' +
        '<p>The bot asks VEs to come help with <strong>' + esc(sessionLabel(sl)) + '</strong> on ' + esc(dayLabel(d, true)) +
        ' and posts the request in the PARC Overlords chat with your call sign. It cannot be recalled once sent.</p>', 'Send /needves').then(function (ok) {
        if (!ok) return;
        $('vp-nv-send').disabled = true; say(st, 'Sending…');
        call('alert.needves', { date: d, slot: sl }).then(function () {
          say(st, (DEMO ? 'Demo: ' : '') + '/needves sent for ' + sl + '. The bot is asking VEs to help.', 'ok');
        }).catch(function (err) { say(st, err.message, 'error'); })
          .then(function () { $('vp-nv-send').disabled = false; });
      });
    });
  }
  poForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var st = $('vp-po-status'), r = poRecipients(), ch = poChannels();
    if (!$('vp-po-date').value || !$('vp-po-time').value) { say(st, 'Set the session date and time.', 'error'); return; }
    if (!r.length) { say(st, 'Choose at least one VE.', 'error'); return; }
    if (!ch.length) { say(st, 'Choose at least one channel.', 'error'); return; }
    say(st, '');
    confirmUse('Are You Sure You Want to Send This Page-Out?',
      '<p class="vp-abuse-note"><strong>Misuse of VE Page-Out can result in removal of your access to this function.</strong></p>' +
      '<p>To <strong>' + r.length + ' VE' + (r.length === 1 ? '' : 's') + '</strong> by ' + esc(ch.join(', ').replace('sms', 'text').replace('hoip', 'HoIP call')) +
        ', on whichever of these each VE accepts for ' + esc($('vp-po-urgency').value) + ' page-outs. Messages cannot be recalled once sent.</p>' +
      '<p class="vp-preview">' + esc(poMessage()) + '</p>', 'Send Page-Out'
    ).then(function (ok) {
      if (!ok) return;
      $('vp-po-send').disabled = true;
      say(st, 'Sending…');
      call('pageout.send', { pageout: {
        date: $('vp-po-date').value, time: $('vp-po-time').value, need: +$('vp-po-need').value || 1,
        urgency: $('vp-po-urgency').value, note: $('vp-po-note').value.trim(), message: poMessage(),
        channels: ch, recipients: r.map(function (v) { return v.call; })
      } }).then(function (res) {
        $('vp-po-send').disabled = false;
        say(st, (DEMO ? 'Demo: not actually sent. ' : '') + 'Page-out sent to ' + res.delivered + ' VE' + (res.delivered === 1 ? '' : 's') +
          (res.skipped && res.skipped.length ? '. Not reached: ' + res.skipped.join(', ') : '.') +
          (res.byPreference && res.byPreference.length ? ' By their own notification settings: ' + res.byPreference.join(', ') + '.' : ''), 'ok');
        loadPageouts();
      }).catch(function (err) { $('vp-po-send').disabled = false; say(st, err.message, 'error'); });
    });
  });

  var pageouts = [];
  function loadPageouts() {
    return call('pageout.list').then(function (res) {
      pageouts = res.pageouts || [];
      $('vp-po-body').innerHTML = pageouts.length ? pageouts.map(function (p) {
        var resp = p.responses || {}, yes = 0, no = 0;
        Object.keys(resp).forEach(function (k) { if (resp[k] === 'yes') yes++; else if (resp[k] === 'no') no++; });
        var when = new Date(p.date + 'T12:00:00Z').toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'UTC' });
        var tm = p.time ? new Date('2000-01-01T' + p.time).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '';
        return '<tr><td class="num">' + esc(localWhen(p.sent)) + '</td>' +
          '<td>' + esc(when + ' ' + tm) + (p.urgency === 'Urgent' ? ' ' + pill('Urgent', 'fail') : '') + '</td>' +
          '<td class="num">' + esc(p.need) + '</td>' +
          '<td class="num">' + (p.recipients || []).length + '</td>' +
          '<td class="num">' + (yes >= p.need ? pill(yes + ' ✓', 'yes') : yes) + '</td>' +
          '<td class="num">' + no + '</td>' +
          '<td class="actions"><button type="button" class="btn" data-po="' + esc(p.id) + '">Details</button></td></tr>';
      }).join('') : '<tr><td colspan="7"><p class="vp-empty">No page-outs yet.</p></td></tr>';
    }).catch(function (err) { $('vp-po-body').innerHTML = '<tr><td colspan="7"><p class="vp-empty">' + esc(err.message) + '</p></td></tr>'; });
  }
  $('vp-po-refresh').addEventListener('click', loadPageouts);
  $('vp-po-body').addEventListener('click', function (e) {
    var b = e.target.closest('[data-po]'); if (!b) return;
    var p = pageouts.filter(function (x) { return x.id === b.getAttribute('data-po'); })[0]; if (!p) return;
    var resp = p.responses || {};
    var name = function (c) { var v = manifest.filter(function (x) { return x.call === c; })[0]; return v ? v.name : ''; };
    var list = function (kind) {
      var l = (p.recipients || []).filter(function (c) { return kind ? resp[c] === kind : !resp[c]; });
      return l.length ? '<ul>' + l.map(function (c) { return '<li><strong class="call">' + esc(c) + '</strong> ' + esc(name(c)) + '</li>'; }).join('') + '</ul>' : '<p class="dash-hint">None</p>';
    };
    ask('Page-out: ' + p.date + ' ' + (p.time || ''),
      '<p class="dash-hint">Sent ' + esc(localWhen(p.sent)) + ' by ' + esc(p.by) + ' via ' + esc((p.channels || []).join(', ')) + '</p>' +
      '<h3>Can cover</h3>' + list('yes') + '<h3>Can\'t make it</h3>' + list('no') + '<h3>No answer yet</h3>' + list(null),
      'Close', true);
  });

  /* ============================================ ADMIN: push next available */
  // The earliest time an applicant can book moves to now + 1-12 hours, or to
  // 5:00 AM Central the next morning (DAY), and never past that 5:00 AM.
  var calState = null;
  function nextFiveAm(now) {
    var today = centralDate(now);
    var five = centralWall(today, 5, 0);
    if (five.getTime() > now.getTime()) return five;
    // Tomorrow by the calendar, not +24 hours, so a daylight-saving night is right.
    var t = new Date(today + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + 1);
    return centralWall(t.toISOString().slice(0, 10), 5, 0);
  }
  function pushUntil(choice, now) {
    now = now || new Date();
    var cap = nextFiveAm(now);
    if (choice === 'day') return cap;
    var t = new Date(now.getTime() + (+choice) * 3600000);
    return t < cap ? t : cap;
  }
  function calUntilText(iso) {
    return new Date(iso).toLocaleString('en-US', { timeZone: CENTRAL, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' CT';
  }
  function pushChoice() { return (qs('input[name="vp-push"]:checked') || {}).value || '2'; }
  function pushLabel(c) { return c === 'day' ? 'DAY' : c + ' hour' + (c === '1' ? '' : 's'); }
  function pushActive() { return !!(calState && calState.until && new Date(calState.until) > new Date()); }
  function renderCalChip() {
    var chip = $('vp-cal-chip');
    chip.hidden = !(me && rank(me.role) >= 2 && pushActive());
    if (pushActive()) chip.textContent = 'Next available: ' + calUntilText(calState.until);
  }
  function loadCalendar() {
    if (!me || rank(me.role) < 2) return Promise.resolve();
    return call('calendar.status').then(function (res) {
      calState = res.state || {};
      var on = pushActive();
      $('vp-cal-state').innerHTML = on ? '<span class="vp-state vp-state--paused">Pushed</span>' : '<span class="vp-state vp-state--open">Normal</span>';
      $('vp-cal-detail').textContent = on
        ? 'Next available is pushed to ' + calUntilText(calState.until) + ' (' + pushLabel(calState.choice) + ', set by ' + calState.by + '). Times before then cannot be booked.'
        : 'Applicants can book any open time.';
      $('vp-cal-resume').hidden = !on;
      $('vp-cal-log').innerHTML = (res.log || []).length ? res.log.map(function (r) {
        return '<tr><td class="num">' + esc(localWhen(r.at)) + '</td><td class="call">' + esc(r.by) + '</td><td>' + esc(r.action) + '</td>' +
          '<td class="num">' + (r.until ? esc(calUntilText(r.until)) : '—') + '</td></tr>';
      }).join('') : '<tr><td colspan="4"><p class="vp-empty">No pushes yet.</p></td></tr>';
      renderCalChip(); calPreview();
    }).catch(function (err) { say($('vp-cal-status'), err.message, 'error'); });
  }
  function calPreview() {
    var c = pushChoice(), u = pushUntil(c), capped = c !== 'day' && u.getTime() < Date.now() + (+c) * 3600000 - 60000;
    $('vp-cal-until').innerHTML = 'Next available becomes <strong>' + esc(calUntilText(u.toISOString())) + '</strong>' +
      (capped ? ' <span class="dash-tag">(held to 5:00 AM)</span>' : '') + '.';
  }
  qsa('input[name="vp-push"]').forEach(function (r) { r.addEventListener('change', calPreview); });
  $('vp-cal-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var c = pushChoice(), st = $('vp-cal-status');
    confirmUse('Are You Sure?', '<p>Push Next Available? Applicants cannot book any time before <strong>' + esc(calUntilText(pushUntil(c).toISOString())) + '</strong>.</p>', 'Push Next Available')
      .then(function (ok) {
        if (!ok) return;
        say(st, 'Pushing…');
        call('calendar.suspend', { choice: c }).then(function (res) {
          say(st, (DEMO ? 'Demo: ' : '') + 'Next available is now ' + calUntilText(res.until) + '.', 'ok');
          loadCalendar();
        }).catch(function (err) { say(st, err.message, 'error'); });
      });
  });
  $('vp-cal-resume').addEventListener('click', function () {
    var st = $('vp-cal-status');
    confirmUse('Are You Sure?', '<p>Clear the Next Available push? Every open time can be booked again at once.</p>', 'Clear Push').then(function (ok) {
      if (!ok) return;
      call('calendar.resume').then(function () { say(st, (DEMO ? 'Demo: ' : '') + 'Push cleared. Every open time can be booked.', 'ok'); loadCalendar(); })
        .catch(function (err) { say(st, err.message, 'error'); });
    });
  });
  $('vp-cal-chip').addEventListener('click', function () { selectTab($('tab-calendar')); });
  setInterval(function () {
    if (!me || rank(me.role) < 2) return;
    renderCalChip();
    if (!$('panel-calendar').hidden) calPreview();
    if (calState && calState.until && new Date(calState.until) <= new Date() && !calState.expired) { calState.expired = true; loadCalendar(); }
  }, 30000);

  /* ======================================= ADMIN: everything on an applicant */
  function openFull(bookingId, name) {
    var dlg = $('vp-full');
    $('vp-full-h').textContent = name || 'Applicant';
    ['vp-full-record', 'vp-full-exams', 'vp-full-crew', 'vp-full-notes'].forEach(function (id) { $(id).innerHTML = ''; });
    say($('vp-full-status'), 'Loading…');
    if (!dlg.open) dlg.showModal();
    call('applicant.full', { bookingId: bookingId || '', name: name || '' }).then(function (res) {
      say($('vp-full-status'), '');
      var rec = res.record || [];
      $('vp-full-record').innerHTML = rec.length ? rec.map(function (f) {
        return '<dt>' + esc(f[0]) + '</dt><dd>' + (esc(f[1]) || '<span class="dash-tag">blank</span>') + '</dd>';
      }).join('') : '<dt>Booking</dt><dd>No booking found for this name. Walk-in or booked elsewhere.</dd>';
      var ex = res.exams || [];
      $('vp-full-exams').innerHTML = ex.length ? ex.map(function (r) {
        return '<tr><td class="num">' + esc(r.date) + '</td><td class="vp-code-tag">' + esc(r.slot || '') + '</td><td>' + examBadges([r.exam]) + '</td>' +
          '<td><span class="call">' + esc(r.ve || '—') + '</span><span class="vp-sub vp-code-tag">' + esc(r.room || '') + '</span></td>' +
          '<td class="num">' + (r.elapsed == null ? '—' : fmtDur(r.elapsed)) + '</td>' +
          '<td class="num">' + (r.score == null ? '—' : r.score + '/' + r.out) + '</td>' +
          '<td>' + (r.passed === true ? pill('Pass', 'pass') : r.passed === false ? pill('Not passed', 'fail') : '—') + '</td>' +
          '<td>' + esc(r.sq ? sqText(r.sq) : '—') + '</td><td class="num">' + esc(ageOut(r.age)) + '</td><td>' + esc(r.status) + '</td></tr>';
      }).join('') : '<tr><td colspan="10"><p class="vp-empty">No exams recorded yet.</p></td></tr>';
      var crew = res.crew || [];
      $('vp-full-crew').innerHTML = crew.length ? crew.map(function (c) {
        var ev = (c.events || []).map(function (x) { return 'left ' + utcTime(x.out) + 'Z' + (x.back ? ', back ' + utcTime(x.back) + 'Z' : ''); }).join('; ');
        return '<li><strong class="call">' + esc(c.call) + '</strong> ' + esc(c.name || '') + ' · ' + esc(funcWithSign(c.func, c.sign) || '—') +
          ((c.loads || []).length ? ' · loaded ' + esc(c.loads.map(function (t) { return centralClock(t); }).join(', ')) + ' CT' : '') +
          ' · ' + esc(c.room || '') + (c.date ? ' · ' + esc(c.date) : '') + (ev ? ' · <span class="vp-left">' + esc(ev) + '</span>' : '') + '</li>';
      }).join('') : '<li class="vp-empty">No VEs recorded.</li>';
      $('vp-full-notes').innerHTML = obsHtml(res.notes || []);
    }).catch(function (err) { say($('vp-full-status'), err.message, 'error'); });
  }
  $('vp-full-close').addEventListener('click', function () { $('vp-full').close(); });
  $('vp-info-full').addEventListener('click', function () { openFull(ws.bookingId, el.applicant.value.trim()); });
  $('vp-crew-full').addEventListener('click', function () { if (crewRow) openFull(crewRow.bookingId, crewRow.applicant); });

  /* ========================================================= Activity Log */
  var activity = [];
  $('vp-act-from').value = centralDate();
  $('vp-act-to').value = centralDate();
  function loadActivity() {
    var sync = $('vp-act-sync');
    say(sync, 'Loading…');
    return call('activity.list', { from: $('vp-act-from').value, to: $('vp-act-to').value }).then(function (res) {
      activity = res.log || [];
      var ves = {};
      activity.forEach(function (x) { ves[x.call] = x.name; });
      var sel = $('vp-act-ve'), keep = sel.value;
      fillSelect(sel, Object.keys(ves).sort().map(function (c) { return [c, c + ' ' + (ves[c] || '')]; }), 'Everyone');
      sel.value = keep;
      renderActivity();
      say(sync, 'Updated ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), 'ok');
    }).catch(function (err) { say(sync, err.message, 'error'); });
  }
  function activityRows() {
    var ve = $('vp-act-ve').value, q = $('vp-act-q').value.trim().toLowerCase();
    return activity.filter(function (x) {
      if (ve && x.call !== ve) return false;
      if (q && [x.call, x.name, x.role, x.what, x.details].join(' ').toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }
  function renderActivity() {
    var rows = activityRows();
    $('vp-act-tag').textContent = rows.length + ' of ' + activity.length + ' entries';
    $('vp-act-body').innerHTML = rows.length ? rows.map(function (x) {
      var when = new Date(x.at).toLocaleString('en-US', { timeZone: CENTRAL, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' });
      return '<tr><td data-label="When" class="num">' + esc(when) + '</td>' +
        '<td data-label="VE"><span class="call">' + esc(x.call) + '</span><span class="vp-sub">' + esc(x.name || '') + '</span></td>' +
        '<td data-label="Role">' + roleBadge(x.role || 'VE') + '</td>' +
        '<td data-label="What"><strong>' + esc(x.what || x.action) + '</strong></td>' +
        '<td data-label="Details">' + esc(x.details || '') + '</td></tr>';
    }).join('') : '<tr><td colspan="5"><p class="vp-empty">Nothing recorded for these dates.</p></td></tr>';
  }
  ['vp-act-from', 'vp-act-to'].forEach(function (id) { $(id).addEventListener('change', loadActivity); });
  $('vp-act-ve').addEventListener('change', renderActivity);
  $('vp-act-q').addEventListener('input', renderActivity);
  $('vp-act-refresh').addEventListener('click', loadActivity);
  $('vp-act-export').addEventListener('click', function () {
    var rows = [['When (UTC)', 'Call sign', 'Name', 'Role', 'Action', 'What', 'Details']];
    activityRows().forEach(function (x) { rows.push([x.at, x.call, x.name, x.role, x.action, x.what, x.details]); });
    download('PARC-activity-' + $('vp-act-from').value + '-to-' + $('vp-act-to').value + '.csv', csv(rows), 'text/csv');
  });

  /* ============================================= Overlord: History (read only) */
  var hisList = [];
  var HIS_SOURCE = { note: 'Exam Note', activity: 'Portal Activity', profile: 'VE Profile Change', sheet: 'Applicant Sheet (Bot)' };
  $('vp-his-from').value = addDays(centralDate(), -6);
  $('vp-his-to').value = centralDate();
  function loadHistory() {
    var sync = $('vp-his-sync');
    say(sync, 'Loading…');
    return call('overlord.history', { from: $('vp-his-from').value, to: $('vp-his-to').value }).then(function (res) {
      hisList = res.entries || [];
      var who = {};
      hisList.forEach(function (x) { if (x.call) who[x.call] = who[x.call] || x.name || ''; });
      var sel = $('vp-his-ve'), keep = sel.value;
      fillSelect(sel, Object.keys(who).sort().map(function (c) { return [c, c + (who[c] ? ' ' + who[c] : '')]; }), 'Everyone');
      sel.value = keep;
      renderHistory();
      say(sync, 'Updated ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), 'ok');
    }).catch(function (err) { say(sync, err.message, 'error'); });
  }
  function historyRows() {
    var src = $('vp-his-src').value, ve = $('vp-his-ve').value, q = $('vp-his-q').value.trim().toLowerCase();
    return hisList.filter(function (x) {
      if (src && x.source !== src) return false;
      if (ve && x.call !== ve) return false;
      if (q && [x.call, x.name, x.role, x.what, x.details, x.where].join(' ').toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }
  function renderHistory() {
    var rows = historyRows();
    $('vp-his-tag').textContent = rows.length + ' of ' + hisList.length + ' entries';
    $('vp-his-body').innerHTML = rows.length ? rows.map(function (x) {
      var when = new Date(x.at).toLocaleString('en-US', { timeZone: CENTRAL, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
      return '<tr class="vp-his--' + esc(x.source) + '"><td data-label="When" class="num">' + esc(when) + '</td>' +
        '<td data-label="Record"><span class="vp-his-src">' + esc(HIS_SOURCE[x.source] || x.source) + '</span></td>' +
        '<td data-label="By"><span class="call">' + esc(x.call || '—') + '</span><span class="vp-sub">' + esc([x.name, x.role].filter(Boolean).join(' · ')) + '</span></td>' +
        '<td data-label="What"><strong>' + esc(x.what || '') + '</strong>' + (x.where ? '<span class="vp-sub">' + esc(x.where) + '</span>' : '') + '</td>' +
        '<td data-label="Details">' + esc(x.details || '') + '</td></tr>';
    }).join('') : '<tr><td colspan="5"><p class="vp-empty">Nothing recorded for these dates.</p></td></tr>';
  }
  ['vp-his-from', 'vp-his-to'].forEach(function (id) { $(id).addEventListener('change', loadHistory); });
  ['vp-his-src', 'vp-his-ve'].forEach(function (id) { $(id).addEventListener('change', renderHistory); });
  $('vp-his-q').addEventListener('input', renderHistory);
  $('vp-his-refresh').addEventListener('click', loadHistory);
  $('vp-his-export').addEventListener('click', function () {
    var rows = [['When (UTC)', 'Record', 'Call sign', 'Name', 'Role', 'What', 'Session', 'Details']];
    historyRows().forEach(function (x) { rows.push([x.at, HIS_SOURCE[x.source] || x.source, x.call, x.name, x.role || '', x.what, x.where || '', x.details]); });
    download('PARC-history-' + $('vp-his-from').value + '-to-' + $('vp-his-to').value + '.csv', csv(rows), 'text/csv');
  });

  /* ----------------------------------------------------------------- start */
  setInterval(tick, 1000);
  tick();
  if (DEMO || token) {
    call('me').then(function (res) { me = res.user; showSignedIn(); flush(); })
      .catch(function (err) { if (err.code !== 'auth') showSignIn(err.message); });
  } else {
    showSignIn();
  }
})();
